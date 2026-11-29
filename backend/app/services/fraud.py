"""Evidence-hashed fraud reporting and non-bypassable restricted blacklist decisions."""

from __future__ import annotations

import hashlib
from datetime import UTC, datetime, timedelta

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.config import Settings
from app.core.errors import DomainError, NotFound
from app.core.security import decrypt, encrypt
from app.domain.state_machines import BlacklistGates, transition_blacklist
from app.models.entities import BlacklistState, FraudReport, Role, User
from app.models.schemas import ModeratorTransitionRequest, ReportRequest
from app.services.audit import append_audit


def _utc(value: datetime) -> datetime:
    """Normalize SQLite's development timestamps before security-relevant comparisons."""
    return value.replace(tzinfo=UTC) if value.tzinfo is None else value.astimezone(UTC)


def create_report(session: Session, reporter: User, request: ReportRequest, settings: Settings) -> FraudReport:
    """Store a report with an immutable evidence digest and pseudonymized identifier."""
    evidence_hash = hashlib.sha256(request.evidence.encode()).hexdigest()
    report = FraudReport(
        reporter_id=reporter.id,
        offer_id=request.offer_id,
        category=request.category,
        description="Restricted narrative (encrypted)",
        encrypted_description=encrypt(request.description.encode(), settings.master_key_bytes(), reporter.id.encode()),
        encrypted_evidence=encrypt(request.evidence.encode(), settings.master_key_bytes(), reporter.id.encode()),
        evidence_hash=evidence_hash,
        identifier_hash=hashlib.sha256(request.identifier.lower().encode()).hexdigest(),
    )
    session.add(report)
    session.flush()
    append_audit(session, reporter.id, "fraud.reported", {"report_id": report.id, "evidence_hash": evidence_hash})
    return report


def _assert_moderator(moderator: User, report: FraudReport) -> None:
    if moderator.role not in {Role.MODERATOR, Role.SYSTEM_ADMIN} or moderator.id == report.reporter_id:
        raise DomainError(403, "Forbidden", "An independent moderator is required.")


def _has_corroboration(session: Session, report: FraudReport) -> bool:
    reporters = session.scalar(
        select(func.count(func.distinct(FraudReport.reporter_id))).where(
            FraudReport.identifier_hash == report.identifier_hash
        )
    )
    return (reporters or 0) >= 2


def _notice_elapsed(report: FraudReport, settings: Settings) -> bool:
    if not report.notice_sent_at:
        return False
    return _utc(report.notice_sent_at) + timedelta(days=settings.blacklist_notice_days) <= datetime.now(UTC)


def transition_report(
    session: Session,
    moderator: User,
    report_id: str,
    request: ModeratorTransitionRequest,
    settings: Settings,
) -> FraudReport:
    """Transition a report while deriving every blacklisting gate from stored evidence."""
    report = session.get(FraudReport, report_id)
    if not report:
        raise NotFound()
    _assert_moderator(moderator, report)
    if request.target == BlacklistState.NOTICE_SENT and not report.evidence_verified and not request.evidence_verified:
        raise DomainError(409, "Evidence review required", "Verify the evidence hash before sending notice.")
    if request.evidence_verified:
        report.evidence_verified = bool(report.evidence_hash)
    gates = BlacklistGates(
        evidence_verified=report.evidence_verified,
        corroborated=_has_corroboration(session, report),
        moderator_is_independent=True,
        notice_window_elapsed=_notice_elapsed(report, settings),
        rationale=request.rationale,
    )
    report.status = transition_blacklist(report.status, request.target, gates)
    report.moderator_id = moderator.id
    report.moderator_rationale = request.rationale
    if request.target == BlacklistState.NOTICE_SENT:
        report.notice_sent_at = datetime.now(UTC)
    append_audit(session, moderator.id, "blacklist.transition", {"report_id": report.id, "target": request.target.value})
    return report


def moderator_queue(session: Session) -> list[FraudReport]:
    """Return report review work sorted by review state, without exposing it publicly."""
    states = [
        BlacklistState.REPORTED,
        BlacklistState.UNDER_REVIEW,
        BlacklistState.NOTICE_SENT,
        BlacklistState.CONFIRMED,
        BlacklistState.BLACKLISTED,
        BlacklistState.APPEALED,
    ]
    return list(session.scalars(select(FraudReport).where(FraudReport.status.in_(states)).order_by(FraudReport.created_at)))


def user_reports(session: Session, user: User) -> list[FraudReport]:
    """Return reports filed by the authenticated user without decrypting other users' data."""
    return list(
        session.scalars(
            select(FraudReport).where(FraudReport.reporter_id == user.id).order_by(FraudReport.created_at.desc())
        )
    )


def appeal_report(session: Session, actor: User, report_id: str, rationale: str) -> FraudReport:
    """Allow an authenticated party to appeal a BLACKLISTED decision for moderator review."""
    report = session.get(FraudReport, report_id)
    if not report:
        raise NotFound()
    report.status = transition_blacklist(report.status, BlacklistState.APPEALED)
    report.moderator_rationale = rationale
    append_audit(session, actor.id, "blacklist.appealed", {"report_id": report.id})
    return report


def moderator_report_detail(session: Session, moderator: User, report_id: str, settings: Settings) -> dict[str, str]:
    """Decrypt report material only for an independent authorized moderator review."""
    report = session.get(FraudReport, report_id)
    if not report:
        raise NotFound()
    _assert_moderator(moderator, report)
    if not report.encrypted_description or not report.encrypted_evidence:
        raise DomainError(409, "Legacy report", "This legacy report has no encrypted material to review.")
    associated_data = report.reporter_id.encode()
    append_audit(session, moderator.id, "fraud.reviewed", {"report_id": report.id, "evidence_hash": report.evidence_hash})
    return {
        "narrative": decrypt(report.encrypted_description, settings.master_key_bytes(), associated_data).decode(),
        "evidence": decrypt(report.encrypted_evidence, settings.master_key_bytes(), associated_data).decode(),
    }


def restricted_lookup(session: Session, identifier: str) -> list[FraudReport]:
    """Look up a sender only by a server-derived hash, never returning raw evidence."""
    identifier_hash = hashlib.sha256(identifier.lower().encode()).hexdigest()
    states = [BlacklistState.BLACKLISTED, BlacklistState.UPHELD]
    return list(session.scalars(select(FraudReport).where(FraudReport.identifier_hash == identifier_hash, FraudReport.status.in_(states))))
