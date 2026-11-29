"""Offer verification orchestration built from independently explainable signals."""

from __future__ import annotations

import json
from collections.abc import Sequence

from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from app.core.config import Settings
from app.domain.fingerprint import hamming_distance, lsh_bands
from app.domain.risk_scoring import Assessment, Signal, SignalLevel, assess
from app.models.entities import Offer, OfferLshBand, OfferState, TrustLevel, User
from app.services.audit import append_audit
from app.services.documents import owned_offer
from app.services.issuer import issuer_signature_valid

_FREE_EMAILS = {"gmail.com", "yahoo.com", "outlook.com", "hotmail.com"}
_KNOWN_DOMAINS = {"acme.com", "globex.com", "megabank.com"}


def _unsigned(value: int) -> int:
    return value if value >= 0 else value + 2**64


def _domain_signal(parsed: dict[str, object]) -> Signal:
    domain = parsed.get("email_domain")
    if not domain:
        return Signal("domain", 10, SignalLevel.RISK, "missing", "No corporate email domain was extracted.")
    if domain in _FREE_EMAILS:
        return Signal("domain", 45, SignalLevel.HARD_RED_FLAG, str(domain), "A free-mail domain was used for a corporate offer.")
    if domain not in _KNOWN_DOMAINS:
        return Signal("domain", 15, SignalLevel.RISK, str(domain), "The issuing domain is not in the registered demo registry.")
    return Signal("domain", 10, SignalLevel.POSITIVE, str(domain), "The email domain matches a registered company.")


def _duplicate_signal(offer: Offer, others: Sequence[Offer], threshold: int) -> Signal:
    exact = any(other.fingerprint == offer.fingerprint for other in others)
    near = any(hamming_distance(_unsigned(other.simhash), _unsigned(offer.simhash)) <= threshold for other in others)
    if exact:
        return Signal("duplicate", 40, SignalLevel.RISK, "exact", "The same document text was uploaded by another account.")
    if near:
        return Signal("duplicate", 25, SignalLevel.RISK, "near", "A near-duplicate offer was found; review differences carefully.")
    return Signal("duplicate", 0, SignalLevel.NEUTRAL, "none", "No matching document was found.")


def verify_offer(session: Session, owner: User, offer_id: str, settings: Settings) -> Assessment:
    """Assess an owned offer and persist only explainable bounded scoring output."""
    offer = owned_offer(session, offer_id, owner)
    parsed = json.loads(offer.parsed_json)
    bands = lsh_bands(_unsigned(offer.simhash))
    candidates = session.scalars(
        select(Offer)
        .outerjoin(OfferLshBand, OfferLshBand.offer_id == Offer.id)
        .where(Offer.owner_id != owner.id, or_(OfferLshBand.band.in_(bands), Offer.simhash_band.in_(bands)))
        .distinct()
    ).all()
    signals = [_domain_signal(parsed), _duplicate_signal(offer, candidates, settings.simhash_distance_threshold)]
    if offer.issuer_signature:
        if offer.state == OfferState.REVOKED:
            signals.append(Signal("issuer_signature", 70, SignalLevel.HARD_RED_FLAG, "revoked", "The issuing company has revoked this offer."))
        elif issuer_signature_valid(session, offer):
            signals.append(Signal("issuer_signature", 30, SignalLevel.POSITIVE, "valid", "The issuer signature is valid and the signing key is active."))
        else:
            signals.append(Signal("issuer_signature", 70, SignalLevel.HARD_RED_FLAG, "invalid", "The issuer signature could not be verified."))
    if parsed.get("payment_language"):
        signals.append(Signal("payment_request", 70, SignalLevel.HARD_RED_FLAG, "matched", "The offer asks for a fee or deposit, a strong scam indicator."))
    assessment = assess(signals)
    offer.risk_score = assessment.risk_score
    offer.assessment_json = json.dumps({"reasons": assessment.reasons})
    offer.trust_level = TrustLevel(assessment.trust_level)
    # A candidate re-checking a revoked issuer record must never reactivate it.
    if offer.state != OfferState.REVOKED:
        offer.state = OfferState.FLAGGED if assessment.trust_level == "RED" else OfferState.VERIFIED
    append_audit(session, owner.id, "offer.verified", {"offer_id": offer.id, "risk_score": str(assessment.risk_score)})
    return assessment


def saved_assessment(offer: Offer) -> Assessment:
    """Return the persisted deterministic assessment without re-running or auditing it."""
    stored = json.loads(offer.assessment_json)
    return Assessment(
        risk_score=offer.risk_score or 0,
        trust_level=(offer.trust_level.value if offer.trust_level else "YELLOW"),
        reasons=tuple(str(reason) for reason in stored.get("reasons", [])),
    )
