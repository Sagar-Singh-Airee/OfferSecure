function pdfEscape(text: string): string {
  return text.replace(/[^\x20-\x7e]/g, "?").replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
}

interface OfferPdfParams {
  companyName: string;
  title: string;
  currency: string;
  baseMinor: number;
  publicId: string;
  issuedAt: string;
  verifyUrl: string;
  status: string;
}

/**
 * Renders a self-contained single-page PDF 1.4 verification record using standard Type1 Helvetica
 * and exact byte-offset xref indexing without external binary dependencies.
 */
export function renderOfferPdf(params: OfferPdfParams): Buffer {
  const major = (params.baseMinor / 100).toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  const baseLine = `Base Compensation: ${params.currency} ${major}`;
  const lines = [
    "BT /F1 18 Tf 54 740 Td (OfferSecure Verified Offer Record) Tj ET",
    `BT /F1 11 Tf 54 714 Td (${pdfEscape("Issuing Organization: " + params.companyName)}) Tj ET`,
    `BT /F1 11 Tf 54 694 Td (${pdfEscape("Position / Title: " + params.title)}) Tj ET`,
    `BT /F1 11 Tf 54 674 Td (${pdfEscape(baseLine)}) Tj ET`,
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
