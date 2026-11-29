"""Field-allowlisted, encrypted, revocable compensation sharing."""

from __future__ import annotations

import json
from datetime import UTC, datetime, timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import Settings
from app.core.errors import DomainError, NotFound
from app.core.security import decrypt, encrypt, random_token, token_hash
from app.domain.state_machines import consent_is_active, transition_consent
from app.models.entities import Consent, ConsentState, OfferState, User
from app.models.schemas import ShareRequest
from app.services.audit import append_audit
from app.services.documents import owned_offer


def _share_payload(parsed: dict[str, object], request: ShareRequest) -> dict[str, object]:
    permitted = {field.name: field.mode.value for field in request.fields}
    source_names = {"base": "base_minor", "bonus": "bonus_minor", "joining_bonus": "joining_bonus_minor"}
    return {
        name: parsed.get(source_names.get(name, name))
        for name in permitted
        if source_names.get(name, name) in parsed
    }


def create_share(session: Session, owner: User, request: ShareRequest, settings: Settings) -> tuple[Consent, str]:
    """Create an expiring capability with a strict value allowlist."""
    offer = owned_offer(session, request.offer_id, owner)
    if offer.state not in {OfferState.VERIFIED, OfferState.PARSED}:
        raise DomainError(409, "Offer cannot be shared", "Only parsed or verified offers can enter the passport.")
    now = datetime.now(UTC)
    if request.expires_at <= now or request.expires_at > now + timedelta(days=30):
        raise DomainError(422, "Invalid expiry", "Consent must expire within 30 days.")
    fields = {item.name: item.mode.value for item in request.fields}
    raw_values = _share_payload(json.loads(offer.parsed_json), request)
    token = random_token(32)
    consent = Consent(
        owner_id=owner.id,
        offer_id=offer.id,
        recipient=request.recipient,
        fields_json=json.dumps(fields),
        encrypted_values=encrypt(json.dumps(raw_values).encode(), settings.master_key_bytes(), owner.id.encode()),
        token_hash=token_hash(token),
        expires_at=request.expires_at,
        view_cap=request.view_cap,
    )
    session.add(consent)
    session.flush()
    append_audit(session, owner.id, "share.created", {"consent_id": consent.id, "offer_id": offer.id})
    return consent, token


def _present(value: object, mode: str) -> object:
    if mode == "HIDDEN":
        return "Hidden by candidate"
    if mode == "RANGE" and isinstance(value, int):
        span = max(1_000, value // 10)
        return {"minimum_minor": value - span, "maximum_minor": value + span}
    return value


def view_share(session: Session, token: str, settings: Settings) -> dict[str, object]:
    """Resolve an active capability, exposing exactly consented fields and nothing else."""
    consent = session.scalar(select(Consent).where(Consent.token_hash == token_hash(token)))
    if not consent:
        raise NotFound()
    now = datetime.now(UTC)
    if not consent_is_active(consent.state, consent.expires_at, now) or consent.view_count >= consent.view_cap:
        raise DomainError(410, "Share unavailable", "This share has expired, been revoked, or reached its view limit.")
    values = json.loads(decrypt(consent.encrypted_values, settings.master_key_bytes(), consent.owner_id.encode()))
    fields = json.loads(consent.fields_json)
    response = {name: _present(values.get(name), mode) for name, mode in fields.items() if name in values}
    consent.view_count += 1
    append_audit(session, None, "share.viewed", {"consent_id": consent.id})
    return response


def revoke_share(session: Session, owner: User, consent_id: str) -> None:
    """Immediately revoke a share owned by the current candidate."""
    consent = session.scalar(select(Consent).where(Consent.id == consent_id, Consent.owner_id == owner.id))
    if not consent:
        raise NotFound()
    consent.state = transition_consent(consent.state, ConsentState.REVOKED)
    consent.revoked_at = datetime.now(UTC)
    append_audit(session, owner.id, "share.revoked", {"consent_id": consent.id})
