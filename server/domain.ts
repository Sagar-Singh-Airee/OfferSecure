import {
  BLACKLIST_TRANSITIONS,
  CONSENT_TRANSITIONS,
  type BlacklistState,
  type ConsentState,
  type OfferState,
  type Role,
  type SignalLevel,
  type TrustLevel,
} from "../shared/constants.js";
import { RED_RISK_THRESHOLD, RISK_SCORE_MAX, RISK_SCORE_MIN } from "./constants.js";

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

export type {
  BlacklistState,
  ConsentState,
  OfferState,
  Role,
  TrustLevel,
};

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
function resolveTrustLevel(hardFlag: boolean, boundedScore: number, signed: boolean): TrustLevel {
  if (hardFlag || boundedScore >= RED_RISK_THRESHOLD) {
    return "RED";
  }
  return signed ? "GREEN" : "YELLOW";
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
  const bounded = Math.max(RISK_SCORE_MIN, Math.min(RISK_SCORE_MAX, score));
  const hardFlag = signals.some((s) => s.level === "HARD_RED_FLAG");
  const signed = signals.some((s) => s.name === "issuer_signature" && s.level === "POSITIVE");
  const trustLevel = resolveTrustLevel(hardFlag, bounded, signed);
  const reasons = signals.filter((s) => s.level !== "NEUTRAL").map((s) => s.explanation);
  return { risk_score: bounded, trust_level: trustLevel, reasons };
}

/**
 * Validates and executes Pay Passport consent lifecycle transitions.
 */
export function transitionConsent(current: ConsentState, target: ConsentState): ConsentState {
  if (!CONSENT_TRANSITIONS[current].includes(target)) {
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
  if (!BLACKLIST_TRANSITIONS[current].includes(target)) {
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
} from "./extraction.js";
export {
  hammingDistance,
  lshBands,
  sha256Fingerprint,
  simhash64,
} from "./similarity.js";
