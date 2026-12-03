"""SMS transports against a fake HTTP layer: what we send, and how we read
the answer. No request leaves the machine."""
import json

import httpx
import pytest

from app import config, integrations


class _Recorder(list):
    """Captured requests; assign `.handler` to script the replies."""
    def handler(self, req):
        return httpx.Response(500)


@pytest.fixture
def http(monkeypatch):
    """Route every httpx.AsyncClient the integrations open to a fake server."""
    rec = _Recorder()
    real = httpx.AsyncClient

    def handle(req):
        rec.append(req)
        return rec.handler(req)

    def factory(*args, **kwargs):
        kwargs.pop("transport", None)
        return real(*args, transport=httpx.MockTransport(handle), **kwargs)

    monkeypatch.setattr(integrations.httpx, "AsyncClient", factory)
    return rec


@pytest.fixture
def android(monkeypatch):
    monkeypatch.setattr(config, "TWILIO_ACCOUNT_SID", None)
    monkeypatch.setattr(config, "SMS_GATEWAY_ANDROID_USER", "user")
    monkeypatch.setattr(config, "SMS_GATEWAY_ANDROID_PASSWORD", "pw")
    monkeypatch.setattr(config, "SMS_GATEWAY_ANDROID_URL", "https://gw.test/3rdparty/v1/messages")
    monkeypatch.setattr(config, "SMS_GATEWAY_ANDROID_SIM", 2)
    monkeypatch.setattr(config, "SMS_GATEWAY_ANDROID_DEVICE_ID", None)


# ── Android gateway ──────────────────────────────────────────────────
async def test_android_gateway_request_shape(http, android):
    http.handler = lambda req: httpx.Response(202, json={"id": "m1", "state": "Pending"})
    out = await integrations.send_sms("01711000001", "hello", ttl_seconds=300)

    req = http[0]
    body = json.loads(req.content)
    assert req.method == "POST"
    assert req.url.params["deviceActiveWithin"] == "1"
    assert req.headers["authorization"].startswith("Basic ")
    assert body == {
        "textMessage": {"text": "hello"},
        "phoneNumbers": ["+8801711000001"],
        "ttl": 300,
        "priority": 100,
        "simNumber": 2,
    }
    assert out["delivered"] and out["provider"] == "android-gateway" and out["id"] == "m1"


async def test_android_gateway_refusal_is_reported(http, android):
    http.handler = lambda req: httpx.Response(503, json={"message": "ensure device is online"})
    out = await integrations.send_sms("01711000001", "hello")
    assert not out["delivered"]
    assert "online" in out["error"]


@pytest.mark.parametrize("raw, state", [
    ("Pending", "queued"), ("Processed", "sending"), ("Sent", "sent"),
    ("Delivered", "delivered"), ("Failed", "failed"),
])
async def test_android_delivery_state_mapping(http, android, raw, state):
    err = "RESULT_RIL_MODEM_ERR" if raw == "Failed" else None
    http.handler = lambda req: httpx.Response(
        200, json={"id": "m1", "state": raw, "recipients": [{"state": raw, "error": err}]})
    out = await integrations.sms_delivery_state("android-gateway", "m1")
    assert out["state"] == state
    assert out["error"] == err
    assert str(http[0].url).endswith("/messages/m1")


async def test_delivery_state_unknown_when_lookup_fails(http, android):
    http.handler = lambda req: httpx.Response(500)
    out = await integrations.sms_delivery_state("android-gateway", "m1")
    assert out["state"] is None


async def test_untrackable_provider_is_not_queried(http):
    out = await integrations.sms_delivery_state("twilio", "SM1")
    assert out["state"] is None and not http


# ── SSL Wireless-style gateway ───────────────────────────────────────
async def test_sms_gateway_failed_inside_200(http, monkeypatch):
    monkeypatch.setattr(config, "TWILIO_ACCOUNT_SID", None)
    monkeypatch.setattr(config, "SMS_GATEWAY_ANDROID_USER", None)
    monkeypatch.setattr(config, "SMS_API_KEY", "k")
    monkeypatch.setattr(config, "SMS_API_URL", "https://ssl.test/send")
    http.handler = lambda req: httpx.Response(200, json={"status": "FAILED", "error_message": "Invalid sid"})
    out = await integrations.send_sms("01711000001", "hello")
    assert json.loads(http[0].content)["msisdn"] == "8801711000001"
    assert not out["delivered"] and out["error"] == "Invalid sid"


# ── Twilio ───────────────────────────────────────────────────────────
async def test_twilio_error_reason_is_kept(http, monkeypatch):
    monkeypatch.setattr(config, "TWILIO_ACCOUNT_SID", "AC1")
    monkeypatch.setattr(config, "TWILIO_AUTH_TOKEN", "t")
    monkeypatch.setattr(config, "TWILIO_FROM", "+15005550006")
    http.handler = lambda req: httpx.Response(
        400, json={"code": 21608, "message": "The number is unverified"})
    out = await integrations.send_sms("01711000001", "hello")
    assert not out["delivered"] and "unverified" in out["error"]


# ── SMS_ALLOWED_NUMBERS safety net ───────────────────────────────────
async def test_allowlist_blocks_other_numbers(http, android, monkeypatch):
    monkeypatch.setattr(config, "SMS_ALLOWED_NUMBERS", ["01799000777"])
    out = await integrations.send_sms("01711000001", "rare blood needed")
    assert out["blocked"] and not out["delivered"]
    assert not http   # nothing left the machine


async def test_allowlist_lets_listed_numbers_through(http, android, monkeypatch):
    monkeypatch.setattr(config, "SMS_ALLOWED_NUMBERS", ["+8801799000777"])  # either form
    http.handler = lambda req: httpx.Response(202, json={"id": "m1"})
    out = await integrations.send_sms("01799000777", "hello")
    assert out["delivered"] and len(http) == 1
