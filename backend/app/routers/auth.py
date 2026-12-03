"""Common Workflow 1 — Registration, Authentication & Profile System.

Identity is a Bangladeshi mobile number proven by an SMS one-time code. There
are no passwords for end users.

The corner case this router exists to serve: someone opens the app mid-emergency
and starts typing hospital and blood details before they have an account. Those
details ride along on the OTP challenge (`pending_request`), and the moment the
code verifies, the request is created and dispatched in the same call — the
family never re-enters anything.

`POST /auth/emergency` takes that one step further and drops the code as well.
Waiting on an SMS is the wrong thing to be doing in an A&E corridor, and the
doctor's-slip gate — not the OTP — is what actually stands between a request and
the donor network. So the request is filed on the spot; only the *session* still
costs a code, and only for a number that already has an account.

Codes are random server-side, stored only as a salted hash, single-use,
expiring, and attempt-limited.
"""
import secrets
from datetime import timedelta

from fastapi import APIRouter, Depends, HTTPException, Request

from .. import config, integrations
from ..dispatch import run_dispatch
from ..eligibility import recalculate, summary, weight_is_plausible
from ..leaderboard import resolve_university
from ..ratelimit import Rule, client_ip, enforce, forget
from ..models import (
    Account, BloodRequest, GeoPoint, HealthProfile, OtpChallenge,
    ROLE_DONOR, ROLE_PATIENT, BANNED, utcnow,
)
from ..schemas import (
    AccountRegister, EmergencyRequestIn, OtpRequest, OtpVerify, ProfileUpdate,
)
from ..security import (
    generate_otp, hash_otp, otp_matches, issue_user_token, get_current_account,
    issue_registration_ticket, phone_from_registration_ticket,
)
from ..services import serialize

router = APIRouter(prefix="/auth", tags=["Registration & Authentication"])


def _account_public(account: Account) -> dict:
    return {
        "id": str(account.id),
        "name": account.name,
        "role": account.role,
        "blood_type": account.blood_type,
        "phone": account.phone,
        "phone_verified": account.phone_verified,
        "status": account.status,
        "address": account.address,
        "university": account.university,
        "vehicle_type": getattr(account, "vehicle_type", "none"),
        # A shadow-banned user must see exactly what an ordinary user sees.
        "eligible": account.eligibility.eligible,
        # Where the client should land after signing in — a patient must never
        # be dropped on the donor dashboard.
        "home": "/donor/eligibility" if account.role == ROLE_DONOR else "/patient/ocr",
    }


async def _invalidate_outstanding(phone: str) -> None:
    """Only the newest code for a number is ever live."""
    await OtpChallenge.find(
        OtpChallenge.phone == phone, OtpChallenge.consumed == False  # noqa: E712
    ).set({"consumed": True})


# ── OTP ──────────────────────────────────────────────────────────────
def _otp_issue_rules(phone: str, ip: str) -> list[Rule]:
    """Limits on *issuing* codes. The per-code attempt cap alone is not
    enough: each new code brings fresh attempts, so unlimited resends would
    mean unlimited guesses."""
    rules = [
        Rule(f"otp:cooldown:{phone}", 1, config.OTP_RESEND_COOLDOWN_SECONDS,
             "code requests for this number"),
        Rule(f"otp:phone:h:{phone}", config.OTP_MAX_PER_PHONE_HOUR, 3600,
             "codes sent to this number"),
        Rule(f"otp:phone:d:{phone}", config.OTP_MAX_PER_PHONE_DAY, 86400,
             "codes sent to this number today"),
    ]
    # The per-client cap guards SMS spend and guessing across many numbers.
    # When codes are handed back in the response there is no SMS and nothing to
    # guess, so it would only throttle local test runs from one machine.
    if not config.expose_otp():
        rules.append(Rule(f"otp:ip:{ip}", config.OTP_MAX_PER_IP_HOUR, 3600,
                          "code requests from your network"))
    return rules


@router.post("/otp/request", summary="Send a one-time code by SMS")
async def request_otp(body: OtpRequest, request: Request):
    phone = body.phone.strip()
    account = await Account.find_one(Account.phone == phone)
    if account is not None and account.status == BANNED:
        # Do not hand a banned account a fresh code.
        raise HTTPException(
            status_code=403,
            detail={"message": "This account has been banned.", "reason": account.status_reason},
        )

    # No SMS provider and dev codes off: a code would go nowhere, so say so
    # plainly instead of reporting success for an SMS that was never sent.
    if not config.otp_delivery_possible():
        raise HTTPException(
            status_code=503,
            detail="Verification codes cannot be delivered: no SMS provider is "
                   "configured on this server (TWILIO_*, SMS_GATEWAY_ANDROID_* or SMS_API_*). "
                   "For local development set "
                   "EXPOSE_OTP_IN_RESPONSE=true in backend/.env.",
        )

    # Before invalidating anything: a refused resend must leave the code the
    # user already holds working.
    await enforce(_otp_issue_rules(phone, client_ip(request)))

    await _invalidate_outstanding(phone)
    code = generate_otp()
    challenge = OtpChallenge(
        phone=phone,
        code_hash=hash_otp(code, phone),
        purpose=body.purpose.upper(),
        pending_request=body.pending_request.model_dump(mode="json") if body.pending_request else None,
        expires_at=utcnow() + timedelta(seconds=config.OTP_TTL_SECONDS),
    )
    await challenge.insert()

    delivery = await integrations.send_sms(
        phone, f"Your Spondon verification code is {code}. It expires in "
               f"{config.OTP_TTL_SECONDS // 60} minutes.",
        ttl_seconds=config.OTP_TTL_SECONDS,
    )
    if delivery.get("blocked"):
        # Development allowlist: this server is not texting this number, so
        # the code would never arrive. Say so instead of leaving them waiting.
        challenge.consumed = True
        await challenge.save()
        raise HTTPException(
            status_code=403,
            detail="This server only sends SMS to approved test numbers "
                   "(SMS_ALLOWED_NUMBERS). Use one of those to sign in.",
        )
    if not delivery.get("simulated") and not delivery.get("delivered"):
        # A real provider refused or errored. Reporting "code sent" would leave
        # the user waiting for an SMS that is never coming.
        challenge.consumed = True
        await challenge.save()
        raise HTTPException(
            status_code=502,
            detail="We couldn't send the SMS just now. Please try again in a "
                   "minute; if it keeps failing, the SMS service may be down.",
        )

    # A queueing provider's 202 means "accepted", not "sent". Keep a handle so
    # the client can find out what actually happened.
    trackable = integrations.sms_trackable(delivery.get("provider")) and bool(delivery.get("id"))
    if trackable:
        challenge.delivery_ref = secrets.token_urlsafe(16)
        challenge.sms_provider = delivery.get("provider")
        challenge.sms_message_id = delivery.get("id")
        challenge.sms_state = "queued"
        await challenge.save()

    out = {
        "phone": phone,
        "registered": account is not None,
        "expires_in_seconds": config.OTP_TTL_SECONDS,
        "resend_after_seconds": config.OTP_RESEND_COOLDOWN_SECONDS,
        "captured_request": bool(challenge.pending_request),
        # Provider internals (message ids, status codes) stay server-side.
        "delivery": {"provider": delivery.get("provider"),
                     "simulated": bool(delivery.get("simulated"))},
        "delivery_ref": challenge.delivery_ref,
    }
    # Explicit dev opt-in only (EXPOSE_OTP_IN_RESPONSE=true, no SMS provider);
    # the flag says plainly that it happened.
    if config.expose_otp():
        out["dev_code"] = code
        out["dev_note"] = "Development mode: code returned in the response instead of by SMS."
    return out


async def _consume(phone: str, code: str) -> OtpChallenge:
    """Validate a code and burn it. Raises 400/410/429 on failure."""
    challenge = await OtpChallenge.find(
        OtpChallenge.phone == phone, OtpChallenge.consumed == False  # noqa: E712
    ).sort(-OtpChallenge.created_at).first_or_none()

    if challenge is None:
        raise HTTPException(status_code=400, detail="No code was requested for this number.")

    expires = challenge.expires_at
    if expires.tzinfo is None:
        expires = expires.replace(tzinfo=utcnow().tzinfo)
    if expires < utcnow():
        challenge.consumed = True
        await challenge.save()
        raise HTTPException(status_code=410, detail="That code has expired — request a new one.")

    if challenge.attempts >= config.OTP_MAX_ATTEMPTS:
        challenge.consumed = True
        await challenge.save()
        raise HTTPException(status_code=429, detail="Too many attempts — request a new code.")

    if not otp_matches(code, phone, challenge.code_hash):
        challenge.attempts += 1
        await challenge.save()
        remaining = max(0, config.OTP_MAX_ATTEMPTS - challenge.attempts)
        raise HTTPException(
            status_code=400,
            detail=f"Incorrect code. {remaining} attempt(s) remaining.",
        )

    challenge.consumed = True
    await challenge.save()
    return challenge


async def _fire_pending(pending: dict | None, account: Account) -> dict | None:
    """Create and dispatch the request captured before verification."""
    p = pending
    if not p:
        return None

    location = None
    if p.get("hospital_lat") is not None and p.get("hospital_lng") is not None:
        location = GeoPoint(lat=p["hospital_lat"], lng=p["hospital_lng"],
                            road_segment=p.get("road_segment"))
    req = BloodRequest(
        patient_name=p["patient_name"],
        hospital=p["hospital"],
        blood_type=p["blood_type"],
        component=p.get("component", "WHOLE_BLOOD"),
        units=p.get("units", 1),
        severity=p.get("severity", "CRITICAL"),
        road_segment=p.get("road_segment"),
        hospital_location=location,
        requester_id=str(account.id),
        requester_name=account.name,
        # A shadow-banned requester's ping is muted at birth — the request still
        # reads OPEN on their own screen.
        broadcast=account.status != "SHADOW_BANNED",
    )
    await req.insert()

    # The slip gate still applies: a dispatch is only authorised once the
    # doctor's slip is confirmed, so this reports why it is waiting.
    result = await run_dispatch(req)
    return {
        "request": serialize(req),
        "dispatch": result,
        "note": (
            "Emergency ping fired automatically — you never re-entered the details."
            if result["broadcast"] and result["pinged"] else
            "Request created from your captured details. "
            + (result["blocked_reason"] or "No eligible donor was in range yet.")
        ),
    }


# Polled every few seconds by the code screen; the provider is asked at most
# this often per message.
_SMS_STATUS_MIN_INTERVAL = timedelta(seconds=2)


@router.get("/otp/delivery/{ref}", summary="Did the verification SMS actually go out?")
async def otp_delivery(ref: str):
    """What happened to the SMS behind a code request.

    `ref` is the random `delivery_ref` from `/otp/request`, so this reveals
    nothing to anyone who did not make that request. On `failed` the resend
    cooldown is lifted: the user should not wait 30 seconds to retry a send
    that never happened.
    """
    challenge = await OtpChallenge.find_one(OtpChallenge.delivery_ref == ref)
    if challenge is None:
        raise HTTPException(status_code=404, detail="Unknown delivery reference.")

    state = challenge.sms_state
    checked = challenge.sms_checked_at
    if checked is not None and checked.tzinfo is None:
        checked = checked.replace(tzinfo=utcnow().tzinfo)
    fresh = checked is not None and utcnow() - checked < _SMS_STATUS_MIN_INTERVAL

    if state not in integrations.TERMINAL_SMS_STATES and not fresh:
        result = await integrations.sms_delivery_state(
            challenge.sms_provider, challenge.sms_message_id)
        challenge.sms_checked_at = utcnow()
        if result["state"]:
            state = result["state"]
            challenge.sms_state = state
        if state == "failed" and not challenge.consumed:
            # The code never reached anyone; retire it and free the resend.
            challenge.consumed = True
            await forget(f"otp:cooldown:{challenge.phone}")
        await challenge.save()

    return {
        "state": state,
        "final": state in integrations.TERMINAL_SMS_STATES,
        "resend_now": state == "failed",
    }


@router.post("/otp/verify", summary="Verify a code → session token")
async def verify_otp(body: OtpVerify):
    """Log an existing user in. Unknown numbers are told to register."""
    phone = body.phone.strip()
    challenge = await _consume(phone, body.code)

    account = await Account.find_one(Account.phone == phone)
    if account is None:
        # Verified, but there is no account yet. A short-lived ticket carries
        # that proof to /auth/register, so the user is not asked for a second
        # code (and no second SMS is sent) just to finish signing up.
        return {
            "verified": True,
            "registered": False,
            "phone": phone,
            "registration_ticket": issue_registration_ticket(phone),
            "pending_request": challenge.pending_request,
            "message": "Number verified — complete registration to continue.",
        }

    account.phone_verified = True
    account.last_login_at = utcnow()
    # "Recalculated automatically … again on every login."
    recalculate(account)
    await account.save()

    return {
        "verified": True,
        "registered": True,
        "access_token": issue_user_token(account),
        "token_type": "bearer",
        "account": _account_public(account),
        "eligibility": summary(account) if account.is_donor else None,
        "auto_request": await _fire_pending(challenge.pending_request, account),
    }


# ── Emergency: no verification code ──────────────────────────────────
# A double tap on "File the request" must not open two city-wide ripples for
# the same patient, and an unauthenticated endpoint cannot lean on a session to
# tell the difference. Same number, same hospital, same blood type, inside this
# window — treat it as the same emergency.
EMERGENCY_DEDUPE_WINDOW = timedelta(minutes=10)


async def _recent_duplicate(account: Account, pending: dict) -> BloodRequest | None:
    """An identical request this requester filed moments ago, if there is one."""
    return await BloodRequest.find(
        BloodRequest.requester_id == str(account.id),
        BloodRequest.hospital == pending["hospital"],
        BloodRequest.blood_type == pending["blood_type"],
        BloodRequest.status == "OPEN",
        BloodRequest.created_at > utcnow() - EMERGENCY_DEDUPE_WINDOW,
    ).sort(-BloodRequest.created_at).first_or_none()


@router.post("/emergency", status_code=201,
             summary="File an emergency request without a verification code")
async def emergency_request(body: EmergencyRequestIn, request: Request):
    """The emergency path: blood details, hospital, a phone number — no OTP.

    Waiting on an SMS is the wrong thing to be doing in an A&E corridor, so
    nothing here is gated on a code. Two properties keep that from becoming a
    free-for-all:

      * The doctor's-slip gate still stands. `dispatch.dispatch_block_reason`
        refuses to broadcast a request whose slip is unconfirmed, so skipping
        the code buys a filed, queued request — never an unverified ping to
        every matching donor in the city.
      * A number that already has an account is never handed a session here.
        Signing in stays OTP-only; otherwise typing a stranger's number would
        *be* the login. Their emergency is still filed against their own
        account — only the session waits for a code.
    """
    phone = body.phone.strip()
    account = await Account.find_one(Account.phone == phone)
    if account is not None and account.status == BANNED:
        raise HTTPException(
            status_code=403,
            detail={"message": "This account has been banned.", "reason": account.status_reason},
        )

    # Unauthenticated and it creates accounts and requests, so it is capped per
    # client. Generous enough for a family filing for two patients at once.
    await enforce([Rule(f"emergency:ip:{client_ip(request)}",
                        config.EMERGENCY_MAX_PER_IP_HOUR, 3600,
                        "emergency requests from your network")])

    pending = body.request.model_dump(mode="json")
    first_time = account is None

    if first_time:
        # Enough of an account to own a request and be called back on, and
        # nothing more. `phone_verified` stays False: no code was proven, and
        # the record should not pretend otherwise. A later OTP login on this
        # number lands on this same account and flips the flag honestly.
        account = Account(
            name=(body.name or "").strip() or "Emergency requester",
            role=ROLE_PATIENT,
            blood_type=pending["blood_type"].strip().upper(),
            phone=phone,
            phone_verified=False,
            last_login_at=utcnow(),
        )
        recalculate(account)
        await account.insert()
        fired = await _fire_pending(pending, account)
    else:
        existing = await _recent_duplicate(account, pending)
        if existing is not None:
            fired = {
                "request": serialize(existing),
                "dispatch": None,
                "note": "You already filed this request minutes ago — "
                        "it is still open, so we did not open a second one.",
            }
        else:
            fired = await _fire_pending(pending, account)

    out = {
        "verified": False,
        "registered": not first_time,
        "auto_request": fired,
    }

    if first_time:
        out["access_token"] = issue_user_token(account)
        out["token_type"] = "bearer"
        out["account"] = _account_public(account)
        out["note"] = (
            "Request filed. Upload the doctor's slip to release the ping to donors."
        )
    else:
        # Deliberately thin: this response goes to whoever typed the number, who
        # has proven nothing. No name, no account, no token — a phone number
        # must not be a way to read back who it belongs to.
        if fired:
            fired["request"].pop("requester_name", None)
        out["note"] = (
            "Request filed. This number already has a Spondon account — sign in "
            "with a code to upload the doctor's slip and track your donor."
        )
    return out


# ── Registration ─────────────────────────────────────────────────────
@router.post("/register", status_code=201, summary="Create an account (phone already verified)")
async def register(body: AccountRegister):
    phone = body.phone.strip()
    role = body.role.lower()
    if role not in (ROLE_DONOR, ROLE_PATIENT):
        raise HTTPException(status_code=400, detail="role must be 'donor' or 'patient'")

    if await Account.find_one(Account.phone == phone) is not None:
        raise HTTPException(
            status_code=409, detail="An account already exists for this number — sign in instead."
        )

    # Proof of ownership: a ticket from a just-completed verification, or an
    # unused OTP. Never neither.
    pending = body.pending_request.model_dump(mode="json") if body.pending_request else None
    if body.ticket:
        if phone_from_registration_ticket(body.ticket) != phone:
            raise HTTPException(
                status_code=400, detail="That registration ticket is invalid or has expired."
            )
    elif body.code:
        challenge = await _consume(phone, body.code)
        pending = pending or challenge.pending_request
    else:
        raise HTTPException(
            status_code=400, detail="Provide either the OTP code or a registration ticket."
        )

    health = HealthProfile()
    if role == ROLE_DONOR and body.health:
        # An implausible weight is rejected outright rather than stored; at
        # sign-up there is no previous value to fall back to, so we ask again.
        if body.health.weight_kg is not None:
            if not weight_is_plausible(body.health.weight_kg):
                raise HTTPException(
                    status_code=400,
                    detail=(
                        f"{body.health.weight_kg:g} kg is not a plausible weight. "
                        f"Please enter a value between {config.PLAUSIBLE_WEIGHT_MIN_KG:g} and "
                        f"{config.PLAUSIBLE_WEIGHT_MAX_KG:g} kg."
                    ),
                )
            health.weight_kg = body.health.weight_kg
            health.weight_updated_at = utcnow()
        health.last_donation_date = body.health.last_donation_date
        health.last_donation_type = (
            body.health.last_donation_type.upper() if body.health.last_donation_type else None
        )

    account = Account(
        name=body.name.strip(),
        role=role,
        blood_type=body.blood_type.strip().upper(),
        phone=phone,
        phone_verified=True,
        fcm_token=body.fcm_token,
        health=health,
        # Only a donor can score for a campus, so a patient who sends one is
        # simply not enrolled rather than being refused the account.
        university=await resolve_university(body.university) if role == ROLE_DONOR else None,
        last_login_at=utcnow(),
    )
    recalculate(account)
    await account.insert()

    return {
        "access_token": issue_user_token(account),
        "token_type": "bearer",
        "account": _account_public(account),
        "eligibility": summary(account) if account.is_donor else None,
        "auto_request": await _fire_pending(pending, account),
    }


# ── Session ──────────────────────────────────────────────────────────
@router.get("/me", summary="The signed-in account")
async def me(account: Account = Depends(get_current_account)):
    return {
        "account": _account_public(account),
        "eligibility": summary(account) if account.is_donor else None,
    }

@router.patch("/me", summary="Update the signed-in account profile")
async def update_me(body: ProfileUpdate, account: Account = Depends(get_current_account)):
    if body.name is not None:
        account.name = body.name.strip()
    if body.address is not None:
        account.address = body.address.strip()
    if body.university is not None:
        account.university = await resolve_university(body.university)
    await account.save()
    return {
        "account": _account_public(account),
        "eligibility": summary(account) if account.is_donor else None,
    }
