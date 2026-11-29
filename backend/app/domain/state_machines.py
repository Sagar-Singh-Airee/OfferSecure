"""Guarded state transitions for consents and evidence-backed blacklist decisions."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import UTC, datetime

from app.core.errors import InvalidState
from app.models.entities import BlacklistState, ConsentState

_CONSENT_TRANSITIONS = {ConsentState.ACTIVE: {ConsentState.REVOKED, ConsentState.EXPIRED}}
_BLACKLIST_TRANSITIONS = {
    BlacklistState.REPORTED: {BlacklistState.UNDER_REVIEW},
    BlacklistState.UNDER_REVIEW: {BlacklistState.NOTICE_SENT, BlacklistState.DISMISSED},
    BlacklistState.NOTICE_SENT: {BlacklistState.CONFIRMED, BlacklistState.DISMISSED},
    BlacklistState.CONFIRMED: {BlacklistState.BLACKLISTED},
    BlacklistState.BLACKLISTED: {BlacklistState.APPEALED},
    BlacklistState.APPEALED: {BlacklistState.UPHELD, BlacklistState.REMOVED},
}


def transition_consent(current: ConsentState, target: ConsentState) -> ConsentState:
    """Apply an immutable, one-way consent transition."""
    if target not in _CONSENT_TRANSITIONS.get(current, set()):
        raise InvalidState(f"Cannot transition consent from {current} to {target}.")
    return target


@dataclass(frozen=True, slots=True)
class BlacklistGates:
    """The independently checkable conditions required before blacklisting."""

    evidence_verified: bool
    corroborated: bool
    moderator_is_independent: bool
    notice_window_elapsed: bool
    rationale: str


def transition_blacklist(
    current: BlacklistState, target: BlacklistState, gates: BlacklistGates | None = None
) -> BlacklistState:
    """Enforce a non-bypassable state graph and its blacklisting gates."""
    if target not in _BLACKLIST_TRANSITIONS.get(current, set()):
        raise InvalidState(f"Cannot transition blacklist from {current} to {target}.")
    if target == BlacklistState.BLACKLISTED:
        if not gates or not all((gates.evidence_verified, gates.corroborated, gates.moderator_is_independent, gates.notice_window_elapsed, bool(gates.rationale.strip()))):
            raise InvalidState("Verified evidence, corroboration, independent moderation, elapsed notice, and rationale are required.")
    return target


def consent_is_active(state: ConsentState, expires_at: datetime, now: datetime) -> bool:
    """Return true only when a consent has not been revoked or expired."""
    normalized_expiry = expires_at.replace(tzinfo=UTC) if expires_at.tzinfo is None else expires_at.astimezone(UTC)
    normalized_now = now.replace(tzinfo=UTC) if now.tzinfo is None else now.astimezone(UTC)
    return state == ConsentState.ACTIVE and normalized_expiry > normalized_now
