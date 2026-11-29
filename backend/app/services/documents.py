"""Secure offer ingestion and deterministic demo parsing."""

from __future__ import annotations

import json
import os
import re

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.adapters.document_guard import validate_upload
from app.adapters.ocr import OcrPort
from app.core.config import Settings
from app.core.errors import NotFound
from app.core.security import encrypt
from app.domain.comp_normalizer import parse_amount
from app.domain.fingerprint import lsh_bands, sha256_fingerprint, simhash64
from app.models.entities import Offer, OfferLshBand, OfferState, User
from app.services.audit import append_audit

# Allowlist of safe file extensions; anything else gets stripped.
_ALLOWED_EXTENSIONS: frozenset[str] = frozenset({".pdf", ".png", ".jpg", ".jpeg", ".tiff", ".webp"})


def _safe_extension(filename: str) -> str:
    """Return only an allowlisted file extension; falls back to empty string.

    Strips directory components, URL queries, and null bytes to prevent
    path-traversal, null-byte injection, and content-sniffing attacks.
    """
    clean = os.path.basename(filename.replace("\\", "/")).split("?")[0].replace("\x00", "")
    ext = os.path.splitext(clean)[1].lower()
    return ext if ext in _ALLOWED_EXTENSIONS else ""


def _parsed_fields(text: str) -> dict[str, object]:
    salary_match = re.search(r"(?:salary|ctc|base)[^\n]{0,40}", text, re.IGNORECASE)
    salary = parse_amount(salary_match.group(0)) if salary_match else parse_amount("")
    email_match = re.search(r"[A-Za-z0-9._%+-]+@([A-Za-z0-9.-]+\.[A-Za-z]{2,})", text)
    return {
        "base_minor": salary.minor_units,
        "currency": salary.currency,
        "confidence": salary.confidence,
        "unparseable_reason": salary.reason,
        "email_domain": email_match.group(1).lower() if email_match else None,
        "payment_language": bool(re.search(r"registration fee|security deposit|pay to confirm", text, re.IGNORECASE)),
    }


def create_offer(session: Session, owner: User, filename: str, content: bytes, ocr: OcrPort, settings: Settings) -> Offer:
    """Validate, encrypt, fingerprint, and parse a submitted offer without trusting its name."""
    document = validate_upload(content, settings.upload_max_bytes)
    text = ocr.extract_text(document.content, document.media_type)
    fingerprint = sha256_fingerprint(text)
    simhash = simhash64(text)
    offer = Offer(
        owner_id=owner.id,
        # Retain only a sanitised extension, never the original filename which may
        # contain PII, path traversal sequences, or attacker-controlled metadata.
        filename=_safe_extension(filename),
        encrypted_blob=encrypt(document.content, settings.master_key_bytes(), owner.id.encode()),
        fingerprint=fingerprint,
        simhash=simhash if simhash < 2**63 else simhash - 2**64,
        simhash_band=lsh_bands(simhash)[0],
        state=OfferState.PARSED,
        parsed_json=json.dumps(_parsed_fields(text)),
    )
    session.add(offer)
    session.flush()
    session.add_all(OfferLshBand(offer_id=offer.id, band=band) for band in lsh_bands(simhash))
    append_audit(session, owner.id, "offer.uploaded", {"offer_id": offer.id, "fingerprint": fingerprint})
    return offer


def owned_offer(session: Session, offer_id: str, owner: User) -> Offer:
    """Load an offer only within its owner scope, preventing IDOR disclosure."""
    offer = session.scalar(select(Offer).where(Offer.id == offer_id, Offer.owner_id == owner.id))
    if not offer:
        raise NotFound()
    return offer
