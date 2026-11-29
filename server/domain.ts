/**
 * Structured domain error translated by Express error middleware into RFC 9457 Problem JSON.
 */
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

export interface BlacklistGates {
  evidence_verified: boolean;
  corroborated: boolean;
  moderator_is_independent: boolean;
  notice_window_elapsed: boolean;
  rationale: string;
}

/**
 * Aggregates weighted fraud and integrity signals into a bounded [0, 100] risk score
 * and Green/Yellow/Red trust classification. Any HARD_RED_FLAG forces RED immediately.
 */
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

/**
 * Validates and executes Pay Passport consent lifecycle transitions.
 */
export function transitionConsent(current: ConsentState, target: ConsentState): ConsentState {
  if (!CONSENT_TRANSITIONS[current].has(target)) {
    throw new DomainError(409, "Invalid state", `Cannot transition consent from ${current} to ${target}.`);
  }
  return target;
}

/**
 * Checks whether a Pay Passport consent record is still active and within its expiry window.
 */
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

/**
 * Enforces moderation state transitions and non-bypassable blacklisting gates:
 * verified evidence hash, multi-reporter corroboration, independent moderator,
 * elapsed notice window, and recorded rationale.
 */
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

export { renderOfferPdf, renderVerificationQrSvg } from "./artifacts.js";
export {
  extractOfferText,
  parseAmount,
  parsedFields,
  safeExtension,
  safeParseJsonObject,
  validateUpload,
  type ExtractedDocument,
  type ParsedAmount,
} from "./extraction.js";
export {
  canonicalizeText,
  hammingDistance,
  lshBands,
  sha256Fingerprint,
  simhash64,
} from "./similarity.js";
