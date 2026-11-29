"""Tamper-evident, PII-minimized audit chain service."""

from __future__ import annotations

import hashlib
import json

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models.entities import AuditEvent
from app.models.schemas import AuditVerification


def _canonical(event_type: str, actor_id: str | None, payload: dict[str, str]) -> str:
    return json.dumps({"actor_id": actor_id, "event_type": event_type, "payload": payload}, sort_keys=True, separators=(",", ":"))


def _event_hash(previous: str, canonical: str) -> str:
    return hashlib.sha256((previous + canonical).encode("utf-8")).hexdigest()


def append_audit(session: Session, actor_id: str | None, event_type: str, payload: dict[str, str]) -> AuditEvent:
    """Append a hashed audit event. Callers must supply identifiers/hashes, never PII."""
    previous = session.scalar(select(AuditEvent.row_hash).order_by(AuditEvent.id.desc()).limit(1)) or "0" * 64
    canonical = _canonical(event_type, actor_id, payload)
    entry = AuditEvent(actor_id=actor_id, event_type=event_type, payload_json=canonical, prev_hash=previous, row_hash=_event_hash(previous, canonical))
    session.add(entry)
    session.flush()
    return entry


def verify_audit_chain(session: Session) -> AuditVerification:
    """Recompute every link and identify the first tampered audit row exactly."""
    previous = "0" * 64
    events = session.scalars(select(AuditEvent).order_by(AuditEvent.id)).all()
    for event in events:
        if event.prev_hash != previous or event.row_hash != _event_hash(previous, event.payload_json):
            return AuditVerification(valid=False, first_broken_id=event.id, checked=event.id)
        previous = event.row_hash
    return AuditVerification(valid=True, checked=len(events))
