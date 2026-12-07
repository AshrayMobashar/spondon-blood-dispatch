"""Pure-logic checks: no database, no network."""
import pytest

from app import config, integrations, ratelimit
from app.masking import mask_phone


# ── JWT secret validation (item 3) ───────────────────────────────────
@pytest.mark.parametrize("secret, problem", [
    ("", "not set"),
    ("spondon-dev-secret-change-me-in-production-please", "placeholder"),
    ("change-me-to-a-long-random-secret-at-least-32-bytes", "placeholder"),
    ("CHANGE-ME-anything-goes-here-really-long-value", "placeholder"),
    ("too-short", "shorter than 32"),
])
def test_weak_jwt_secrets_are_rejected(secret, problem):
    assert problem in config._jwt_secret_problem(secret)


def test_strong_jwt_secret_is_accepted():
    assert config._jwt_secret_problem("x" * 48) is None


# ── Code-in-response gating (item 2) ─────────────────────────────────
@pytest.mark.parametrize("flag, sms, expose, deliverable", [
    ("false", False, False, False),   # default with no provider: 503, not a leak
    ("true", False, True, True),      # explicit local dev
    ("true", True, False, True),      # a real provider always wins
    ("auto", False, False, False),    # the old setting no longer leaks codes
    ("false", True, False, True),     # production
])
def test_expose_otp_matrix(monkeypatch, flag, sms, expose, deliverable):
    monkeypatch.setattr(config, "EXPOSE_OTP_IN_RESPONSE", flag)
    monkeypatch.setattr(config, "sms_transport_configured", lambda: sms)
    assert config.expose_otp() is expose
    assert config.otp_delivery_possible() is deliverable


def test_any_single_sms_transport_counts(monkeypatch):
    for name in ("TWILIO_ACCOUNT_SID", "TWILIO_AUTH_TOKEN", "TWILIO_FROM",
                 "SMS_GATEWAY_ANDROID_USER", "SMS_GATEWAY_ANDROID_PASSWORD",
                 "SMS_API_KEY", "SMS_API_URL"):
        monkeypatch.setattr(config, name, None)
    assert not config.sms_transport_configured()
    monkeypatch.setattr(config, "SMS_GATEWAY_ANDROID_USER", "u")
    monkeypatch.setattr(config, "SMS_GATEWAY_ANDROID_PASSWORD", "p")
    assert config.sms_transport_configured()


# ── Small helpers ────────────────────────────────────────────────────
@pytest.mark.parametrize("raw, e164", [
    ("01711000001", "+8801711000001"),
    ("+8801711000001", "+8801711000001"),
    ("1711000001", "+8801711000001"),
    (" 0171 1000001 ", "+8801711000001"),
])
def test_e164(raw, e164):
    assert integrations._e164(raw) == e164


@pytest.mark.parametrize("seconds, text", [
    (1, "1 second"), (28, "28 seconds"), (89, "89 seconds"),
    (90, "2 minutes"), (3600, "60 minutes"), (86400, "24 hours"),
])
def test_rate_limit_wait_wording(seconds, text):
    assert ratelimit._human(seconds) == text


def test_mask_phone_keeps_only_last_two_digits():
    assert mask_phone("01711000047") == "•••••••••47"
    assert mask_phone(None) is None
