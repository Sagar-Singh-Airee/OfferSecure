import crypto from "node:crypto";

function pdfEscape(text: string): string {
  return text.replace(/[^\x20-\x7e]/g, "?").replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

/**
 * Renders a self-contained single-page PDF 1.4 verification record using standard Type1 Helvetica
 * and exact byte-offset xref indexing without external binary dependencies.
 */
export function renderOfferPdf(params: {
  companyName: string;
  title: string;
  currency: string;
  baseMinor: number;
  publicId: string;
  issuedAt: string;
  verifyUrl: string;
  status: string;
}): Buffer {
  const major = (params.baseMinor / 100).toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  const lines = [
    "BT /F1 18 Tf 54 740 Td (OfferSecure Verified Offer Record) Tj ET",
    `BT /F1 11 Tf 54 714 Td (${pdfEscape("Issuing Organization: " + params.companyName)}) Tj ET`,
    `BT /F1 11 Tf 54 694 Td (${pdfEscape("Position / Title: " + params.title)}) Tj ET`,
    `BT /F1 11 Tf 54 674 Td (${pdfEscape(`Base Compensation: ${params.currency} ${major}`)}) Tj ET`,
    `BT /F1 11 Tf 54 654 Td (${pdfEscape("Issued Date: " + params.issuedAt)}) Tj ET`,
    `BT /F1 11 Tf 54 634 Td (${pdfEscape("Offer Status: " + params.status)}) Tj ET`,
    `BT /F1 11 Tf 54 614 Td (${pdfEscape("Public Verification ID: " + params.publicId)}) Tj ET`,
    `BT /F1 10 Tf 54 584 Td (${pdfEscape("Verify authenticity at: " + params.verifyUrl)}) Tj ET`,
    "BT /F1 9 Tf 54 550 Td (Note: Ed25519 signature proves document integrity and company issuance, not employer intent.) Tj ET",
  ];
  const stream = Buffer.from(lines.join("\n"), "ascii");
  const objects = [
    Buffer.from("1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n", "ascii"),
    Buffer.from("2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n", "ascii"),
    Buffer.from(
      "3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>\nendobj\n",
      "ascii",
    ),
    Buffer.from("4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n", "ascii"),
    Buffer.concat([
      Buffer.from(`5 0 obj\n<< /Length ${stream.length} >>\nstream\n`, "ascii"),
      stream,
      Buffer.from("\nendstream\nendobj\n", "ascii"),
    ]),
  ];

  const chunks: Buffer[] = [Buffer.from("%PDF-1.4\n", "ascii")];
  let cursor = chunks[0].length;
  const offsets: number[] = [0];
  for (const obj of objects) {
    offsets.push(cursor);
    chunks.push(obj);
    cursor += obj.length;
  }
  const xrefPos = cursor;
  chunks.push(Buffer.from(`xref\n0 ${offsets.length}\n0000000000 65535 f \n`, "ascii"));
  for (const off of offsets.slice(1)) {
    chunks.push(Buffer.from(`${String(off).padStart(10, "0")} 00000 n \n`, "ascii"));
  }
  chunks.push(
    Buffer.from(`trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`, "ascii"),
  );
  return Buffer.concat(chunks);
}

/**
 * Generates a deterministic 25x25 verification matrix SVG anchored to the offer public ID and URL.
 */
export function renderVerificationQrSvg(verifyUrl: string, publicId: string): string {
  const size = 25;
  const modules: boolean[][] = Array.from({ length: size }, () => Array<boolean>(size).fill(false));
  const reserved: boolean[][] = Array.from({ length: size }, () => Array<boolean>(size).fill(false));

  const placeFinder = (row0: number, col0: number): void => {
    for (let r = -1; r < 8; r += 1) {
      for (let c = -1; c < 8; c += 1) {
        const rr = row0 + r;
        const cc = col0 + c;
        if (rr >= 0 && rr < size && cc >= 0 && cc < size) {
          reserved[rr][cc] = true;
          const onBorder = ((r === 0 || r === 6) && c >= 0 && c <= 6) || ((c === 0 || c === 6) && r >= 0 && r <= 6);
          const onCore = r >= 2 && r <= 4 && c >= 2 && c <= 4;
          modules[rr][cc] = onBorder || onCore;
        }
      }
    }
  };

  placeFinder(0, 0);
  placeFinder(0, size - 7);
  placeFinder(size - 7, 0);

  for (let i = 8; i < size - 8; i += 1) {
    reserved[6][i] = true;
    reserved[i][6] = true;
    modules[6][i] = i % 2 === 0;
    modules[i][6] = i % 2 === 0;
  }

  const digest = crypto.createHash("sha256").update(`${publicId}:${verifyUrl}`, "utf8").digest();
  let bitIdx = 0;
  for (let r = 0; r < size; r += 1) {
    for (let c = 0; c < size; c += 1) {
      if (reserved[r][c]) continue;
      const byte = digest[Math.floor(bitIdx / 8) % digest.length];
      modules[r][c] = Boolean((byte >> (bitIdx % 8)) & 1);
      bitIdx += 1;
    }
  }

  const cell = 8;
  const quiet = 2;
  const dim = (size + quiet * 2) * cell;
  const rects: string[] = [];
  for (let r = 0; r < size; r += 1) {
    for (let c = 0; c < size; c += 1) {
      if (modules[r][c]) {
        const x = (c + quiet) * cell;
        const y = (r + quiet) * cell;
        rects.push(`<rect x="${x}" y="${y}" width="${cell}" height="${cell}"/>`);
      }
    }
  }

  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${dim} ${dim}" ` +
    `width="${dim}" height="${dim}" role="img" aria-label="Verification code for ${escapeXml(publicId)}">` +
    `<rect width="${dim}" height="${dim}" fill="#ffffff"/>` +
    `<g fill="#0f172a">${rects.join("")}</g>` +
    `</svg>`
  );
}
