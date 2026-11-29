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

# Common free-mail domains treated as a corporate-offer red flag.
_FREE_EMAILS = frozenset(
    {
        "gmail.com",
        "yahoo.com",
        "outlook.com",
        "hotmail.com",
        "yahoo.in",
        "icloud.com",
        "protonmail.com",
        "rediffmail.com",
    }
)
# Demo registry only; production replaces this with live DNS verification.
_KNOWN_DOMAINS = frozenset({"acme.com", "globex.com", "megabank.com", "acme.test"})

# Scam-language patterns indicating upfront payment demands.
import re  # noqa: E402
_PAYMENT_PATTERNS = re.compile(
    r"\b(?:registration\s+fee|security\s+deposit|pay\s+to\s+confirm|processing\s+charge"
    r"|refundable\s+deposit|joining\s+fee|training\s+fee|equipment\s+fee)\b",
    re.IGNORECASE,
)


def _unsigned(value: int) -> int:
    return value if value >= 0 else value + 2**64


def _domain_signal(parsed: dict[str, object]) -> Signal:
    domain = parsed.get("email_domain")
    if not domain:
        return Signal("domain", 10, SignalLevel.RISK, "missing", "No corporate email domain was extracted from the offer.")
    if domain in _FREE_EMAILS:
        return Signal(
            "domain", 45, SignalLevel.HARD_RED_FLAG, str(domain),
            f"A free-mail domain ({domain}) was used for a corporate offer — a strong fraud indicator."
        )
    if domain not in _KNOWN_DOMAINS:
        return Signal(
            "domain", 15, SignalLevel.RISK, str(domain),
            f"The issuing domain ({domain}) is not registered in the verified company directory."
        )
    return Signal("domain", 10, SignalLevel.POSITIVE, str(domain), "Email domain matches a registered and verified company.")


def _duplicate_signal(offer: Offer, others: Sequence[Offer], threshold: int) -> Signal:
    exact = any(other.fingerprint == offer.fingerprint for other in others)
    near = any(hamming_distance(_unsigned(other.simhash), _unsigned(offer.simhash)) <= threshold for other in others)
    if exact:
        return Signal(
            "duplicate", 40, SignalLevel.RISK, "exact",
            "This document's exact text was already uploaded by another account — potential offer recycling."
        )
    if near:
        return Signal(
            "duplicate", 25, SignalLevel.RISK, "near",
            "A near-identical offer was found across accounts. Review differences carefully before accepting."
        )
    return Signal("duplicate", 0, SignalLevel.NEUTRAL, "none", "No matching or near-duplicate document found across the platform.")


def _payment_signal(text_or_parsed: dict[str, object]) -> Signal | None:
    """Detect upfront payment language that is a canonical scam indicator."""
    if text_or_parsed.get("payment_language"):
        return Signal(
            "payment_request", 70, SignalLevel.HARD_RED_FLAG, "matched",
            "This offer demands an upfront payment, deposit, or fee — the defining indicator of an employment scam."
        )
    return None


def verify_offer(session: Session, owner: User, offer_id: str, settings: Settings) -> Assessment:
    """Assess an owned offer and persist only explainable, bounded scoring output."""
    offer = owned_offer(session, offer_id, owner)
    parsed = json.loads(offer.parsed_json)
    bands = lsh_bands(_unsigned(offer.simhash))
    candidates = session.scalars(
        select(Offer)
        .outerjoin(OfferLshBand, OfferLshBand.offer_id == Offer.id)
        .where(Offer.owner_id != owner.id, or_(OfferLshBand.band.in_(bands), Offer.simhash_band.in_(bands)))
        .distinct()
    ).all()
    signals: list[Signal] = [
        _domain_signal(parsed),
        _duplicate_signal(offer, candidates, settings.simhash_distance_threshold),
    ]
    payment_sig = _payment_signal(parsed)
    if payment_sig:
        signals.append(payment_sig)
    if offer.issuer_signature:
        if offer.state == OfferState.REVOKED:
            signals.append(Signal(
                "issuer_signature", 70, SignalLevel.HARD_RED_FLAG, "revoked",
                "The issuing company has revoked this offer — it is no longer valid."
            ))
        elif issuer_signature_valid(session, offer):
            signals.append(Signal(
                "issuer_signature", 30, SignalLevel.POSITIVE, "valid",
                "The Ed25519 issuer signature is cryptographically valid and the signing key is active."
            ))
        else:
            signals.append(Signal(
                "issuer_signature", 70, SignalLevel.HARD_RED_FLAG, "invalid",
                "The issuer signature could not be verified against the company's current public key."
            ))
    assessment = assess(signals)
    offer.risk_score = assessment.risk_score
    offer.assessment_json = json.dumps({"reasons": list(assessment.reasons), "signals": [
        {"name": s.name, "level": s.level, "evidence": s.evidence} for s in signals
    ]})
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
