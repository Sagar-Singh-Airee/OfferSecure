"""Issuer keys and public-status verification using Ed25519 signatures."""

from __future__ import annotations

import json
from datetime import UTC, datetime

from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey, Ed25519PublicKey
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.adapters.dns_verify import verify_domain_txt
from app.core.config import Settings
from app.core.errors import Conflict, DomainError, NotFound
from app.core.security import decrypt, encrypt, random_token
from app.models.entities import Company, Offer, OfferState, Role, TrustLevel, User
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
    """Create a company key pair encrypted at rest pending DNS ownership proof."""
    normalized_domain = domain.strip().lower()
    if session.scalar(select(Company).where((Company.domain == normalized_domain) | (Company.name == name.strip()))):
        raise Conflict("A company with that name or domain already exists.")
    private_key = Ed25519PrivateKey.generate()
    private_bytes = private_key.private_bytes(serialization.Encoding.Raw, serialization.PrivateFormat.Raw, serialization.NoEncryption())
    public_bytes = private_key.public_key().public_bytes(serialization.Encoding.Raw, serialization.PublicFormat.Raw)
    company = Company(
        name=name.strip(),
        domain=normalized_domain,
        public_key=public_bytes,
        encrypted_private_key=encrypt(private_bytes, settings.master_key_bytes(), normalized_domain.encode()),
        domain_verified=settings.env == "demo",  # UI/docs label this DNS simulation clearly.
        dns_verification_token=random_token(16),
    )
    session.add(company)
    session.flush()
    return company


def onboard_company(session: Session, hr: User, name: str, domain: str, settings: Settings) -> Company:
    """Onboard a company for an HR admin and issue a DNS TXT verification token."""
    if hr.company_id:
        raise Conflict("This HR account is already linked to a company.")
    normalized_domain = domain.strip().lower()
    if session.scalar(select(Company).where((Company.domain == normalized_domain) | (Company.name == name.strip()))):
        raise Conflict("A company with that name or domain already exists.")
    private_key = Ed25519PrivateKey.generate()
    private_bytes = private_key.private_bytes(serialization.Encoding.Raw, serialization.PrivateFormat.Raw, serialization.NoEncryption())
    public_bytes = private_key.public_key().public_bytes(serialization.Encoding.Raw, serialization.PublicFormat.Raw)
    company = Company(
        name=name.strip(),
        domain=normalized_domain,
        public_key=public_bytes,
        encrypted_private_key=encrypt(private_bytes, settings.master_key_bytes(), normalized_domain.encode()),
        domain_verified=False,
        dns_verification_token=random_token(16),
    )
    session.add(company)
    session.flush()
    hr.company_id = company.id
    append_audit(session, hr.id, "company.onboarded", {"company_id": company.id, "domain": company.domain})
    return company


def get_company_profile(session: Session, hr: User) -> dict[str, object] | None:
    """Return the HR user's tenant-scoped company profile and DNS TXT instructions."""
    if not hr.company_id:
        return None
    company = session.get(Company, hr.company_id)
    if not company:
        return None
    if not company.dns_verification_token:
        company.dns_verification_token = random_token(16)
    return {
        "id": company.id,
        "name": company.name,
        "domain": company.domain,
        "domain_verified": company.domain_verified,
        "key_revoked": company.key_revoked,
        "dns_txt_host": f"_offersecure.{company.domain}",
        "dns_txt_record": f"offersecure-verify={company.dns_verification_token}",
        "created_at": company.created_at,
    }


def verify_company_domain(
    session: Session,
    hr: User,
    simulate_demo: bool,
    settings: Settings,
) -> dict[str, object]:
    """Verify company domain ownership via DNS TXT, or explicit demo simulation in demo env."""
    if not hr.company_id:
        raise DomainError(409, "Company required", "Onboard a company before verifying its domain.")
    company = session.get(Company, hr.company_id)
    if not company:
        raise NotFound()
    if not company.dns_verification_token:
        company.dns_verification_token = random_token(16)
    if simulate_demo:
        if settings.env.lower() != "demo":
            raise DomainError(403, "Demo simulation disabled", "Live DNS TXT verification is required outside demo mode.")
        company.domain_verified = True
        append_audit(session, hr.id, "company.domain_verified", {"company_id": company.id, "mode": "simulated_demo"})
        return {
            "verified": True,
            "mode": "simulated_demo",
            "note": "Demo mode: DNS TXT verification was simulated. Production requires a live TXT record.",
            "dns_txt_host": f"_offersecure.{company.domain}",
            "dns_txt_record": f"offersecure-verify={company.dns_verification_token}",
        }
    matched = verify_domain_txt(company.domain, company.dns_verification_token)
    if not matched:
        raise DomainError(
            409,
            "DNS TXT record not found",
            f"Publish TXT record 'offersecure-verify={company.dns_verification_token}' at _offersecure.{company.domain} and retry.",
        )
    company.domain_verified = True
    append_audit(session, hr.id, "company.domain_verified", {"company_id": company.id, "mode": "live_dns"})
    return {
        "verified": True,
        "mode": "live_dns",
        "note": "Verified via live DNS TXT lookup.",
        "dns_txt_host": f"_offersecure.{company.domain}",
        "dns_txt_record": f"offersecure-verify={company.dns_verification_token}",
    }


def revoke_company_key(session: Session, actor: User, company_id: str | None = None) -> Company:
    """Revoke a company's Ed25519 signing key; scoped to tenant HR or SYSTEM_ADMIN."""
    target_id = company_id if actor.role == Role.SYSTEM_ADMIN and company_id else actor.company_id
    if not target_id:
        raise DomainError(409, "Company required", "No company is associated with this request.")
    if actor.role != Role.SYSTEM_ADMIN and target_id != actor.company_id:
        raise DomainError(403, "Forbidden", "You can only revoke your own company's signing key.")
    company = session.get(Company, target_id)
    if not company:
        raise NotFound()
    company.key_revoked = True
    append_audit(session, actor.id, "company.key_revoked", {"company_id": company.id})
    return company


def get_issued_offer_for_artifact(session: Session, user: User, offer_id: str) -> tuple[Offer, Company]:
    """Load an issued offer for PDF/QR export only if owned by the candidate or issuing company."""
    offer = session.get(Offer, offer_id)
    if not offer or not offer.company_id or not offer.public_id:
        raise NotFound()
    is_owner = offer.owner_id == user.id
    is_tenant_hr = user.role == Role.HR_ADMIN and user.company_id == offer.company_id
    if not (is_owner or is_tenant_hr):
        raise NotFound()
    company = session.get(Company, offer.company_id)
    if not company:
        raise NotFound()
    return offer, company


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
