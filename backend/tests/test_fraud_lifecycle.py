from datetime import UTC, datetime, timedelta
from hashlib import sha256

import pytest
from app.core.config import Settings
from app.core.database import Base
from app.core.errors import DomainError
from app.core.security import decrypt
from app.models import entities as _entities
from app.models.entities import BlacklistState, Role, User
from app.models.schemas import ModeratorTransitionRequest, ReportRequest
from app.services.fraud import (
    create_report,
    moderator_report_detail,
    restricted_lookup,
    transition_report,
)
from sqlalchemy import create_engine
from sqlalchemy.orm import Session

del _entities


def test_blacklisting_requires_two_reporters_review_notice_and_rationale() -> None:
    """A moderator cannot bypass any of the evidence-backed blacklist gates."""
    engine = create_engine("sqlite+pysqlite:///:memory:")
    Base.metadata.create_all(engine)
    with Session(engine) as session:
        reporter_one = User(email="one@example.test", password_hash=sha256(b"one").hexdigest(), role=Role.CANDIDATE)
        reporter_two = User(email="two@example.test", password_hash=sha256(b"two").hexdigest(), role=Role.CANDIDATE)
        moderator = User(email="mod@example.test", password_hash=sha256(b"mod").hexdigest(), role=Role.MODERATOR)
        session.add_all([reporter_one, reporter_two, moderator])
        session.flush()
        request = ReportRequest(category="payment scam", description="The recruiter requested a deposit before joining.", identifier="fraud@example.test", evidence="email screenshot")
        report = create_report(session, reporter_one, request, Settings())
        create_report(session, reporter_two, request, Settings())
        transition_report(session, moderator, report.id, ModeratorTransitionRequest(target=BlacklistState.UNDER_REVIEW, rationale="Opening review with independent evidence."), Settings())
        transition_report(session, moderator, report.id, ModeratorTransitionRequest(target=BlacklistState.NOTICE_SENT, rationale="Evidence hash was checked before notice.", evidence_verified=True), Settings())
        transition_report(session, moderator, report.id, ModeratorTransitionRequest(target=BlacklistState.CONFIRMED, rationale="Two independent reports corroborate the evidence."), Settings())
        with pytest.raises(DomainError):
            transition_report(session, moderator, report.id, ModeratorTransitionRequest(target=BlacklistState.BLACKLISTED, rationale="Cannot bypass the notice period."), Settings())
        report.notice_sent_at = datetime.now(UTC) - timedelta(days=8)
        completed = transition_report(session, moderator, report.id, ModeratorTransitionRequest(target=BlacklistState.BLACKLISTED, rationale="Evidence verified, reports corroborated, and notice elapsed."), Settings())
        assert completed.status == BlacklistState.BLACKLISTED
        assert report.description == "Restricted narrative (encrypted)"
        assert report.encrypted_description is not None
        assert decrypt(report.encrypted_description, Settings().master_key_bytes(), reporter_one.id.encode()) == request.description.encode()
        assert moderator_report_detail(session, moderator, report.id, Settings()) == {"narrative": request.description, "evidence": request.evidence}
        assert restricted_lookup(session, "fraud@example.test") == [report]
    engine.dispose()
