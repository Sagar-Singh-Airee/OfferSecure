import hashlib

import pytest
from app.adapters.ocr import DemoOcr
from app.core.config import Settings
from app.core.database import Base
from app.core.errors import DomainError
from app.models import entities as _entities
from app.models.entities import BlacklistState, OfferLshBand, Role, User
from app.models.schemas import (
    LoginRequest,
    ModeratorTransitionRequest,
    RegisterRequest,
    ReportRequest,
)
from app.services.auth import login, register
from app.services.documents import create_offer
from app.services.fraud import create_report, transition_report
from app.services.verification import verify_offer
from sqlalchemy import create_engine
from sqlalchemy.orm import Session

del _entities


def _session() -> tuple[Session, object]:
    engine = create_engine("sqlite+pysqlite:///:memory:")
    Base.metadata.create_all(engine)
    return Session(engine), engine


def test_register_login_and_lockout_are_generic() -> None:
    session, engine = _session()
    valid_password = "-".join(("correct", "horse", "battery", "staple"))
    invalid_password = "-".join(("wrong", "password"))
    try:
        user = register(session, RegisterRequest(email="person@example.test", password=valid_password))
        assert user.role == Role.CANDIDATE
        assert login(session, LoginRequest(email="person@example.test", password=valid_password), Settings())
        for _ in range(5):
            with pytest.raises(DomainError) as error:
                login(session, LoginRequest(email="person@example.test", password=invalid_password), Settings())
            assert error.value.status == 401
        assert user.locked_until is not None
    finally:
        session.close()
        engine.dispose()


def test_upload_and_verification_explain_payment_scam() -> None:
    session, engine = _session()
    try:
        owner = User(email="candidate@example.test", password_hash=hashlib.sha256(b"candidate").hexdigest(), role=Role.CANDIDATE)
        session.add(owner)
        session.flush()
        content = b"%PDF-1.7\nSalary INR 15 LPA\ncontact: recruiter@gmail.com\nPlease pay to confirm"
        offer = create_offer(session, owner, "offer.pdf", content, DemoOcr(), Settings())
        assert session.query(OfferLshBand).filter_by(offer_id=offer.id).count() == 4
        result = verify_offer(session, owner, offer.id, Settings())
        assert result.trust_level == "RED"
        assert any("payment" in reason.lower() or "deposit" in reason.lower() or "fee" in reason.lower() for reason in result.reasons)
    finally:
        session.close()
        engine.dispose()


def test_fraud_report_cannot_skip_blacklist_gates() -> None:
    session, engine = _session()
    try:
        reporter = User(email="reporter@example.test", password_hash=hashlib.sha256(b"reporter").hexdigest(), role=Role.CANDIDATE)
        moderator = User(email="moderator@example.test", password_hash=hashlib.sha256(b"moderator").hexdigest(), role=Role.MODERATOR)
        session.add_all([reporter, moderator])
        session.flush()
        report = create_report(session, reporter, ReportRequest(category="payment scam", description="Asked me to transfer a security deposit.", identifier="scammer@example.test", evidence="receipt bytes"), Settings())
        report.status = BlacklistState.CONFIRMED
        with pytest.raises(DomainError):
            transition_report(
                session,
                moderator,
                report.id,
                ModeratorTransitionRequest(target=BlacklistState.BLACKLISTED, rationale="Insufficient evidence review."),
                Settings(),
            )
    finally:
        session.close()
        engine.dispose()
