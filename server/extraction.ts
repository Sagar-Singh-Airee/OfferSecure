import path from "node:path";
import { ALLOWED_UPLOAD_EXTENSIONS, BLOCKED_JSON_KEYS, FREE_EMAIL_DOMAINS } from "./constants.js";
export { extractOfferText, validateUpload, type ExtractedDocument } from "./extraction/documentDecoder.js";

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

const DATE_VALUE_GROUP = "([0-9]{4}-[0-9]{2}-[0-9]{2}|[0-9]{1,2}\\s+[A-Za-z]{3,9}\\s+[0-9]{4})";
const PAYMENT_SCAM_RE =
  /\b(?:registration\s+fee|security\s+deposit|pay\s+to\s+confirm|processing\s+charge|refundable\s+deposit|joining\s+fee|training\s+fee|equipment\s+fee)\b/i;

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
 * Extracts an allowlisted lowercase extension after stripping directory traversal segments.
 */
export function safeExtension(filename: string): string {
  const clean = path.basename(filename.replace(/\\/g, "/")).split("?")[0].replace(/\0/g, "");
  const ext = path.extname(clean).toLowerCase();
  return ALLOWED_UPLOAD_EXTENSIONS.has(ext) ? ext : "";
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
