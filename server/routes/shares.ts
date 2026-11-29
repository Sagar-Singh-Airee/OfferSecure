import crypto from "node:crypto";
import express, { type Request, type Response } from "express";
import type { AppSettings } from "../config.js";
import { decryptEnvelope, encryptEnvelope, randomToken, tokenHash } from "../crypto.js";
import { consentIsActive, DomainError, safeParseJsonObject, transitionConsent } from "../domain.js";
import { getOwnedOffer, requireRoles } from "../http.js";
import type { AppStore } from "../store.js";
import {
  createShareSchema,
  paginationQuerySchema,
  parseWithSchema,
  uuidSchema,
} from "../validation.js";

/**
 * Registers consent-based Pay Passport creation, retrieval, view-cap enforcement, and revocation routes.
 */
export function createSharesRouter(settings: AppSettings, appStore: AppStore): express.Router {
  const router = express.Router();

  router.post("/shares", (req: Request, res: Response) => {
    const user = requireRoles(req, settings, appStore, "CANDIDATE");
    const { offer_id, recipient, fields, expires_at, view_cap } = parseWithSchema(
      createShareSchema,
      req.body ?? {},
    );
    const expiryDate = new Date(expires_at);
    if (Number.isNaN(expiryDate.getTime())) {
      throw new DomainError(422, "Invalid expiry", "A valid expiry timestamp is required.");
    }

    const offer = getOwnedOffer(offer_id, user, appStore);
    if (offer.state !== "VERIFIED" && offer.state !== "PARSED") {
      throw new DomainError(409, "Offer cannot be shared", "Only parsed or verified offers can enter the passport.");
    }
    const now = new Date();
    if (expiryDate <= now || expiryDate.getTime() > now.getTime() + 30 * 86_400 * 1000) {
      throw new DomainError(422, "Invalid expiry", "Consent must expire within 30 days.");
    }

    const parsed = safeParseJsonObject(offer.parsed_json);
    const sourceNames: Record<string, string> = {
      base: "base_minor",
      bonus: "bonus_minor",
      joining_bonus: "joining_bonus_minor",
    };
    const fieldMap: Record<string, string> = {};
    const rawValues: Record<string, unknown> = {};
    for (const item of fields) {
      fieldMap[item.name] = item.mode;
      const src = sourceNames[item.name] ?? item.name;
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
      recipient,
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
      view_cap,
      created_at: now,
      revoked_at: null,
    });
    appStore.appendAudit(user.id, "share.created", { consent_id: consentId, offer_id: offer.id });
    res.status(201).json({
      id: consentId,
      share_token: token,
      expires_at: expiryDate.toISOString(),
      warning: "Share token is returned once. Store it safely.",
    });
  });

  router.get("/shares", (req: Request, res: Response) => {
    const user = requireRoles(req, settings, appStore, "CANDIDATE");
    const { limit, offset } = parseWithSchema(paginationQuerySchema, req.query);
    const allOwned = appStore.listConsentsForOwner(user.id);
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
    res.json({ items, total: allOwned.length, limit, offset });
  });

  router.get("/shares/:token", (req: Request, res: Response) => {
    res.setHeader("Cache-Control", "no-store");
    const consent = appStore.findConsentByTokenHash(tokenHash(String(req.params.token)));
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
        disclosed[name] = { minimum_minor: val - span, maximum_minor: val + span };
      } else {
        disclosed[name] = val;
      }
    }
    consent.view_count += 1;
    appStore.saveConsent(consent);
    appStore.appendAudit(null, "share.viewed", { consent_id: consent.id });
    res.json({ fields: disclosed });
  });

  router.delete("/shares/:consentId", (req: Request, res: Response) => {
    const user = requireRoles(req, settings, appStore, "CANDIDATE");
    const consentId = parseWithSchema(uuidSchema, req.params.consentId);
    const consent = appStore.consents.get(consentId);
    if (!consent || consent.owner_id !== user.id) {
      throw new DomainError(404, "Not found", "Resource not found.");
    }
    consent.state = transitionConsent(consent.state, "REVOKED");
    consent.revoked_at = new Date();
    appStore.saveConsent(consent);
    appStore.appendAudit(user.id, "share.revoked", { consent_id: consent.id });
    res.setHeader("Cache-Control", "no-store");
    res.status(204).end();
  });

  return router;
}
