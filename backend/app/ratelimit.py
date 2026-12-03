"""Sliding-window rate limits, kept in MongoDB.

Why the database and not memory: the API also runs on a serverless host, where
each request may land on a fresh instance. A counter in process memory would
reset on every cold start and limit nothing. One small collection does the job
everywhere, and a TTL index sweeps old hits away on its own.

Usage:

    await enforce([
        Rule(f"otp:phone:{phone}", limit=5, window_s=3600, what="codes for this number"),
        Rule(f"otp:ip:{ip}",       limit=20, window_s=3600, what="codes from this network"),
    ])

Every rule is *checked* before any hit is *recorded*, so a request refused by
one rule never spends budget on the others. The check-then-insert is not one
atomic step, so a burst of parallel requests can slip one or two over a limit;
that is acceptable for abuse control, where the goal is bounding guesses at
"5 per hour", not at exactly 5.
"""
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone

from beanie import Document
from fastapi import HTTPException, Request
from pydantic import Field
from pymongo import ASCENDING, IndexModel

from .models import utcnow

# Longest window any rule uses; hits older than this are dead weight.
_MAX_WINDOW_S = 24 * 3600


class RateHit(Document):
    """One counted action under one key."""
    key: str
    created_at: datetime = Field(default_factory=utcnow)

    class Settings:
        name = "rate_hits"
        indexes = [
            IndexModel([("key", ASCENDING), ("created_at", ASCENDING)]),
            IndexModel([("created_at", ASCENDING)], expireAfterSeconds=_MAX_WINDOW_S),
        ]


@dataclass(frozen=True)
class Rule:
    key: str
    limit: int
    window_s: int
    what: str = "requests"          # plain words for the error message


def _aware(dt: datetime) -> datetime:
    return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)


def _human(seconds: int) -> str:
    if seconds < 90:
        return f"{seconds} second{'s' if seconds != 1 else ''}"
    minutes = -(-seconds // 60)
    if minutes < 90:
        return f"{minutes} minutes"
    return f"{-(-minutes // 60)} hours"


async def _retry_after(rule: Rule) -> int | None:
    """Seconds until `rule` admits another hit, or None if it admits one now."""
    since = utcnow() - timedelta(seconds=rule.window_s)
    hits = RateHit.find(RateHit.key == rule.key, RateHit.created_at > since)
    if await hits.count() < rule.limit:
        return None
    # The window frees up when the oldest hit still inside it ages out.
    oldest = await RateHit.find(
        RateHit.key == rule.key, RateHit.created_at > since
    ).sort(+RateHit.created_at).first_or_none()
    if oldest is None:              # aged out between the two queries
        return None
    freed_at = _aware(oldest.created_at) + timedelta(seconds=rule.window_s)
    return max(1, int((freed_at - utcnow()).total_seconds()) + 1)


async def enforce(rules: list[Rule]) -> None:
    """Refuse with 429 if any rule is exhausted; otherwise record one hit on each."""
    for rule in rules:
        wait = await _retry_after(rule)
        if wait is not None:
            raise HTTPException(
                status_code=429,
                detail={
                    "message": f"Too many {rule.what}. Try again in {_human(wait)}.",
                    "retry_after_seconds": wait,
                },
                headers={"Retry-After": str(wait)},
            )
    await RateHit.insert_many([RateHit(key=r.key) for r in rules])


async def forget(key: str) -> None:
    """Drop every recorded hit for `key`, e.g. a resend cooldown after the
    send it was guarding turned out to have failed."""
    await RateHit.find(RateHit.key == key).delete()


def client_ip(request: Request) -> str:
    """The caller's address as uvicorn resolved it.

    Behind a reverse proxy (nginx in docker-compose, Render, Vercel) uvicorn
    only trusts X-Forwarded-For from addresses listed in FORWARDED_ALLOW_IPS,
    so set that to the proxy's address there; otherwise every caller looks
    like the proxy and shares one per-IP budget. Reading the header here
    ourselves would let any client spoof its own IP.
    """
    return request.client.host if request.client else "unknown"
