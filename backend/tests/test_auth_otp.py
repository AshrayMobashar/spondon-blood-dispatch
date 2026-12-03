"""The sign-in code flow end to end, in-process against a real (throwaway)
MongoDB: issuing, verifying, rate limits, provider failures, delivery tracking."""
import pytest

from app import config, integrations
from tests.conftest import login

PHONE = "01799000001"


async def request_code(client, phone=PHONE):
    return await client.post("/api/auth/otp/request", json={"phone": phone, "purpose": "LOGIN"})


# ── Basic flow ───────────────────────────────────────────────────────
async def test_new_number_verifies_and_is_sent_to_registration(client):
    body = await login(client, PHONE)
    assert body["verified"] is True
    assert body["registered"] is False
    assert body["registration_ticket"]


async def test_wrong_code_is_rejected_with_attempts_left(client):
    await request_code(client)
    r = await client.post("/api/auth/otp/verify", json={"phone": PHONE, "code": "000000"})
    assert r.status_code == 400
    assert "attempt" in r.json()["detail"]


# ── Item 1: issuance limits ──────────────────────────────────────────
async def test_resend_cooldown_keeps_the_first_code_valid(client):
    first = await request_code(client)
    assert first.json()["resend_after_seconds"] == config.OTP_RESEND_COOLDOWN_SECONDS

    again = await request_code(client)
    assert again.status_code == 429
    assert again.json()["detail"]["retry_after_seconds"] > 0
    assert int(again.headers["Retry-After"]) > 0

    # The refused resend must not have invalidated the code already sent.
    r = await client.post("/api/auth/otp/verify",
                          json={"phone": PHONE, "code": first.json()["dev_code"]})
    assert r.status_code == 200


async def test_hourly_cap_per_number(client, monkeypatch):
    monkeypatch.setattr(config, "OTP_RESEND_COOLDOWN_SECONDS", 0)
    monkeypatch.setattr(config, "OTP_MAX_PER_PHONE_HOUR", 2)
    assert (await request_code(client)).status_code == 200
    assert (await request_code(client)).status_code == 200
    r = await request_code(client)
    assert r.status_code == 429
    assert "this number" in r.json()["detail"]["message"]


async def test_per_ip_cap_applies_once_real_sms_is_on(client, monkeypatch):
    monkeypatch.setattr(config, "OTP_MAX_PER_IP_HOUR", 2)
    monkeypatch.setattr(config, "sms_transport_configured", lambda: True)

    async def fake_send(phone, message, **kw):
        return {"delivered": True, "simulated": False, "provider": "twilio"}
    monkeypatch.setattr(integrations, "send_sms", fake_send)

    assert (await request_code(client, "01799000011")).status_code == 200
    assert (await request_code(client, "01799000012")).status_code == 200
    r = await request_code(client, "01799000013")
    assert r.status_code == 429
    assert "network" in r.json()["detail"]["message"]


async def test_per_ip_cap_is_off_in_dev_mode(client, monkeypatch):
    monkeypatch.setattr(config, "OTP_MAX_PER_IP_HOUR", 1)
    for n in range(3):
        assert (await request_code(client, f"0179900002{n}")).status_code == 200


# ── Item 2: no silent leaks, no silent failures ──────────────────────
async def test_no_provider_and_no_dev_mode_answers_503(client, monkeypatch):
    monkeypatch.setattr(config, "EXPOSE_OTP_IN_RESPONSE", "false")
    r = await request_code(client)
    assert r.status_code == 503
    assert "EXPOSE_OTP_IN_RESPONSE" in r.json()["detail"]


async def test_real_provider_never_returns_the_code(client, monkeypatch):
    monkeypatch.setattr(config, "sms_transport_configured", lambda: True)

    async def fake_send(phone, message, **kw):
        return {"delivered": True, "simulated": False, "provider": "twilio"}
    monkeypatch.setattr(integrations, "send_sms", fake_send)

    r = await request_code(client)
    assert r.status_code == 200
    assert "dev_code" not in r.json()


async def test_provider_refusal_is_a_502_and_burns_the_code(client, monkeypatch):
    monkeypatch.setattr(config, "sms_transport_configured", lambda: True)

    async def failing_send(phone, message, **kw):
        return {"delivered": False, "simulated": False, "provider": "twilio", "error": "x"}
    monkeypatch.setattr(integrations, "send_sms", failing_send)

    r = await request_code(client)
    assert r.status_code == 502
    r = await client.post("/api/auth/otp/verify", json={"phone": PHONE, "code": "123456"})
    assert r.status_code == 400
    assert "No code was requested" in r.json()["detail"]


# ── Delivery tracking ────────────────────────────────────────────────
@pytest.fixture
def queued_gateway(monkeypatch):
    """A provider that queues (like the Android gateway); the test sets the
    outcome the status lookup will report."""
    outcome = {"state": "queued", "error": None}
    monkeypatch.setattr(config, "sms_transport_configured", lambda: True)

    async def fake_send(phone, message, **kw):
        return {"delivered": True, "simulated": False, "provider": "android-gateway", "id": "m1"}

    async def fake_state(provider, message_id):
        return dict(outcome)

    monkeypatch.setattr(integrations, "send_sms", fake_send)
    monkeypatch.setattr(integrations, "sms_delivery_state", fake_state)
    return outcome


async def test_delivery_ref_tracks_a_good_send(client, queued_gateway):
    r = await request_code(client)
    ref = r.json()["delivery_ref"]
    assert ref and "id" not in r.json()["delivery"]  # provider ids stay server-side

    queued_gateway["state"] = "delivered"
    s = (await client.get(f"/api/auth/otp/delivery/{ref}")).json()
    assert s == {"state": "delivered", "final": True, "resend_now": False}


async def test_failed_send_frees_the_resend_and_kills_the_code(client, queued_gateway):
    ref = (await request_code(client)).json()["delivery_ref"]
    assert (await request_code(client)).status_code == 429   # cooldown active

    queued_gateway["state"] = "failed"
    s = (await client.get(f"/api/auth/otp/delivery/{ref}")).json()
    assert s["state"] == "failed" and s["resend_now"] is True

    # Cooldown lifted: the user can resend immediately.
    assert (await request_code(client)).status_code == 200


async def test_unknown_delivery_ref_is_404(client):
    assert (await client.get("/api/auth/otp/delivery/not-a-ref")).status_code == 404


async def test_dev_mode_has_nothing_to_track(client):
    r = await request_code(client)
    assert r.json()["delivery_ref"] is None


# ── Emergency path cap ───────────────────────────────────────────────
async def test_emergency_requests_are_capped_per_client(client, monkeypatch):
    monkeypatch.setattr(config, "EMERGENCY_MAX_PER_IP_HOUR", 1)
    body = {"phone": "01799000031", "name": "T",
            "request": {"patient_name": "P", "hospital": "DMCH", "blood_type": "O+"}}
    assert (await client.post("/api/auth/emergency", json=body)).status_code == 201
    body["phone"] = "01799000032"
    r = await client.post("/api/auth/emergency", json=body)
    assert r.status_code == 429


async def test_allowlisted_server_refuses_codes_to_other_numbers(client, monkeypatch):
    monkeypatch.setattr(config, "sms_transport_configured", lambda: True)

    async def blocked_send(phone, message, **kw):
        return {"delivered": False, "simulated": True, "blocked": True, "provider": "android-gateway"}
    monkeypatch.setattr(integrations, "send_sms", blocked_send)

    r = await request_code(client)
    assert r.status_code == 403
    assert "SMS_ALLOWED_NUMBERS" in r.json()["detail"]
