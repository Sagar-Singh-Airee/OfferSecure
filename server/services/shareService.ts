import crypto from "node:crypto";
import { MAX_CONSENT_DAYS, MS_PER_DAY, type ShareFieldName, type ShareMode } from "../../shared/constants.js";
import type { AppSettings } from "../config.js";
import { decryptEnvelope, encryptEnvelope, randomToken, tokenHash } from "../crypto.js";
import { consentIsActive, DomainError, safeParseJsonObject, transitionConsent } from "../domain.js";
import type { AppStore, User } from "../store.js";
import { getOwnedOffer } from "./domainGuards.js";

const SOURCE_FIELD_KEYS: Partial<Record<ShareFieldName, string>> = {
  base: "base_minor",
  bonus: "bonus_minor",
  joining_bonus: "joining_bonus_minor",
};

/**
 * Creates a field-scoped, time-bounded, view-capped encrypted Pay Passport share link.
 */
export function createPayPassportShare(
  user: User,
  input: {
    offer_id: string;
    recipient: string;
    fields: Array<{ name: ShareFieldName; mode: ShareMode }>;
    expires_at: string;
    view_cap: number;
  },
  settings: AppSettings,
  appStore: AppStore,
) {
  const expiryDate = new Date(input.expires_at);
  if (Number.isNaN(expiryDate.getTime())) {
    throw new DomainError(422, "Invalid expiry", "A valid expiry timestamp is required.");
  }

  const offer = getOwnedOffer(input.offer_id, user, appStore);
  if (offer.state !== "VERIFIED" && offer.state !== "PARSED") {
    throw new DomainError(409, "Offer cannot be shared", "Only parsed or verified offers can enter the passport.");
  }

  const now = new Date();
  if (expiryDate <= now || expiryDate.getTime() > now.getTime() + MAX_CONSENT_DAYS * MS_PER_DAY) {
    throw new DomainError(422, "Invalid expiry", `Consent must expire within ${MAX_CONSENT_DAYS} days.`);
  }

  const parsed = safeParseJsonObject(offer.parsed_json);
  const fieldMap: Record<string, string> = {};
  const rawValues: Record<string, unknown> = {};
  for (const item of input.fields) {
    fieldMap[item.name] = item.mode;
    const src = SOURCE_FIELD_KEYS[item.name] ?? item.name;
    if (src in parsed) {
      rawValues[item.name] = parsed[src];
    }
  }

  const token = randomToken(32);
  const consentId = crypto.randomUUID();
  appStore.addConsent({
    id: consentId,
    owner_id: user.id,
    offer_id: offer.id,
    recipient: input.recipient,
    fields_json: JSON.stringify(fieldMap),
    encrypted_values: encryptEnvelope(
      Buffer.from(JSON.stringify(rawValues), "utf8"),
      settings,
      Buffer.from(user.id),
    ),
    token_hash: tokenHash(token),
    state: "ACTIVE",
    expires_at: expiryDate,
    view_count: 0,
    view_cap: input.view_cap,
    created_at: now,
    revoked_at: null,
  });
  appStore.appendAudit(user.id, "share.created", { consent_id: consentId, offer_id: offer.id });

  return {
    id: consentId,
    share_token: token,
    expires_at: expiryDate.toISOString(),
    warning: "Share token is returned once. Store it safely.",
  };
}

/**
 * Lists Pay Passport shares belonging to the authenticated candidate with pagination.
 */
export function listOwnerShares(userId: string, limit: number, offset: number, appStore: AppStore) {
  const allOwned = appStore.listConsentsForOwner(userId);
  const items = allOwned.slice(offset, offset + limit).map((consent) => ({
    id: consent.id,
    offer_id: consent.offer_id,
    recipient: consent.recipient,
    state: consent.state,
    expires_at: consent.expires_at.toISOString(),
    view_count: consent.view_count,
    view_cap: consent.view_cap,
    fields: safeParseJsonObject(consent.fields_json) as Record<string, string>,
  }));
  return { items, total: allOwned.length, limit, offset };
}

/**
 * Redeems a Pay Passport share token, enforcing active state, expiry, and view-cap limits,
 * and applying exact, +/-10% masked range, or hidden transforms per authorized field.
 */
export function redeemShareToken(token: string, settings: AppSettings, appStore: AppStore) {
  const consent = appStore.findConsentByTokenHash(tokenHash(token));
  if (!consent) {
    throw new DomainError(404, "Not found", "Resource not found.");
  }

  const now = new Date();
  if (!consentIsActive(consent.state, consent.expires_at, now) || consent.view_count >= consent.view_cap) {
    throw new DomainError(410, "Share unavailable", "This share has expired, been revoked, or reached its view limit.");
  }

  const values = safeParseJsonObject(
    decryptEnvelope(consent.encrypted_values, settings, Buffer.from(consent.owner_id)).toString("utf8"),
  );
  const fields = safeParseJsonObject(consent.fields_json) as Record<string, string>;
  const disclosed: Record<string, unknown> = {};

  for (const [name, mode] of Object.entries(fields)) {
    if (!(name in values)) continue;
    const val = values[name];
    if (mode === "HIDDEN") {
      disclosed[name] = "Hidden by candidate";
    } else if (mode === "RANGE" && typeof val === "number") {
      const span = Math.max(1_000, Math.floor(val / 10));
      disclosed[name] = { minimum_minor: Math.max(0, val - span), maximum_minor: val + span };
    } else {
      disclosed[name] = val;
    }
  }

  consent.view_count += 1;
  appStore.saveConsent(consent);
  appStore.appendAudit(null, "share.viewed", { consent_id: consent.id });

  return { fields: disclosed };
}

/**
 * Immediately revokes an active Pay Passport share owned by the requesting candidate.
 */
export function revokeOwnerShare(userId: string, consentId: string, appStore: AppStore): void {
  const consent = appStore.consents.get(consentId);
  if (!consent || consent.owner_id !== userId) {
    throw new DomainError(404, "Not found", "Resource not found.");
  }
  consent.state = transitionConsent(consent.state, "REVOKED");
  consent.revoked_at = new Date();
  appStore.saveConsent(consent);
  appStore.appendAudit(userId, "share.revoked", { consent_id: consent.id });
}
