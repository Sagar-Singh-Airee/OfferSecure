import crypto from "node:crypto";
import path from "node:path";
import zlib from "node:zlib";

export class DomainError extends Error {
  status: number;
  title: string;
  detail: string;

  constructor(status: number, title: string, detail: string) {
    super(detail);
    this.status = status;
    this.title = title;
    this.detail = detail;
  }
}

export type Role = "CANDIDATE" | "HR_ADMIN" | "VERIFIER" | "MODERATOR" | "SYSTEM_ADMIN";
export type OfferState = "UPLOADED" | "PARSED" | "VERIFIED" | "FLAGGED" | "FAILED" | "REVOKED";
export type TrustLevel = "GREEN" | "YELLOW" | "RED";
export type ConsentState = "ACTIVE" | "REVOKED" | "EXPIRED";
export type BlacklistState =
  | "REPORTED"
  | "UNDER_REVIEW"
  | "NOTICE_SENT"
  | "CONFIRMED"
  | "DISMISSED"
  | "BLACKLISTED"
  | "APPEALED"
  | "UPHELD"
  | "REMOVED";

export type SignalLevel = "POSITIVE" | "NEUTRAL" | "RISK" | "HARD_RED_FLAG";

export interface Signal {
  name: string;
  weight: number;
  level: SignalLevel;
  evidence: string;
  explanation: string;
}

export interface Assessment {
  risk_score: number;
  trust_level: TrustLevel;
  reasons: string[];
}

export interface ParsedAmount {
  minor_units: number | null;
  currency: string | null;
  confidence: number;
  reason: string | null;
}

const CURRENCIES: Record<string, string> = {
  "₹": "INR",
  rs: "INR",
  "rs.": "INR",
  inr: "INR",
  $: "USD",
  usd: "USD",
  "€": "EUR",
  eur: "EUR",
  "£": "GBP",
  gbp: "GBP",
};

const AMOUNT_RE =
  /(?<currency>₹|rs\.?|inr|\$|usd|€|eur|£|gbp)?\s*(?<amount>\d{1,3}(?:,\d{2,3})*(?:\.\d{1,2})?|\d+(?:\.\d{1,2})?)\s*(?<unit>lakh|lakhs|lpa|crore|crores)?/i;

export function parseAmount(value: string, defaultCurrency: string | null = null): ParsedAmount {
  const match = AMOUNT_RE.exec(value);
  if (!match || !match.groups) {
    return { minor_units: null, currency: null, confidence: 0.0, reason: "No amount found" };
  }
  const numericStr = match.groups.amount.replace(/,/g, "");
  const numeric = Number(numericStr);
  if (!Number.isFinite(numeric)) {
    return { minor_units: null, currency: null, confidence: 0.0, reason: "Invalid numeric amount" };
  }
  const unit = (match.groups.unit || "").toLowerCase();
  const multiplier =
    unit === "lakh" || unit === "lakhs" || unit === "lpa"
      ? 100_000
      : unit === "crore" || unit === "crores"
        ? 10_000_000
        : 1;
  const rawCurrency = (match.groups.currency || "").toLowerCase();
  const currency = CURRENCIES[rawCurrency] ?? defaultCurrency;
  const confidence = rawCurrency ? 0.98 : defaultCurrency ? 0.6 : 0.35;
  return {
    minor_units: Math.round(numeric * multiplier * 100),
    currency,
    confidence,
    reason: currency ? null : "Currency ambiguous",
  };
}

export function canonicalizeText(text: string, stripNumbers = false): string {
  let normalized = text.normalize("NFKC").toLowerCase();
  if (stripNumbers) {
    normalized = normalized.replace(/\d/g, "");
  }
  return normalized.trim().split(/\s+/).filter(Boolean).join(" ");
}

export function sha256Fingerprint(text: string): string {
  return crypto.createHash("sha256").update(canonicalizeText(text), "utf8").digest("hex");
}

function shingles(text: string): string[] {
  const words = canonicalizeText(text).split(" ").filter(Boolean);
  if (words.length === 0) return [""];
  const count = Math.max(1, words.length - 2);
  const out: string[] = [];
  for (let i = 0; i < count; i += 1) {
    out.push(words.slice(i, i + 3).join(" "));
  }
  return out;
}

export function simhash64(text: string): bigint {
  const totals = new Array<number>(64).fill(0);
  const counts = new Map<string, number>();
  for (const s of shingles(text)) {
    counts.set(s, (counts.get(s) ?? 0) + 1);
  }
  for (const [shingle, count] of counts.entries()) {
    const digest = crypto.createHash("blake2b512").update(shingle, "utf8").digest();
    const value = digest.readBigUInt64BE(0);
    for (let bit = 0; bit < 64; bit += 1) {
      if ((value & (1n << BigInt(bit))) !== 0n) {
        totals[bit] += count;
      } else {
        totals[bit] -= count;
      }
    }
  }
  let result = 0n;
  for (let bit = 0; bit < 64; bit += 1) {
    if (totals[bit] >= 0) {
      result |= 1n << BigInt(bit);
    }
  }
  return result;
}

export function lshBands(value: bigint): [string, string, string, string] {
  return [0, 1, 2, 3].map((idx) => {
    const part = Number((value >> BigInt(idx * 16)) & 0xffffn);
    return `${idx}:${part.toString(16).padStart(4, "0")}`;
  }) as [string, string, string, string];
}

export function hammingDistance(left: bigint, right: bigint): number {
  let diff = left ^ right;
  let count = 0;
  while (diff !== 0n) {
    diff &= diff - 1n;
    count += 1;
  }
  return count;
}

export function assess(signals: Signal[]): Assessment {
  let score = 0;
  for (const signal of signals) {
    if (signal.level === "RISK" || signal.level === "HARD_RED_FLAG") {
      score += signal.weight;
    } else if (signal.level === "POSITIVE") {
      score -= signal.weight;
    }
  }
  const bounded = Math.max(0, Math.min(100, score));
  const hardFlag = signals.some((s) => s.level === "HARD_RED_FLAG");
  const signed = signals.some((s) => s.name === "issuer_signature" && s.level === "POSITIVE");
  const trustLevel: TrustLevel =
    hardFlag || bounded >= 60 ? "RED" : signed ? "GREEN" : "YELLOW";
  const reasons = signals.filter((s) => s.level !== "NEUTRAL").map((s) => s.explanation);
  return { risk_score: bounded, trust_level: trustLevel, reasons };
}

const CONSENT_TRANSITIONS: Record<ConsentState, Set<ConsentState>> = {
  ACTIVE: new Set<ConsentState>(["REVOKED", "EXPIRED"]),
  REVOKED: new Set<ConsentState>(),
  EXPIRED: new Set<ConsentState>(),
};

export function transitionConsent(current: ConsentState, target: ConsentState): ConsentState {
  if (!CONSENT_TRANSITIONS[current].has(target)) {
    throw new DomainError(409, "Invalid state", `Cannot transition consent from ${current} to ${target}.`);
  }
  return target;
}

export function consentIsActive(state: ConsentState, expiresAt: Date, now: Date): boolean {
  return state === "ACTIVE" && expiresAt.getTime() > now.getTime();
}

const BLACKLIST_TRANSITIONS: Record<BlacklistState, Set<BlacklistState>> = {
  REPORTED: new Set<BlacklistState>(["UNDER_REVIEW"]),
  UNDER_REVIEW: new Set<BlacklistState>(["NOTICE_SENT", "DISMISSED"]),
  NOTICE_SENT: new Set<BlacklistState>(["CONFIRMED", "DISMISSED"]),
  CONFIRMED: new Set<BlacklistState>(["BLACKLISTED"]),
  DISMISSED: new Set<BlacklistState>(),
  BLACKLISTED: new Set<BlacklistState>(["APPEALED"]),
  APPEALED: new Set<BlacklistState>(["UPHELD", "REMOVED"]),
  UPHELD: new Set<BlacklistState>(),
  REMOVED: new Set<BlacklistState>(),
};

export interface BlacklistGates {
  evidence_verified: boolean;
  corroborated: boolean;
  moderator_is_independent: boolean;
  notice_window_elapsed: boolean;
  rationale: string;
}

export function transitionBlacklist(
  current: BlacklistState,
  target: BlacklistState,
  gates?: BlacklistGates,
): BlacklistState {
  if (!BLACKLIST_TRANSITIONS[current].has(target)) {
    throw new DomainError(409, "Invalid state", `Cannot transition blacklist from ${current} to ${target}.`);
  }
  if (target === "BLACKLISTED") {
    if (
      !gates ||
      !gates.evidence_verified ||
      !gates.corroborated ||
      !gates.moderator_is_independent ||
      !gates.notice_window_elapsed ||
      !gates.rationale.trim()
    ) {
      throw new DomainError(
        409,
        "Invalid state",
        "Verified evidence, corroboration, independent moderation, elapsed notice, and rationale are required.",
      );
    }
  }
  return target;
}

const PDF_MAGIC = Buffer.from("%PDF-");
const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const JPEG_MAGIC = Buffer.from([0xff, 0xd8, 0xff]);

export function validateUpload(content: Buffer, maxBytes: number): { content: Buffer; mediaType: string } {
  if (!content || content.length === 0 || content.length > maxBytes) {
    throw new DomainError(413, "Invalid upload", "File must be between 1 byte and 5 MB.");
  }
  if (content.subarray(0, PDF_MAGIC.length).equals(PDF_MAGIC)) {
    if (
      content.includes(Buffer.from("/JavaScript")) ||
      content.includes(Buffer.from("/JS")) ||
      content.includes(Buffer.from("/Encrypt"))
    ) {
      throw new DomainError(422, "Invalid upload", "Active or encrypted PDFs are not accepted.");
    }
    return { content, mediaType: "application/pdf" };
  }
  if (content.subarray(0, PNG_MAGIC.length).equals(PNG_MAGIC)) {
    return { content, mediaType: "image/png" };
  }
  if (content.subarray(0, JPEG_MAGIC.length).equals(JPEG_MAGIC)) {
    return { content, mediaType: "image/jpeg" };
  }
  throw new DomainError(415, "Invalid upload", "Only PDF, PNG, and JPEG files are accepted.");
}

const ALLOWED_EXTENSIONS = new Set([".pdf", ".png", ".jpg", ".jpeg", ".tiff", ".webp"]);

export function safeExtension(filename: string): string {
  const clean = path.basename(filename.replace(/\\/g, "/")).split("?")[0].replace(/\0/g, "");
  const ext = path.extname(clean).toLowerCase();
  return ALLOWED_EXTENSIONS.has(ext) ? ext : "";
}

function unescapePdfLiteral(raw: string): string {
  return raw
    .replace(/\\([0-7]{1,3})/g, (_m, oct: string) => String.fromCharCode(parseInt(oct, 8)))
    .replace(/\\n/g, "\n")
    .replace(/\\r/g, "\r")
    .replace(/\\t/g, "\t")
    .replace(/\\([()\\])/g, "$1");
}

function decodePdfHexString(hex: string): string {
  const cleaned = hex.replace(/\s+/g, "");
  if (!cleaned || cleaned.length % 2 !== 0 || !/^[0-9a-fA-F]+$/.test(cleaned)) {
    return "";
  }
  const buf = Buffer.from(cleaned, "hex");
  if (buf.length >= 2 && buf[0] === 0xfe && buf[1] === 0xff) {
    let out = "";
    for (let i = 2; i + 1 < buf.length; i += 2) {
      out += String.fromCharCode((buf[i] << 8) | buf[i + 1]);
    }
    return out;
  }
  return buf.toString("latin1");
}

function extractPdfOperators(streamText: string): string[] {
  const segments: string[] = [];
  const tjRe = /\(([^()\\]*(?:\\.[^()\\]*)*)\)\s*(?:Tj|'|")/g;
  let match: RegExpExecArray | null;
  while ((match = tjRe.exec(streamText)) !== null) {
    const val = unescapePdfLiteral(match[1]).trim();
    if (val) segments.push(val);
  }

  const hexTjRe = /<([0-9a-fA-F\s]+)>\s*(?:Tj|'|")/g;
  while ((match = hexTjRe.exec(streamText)) !== null) {
    const val = decodePdfHexString(match[1]).trim();
    if (val) segments.push(val);
  }

  const tjArrayRe = /\[((?:[^[\]]|\n)*?)\]\s*TJ/g;
  while ((match = tjArrayRe.exec(streamText)) !== null) {
    const inner = match[1];
    const parts: string[] = [];
    const tokenRe = /\(([^()\\]*(?:\\.[^()\\]*)*)\)|<([0-9a-fA-F\s]+)>/g;
    let tok: RegExpExecArray | null;
    while ((tok = tokenRe.exec(inner)) !== null) {
      if (tok[1] !== undefined) {
        parts.push(unescapePdfLiteral(tok[1]));
      } else if (tok[2] !== undefined) {
        parts.push(decodePdfHexString(tok[2]));
      }
    }
    const joined = parts.join("").trim();
    if (joined) segments.push(joined);
  }
  return segments;
}

function extractPdfText(content: Buffer): { text: string; method: string; readableLength: number } {
  const MAX_INFLATE = 2 * 1024 * 1024;
  const MAX_TOTAL_TEXT = 512 * 1024;
  const extractedLines: string[] = [];
  let usedFlate = false;

  const streamKeyword = Buffer.from("stream");
  const endStreamKeyword = Buffer.from("endstream");
  let cursor = 0;

  while (cursor < content.length) {
    const sIdx = content.indexOf(streamKeyword, cursor);
    if (sIdx === -1) break;
    let dataStart = sIdx + streamKeyword.length;
    if (content[dataStart] === 0x0d && content[dataStart + 1] === 0x0a) {
      dataStart += 2;
    } else if (content[dataStart] === 0x0a || content[dataStart] === 0x0d) {
      dataStart += 1;
    } else {
      cursor = sIdx + 6;
      continue;
    }
    const eIdx = content.indexOf(endStreamKeyword, dataStart);
    if (eIdx === -1) break;

    let dataEnd = eIdx;
    if (dataEnd > dataStart && content[dataEnd - 1] === 0x0a) dataEnd -= 1;
    if (dataEnd > dataStart && content[dataEnd - 1] === 0x0d) dataEnd -= 1;

    const dictWindow = content
      .subarray(Math.max(0, sIdx - 256), sIdx)
      .toString("latin1");
    const rawStream = content.subarray(dataStart, dataEnd);
    let streamStr = "";

    if (dictWindow.includes("/FlateDecode") && rawStream.length > 0 && rawStream.length <= MAX_INFLATE) {
      try {
        const inflated = zlib.inflateSync(rawStream, { maxOutputLength: MAX_INFLATE });
        streamStr = inflated.toString("latin1");
        usedFlate = true;
      } catch {
        try {
          const inflated = zlib.inflateRawSync(rawStream, { maxOutputLength: MAX_INFLATE });
          streamStr = inflated.toString("latin1");
          usedFlate = true;
        } catch {
          streamStr = rawStream.toString("latin1");
        }
      }
    } else {
      streamStr = rawStream.toString("latin1");
    }

    const ops = extractPdfOperators(streamStr);
    if (ops.length > 0) {
      extractedLines.push(...ops);
    }
    cursor = eIdx + endStreamKeyword.length;
  }

  // Fallback for uncompressed top-level PDF text or plain-text fixtures wrapped in %PDF-
  const rawUtf8 = content.toString("utf8");
  const topOps = extractPdfOperators(rawUtf8);
  const combined = Array.from(new Set([...extractedLines, ...topOps])).join("\n").slice(0, MAX_TOTAL_TEXT);

  if (combined.length > 0) {
    const fallbackLines = rawUtf8
      .split(/\r?\n/)
      .filter((line) => !line.startsWith("%") && !/^\d+\s+\d+\s+obj/.test(line) && !line.includes("stream"))
      .join("\n");
    const finalText = combined.length >= 20 ? combined : `${fallbackLines}\n${combined}`.trim();
    return {
      text: finalText.slice(0, MAX_TOTAL_TEXT),
      method: usedFlate ? "pdf-flate-operators" : "pdf-text-operators",
      readableLength: finalText.replace(/\s+/g, "").length,
    };
  }

  const plainLines = rawUtf8
    .split(/\r?\n/)
    .filter(
      (line) =>
        line.trim().length > 0 &&
        !line.startsWith("%PDF-") &&
        !line.startsWith("xref") &&
        !line.startsWith("trailer") &&
        !line.startsWith("startxref") &&
        !/^\d{10}\s+\d{5}\s+[nf]/.test(line),
    )
    .join("\n")
    .slice(0, MAX_TOTAL_TEXT);

  return {
    text: plainLines || rawUtf8.slice(0, MAX_TOTAL_TEXT),
    method: "pdf-plain-fallback",
    readableLength: plainLines.replace(/\s+/g, "").length,
  };
}

function extractPngText(content: Buffer): { text: string; method: string; readableLength: number } {
  const chunks: string[] = [];
  let offset = 8; // skip PNG signature
  while (offset + 12 <= content.length) {
    const length = content.readUInt32BE(offset);
    const type = content.subarray(offset + 4, offset + 8).toString("ascii");
    const dataStart = offset + 8;
    const dataEnd = dataStart + length;
    if (dataEnd + 4 > content.length) break;
    const payload = content.subarray(dataStart, dataEnd);
    if (type === "tEXt" || type === "iTXt") {
      chunks.push(payload.toString("utf8").replace(/\0+/g, ": ").trim());
    } else if (type === "zTXt") {
      const nullIdx = payload.indexOf(0);
      if (nullIdx !== -1 && payload.length > nullIdx + 2) {
        const key = payload.subarray(0, nullIdx).toString("latin1");
        try {
          const val = zlib.inflateSync(payload.subarray(nullIdx + 2), { maxOutputLength: 262_144 }).toString("utf8");
          chunks.push(`${key}: ${val}`);
        } catch {
          // ignore corrupt compressed text chunk
        }
      }
    }
    offset = dataEnd + 4;
  }
  const text = chunks.filter(Boolean).join("\n");
  return {
    text,
    method: "png-text-chunks",
    readableLength: text.replace(/\s+/g, "").length,
  };
}

export function extractOfferText(
  content: Buffer,
  mediaType: string,
): { text: string; method: string; readableLength: number } {
  if (mediaType === "application/pdf") {
    return extractPdfText(content);
  }
  if (mediaType === "image/png") {
    return extractPngText(content);
  }
  // JPEG printable metadata strings
  const asciiMatches = content.toString("latin1").match(/[A-Za-z0-9@._:,+\-\s₹$€£/]{8,}/g) ?? [];
  const filtered = asciiMatches
    .map((s) => s.trim())
    .filter((s) => /[A-Za-z]{3,}/.test(s) && !/^Exif|JFIF|Adobe|Photoshop|http:\/\/ns\.adobe/.test(s))
    .slice(0, 60)
    .join("\n");
  return {
    text: filtered,
    method: "jpeg-metadata",
    readableLength: filtered.replace(/\s+/g, "").length,
  };
}

function extractLineField(text: string, pattern: RegExp): string | null {
  const match = pattern.exec(text);
  if (!match || !match[1]) return null;
  const cleaned = match[1].replace(/^[ :,\t\r-]+|[ :,\t\r-]+$/g, "");
  return cleaned ? cleaned.slice(0, 120) : null;
}

export function parsedFields(text: string): Record<string, unknown> {
  const salaryMatch = /(?:salary|ctc|base)[^\n]{0,40}/i.exec(text);
  const salary = parseAmount(salaryMatch ? salaryMatch[0] : "");
  const bonusMatch = /(?:annual\s+bonus|performance\s+bonus|bonus)[^\n]{0,40}/i.exec(text);
  const bonus = bonusMatch ? parseAmount(bonusMatch[0]) : null;
  const joiningMatch = /(?:joining\s+bonus|sign[- ]?on\s+bonus)[^\n]{0,40}/i.exec(text);
  const joiningBonus = joiningMatch ? parseAmount(joiningMatch[0]) : null;

  const emailMatch = /[A-Za-z0-9._%+-]+@([A-Za-z0-9.-]+\.[A-Za-z]{2,})/.exec(text);
  let employer = extractLineField(text, /^(?:employer|company|organization)\s*[:\-]\s*(.+)$/im);
  if (!employer && emailMatch?.[1]) {
    const root = emailMatch[1].split(".")[0];
    employer = root.charAt(0).toUpperCase() + root.slice(1);
  }
  let candidateName = extractLineField(text, /^(?:candidate(?:\s+name)?|offered\s+to|name)\s*[:\-]\s*(.+)$/im);
  if (!candidateName) {
    candidateName = extractLineField(text, /^dear\s+([A-Za-z][A-Za-z .'-]{1,60}),?$/im);
  }
  const designation = extractLineField(text, /^(?:designation|role|position|title|job\s+title)\s*[:\-]\s*(.+)$/im);
  const equity = extractLineField(text, /^(?:equity|esop|rsu|stock\s+options)\s*[:\-]\s*(.+)$/im);
  const issueDate = extractLineField(
    text,
    /(?:issue\s+date|date\s+of\s+offer|dated?)\s*[:\-]\s*([0-9]{4}-[0-9]{2}-[0-9]{2}|[0-9]{1,2}\s+[A-Za-z]{3,9}\s+[0-9]{4})/im,
  );
  const joiningDate = extractLineField(
    text,
    /(?:joining\s+date|start\s+date|doj)\s*[:\-]\s*([0-9]{4}-[0-9]{2}-[0-9]{2}|[0-9]{1,2}\s+[A-Za-z]{3,9}\s+[0-9]{4})/im,
  );

  const missingFields: string[] = [];
  if (salary.minor_units === null) missingFields.push("base_compensation");
  if (!employer) missingFields.push("employer");
  if (!designation) missingFields.push("designation");
  if (!emailMatch) missingFields.push("sender_email");

  const paymentLanguage = /\b(?:registration\s+fee|security\s+deposit|pay\s+to\s+confirm|processing\s+charge|refundable\s+deposit|joining\s+fee|training\s+fee|equipment\s+fee)\b/i.test(
    text,
  );

  const result: Record<string, unknown> = {
    base_minor: salary.minor_units,
    currency: salary.currency,
    confidence: salary.confidence,
    unparseable_reason: salary.reason,
    email_domain: emailMatch ? emailMatch[1].toLowerCase() : null,
    payment_language: paymentLanguage,
    employer,
    candidate_name: candidateName,
    designation,
    issue_date: issueDate,
    joining_date: joiningDate,
    equity,
    frequency: salary.minor_units !== null ? "ANNUAL" : null,
    missing_fields: missingFields,
  };
  if (bonus && bonus.minor_units !== null) {
    result.bonus_minor = bonus.minor_units;
  }
  if (joiningBonus && joiningBonus.minor_units !== null) {
    result.joining_bonus_minor = joiningBonus.minor_units;
  }
  return result;
}

function pdfEscape(text: string): string {
  return text.replace(/[^\x20-\x7e]/g, "?").replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
}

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
    `width="${dim}" height="${dim}" role="img" aria-label="Verification code for ${publicId}">` +
    `<rect width="${dim}" height="${dim}" fill="#ffffff"/>` +
    `<g fill="#0f172a">${rects.join("")}</g>` +
    `</svg>`
  );
}
