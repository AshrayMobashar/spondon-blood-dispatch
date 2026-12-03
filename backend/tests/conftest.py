"""Shared test setup.

The environment is pinned *before* anything under `app` is imported, because
`app.config` reads it at import time. Values set here win over backend/.env
(python-dotenv never overrides a variable that already exists), which matters:
a developer's .env may hold real SMS credentials, and no test may ever send a
real SMS.
"""
import os
import uuid

os.environ.update({
    # A throwaway database per test run; dropped after each test.
    "DB_NAME": f"spondon_pytest_{uuid.uuid4().hex[:8]}",
    "JWT_SECRET": "pytest-signing-key-that-is-long-enough-0123456789",
    # Codes come back in the response so tests can complete a login.
    "EXPOSE_OTP_IN_RESPONSE": "true",
    # Blank every SMS transport: tests must never reach a real gateway.
    "SMS_API_KEY": "", "SMS_API_URL": "",
    "TWILIO_ACCOUNT_SID": "", "TWILIO_AUTH_TOKEN": "", "TWILIO_FROM": "",
    "SMS_GATEWAY_ANDROID_USER": "", "SMS_GATEWAY_ANDROID_PASSWORD": "",
    # A developer's allowlist would block the numbers the provider tests use.
    "SMS_ALLOWED_NUMBERS": "",
})
os.environ.setdefault("MONGODB_URI", "mongodb://localhost:27017")

import httpx  # noqa: E402
import pytest  # noqa: E402

from app import db as db_module  # noqa: E402
from app.main import app  # noqa: E402


@pytest.fixture
async def db():
    """A live, empty database, initialised the way the app does it.

    Function-scoped on purpose: every test gets its own event loop under
    pytest-asyncio, and a Motor client is bound to the loop it was made on.
    """
    try:
        await db_module.init_db()
    except Exception as exc:  # pragma: no cover - environment problem, not a bug
        pytest.skip(f"MongoDB not reachable at {os.environ['MONGODB_URI']}: {exc}")
    yield db_module.client[db_module.DB_NAME]
    await db_module.client.drop_database(db_module.DB_NAME)
    db_module.client.close()
    db_module.ready = False


@pytest.fixture
async def client(db):
    """An HTTP client talking to the app in-process (no server, no lifespan,
    so no background sweepers)."""
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as c:
        yield c


async def login(client: httpx.AsyncClient, phone: str) -> dict:
    """Request a code and verify it; returns the verify response body."""
    r = await client.post("/api/auth/otp/request", json={"phone": phone, "purpose": "LOGIN"})
    assert r.status_code == 200, r.text
    code = r.json()["dev_code"]
    r = await client.post("/api/auth/otp/verify", json={"phone": phone, "code": code})
    assert r.status_code == 200, r.text
    return r.json()
