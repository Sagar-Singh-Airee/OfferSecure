import { verifyEd25519 } from "../crypto.js";
import { DomainError, safeParseJsonObject } from "../domain.js";
import type { AppStore, Company, Offer, User } from "../store.js";

/**
 * Enforces owner-scoped access to an offer record, returning 404 on mismatch to prevent IDOR enumeration.
 */
export function getOwnedOffer(offerId: string, owner: User, appStore: AppStore): Offer {
  const offer = appStore.offers.get(offerId);
  if (!offer || offer.owner_id !== owner.id) {
    throw new DomainError(404, "Not found", "Resource not found.");
  }
  return offer;
}

/**
 * Resolves the issuing Company linked to an authenticated HR_ADMIN user,
 * throwing explicit domain errors when onboarding is incomplete.
 */
export function getHrCompany(user: User, appStore: AppStore): Company {
  if (!user.company_id) {
    throw new DomainError(409, "Company required", "No company is associated with this HR account.");
  }
  const company = appStore.companies.get(user.company_id);
  if (!company) {
    throw new DomainError(404, "Not found", "Resource not found.");
  }
  return company;
}

/**
 * Produces a canonical sorted-key UTF-8 payload for deterministic Ed25519 offer signing and verification.
 */
export function canonicalOfferPayload(offer: Offer): Buffer {
  const parsed = safeParseJsonObject(offer.parsed_json);
  const sortKeys = (obj: unknown): unknown => {
    if (Array.isArray(obj)) return obj.map(sortKeys);
    if (obj && typeof obj === "object") {
      const sorted: Record<string, unknown> = {};
      for (const key of Object.keys(obj as Record<string, unknown>).sort()) {
        sorted[key] = sortKeys((obj as Record<string, unknown>)[key]);
      }
      return sorted;
    }
    return obj;
  };
  return Buffer.from(
    JSON.stringify(
      sortKeys({
        company_id: offer.company_id,
        offer_id: offer.id,
        parsed,
        public_id: offer.public_id,
      }),
    ),
    "utf8",
  );
}

/**
 * Verifies an offer's Ed25519 signature against the issuing company's active or archived unrevoked key version.
 */
export function issuerSignatureValid(offer: Offer, appStore: AppStore): boolean {
  if (!offer.company_id || !offer.issuer_signature) return false;
  const company = appStore.companies.get(offer.company_id);
  if (!company || company.key_revoked) return false;
  const payload = canonicalOfferPayload(offer);
  const currentVersion = company.key_version ?? 1;
  const offerVersion = offer.key_version ?? currentVersion;
  if (offerVersion === currentVersion) {
    return verifyEd25519(company.public_key, payload, offer.issuer_signature);
  }
  const archived = company.previous_public_keys?.find((k) => k.version === offerVersion);
  return Boolean(archived && !archived.revoked && verifyEd25519(archived.public_key, payload, offer.issuer_signature));
}

/**
 * Fetches an issuer-signed offer for PDF/QR artifact download, scoped to the candidate owner or issuing company HR admin.
 */
export function getIssuedOfferForArtifact(
  user: User,
  offerId: string,
  appStore: AppStore,
): { offer: Offer; company: Company } {
  const offer = appStore.offers.get(offerId);
  if (!offer || !offer.company_id || !offer.public_id) {
    throw new DomainError(404, "Not found", "Resource not found.");
  }
  const isOwner = offer.owner_id === user.id;
  const isTenantHr = user.role === "HR_ADMIN" && user.company_id === offer.company_id;
  if (!isOwner && !isTenantHr) {
    throw new DomainError(404, "Not found", "Resource not found.");
  }
  const company = appStore.companies.get(offer.company_id);
  if (!company) {
    throw new DomainError(404, "Not found", "Resource not found.");
  }
  return { offer, company };
}
