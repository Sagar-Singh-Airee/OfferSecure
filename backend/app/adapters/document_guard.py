"""Safe, deterministic upload validation before any parser is invoked."""

from __future__ import annotations

from dataclasses import dataclass

from app.core.errors import DomainError

PDF_MAGIC = b"%PDF-"
PNG_MAGIC = b"\x89PNG\r\n\x1a\n"
JPEG_MAGIC = b"\xff\xd8\xff"
ALLOWED_MAGIC = (PDF_MAGIC, PNG_MAGIC, JPEG_MAGIC)


@dataclass(frozen=True, slots=True)
class ValidatedDocument:
    """File bytes paired with a safe detected media type."""

    content: bytes
    media_type: str


def validate_upload(content: bytes, max_bytes: int) -> ValidatedDocument:
    """Check size and magic bytes, rejecting PDF active-content indicators."""
    if not content or len(content) > max_bytes:
        raise DomainError(413, "Invalid upload", "File must be between 1 byte and 5 MB.")
    if content.startswith(PDF_MAGIC):
        unsafe_markers = (b"/JavaScript", b"/JS", b"/Encrypt")
        if any(marker in content for marker in unsafe_markers):
            raise DomainError(422, "Invalid upload", "Active or encrypted PDFs are not accepted.")
        return ValidatedDocument(content, "application/pdf")
    if content.startswith(PNG_MAGIC):
        return ValidatedDocument(content, "image/png")
    if content.startswith(JPEG_MAGIC):
        return ValidatedDocument(content, "image/jpeg")
    raise DomainError(415, "Invalid upload", "Only PDF, PNG, and JPEG files are accepted.")
