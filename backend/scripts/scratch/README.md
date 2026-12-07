# Scratch scripts

Ad-hoc debugging scripts from feature development (ride bounty, CBC triage, OTP).
They print results against a running server or the live database and assert
nothing, so they are **not tests**. They were moved here so pytest does not
collect them (several make network calls at import time).

Real tests live in `backend/tests/` (`pytest`), and the end-to-end check is
`backend/smoke_test.py`. Delete anything here once it is no longer useful.

Note: these still assume the old behaviour of `dev_code` being returned
automatically. Set `EXPOSE_OTP_IN_RESPONSE=true` in `backend/.env` to use them.
