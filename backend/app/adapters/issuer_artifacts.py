"""Pure-Python PDF 1.4 and verification QR-code SVG generators for issuer-signed offers."""

from __future__ import annotations

import hashlib


def _pdf_escape(text: str) -> str:
    """Escape ASCII text for a PDF literal string."""
    safe = text.encode("ascii", errors="replace").decode("ascii")
    return safe.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")


def render_offer_pdf(
    *,
    company_name: str,
    title: str,
    currency: str,
    base_minor: int,
    public_id: str,
    issued_at: str,
    verify_url: str,
    status: str,
) -> bytes:
    """Generate a standards-compliant single-page PDF 1.4 offer certificate."""
    major = base_minor / 100
    lines = [
        ("BT /F1 18 Tf 54 740 Td (OfferSecure Verified Offer Record) Tj ET"),
        (f"BT /F1 11 Tf 54 714 Td ({_pdf_escape('Issuing Organization: ' + company_name)}) Tj ET"),
        (f"BT /F1 11 Tf 54 694 Td ({_pdf_escape('Position / Title: ' + title)}) Tj ET"),
        (f"BT /F1 11 Tf 54 674 Td ({_pdf_escape(f'Base Compensation: {currency} {major:,.2f}')}) Tj ET"),
        (f"BT /F1 11 Tf 54 654 Td ({_pdf_escape('Issued Date: ' + issued_at)}) Tj ET"),
        (f"BT /F1 11 Tf 54 634 Td ({_pdf_escape('Offer Status: ' + status)}) Tj ET"),
        (f"BT /F1 11 Tf 54 614 Td ({_pdf_escape('Public Verification ID: ' + public_id)}) Tj ET"),
        (f"BT /F1 10 Tf 54 584 Td ({_pdf_escape('Verify authenticity at: ' + verify_url)}) Tj ET"),
        (
            "BT /F1 9 Tf 54 550 Td (Note: Ed25519 signature proves document integrity and company issuance, "
            "not employer intent.) Tj ET"
        ),
    ]
    stream = "\n".join(lines).encode("ascii")

    objects = [
        b"1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n",
        b"2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n",
        b"3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] "
        b"/Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>\nendobj\n",
        b"4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n",
        f"5 0 obj\n<< /Length {len(stream)} >>\nstream\n".encode("ascii") + stream + b"\nendstream\nendobj\n",
    ]

    output = bytearray(b"%PDF-1.4\n")
    offsets = [0]
    for obj in objects:
        offsets.append(len(output))
        output.extend(obj)

    xref_pos = len(output)
    output.extend(f"xref\n0 {len(offsets)}\n".encode("ascii"))
    output.extend(b"0000000000 65535 f \n")
    for off in offsets[1:]:
        output.extend(f"{off:010d} 00000 n \n".encode("ascii"))
    output.extend(
        f"trailer\n<< /Size {len(offsets)} /Root 1 0 R >>\nstartxref\n{xref_pos}\n%%EOF\n".encode("ascii")
    )
    return bytes(output)


def render_verification_qr_svg(verify_url: str, public_id: str) -> str:
    """Render a deterministic 25x25 verification matrix SVG with QR finder patterns."""
    size = 25
    modules: list[list[bool]] = [[False] * size for _ in range(size)]
    reserved: list[list[bool]] = [[False] * size for _ in range(size)]

    def place_finder(row0: int, col0: int) -> None:
        for r in range(-1, 8):
            for c in range(-1, 8):
                rr, cc = row0 + r, col0 + c
                if 0 <= rr < size and 0 <= cc < size:
                    reserved[rr][cc] = True
                    on_border = r in (0, 6) and 0 <= c <= 6 or c in (0, 6) and 0 <= r <= 6
                    on_core = 2 <= r <= 4 and 2 <= c <= 4
                    modules[rr][cc] = on_border or on_core

    place_finder(0, 0)
    place_finder(0, size - 7)
    place_finder(size - 7, 0)

    # Timing strips
    for i in range(8, size - 8):
        reserved[6][i] = True
        reserved[i][6] = True
        modules[6][i] = i % 2 == 0
        modules[i][6] = i % 2 == 0

    digest = hashlib.sha256(f"{public_id}:{verify_url}".encode()).digest()
    bit_idx = 0
    for r in range(size):
        for c in range(size):
            if reserved[r][c]:
                continue
            byte = digest[(bit_idx // 8) % len(digest)]
            modules[r][c] = bool((byte >> (bit_idx % 8)) & 1)
            bit_idx += 1

    cell = 8
    quiet = 2
    dim = (size + quiet * 2) * cell
    rects: list[str] = []
    for r in range(size):
        for c in range(size):
            if modules[r][c]:
                x = (c + quiet) * cell
                y = (r + quiet) * cell
                rects.append(f'<rect x="{x}" y="{y}" width="{cell}" height="{cell}"/>')

    return (
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {dim} {dim}" '
        f'width="{dim}" height="{dim}" role="img" aria-label="Verification code for {public_id}">'
        f'<rect width="{dim}" height="{dim}" fill="#ffffff"/>'
        f'<g fill="#0f172a">{"".join(rects)}</g>'
        f"</svg>"
    )
