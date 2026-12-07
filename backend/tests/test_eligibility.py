"""The donor eligibility flag: cooldown and weight locks."""
from datetime import timedelta

from app import config
from app.eligibility import cooldown_days_for, recalculate, weight_is_plausible
from app.models import Account, ROLE_PATIENT, utcnow


def donor(**health) -> Account:
    a = Account(name="D", blood_type="O+", phone="01799000099")
    for k, v in health.items():
        setattr(a.health, k, v)
    return a


async def test_healthy_donor_is_eligible(db):
    elig = recalculate(donor(weight_kg=60))
    assert elig.eligible and elig.reasons == []


async def test_recent_whole_blood_donation_locks(db):
    a = donor(weight_kg=60, last_donation_date=utcnow() - timedelta(days=10),
              last_donation_type=config.WHOLE_BLOOD)
    elig = recalculate(a)
    assert not elig.eligible
    assert elig.cooldown_source == config.WHOLE_BLOOD
    assert "cooldown" in elig.reasons[0]


async def test_cooldown_expires(db):
    days = config.WHOLE_BLOOD_COOLDOWN_DAYS + 1
    a = donor(weight_kg=60, last_donation_date=utcnow() - timedelta(days=days),
              last_donation_type=config.WHOLE_BLOOD)
    assert recalculate(a).eligible


async def test_underweight_is_an_independent_lock(db):
    elig = recalculate(donor(weight_kg=config.MIN_DONOR_WEIGHT_KG - 5))
    assert not elig.eligible and elig.underweight


async def test_missing_weight_blocks(db):
    assert not recalculate(donor()).eligible


async def test_admin_waiver_clears_only_the_current_cooldown(db):
    last = utcnow() - timedelta(days=10)
    a = donor(weight_kg=60, last_donation_date=last, last_donation_type=config.WHOLE_BLOOD)
    a.eligibility.cooldown_waived_at = last + timedelta(days=1)
    assert recalculate(a).eligible


async def test_patients_are_never_eligible(db):
    a = Account(name="P", blood_type="O+", role=ROLE_PATIENT)
    assert not recalculate(a).eligible


def test_unknown_donation_type_gets_the_long_cooldown():
    assert cooldown_days_for("SOMETHING") == config.WHOLE_BLOOD_COOLDOWN_DAYS
    assert cooldown_days_for(None) == config.WHOLE_BLOOD_COOLDOWN_DAYS


def test_implausible_weights_are_rejected():
    assert not weight_is_plausible(5)
    assert not weight_is_plausible(700)
    assert weight_is_plausible(65)
