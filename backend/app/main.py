"""Spondon backend — FastAPI + Beanie (async MongoDB ODM).

Run:  python -m app.main      (serves on port 1184 = last 4 digits of ID 23101184)
Docs: http://localhost:1184/docs
"""
import asyncio
import logging
from contextlib import asynccontextmanager, suppress

import uvicorn
from fastapi import FastAPI, HTTPException, Request, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
# Raised for any document operation attempted before Beanie has been bound to a
# live database — i.e. every request while Mongo is still down at startup.
from beanie.exceptions import CollectionWasNotInitialized
from pymongo.errors import PyMongoError

import jwt

from . import config, db as db_module, integrations, serverless, zones
from . import tracking as app_tracking
from .bounty import bounty_watcher
from .dispatch import escalation_watcher
from .models import Account, BloodRequest
from .security import AUD_USER
from .realtime import call_room, donor_room, feed, trip_room

log = logging.getLogger("spondon.main")
from .routers import (
    auth, smart_ping, donor_health, concurrency, admin, leaderboard, tracking, calling,
    golden, cbc_triage, bounty,
)

PORT = config.PORT


async def trip_watcher() -> None:
    """Freeze silent trips and retire expired call channels, forever.

    Tolerant of a database that is not up yet — the app is allowed to start
    without Mongo, so this must not die on the first failed query and take the
    stale-signal banner down with it for the life of the process.
    """
    while True:
        try:
            if db_module.ready:
                await tracking.mark_lost_signals()
                await calling.expire_stale_sessions()
        except asyncio.CancelledError:
            raise
        except Exception:
            log.debug("Trip sweep failed; retrying next tick", exc_info=True)
        await asyncio.sleep(config.TRIP_SWEEP_SECONDS)


@asynccontextmanager
async def lifespan(app: FastAPI):
    # On a serverless host the three watchers below are worse than useless: the
    # instance is suspended between requests, so their sleeps do not reliably
    # wake, and any that do burn billed time on an idle instance. There, the
    # same four sweeps are driven off incoming requests instead — see
    # `serverless.nudge`. Every other deployment keeps the timers.
    if serverless.ON_SERVERLESS:
        log.info("Serverless host detected — sweeps run per-request, not on timers.")
        # Awaited, not raced: a cold instance can be handed a request the
        # instant this returns, and a background connect would still be
        # resolving Atlas then — reporting a healthy database as down.
        await db_module.ensure_connected()
        yield
        return
    # Start even if Mongo is down, and keep trying in the background. A server
    # that exits on a missing database leaves the browser saying "cannot reach
    # the backend" — which sends you to restart an API that was never the
    # problem. Serving and answering 503 with the real reason is more useful,
    # and the app connects itself once the database comes back.
    connector = asyncio.create_task(db_module.connect_with_retry())
    # A rare-blood request nobody answers escalates on its own timer, so the
    # hand-off to blood banks and NGO hotlines never waits for a client to poll.
    watcher = asyncio.create_task(escalation_watcher())
    # A donor's phone losing signal has to be announced by the server, on the
    # server's clock. A family sitting on an open tracker sends no further
    # requests once the socket goes quiet, so without this sweep nothing would
    # ever arrive to correct a screen that is still showing a live-looking ETA.
    tracker = asyncio.create_task(trip_watcher())
    if config.SMS_ALLOWED_NUMBERS:
        log.warning("SMS_ALLOWED_NUMBERS is set: SMS goes only to %d approved number(s); "
                    "all other sends are skipped.", len(config.SMS_ALLOWED_NUMBERS))
    if config.expose_otp():
        log.warning(
            "EXPOSE_OTP_IN_RESPONSE is on: login codes are returned in API "
            "responses, so anyone can sign in as any number. Development only; "
            "never on a public deployment."
        )
    elif not config.otp_delivery_possible():
        log.error(
            "No SMS provider configured and EXPOSE_OTP_IN_RESPONSE is off: "
            "users cannot receive login codes. Configure TWILIO_* or "
            "SMS_GATEWAY_ANDROID_* or SMS_API_URL + SMS_API_KEY."
        )
    # A platelet donor was promised a ride home the moment their arrival was
    # confirmed. That 15-minute window has to be closed by the server on its
    # own clock, or a restart mid-window would quietly drop the promise.
    bounties = asyncio.create_task(bounty_watcher())
    try:
        yield
    finally:
        for task in (bounties, tracker, watcher, connector):
            task.cancel()
            with suppress(asyncio.CancelledError):
                await task


app = FastAPI(
    title="Spondon API",
    version="2.0.0",
    description=(
        "Emergency blood-dispatch APIs — registration & OTP auth, the eligibility "
        "cooldown engine, Smart Ping, the expanding geo-ripple with its rare-blood "
        "city-wide override, concurrency locking, the Varsity Node Leaderboard, "
        "Golden Donor verification with ICU priority placement, CBC report triage, "
        "and the admin console."
    ),
    lifespan=lifespan,
)

# Endpoints that answer without touching the database, so the API can still
# describe itself (and diagnose itself) while Mongo is down.
_DB_FREE_PATHS = {"/", "/api/health", "/api/config", "/api/zones", "/docs", "/redoc",
                  "/openapi.json", "/favicon.ico"}


@app.middleware("http")
async def require_database(request: Request, call_next):
    """Refuse data requests up front while the database is disconnected.

    Catching database exceptions per-request is not enough: with Beanie
    un-initialised, a query expression like `OtpChallenge.phone == x` raises
    `AttributeError` before any Mongo call happens, which would escape as a bare
    500. Checking readiness first covers every route uniformly and answers in
    milliseconds instead of after a connection timeout.
    """
    if not db_module.ready and request.url.path not in _DB_FREE_PATHS:
        # On serverless there is no retry loop running between requests, so a
        # connection lost while the instance slept has to be rebuilt here or
        # every subsequent request 503s for the life of the instance.
        if serverless.ON_SERVERLESS:
            await db_module.ensure_connected()
    if not db_module.ready and request.url.path not in _DB_FREE_PATHS:
        return JSONResponse(
            status_code=503,
            content={
                "detail": {
                    "message": "The database is unavailable — the API is running but "
                               "cannot reach MongoDB.",
                    "hint": f"Start MongoDB ({db_module.safe_uri()}); the API reconnects "
                            "on its own, no restart needed.",
                }
            },
        )
    # No-op off serverless. There, this is what actually runs the escalation,
    # trip, call and bounty sweeps — awaited, because a task left to finish
    # after the response is written does not survive the instance freezing.
    await serverless.nudge()
    return await call_next(request)


# Added last so it sits OUTERMOST: the 503 above must still pass back through
# CORS, or the browser blocks it and reports the API as unreachable — exactly
# the misdiagnosis this whole guard exists to prevent.
app.add_middleware(
    CORSMiddleware,
    # Credentials are sent as bearer tokens, but a wildcard origin still lets any
    # page on the internet call this API from a victim's browser.
    allow_origins=config.CORS_ORIGINS,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(auth.router, prefix="/api", tags=["Registration & Authentication"])
app.include_router(donor_health.router, prefix="/api")
app.include_router(smart_ping.router, prefix="/api", tags=["Module 1.2 — Smart Ping"])
app.include_router(
    concurrency.router, prefix="/api", tags=["Module 2 — Dispatch, Concurrency & Slips"]
)
app.include_router(
    leaderboard.router, prefix="/api", tags=["Module 3 — Varsity Node Leaderboard"]
)
app.include_router(
    tracking.router, prefix="/api", tags=["Module 3.1 — Live En-Route Tracker"]
)
app.include_router(
    calling.router, prefix="/api", tags=["Module 3.2 — Direct-Connect Masked Calling"]
)
app.include_router(
    golden.router, prefix="/api", tags=["Module 3.3 — Golden Donor Verification"]
)
app.include_router(
    bounty.router, prefix="/api", tags=["Module 3.4 — Ride Community Bounty"]
)
app.include_router(cbc_triage.router, prefix="/api", tags=["CBC Triage"])
app.include_router(admin.router, prefix="/api", tags=["Admin — Role & Access Management"])


@app.exception_handler(CollectionWasNotInitialized)
@app.exception_handler(PyMongoError)
async def database_unavailable(request: Request, exc: Exception):
    """Turn a database outage into an honest 503.

    Left unhandled, this surfaces as a bare 500 from Starlette's error
    middleware, which sits *outside* CORSMiddleware — so the response carries no
    `access-control-allow-origin`, the browser blocks it, `fetch` throws, and the
    UI reports "cannot reach the backend". The API was reachable the whole time;
    only the database was down. Handling it here keeps the response inside the
    CORS layer so the real reason reaches the user.
    """
    log.error("Database error on %s %s: %s", request.method, request.url.path, exc)
    return JSONResponse(
        status_code=503,
        content={
            "detail": {
                "message": "The database is unavailable — the API is running but cannot "
                           "reach MongoDB.",
                "hint": f"Check that MongoDB is running on {db_module.safe_uri()}.",
                "error": str(exc)[:300],
            }
        },
    )


@app.get("/", tags=["meta"])
async def root():
    return {"service": "Spondon API", "port": PORT, "docs": "/docs"}


@app.get("/api/health", tags=["meta"], summary="Liveness + database connectivity")
async def health():
    """Separates "the API is down" from "the database is down" — the two
    failures look identical from the browser otherwise."""
    ok, error = await db_module.ping()
    return JSONResponse(
        status_code=200 if ok else 503,
        content={
            "api": "ok",
            "database": "ok" if ok else "unreachable",
            "database_uri": db_module.safe_uri(),
            "error": error,
            # Which of the two sweep strategies is live. On a serverless host
            # the timed guarantees in the feature docs do not hold, and that
            # should be visible here rather than inferred from behaviour.
            "sweeps": serverless.status(),
        },
    )


@app.websocket("/ws/dispatch")
async def dispatch_socket(websocket: WebSocket, request_id: str | None = None):
    """Live dispatch feed behind the City-Wide Radar.

    Connect to `/ws/dispatch?request_id=<id>` to watch one emergency, or omit
    the parameter for the city-wide feed. Events: `broadcast_started`,
    `donor_pinged`, `broadcast_complete`, `donor_secured`, `escalated`.

    Payloads carry a **zone name and counts, never an identity or a coordinate**
    — see `app.zones`. The socket is read-only; nothing a client sends here can
    change dispatch state.
    """
    room = await feed.join(websocket, request_id)
    try:
        await websocket.send_json({
            "event": "connected",
            "watching": request_id or "city-wide",
            "zones": zones.public_zones(),
            "escalation_seconds": config.RARE_ESCALATION_SECONDS,
        })
        while True:
            # No client-driven commands: this just parks until the tab closes.
            await websocket.receive_text()
    except WebSocketDisconnect:
        pass
    except Exception:
        log.debug("Radar socket closed unexpectedly", exc_info=True)
    finally:
        await feed.leave(websocket, room)


@app.websocket("/ws/trip")
async def trip_socket(websocket: WebSocket, request_id: str, token: str | None = None):
    """Private live feed for one emergency's en-route tracker.

    Deliberately not the radar. `/ws/dispatch` is public and therefore emits
    zone names and counts only; this socket carries a donor's street position,
    so it is authenticated and scoped to the two people entitled to it — the
    family who opened the request and the donor who accepted it.

    The token travels as a query parameter because the browser WebSocket API
    cannot set an `Authorization` header. That is a real exposure (query strings
    land in proxy logs), which is why it is a short-lived bearer token over TLS
    in deployment and not a long-lived secret.

    Events: `trip_started`, `trip_update`, `trip_signal_lost`,
    `trip_signal_restored`, `trip_arrived`, `call_mode_changed`, `call_ended`.
    """
    # The HTTP readiness middleware never sees a WebSocket scope, so the same
    # guard is repeated here rather than letting the handshake fail on a bare
    # Beanie exception the browser reports as a generic connection error.
    if not db_module.ready:
        await websocket.close(code=4503, reason="Database unavailable.")
        return

    account = None
    if token:
        try:
            payload = jwt.decode(
                token, config.JWT_SECRET, algorithms=[config.JWT_ALGORITHM], audience=AUD_USER
            )
            account = await Account.get(payload.get("sub") or "")
        except Exception:
            account = None

    if account is None:
        # 4401 is the application-level equivalent of a 401 — a WebSocket
        # handshake has no status body to explain itself with.
        await websocket.close(code=4401, reason="Sign in to watch this tracker.")
        return

    try:
        req = await BloodRequest.get(request_id) if request_id else None
    except Exception:
        # A malformed id raises during parsing rather than returning None.
        req = None
    if req is None:
        await websocket.close(code=4404, reason="Request not found.")
        return

    me = str(account.id)
    if me != req.secured_donor_id and me != (req.requester_id or ""):
        await websocket.close(code=4403, reason="Not a participant in this request.")
        return

    room = trip_room(request_id)
    await feed.join_room(websocket, room)
    try:
        await websocket.send_json({
            "event": "connected",
            "request_id": request_id,
            "role": "donor" if me == req.secured_donor_id else "family",
            "trip": app_tracking.public_trip(req.trip),
            "stale_after_seconds": config.TRIP_STALE_AFTER_SECONDS,
            "ping_interval_seconds": config.TRIP_PING_INTERVAL_SECONDS,
        })
        while True:
            await websocket.receive_text()
    except WebSocketDisconnect:
        pass
    except Exception:
        log.debug("Trip socket closed unexpectedly", exc_info=True)
    finally:
        await feed.leave(websocket, room)


# How long a donor socket may stay open without authenticating.
DONOR_SOCKET_AUTH_SECONDS = 10


@app.websocket("/ws/donor")
async def donor_socket(websocket: WebSocket):
    """A signed-in donor's private inbox signal.

    Replaces the donor screens' 10-20 s polling: the server says "your inbox
    changed" (pinged for a new request, or a request you were pinged for was
    taken) and the page re-fetches over REST at once. The room is derived from
    the token, never from a parameter, so a donor can only ever hear their own.

    Authentication is the first frame, `{"type": "auth", "token": "<jwt>"}`,
    not a query parameter: URLs end up in server and proxy access logs, and a
    bearer token there is a session anyone with log access can replay.

    Events: `connected`, `inbox_changed` {reason: pinged | taken, request_id}.
    Close codes: 4401 not signed in as a donor, 4503 database unavailable.
    """
    # Accept first in every case: a close before accept goes out as a bare
    # HTTP 403 on the handshake, and the browser never sees the 4xxx code it
    # uses to decide whether reconnecting is worth it.
    await websocket.accept()
    if not db_module.ready:
        await websocket.close(code=4503, reason="Database unavailable.")
        return

    account = None
    try:
        hello = await asyncio.wait_for(websocket.receive_json(), DONOR_SOCKET_AUTH_SECONDS)
        if isinstance(hello, dict) and hello.get("type") == "auth" and hello.get("token"):
            payload = jwt.decode(
                hello["token"], config.JWT_SECRET,
                algorithms=[config.JWT_ALGORITHM], audience=AUD_USER,
            )
            account = await Account.get(payload.get("sub") or "")
    except WebSocketDisconnect:
        return
    except Exception:
        account = None   # timeout, malformed frame, bad or expired token
    if account is None or not account.is_donor:
        await websocket.close(code=4401, reason="Sign in as a donor to receive live requests.")
        return

    room = donor_room(str(account.id))
    await feed.join_room(websocket, room, accept=False)
    try:
        await websocket.send_json({"event": "connected"})
        while True:
            await websocket.receive_text()
    except WebSocketDisconnect:
        pass
    except Exception:
        log.debug("Donor socket closed unexpectedly", exc_info=True)
    finally:
        await feed.leave(websocket, room)


@app.websocket("/ws/call")
async def call_socket(websocket: WebSocket, session_id: str, token: str | None = None):
    """Signalling relay for the Direct-Connect voice leg.

    This is what makes the call audible rather than notional. Both participants
    open this socket for their call session; one side rings, the other accepts,
    and the two browsers then exchange an SDP offer, an answer and a handful of
    ICE candidates through here until a peer connection is established. From
    that point the voice travels **directly between the two devices** — this
    process relays a few kilobytes of negotiation and no audio at all, which is
    why the feature costs nothing to run and why no server operator can listen.

    Three properties are deliberate:

    * **Same authorisation as the REST channel.** Only the family who opened the
      request and the donor who accepted it may join, so a leaked session id
      cannot be used to pick up someone else's call.
    * **The relay reads nothing.** Payloads are copied verbatim to the peer.
      The server does not need to understand SDP to forward it, and anything it
      parsed would be one more thing that could be logged.
    * **Masking survives.** Nothing here carries a phone number — the peers are
      identified by their role in this one emergency. The privacy promise in
      `app.masking` is not weakened by giving the call real audio.

    Messages: `ring`, `accept`, `reject`, `offer`, `answer`, `ice`, `hangup`.
    """
    if not db_module.ready:
        await websocket.close(code=4503, reason="Database unavailable.")
        return

    account = None
    if token:
        try:
            payload = jwt.decode(
                token, config.JWT_SECRET, algorithms=[config.JWT_ALGORITHM], audience=AUD_USER
            )
            account = await Account.get(payload.get("sub") or "")
        except Exception:
            account = None
    if account is None:
        await websocket.close(code=4401, reason="Sign in to join this call.")
        return

    try:
        session, _req, role = await calling.authorise_session(session_id, account)
    except HTTPException as exc:
        code = {403: 4403, 404: 4404, 409: 4409}.get(exc.status_code, 4400)
        await websocket.close(code=code, reason=str(exc.detail)[:120])
        return

    room = call_room(str(session.id))
    await feed.join_room(websocket, room)
    try:
        await websocket.send_json({
            "type": "joined",
            "session_id": str(session.id),
            "role": role,
            "ice_servers": config.ice_servers(),
            "peer_present": feed.watcher_count_room(room) > 1,
        })
        # Tell the side that was already waiting that someone else has arrived,
        # so a caller does not ring a room nobody is listening in.
        await feed.relay(room, websocket, {"type": "peer_joined", "role": role})

        while True:
            message = await websocket.receive_json()
            kind = message.get("type")
            if kind not in {"ring", "accept", "reject", "offer", "answer", "ice", "hangup"}:
                continue
            await feed.relay(room, websocket, {**message, "from_role": role})
    except WebSocketDisconnect:
        pass
    except Exception:
        log.debug("Call signalling socket closed unexpectedly", exc_info=True)
    finally:
        # A tab closed mid-call leaves the other side ringing forever otherwise.
        with suppress(Exception):
            await feed.relay(room, websocket, {"type": "peer_left", "from_role": role})
        await feed.leave(websocket, room)


@app.get("/api/zones", tags=["meta"], summary="Published city zones for the radar")
async def city_zones():
    """The only geography the radar draws. Donor positions are generalised to
    these before anything is broadcast."""
    return {"zones": zones.public_zones()}


@app.get("/api/config", tags=["meta"], summary="Rule constants + integration status")
async def public_config():
    """The thresholds the engine actually enforces.

    The frontend renders these rather than hard-coding its own copies, so a
    screen can never advertise a cooldown or escalation window that differs from
    the one in force.
    """
    return {**config.public_config(), "integrations": integrations.integration_status()}


if __name__ == "__main__":
    uvicorn.run("app.main:app", host="0.0.0.0", port=PORT, reload=False)
