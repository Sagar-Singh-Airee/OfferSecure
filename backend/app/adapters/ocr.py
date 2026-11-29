"""OCR port; unit tests replace this adapter with deterministic fakes."""

from __future__ import annotations

from typing import Protocol


class OcrPort(Protocol):
    """Boundary for text-layer extraction then OCR fallback."""

    def extract_text(self, content: bytes, media_type: str) -> str: ...


class DemoOcr:
    """Demo-only extractor. Real deployments inject pdfplumber/PyMuPDF + Tesseract."""

    def extract_text(self, content: bytes, media_type: str) -> str:
        """Extract printable bytes conservatively; no OCR claim is made in demo mode."""
        del media_type
        return content.decode("utf-8", errors="ignore")
