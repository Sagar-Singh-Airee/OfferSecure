import crypto from "node:crypto";
import type { AppSettings } from "../config.js";
import {
  BASE_KNOWN_DOMAINS,
  FREE_EMAIL_DOMAINS,
  MIN_READABLE_EXTRACTION_CHARS,
  SIGNAL_WEIGHTS,
} from "../constants.js";
import { encryptEnvelope } from "../crypto.js";
import {
  DomainError,
  assess,
  extractOfferText,
  hammingDistance,
  lshBands,
  parsedFields,
  safeExtension,
  safeParseJsonObject,
  sha256Fingerprint,
  simhash64,
  validateUpload,
  type Signal,
  type TrustLevel,
} from "../domain.js";
import { runOptionalOcr } from "../ocr.js";
import type { AppStore, Offer, User } from "../store.js";
import { getOwnedOffer, issuerSignatureValid } from "./domainGuards.js";

function isTrustedDomain(domain: string, appStore: AppStore, env: string): boolean {
  const registeredCo = appStore.findCompanyByDomain(domain);
  if (registeredCo && registeredCo.domain_verified && !registeredCo.key_revoked) {
    return true;
  }
  if (BASE_KNOWN_DOMAINS.has(domain)) {
    return true;
  }
  return env !== "production" && domain === "acme.test";
}

function evaluateDomainSignal(domain: string | null, appStore: AppStore, env: string): Signal {
  if (!domain) {
    return {
      name: "domain",
      weight: SIGNAL_WEIGHTS.DOMAIN_MISSING,
      level: "RISK",
      evidence: "missing",
      explanation: "No corporate email domain was extracted from the offer.",
    };
  }
  if (FREE_EMAIL_DOMAINS.has(domain)) {
    return {
      name: "domain",
      weight: SIGNAL_WEIGHTS.DOMAIN_FREE_EMAIL,
      level: "HARD_RED_FLAG",
      evidence: domain,
      explanation: `A free-mail domain (${domain}) was used for a corporate offer — a strong fraud indicator.`,
    };
  }
  if (!isTrustedDomain(domain, appStore, env)) {
    return {
      name: "domain",
      weight: SIGNAL_WEIGHTS.DOMAIN_UNREGISTERED,
      level: "RISK",
      evidence: domain,
      explanation: `The issuing domain (${domain}) is not registered in the verified company directory.`,
    };
  }
  return {
    name: "domain",
    weight: SIGNAL_WEIGHTS.DOMAIN_VERIFIED,
    level: "POSITIVE",
    evidence: domain,
    explanation: "Email domain matches a registered and verified company.",
  };
}

function evaluateDuplicateSignal(
  offer: Offer,
  candidates: Offer[],
  simhashDistanceThreshold: number,
): Signal {
  if (candidates.some((other) => other.fingerprint === offer.fingerprint)) {
    return {
      name: "duplicate",
      weight: SIGNAL_WEIGHTS.DUPLICATE_EXACT,
      level: "RISK",
      evidence: "exact",
      explanation:
        "This document's exact text was already uploaded by another account — potential offer recycling.",
    };
  }
  if (candidates.some((other) => hammingDistance(other.simhash, offer.simhash) <= simhashDistanceThreshold)) {
    return {
      name: "duplicate",
      weight: SIGNAL_WEIGHTS.DUPLICATE_NEAR,
      level: "RISK",
      evidence: "near",
      explanation:
        "A near-identical offer was found across accounts. Review differences carefully before accepting.",
    };
  }
  return {
    name: "duplicate",
    weight: SIGNAL_WEIGHTS.DUPLICATE_NONE,
    level: "NEUTRAL",
    evidence: "none",
    explanation: "No matching or near-duplicate document found across the platform.",
  };
}

function evaluateSignatureSignal(offer: Offer, appStore: AppStore): Signal {
  if (offer.state === "REVOKED") {
    return {
      name: "issuer_signature",
      weight: SIGNAL_WEIGHTS.SIGNATURE_INVALID_OR_REVOKED,
      level: "HARD_RED_FLAG",
      evidence: "revoked",
      explanation: "The issuing company has revoked this offer — it is no longer valid.",
    };
  }
  if (issuerSignatureValid(offer, appStore)) {
    return {
      name: "issuer_signature",
      weight: SIGNAL_WEIGHTS.SIGNATURE_VALID,
      level: "POSITIVE",
      evidence: "valid",
      explanation:
        "The Ed25519 issuer signature is cryptographically valid and the signing key is active.",
    };
  }
  return {
    name: "issuer_signature",
    weight: SIGNAL_WEIGHTS.SIGNATURE_INVALID_OR_REVOKED,
    level: "HARD_RED_FLAG",
    evidence: "invalid",
    explanation: "The issuer signature could not be verified against the company's current public key.",
  };
}

/**
 * Evaluates all deterministic fraud, readability, duplicate LSH, payment-request,
 * and cryptographic signature signals for an uploaded or HR-issued offer.
 */
export function evaluateOfferSignals(
  offer: Offer,
  owner: User,
  appStore: AppStore,
  settings: AppSettings,
): Signal[] {
  const parsed = safeParseJsonObject(offer.parsed_json);
  const candidates = appStore.findCrossAccountLshCandidates(owner.id, lshBands(offer.simhash));
  const issuingCompany = offer.company_id ? appStore.companies.get(offer.company_id) : undefined;
  const domain =
    typeof parsed.email_domain === "string"
      ? parsed.email_domain
      : issuingCompany?.domain ?? null;

  const signals: Signal[] = [evaluateDomainSignal(domain, appStore, settings.env)];

  if (domain && appStore.hasBlacklistedDomain(domain)) {
    signals.push({
      name: "blacklist",
      weight: SIGNAL_WEIGHTS.BLACKLIST_MATCH,
      level: "HARD_RED_FLAG",
      evidence: domain,
      explanation: `The sender domain (${domain}) is associated with a confirmed blacklisted fraud report.`,
    });
  }

  if (
    typeof parsed.extraction_chars === "number" &&
    parsed.extraction_chars < MIN_READABLE_EXTRACTION_CHARS &&
    !offer.issuer_signature
  ) {
    const ocrStatus = typeof parsed.ocr_status === "string" ? parsed.ocr_status : "UNAVAILABLE";
    signals.push({
      name: "document_readability",
      weight: SIGNAL_WEIGHTS.LOW_READABILITY,
      level: "RISK",
      evidence: `${parsed.extraction_chars} chars (OCR: ${ocrStatus})`,
      explanation:
        "Little or no machine-readable text could be extracted; upload a text-selectable PDF or configure external OCR for scanned documents.",
    });
  }

  signals.push(evaluateDuplicateSignal(offer, candidates, settings.simhashDistanceThreshold));

  if (parsed.payment_language) {
    signals.push({
      name: "payment_request",
      weight: SIGNAL_WEIGHTS.PAYMENT_REQUEST,
      level: "HARD_RED_FLAG",
      evidence: "matched",
      explanation:
        "This offer demands an upfront payment, deposit, or fee — the defining indicator of an employment scam.",
    });
  }

  if (offer.issuer_signature) {
    signals.push(evaluateSignatureSignal(offer, appStore));
  }

  return signals;
}

/**
 * Validates, extracts text (plus optional OCR), hashes, encrypts, and persists an uploaded offer.
 */
export async function ingestUploadedOffer(
  file: Express.Multer.File,
  user: User,
  settings: AppSettings,
  appStore: AppStore,
): Promise<{ id: string; state: Offer["state"]; message: string }> {
  const validated = validateUpload(file.buffer, settings.uploadMaxBytes);
  const extracted = extractOfferText(validated.content, validated.mediaType);
  const ocr = await runOptionalOcr(
    validated.content,
    validated.mediaType,
    extracted.readableLength,
    settings,
  );
  const text = ocr.status === "COMPLETED" && ocr.text ? ocr.text : extracted.text;
  const extractionMethod = ocr.status === "COMPLETED" ? ocr.provider : extracted.method;
  const extractionChars =
    ocr.status === "COMPLETED" ? text.replace(/\s+/g, "").length : extracted.readableLength;
  const fingerprint = sha256Fingerprint(text);
  const simhash = simhash64(text);

  const offer: Offer = {
    id: crypto.randomUUID(),
    owner_id: user.id,
    company_id: null,
    public_id: null,
    filename: safeExtension(file.originalname || "upload"),
    encrypted_blob: encryptEnvelope(validated.content, settings, Buffer.from(user.id)),
    fingerprint,
    simhash,
    simhash_bands: lshBands(simhash),
    state: "PARSED",
    trust_level: null,
    risk_score: null,
    parsed_json: JSON.stringify({
      ...parsedFields(text),
      extraction_method: extractionMethod,
      extraction_chars: extractionChars,
      ocr_status: ocr.status,
    }),
    assessment_json: "{}",
    issuer_signature: null,
    issued_at: null,
    revoked_at: null,
    created_at: new Date(),
  };

  appStore.addOffer(offer);
  appStore.appendAudit(user.id, "offer.uploaded", {
    offer_id: offer.id,
    fingerprint: offer.fingerprint,
    extraction_method: extractionMethod,
    ocr_status: ocr.status,
  });

  return {
    id: offer.id,
    state: offer.state,
    message: "Parsed. Run risk assessment to continue.",
  };
}

/**
 * Lists offers owned by the authenticated user with pagination metadata.
 */
export function listOwnedOffers(userId: string, limit: number, offset: number, appStore: AppStore) {
  const allOwned = appStore.listOffersForOwner(userId);
  const items = allOwned.slice(offset, offset + limit).map((item) => ({
    id: item.id,
    filename: item.filename,
    public_id: item.public_id,
    state: item.state,
    trust_level: item.trust_level,
    risk_score: item.risk_score,
    created_at: item.created_at.toISOString(),
  }));
  return { items, total: allOwned.length, limit, offset };
}

/**
 * Returns an owner-scoped offer detail record including parsed attributes.
 */
export function getOwnedOfferDetail(offerId: string, user: User, appStore: AppStore) {
  const offer = getOwnedOffer(offerId, user, appStore);
  return {
    id: offer.id,
    filename: offer.filename,
    public_id: offer.public_id,
    state: offer.state,
    trust_level: offer.trust_level,
    risk_score: offer.risk_score,
    created_at: offer.created_at.toISOString(),
    parsed: safeParseJsonObject(offer.parsed_json),
  };
}

/**
 * Runs deterministic fraud assessment on an owner-scoped offer and persists the scored state.
 */
export function assessOwnedOffer(
  offerId: string,
  user: User,
  settings: AppSettings,
  appStore: AppStore,
) {
  const offer = getOwnedOffer(offerId, user, appStore);
  const signals = evaluateOfferSignals(offer, user, appStore, settings);
  const result = assess(signals);

  offer.risk_score = result.risk_score;
  offer.trust_level = result.trust_level;
  offer.assessment_json = JSON.stringify({
    reasons: result.reasons,
    signals: signals.map((s) => ({ name: s.name, level: s.level, evidence: s.evidence })),
  });
  if (offer.state !== "REVOKED") {
    offer.state = result.trust_level === "RED" ? "FLAGGED" : "VERIFIED";
  }

  appStore.saveOffer(offer);
  appStore.appendAudit(user.id, "offer.verified", {
    offer_id: offer.id,
    risk_score: String(result.risk_score),
  });

  return {
    label: "Risk assessment",
    risk_score: result.risk_score,
    trust_level: result.trust_level,
    reasons: result.reasons,
    limit: "Signals are assistive; a signature proves issuance, not employer intent.",
  };
}

/**
 * Retrieves previously evaluated signals and reasons for an assessed offer.
 */
export function getOfferSignals(offerId: string, user: User, appStore: AppStore) {
  const offer = getOwnedOffer(offerId, user, appStore);
  const stored = safeParseJsonObject(offer.assessment_json) as {
    signals?: Array<{ name: string; level: string; evidence: string }>;
    reasons?: string[];
  };
  if (offer.trust_level === null || !stored.signals) {
    throw new DomainError(409, "Assessment not ready", "Run /verify first to generate a risk assessment.");
  }
  return {
    risk_score: offer.risk_score,
    trust_level: offer.trust_level,
    signals: stored.signals ?? [],
    reasons: stored.reasons ?? [],
  };
}

/**
 * Produces an assistive plain-language summary strictly from redacted signal reasons and scores.
 */
export function generateAiExplanation(offerId: string, user: User, settings: AppSettings, appStore: AppStore) {
  const offer = getOwnedOffer(offerId, user, appStore);
  if (offer.trust_level === null) {
    throw new DomainError(409, "Assessment not ready", "Run /verify first to generate a risk assessment.");
  }
  const stored = safeParseJsonObject(offer.assessment_json) as { reasons?: string[] };
  const reasons = stored.reasons ?? [];
  const trustLevel: TrustLevel = offer.trust_level;
  const riskScore = offer.risk_score ?? 0;
  const reason = reasons[0] ?? "No material risk signals were recorded.";
  const modeLabel = settings.aiExplanationsEnabled
    ? "local deterministic explainer (cloud fallback)"
    : "local deterministic explainer";

  return {
    summary: `This offer is marked ${trustLevel} with a risk score of ${riskScore}/100. Review: ${reason}`,
    provider: modeLabel,
    mode: modeLabel,
    disclaimer: "AI explanation is assistive only. It cannot verify an offer or make a fraud decision.",
  };
}
