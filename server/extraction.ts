import path from "node:path";
import zlib from "node:zlib";
import { DomainError } from "./domain.js";

export interface ParsedAmount {
  minor_units: number | null;
  currency: string | null;
  confidence: number;
  reason: string | null;
}

export interface ExtractedDocument {
  text: string;
  method: string;
  readableLength: number;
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

const PDF_MAGIC = Buffer.from("%PDF-");
const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const JPEG_MAGIC = Buffer.from([0xff, 0xd8, 0xff]);
const ALLOWED_EXTENSIONS = new Set([".pdf", ".png", ".jpg", ".jpeg", ".tiff", ".webp"]);
const BLOCKED_JSON_KEYS = new Set(["__proto__", "constructor", "prototype"]);

/**
 * Parses a JSON object safely without prototype-pollution risk from untrusted keys.
 */
export function safeParseJsonObject(raw: string | null | undefined): Record<string, unknown> {
  if (!raw) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return {};
    }
    const clean: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (!BLOCKED_JSON_KEYS.has(key)) {
        clean[key] = value;
      }
    }
    return { ...clean };
  } catch {
    // Reject invalid JSON inputs gracefully with an empty metadata object
    return {};
  }
}

/**
 * Extracts monetary amount and currency into integer minor units (e.g., paise/cents)
 * supporting Indian (lakh/crore) and international multipliers.
 */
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

/**
 * Validates uploaded document size, magic-byte signature (PDF/PNG/JPEG),
 * and rejects active PDF JavaScript or password-encrypted containers.
 */
export function validateUpload(content: Buffer, maxBytes: number): { content: Buffer; mediaType: string } {
  if (!content || content.length === 0 || content.length > maxBytes) {
    throw new DomainError(413, "Invalid upload", "File must be between 1 byte and 5 MB.");
  }
  if (content.subarray(0, PDF_MAGIC.length).equals(PDF_MAGIC)) {
    if (
      content.includes(Buffer.from("/JavaScript")) ||
      content.includes(Buffer.from("/JS")) ||
      content.includes(Buffer.from("/Launch")) ||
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

/**
 * Extracts an allowlisted lowercase extension after stripping directory traversal segments.
 */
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
  // Handle BOM-marked UTF-16BE strings emitted by modern PDF producers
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

function resolvePdfStreamSlice(
  content: Buffer,
  streamKeywordIdx: number,
  streamKeywordLen: number,
  endStreamKeyword: Buffer,
): { dataStart: number; dataEnd: number; nextCursor: number } | null {
  let dataStart = streamKeywordIdx + streamKeywordLen;
  if (content[dataStart] === 0x0d && content[dataStart + 1] === 0x0a) {
    dataStart += 2;
  } else if (content[dataStart] === 0x0a || content[dataStart] === 0x0d) {
    dataStart += 1;
  } else {
    return null;
  }

  const endIdx = content.indexOf(endStreamKeyword, dataStart);
  if (endIdx === -1) {
    return null;
  }

  let dataEnd = endIdx;
  if (dataEnd > dataStart && content[dataEnd - 1] === 0x0a) dataEnd -= 1;
  if (dataEnd > dataStart && content[dataEnd - 1] === 0x0d) dataEnd -= 1;

  return {
    dataStart,
    dataEnd,
    nextCursor: endIdx + endStreamKeyword.length,
  };
}

function decodePdfStreamText(
  rawStream: Buffer,
  dictWindow: string,
  maxInflate: number,
): { text: string; usedFlate: boolean } {
  const shouldInflate =
    dictWindow.includes("/FlateDecode") && rawStream.length > 0 && rawStream.length <= maxInflate;
  if (!shouldInflate) {
    return { text: rawStream.toString("latin1"), usedFlate: false };
  }
  try {
    return {
      text: zlib.inflateSync(rawStream, { maxOutputLength: maxInflate }).toString("latin1"),
      usedFlate: true,
    };
  } catch {
    // Some PDF generators omit the 2-byte zlib header; fall back to raw deflate before giving up
    try {
      return {
        text: zlib.inflateRawSync(rawStream, { maxOutputLength: maxInflate }).toString("latin1"),
        usedFlate: true,
      };
    } catch {
      return { text: rawStream.toString("latin1"), usedFlate: false };
    }
  }
}

function buildPlainPdfFallback(rawUtf8: string, maxTotalText: number): ExtractedDocument {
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
    .slice(0, maxTotalText);

  return {
    text: plainLines || rawUtf8.slice(0, maxTotalText),
    method: "pdf-plain-fallback",
    readableLength: plainLines.replace(/\s+/g, "").length,
  };
}

function extractPdfText(content: Buffer): ExtractedDocument {
  // Guard zlib decompression against zip bombs via bounded output size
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
    const slice = resolvePdfStreamSlice(content, sIdx, streamKeyword.length, endStreamKeyword);
    if (!slice) {
      if (content.indexOf(endStreamKeyword, sIdx + streamKeyword.length) === -1) break;
      cursor = sIdx + streamKeyword.length;
      continue;
    }

    const dictWindow = content.subarray(Math.max(0, sIdx - 256), sIdx).toString("latin1");
    const decoded = decodePdfStreamText(content.subarray(slice.dataStart, slice.dataEnd), dictWindow, MAX_INFLATE);
    usedFlate = usedFlate || decoded.usedFlate;
    extractedLines.push(...extractPdfOperators(decoded.text));
    cursor = slice.nextCursor;
  }

  const rawUtf8 = content.toString("utf8");
  const combined = Array.from(new Set([...extractedLines, ...extractPdfOperators(rawUtf8)]))
    .join("\n")
    .slice(0, MAX_TOTAL_TEXT);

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

  return buildPlainPdfFallback(rawUtf8, MAX_TOTAL_TEXT);
}

function extractPngText(content: Buffer): ExtractedDocument {
  const chunks: string[] = [];
  let offset = 8; // skip 8-byte PNG signature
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
          // Ignore malformed compressed PNG text chunks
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

/**
 * Extracts machine-readable text from PDF streams (including FlateDecode),
 * PNG metadata chunks (tEXt/iTXt/zTXt), or JPEG embedded printable strings.
 */
export function extractOfferText(content: Buffer, mediaType: string): ExtractedDocument {
  if (mediaType === "application/pdf") {
    return extractPdfText(content);
  }
  if (mediaType === "image/png") {
    return extractPngText(content);
  }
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

function extractCompensationFields(text: string): {
  salary: ParsedAmount;
  bonusMinor: number | null;
  joiningBonusMinor: number | null;
} {
  const salaryMatch = /(?:salary|ctc|base)[^\n]{0,40}/i.exec(text);
  const salary = parseAmount(salaryMatch ? salaryMatch[0] : "");
  const bonusMatch = /(?:annual\s+bonus|performance\s+bonus|bonus)[^\n]{0,40}/i.exec(text);
  const bonus = bonusMatch ? parseAmount(bonusMatch[0]) : null;
  const joiningMatch = /(?:joining\s+bonus|sign[- ]?on\s+bonus)[^\n]{0,40}/i.exec(text);
  const joiningBonus = joiningMatch ? parseAmount(joiningMatch[0]) : null;
  return {
    salary,
    bonusMinor: bonus?.minor_units ?? null,
    joiningBonusMinor: joiningBonus?.minor_units ?? null,
  };
}

function collectMissingFields(params: {
  baseMinor: number | null;
  employer: string | null;
  designation: string | null;
  hasSenderEmail: boolean;
}): string[] {
  const missing: string[] = [];
  if (params.baseMinor === null) missing.push("base_compensation");
  if (!params.employer) missing.push("employer");
  if (!params.designation) missing.push("designation");
  if (!params.hasSenderEmail) missing.push("sender_email");
  return missing;
}

const DATE_VALUE_GROUP = "([0-9]{4}-[0-9]{2}-[0-9]{2}|[0-9]{1,2}\\s+[A-Za-z]{3,9}\\s+[0-9]{4})";
const PAYMENT_SCAM_RE =
  /\b(?:registration\s+fee|security\s+deposit|pay\s+to\s+confirm|processing\s+charge|refundable\s+deposit|joining\s+fee|training\s+fee|equipment\s+fee)\b/i;

const FREE_EMAIL_DOMAINS = new Set([
  "gmail.com",
  "yahoo.com",
  "outlook.com",
  "hotmail.com",
  "yahoo.in",
  "icloud.com",
  "protonmail.com",
  "rediffmail.com",
]);

function selectSenderEmailDomain(text: string): string | null {
  const labeledMatch = /^(?:from|sender|contact|hr|recruiter|issued\s+by)\s*[:-]\s*[^\n]*?@([A-Za-z0-9.-]+\.[A-Za-z]{2,})/im.exec(text);
  if (labeledMatch?.[1]) {
    return labeledMatch[1].toLowerCase();
  }
  const domains = Array.from(text.matchAll(/[A-Za-z0-9._%+-]+@([A-Za-z0-9.-]+\.[A-Za-z]{2,})/g))
    .map((m) => m[1]?.toLowerCase())
    .filter((d): d is string => Boolean(d));
  if (domains.length === 0) return null;
  // Prefer a corporate domain when a letter lists both the candidate's personal email and company HR contact.
  return domains.find((d) => !FREE_EMAIL_DOMAINS.has(d)) ?? domains[0];
}

/**
 * Parses structured recruitment offer attributes (employer, candidate, role, compensation,
 * dates, equity, sender domain, and upfront-fee scam indicators) from extracted text.
 */
export function parsedFields(text: string): Record<string, unknown> {
  const { salary, bonusMinor, joiningBonusMinor } = extractCompensationFields(text);
  const emailDomain = selectSenderEmailDomain(text);
  const explicitEmployer = extractLineField(text, /^(?:employer|company|organization)\s*[:-]\s*(.+)$/im);
  const domainRoot = emailDomain?.split(".")[0];
  const employer = explicitEmployer ?? (domainRoot ? domainRoot.charAt(0).toUpperCase() + domainRoot.slice(1) : null);

  const candidateName =
    extractLineField(text, /^(?:candidate(?:\s+name)?|offered\s+to|name)\s*[:-]\s*(.+)$/im) ??
    extractLineField(text, /^dear\s+([A-Za-z][A-Za-z .'-]{1,60}),?$/im);
  const designation = extractLineField(text, /^(?:designation|role|position|title|job\s+title)\s*[:-]\s*(.+)$/im);
  const equity = extractLineField(text, /^(?:equity|esop|rsu|stock\s+options)\s*[:-]\s*(.+)$/im);
  const issueDate = extractLineField(text, new RegExp(`(?:issue\\s+date|date\\s+of\\s+offer|dated?)\\s*[:-]\\s*${DATE_VALUE_GROUP}`, "im"));
  const joiningDate = extractLineField(text, new RegExp(`(?:joining\\s+date|start\\s+date|doj)\\s*[:-]\\s*${DATE_VALUE_GROUP}`, "im"));

  const result: Record<string, unknown> = {
    base_minor: salary.minor_units,
    currency: salary.currency,
    confidence: salary.confidence,
    unparseable_reason: salary.reason,
    email_domain: emailDomain,
    payment_language: PAYMENT_SCAM_RE.test(text),
    employer,
    candidate_name: candidateName,
    designation,
    issue_date: issueDate,
    joining_date: joiningDate,
    equity,
    frequency: salary.minor_units !== null ? "ANNUAL" : null,
    missing_fields: collectMissingFields({
      baseMinor: salary.minor_units,
      employer,
      designation,
      hasSenderEmail: Boolean(emailDomain),
    }),
  };
  if (bonusMinor !== null) result.bonus_minor = bonusMinor;
  if (joiningBonusMinor !== null) result.joining_bonus_minor = joiningBonusMinor;
  return result;
}
