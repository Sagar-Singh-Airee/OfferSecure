import path from "node:path";
import { ALLOWED_UPLOAD_EXTENSIONS, BLOCKED_JSON_KEYS, FREE_EMAIL_DOMAINS } from "./constants.js";
export { extractOfferText, validateUpload } from "./extraction/documentDecoder.js";

interface ParsedAmount {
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

const AMOUNT_NUMBER_RE = /\d+(?:,\d{2,3})*(?:\.\d{1,2})?/;
const CURRENCY_PREFIX_RE = /(?:₹|\$|€|£|\b(?:rs\.?|inr|usd|eur|gbp))$/i;
const UNIT_SUFFIX_RE = /^(lakh|lakhs|lpa|crore|crores)\b/i;

const DATE_VALUE_RE = /^(\d{4}-\d{2}-\d{2}|\d{1,2} [a-z]{3,9} \d{4})/i;
const PAYMENT_SCAM_PHRASES = [
  "registration fee",
  "security deposit",
  "pay to confirm",
  "processing charge",
  "refundable deposit",
  "joining fee",
  "training fee",
  "equipment fee",
] as const;

const SENDER_EMAIL_LABELS = new Set(["from", "sender", "contact", "hr", "recruiter", "issued by"]);
const EMPLOYER_LABELS = new Set(["employer", "company", "organization"]);
const CANDIDATE_LABELS = new Set(["candidate", "candidate name", "offered to", "name"]);
const DESIGNATION_LABELS = new Set(["designation", "role", "position", "title", "job title"]);
const EQUITY_LABELS = new Set(["equity", "esop", "rsu", "stock options"]);
const ISSUE_DATE_LABELS = new Set(["issue date", "date of offer", "date", "dated"]);
const JOINING_DATE_LABELS = new Set(["joining date", "start date", "doj"]);

function hasPaymentScamLanguage(text: string): boolean {
  const normalized = ` ${text.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()} `;
  return PAYMENT_SCAM_PHRASES.some((phrase) => normalized.includes(` ${phrase} `));
}

function resolveUnitMultiplier(unit: string): number {
  if (unit === "lakh" || unit === "lakhs" || unit === "lpa") {
    return 100_000;
  }
  if (unit === "crore" || unit === "crores") {
    return 10_000_000;
  }
  return 1;
}

function resolveCurrencyConfidence(rawCurrency: string, defaultCurrency: string | null): number {
  if (rawCurrency) return 0.98;
  if (defaultCurrency) return 0.6;
  return 0.35;
}

function trimEdgePunctuation(raw: string): string {
  const isTrimChar = (ch: string): boolean =>
    ch === " " || ch === ":" || ch === "," || ch === "\t" || ch === "\r" || ch === "-";
  let start = 0;
  let end = raw.length;
  while (start < end && isTrimChar(raw[start])) start += 1;
  while (end > start && isTrimChar(raw[end - 1])) end -= 1;
  return raw.slice(start, end);
}

function extractEmailDomainsFromLine(line: string): string[] {
  const domains: string[] = [];
  const tokens = line.toLowerCase().split(/[\s<>,;()"'[\]]+/);
  for (const token of tokens) {
    const atIdx = token.indexOf("@");
    if (atIdx <= 0 || atIdx === token.length - 1) continue;
    const domain = token.slice(atIdx + 1);
    if (/^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(domain)) {
      domains.push(domain);
    }
  }
  return domains;
}

function findLabeledLineValue(lines: readonly string[], labels: ReadonlySet<string>): string | null {
  for (const line of lines) {
    const trimmed = line.trim();
    const sepMatch = /^([a-z ]{2,24})[ \t]{0,4}[:-](.+)$/i.exec(trimmed);
    if (!sepMatch) continue;
    const label = sepMatch[1].trim().toLowerCase();
    if (!labels.has(label)) continue;
    const cleaned = trimEdgePunctuation(sepMatch[2]);
    if (cleaned) {
      return cleaned.slice(0, 120);
    }
  }
  return null;
}

function extractDateFromLabeledLines(lines: readonly string[], labels: ReadonlySet<string>): string | null {
  const value = findLabeledLineValue(lines, labels);
  if (!value) return null;
  const collapsed = value.replace(/[ \t]+/g, " ");
  const dateMatch = DATE_VALUE_RE.exec(collapsed);
  return dateMatch?.[1] ?? null;
}

function extractDearCandidateName(lines: readonly string[]): string | null {
  for (const line of lines) {
    const match = /^dear[ \t]+([a-z][a-z .'-]{1,60})$/i.exec(line.trim());
    if (!match?.[1]) continue;
    const cleaned = trimEdgePunctuation(match[1]);
    if (cleaned) {
      return cleaned.slice(0, 120);
    }
  }
  return null;
}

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
  const normalized = value.replace(/[ \t]+/g, " ");
  const match = AMOUNT_NUMBER_RE.exec(normalized);
  if (!match) {
    return { minor_units: null, currency: null, confidence: 0.0, reason: "No amount found" };
  }
  const numericStr = match[0].replace(/,/g, "");
  const numeric = Number(numericStr);
  if (!Number.isFinite(numeric)) {
    return { minor_units: null, currency: null, confidence: 0.0, reason: "Invalid numeric amount" };
  }
  const prefix = normalized.slice(0, match.index).trimEnd();
  const suffix = normalized.slice(match.index + match[0].length).trimStart();
  const currencyMatch = CURRENCY_PREFIX_RE.exec(prefix);
  const unitMatch = UNIT_SUFFIX_RE.exec(suffix);
  const unit = (unitMatch?.[1] ?? "").toLowerCase();
  const multiplier = resolveUnitMultiplier(unit);
  const rawCurrency = (currencyMatch?.[0] ?? "").toLowerCase();
  const currency = CURRENCIES[rawCurrency] ?? defaultCurrency;
  const confidence = resolveCurrencyConfidence(rawCurrency, defaultCurrency);
  return {
    minor_units: Math.round(numeric * multiplier * 100),
    currency,
    confidence,
    reason: currency ? null : "Currency ambiguous",
  };
}

function extractCompensationFields(text: string): {
  salary: ParsedAmount;
  bonusMinor: number | null;
  joiningBonusMinor: number | null;
} {
  const salaryMatch = /(?:salary|ctc|base)[^\n]{0,40}/i.exec(text);
  const salary = parseAmount(salaryMatch ? salaryMatch[0] : "");
  const bonusMatch = /(?:annual[ \t]+bonus|performance[ \t]+bonus|bonus)[^\n]{0,40}/i.exec(text);
  const bonus = bonusMatch ? parseAmount(bonusMatch[0]) : null;
  const joiningMatch = /(?:joining[ \t]+bonus|sign[- ]?on[ \t]+bonus)[^\n]{0,40}/i.exec(text);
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

function selectSenderEmailDomain(lines: readonly string[]): string | null {
  for (const line of lines) {
    const val = findLabeledLineValue([line], SENDER_EMAIL_LABELS);
    if (!val) continue;
    const labeledDomains = extractEmailDomainsFromLine(val);
    if (labeledDomains.length > 0) {
      return labeledDomains[0];
    }
  }
  const domains: string[] = [];
  for (const line of lines) {
    domains.push(...extractEmailDomainsFromLine(line));
  }
  if (domains.length === 0) return null;
  // Prefer a corporate domain when a letter lists both the candidate's personal email and company HR contact.
  return domains.find((d) => !FREE_EMAIL_DOMAINS.has(d)) ?? domains[0];
}

/**
 * Parses structured recruitment offer attributes (employer, candidate, role, compensation,
 * dates, equity, sender domain, and upfront-fee scam indicators) from extracted text.
 */
export function parsedFields(text: string): Record<string, unknown> {
  const lines = text.split(/\r?\n/);
  const { salary, bonusMinor, joiningBonusMinor } = extractCompensationFields(text);
  const emailDomain = selectSenderEmailDomain(lines);
  const explicitEmployer = findLabeledLineValue(lines, EMPLOYER_LABELS);
  const domainRoot = emailDomain?.split(".")[0];
  const employer = explicitEmployer ?? (domainRoot ? domainRoot.charAt(0).toUpperCase() + domainRoot.slice(1) : null);

  const candidateName = findLabeledLineValue(lines, CANDIDATE_LABELS) ?? extractDearCandidateName(lines);
  const designation = findLabeledLineValue(lines, DESIGNATION_LABELS);
  const equity = findLabeledLineValue(lines, EQUITY_LABELS);
  const issueDate = extractDateFromLabeledLines(lines, ISSUE_DATE_LABELS);
  const joiningDate = extractDateFromLabeledLines(lines, JOINING_DATE_LABELS);

  const result: Record<string, unknown> = {
    base_minor: salary.minor_units,
    currency: salary.currency,
    confidence: salary.confidence,
    unparseable_reason: salary.reason,
    email_domain: emailDomain,
    payment_language: hasPaymentScamLanguage(text),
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
