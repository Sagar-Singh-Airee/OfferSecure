"""Issuer keys and public-status verification using Ed25519 signatures."""

from __future__ import annotations

import json
from datetime import UTC, datetime

from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey, Ed25519PublicKey
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import Settings
from app.core.errors import DomainError, NotFound
from app.core.security import decrypt, encrypt, random_token
from app.models.entities import Company, Offer, OfferState, TrustLevel, User
from app.models.schemas import IssueOfferRequest
from app.services.audit import append_audit


def _canonical_offer(offer: Offer) -> bytes:
    data = {"company_id": offer.company_id, "offer_id": offer.id, "parsed": json.loads(offer.parsed_json), "public_id": offer.public_id}
    return json.dumps(data, sort_keys=True, separators=(",", ":")).encode()


def issuer_signature_valid(session: Session, offer: Offer) -> bool:
    """Verify a non-revoked issuer signature without exposing a private key."""
    if not offer.company_id or not offer.issuer_signature:
        return False
    company = session.get(Company, offer.company_id)
    if not company or company.key_revoked:
        return False
    try:
        Ed25519PublicKey.from_public_bytes(company.public_key).verify(offer.issuer_signature, _canonical_offer(offer))
    except Exception:
        return False
    return True


def register_company(session: Session, name: str, domain: str, settings: Settings) -> Company:
    """Create a demo company key pair encrypted at rest pending DNS ownership proof."""
    private_key = Ed25519PrivateKey.generate()
    private_bytes = private_key.private_bytes(serialization.Encoding.Raw, serialization.PrivateFormat.Raw, serialization.NoEncryption())
    public_bytes = private_key.public_key().public_bytes(serialization.Encoding.Raw, serialization.PublicFormat.Raw)
    company = Company(
        name=name,
        domain=domain.lower(),
        public_key=public_bytes,
        encrypted_private_key=encrypt(private_bytes, settings.master_key_bytes(), domain.lower().encode()),
        domain_verified=settings.env == "demo",  # UI/docs label this DNS simulation clearly.
    )
    session.add(company)
    session.flush()
    return company


def issue_offer(session: Session, hr: User, request: IssueOfferRequest, settings: Settings) -> Offer:
    """Create and sign an authoritative offer for a tenant-scoped HR account."""
    if not hr.company_id:
        raise DomainError(409, "Company required", "This HR account is not scoped to a company.")
    company = session.get(Company, hr.company_id)
    candidate = session.get(User, request.candidate_user_id)
    if not company or not candidate:
        raise NotFound()
    if company.key_revoked or not company.domain_verified:
        raise DomainError(409, "Issuer unavailable", "The company signer is not active and domain-verified.")
    parsed = {"base_minor": request.base_minor, "currency": request.currency, "title": request.title}
    offer = Offer(
        owner_id=candidate.id,
        company_id=company.id,
        public_id=random_token(16),
        filename="issuer-generated",
        encrypted_blob=b"",  # PDF rendering is a clearly marked demo adapter boundary.
        fingerprint="0" * 64,
        simhash=0,
        simhash_band="0:0000",
        state=OfferState.VERIFIED,
        trust_level=TrustLevel.GREEN,
        risk_score=0,
        parsed_json=json.dumps(parsed),
        issued_at=datetime.now(UTC),
    )
    session.add(offer)
    session.flush()
    private = Ed25519PrivateKey.from_private_bytes(decrypt(company.encrypted_private_key, settings.master_key_bytes(), company.domain.encode()))
    offer.issuer_signature = private.sign(_canonical_offer(offer))
    append_audit(session, hr.id, "offer.issued", {"offer_id": offer.id, "company_id": company.id})
    return offer


def public_verify(session: Session, public_id: str) -> dict[str, str]:
    """Verify signature and return a privacy-preserving public status projection."""
    offer = session.scalar(select(Offer).where(Offer.public_id == public_id))
    if not offer or not offer.company_id or not offer.issuer_signature:
        raise NotFound()
    company = session.get(Company, offer.company_id)
    if not company or company.key_revoked:
        return {"status": "REVOKED", "company": "Unavailable", "issue_date": "Unavailable", "identity": "Hidden"}
    if not issuer_signature_valid(session, offer):
        return {"status": "INVALID", "company": company.name, "issue_date": "Unavailable", "identity": "Hidden"}
    status = "REVOKED" if offer.state == OfferState.REVOKED else "ACTIVE"
    issued = offer.issued_at.date().isoformat() if offer.issued_at else "Unavailable"
    return {"status": status, "company": company.name, "issue_date": issued, "identity": "Candidate identity hidden"}


def revoke_issued_offer(session: Session, hr: User, offer_id: str) -> Offer:
    """Revoke only an offer belonging to the HR user's company tenant."""
    offer = session.scalar(select(Offer).where(Offer.id == offer_id, Offer.company_id == hr.company_id))
    if not offer:
        raise NotFound()
    offer.state = OfferState.REVOKED
    offer.revoked_at = datetime.now(UTC)
    append_audit(session, hr.id, "offer.revoked", {"offer_id": offer.id})
    return offer
