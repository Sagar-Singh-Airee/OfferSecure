import crypto from "node:crypto";
import type { Request, Response } from "express";
import { MS_PER_DAY, MS_PER_MINUTE } from "../shared/constants.js";
import type { AppSettings } from "./config.js";
import { decodeAccessToken, issueAccessToken, randomToken, tokenHash, verifyEd25519 } from "./crypto.js";
import { DomainError, safeParseJsonObject, type Role } from "./domain.js";
import type { AppStore, Company, FraudReport, Offer, User } from "./store.js";

/**
 * In-memory 60-second sliding-window rate limiter with periodic stale-bucket pruning
 * to keep memory bounded under high-cardinality client traffic.
 */
export class RollingWindowRateLimiter {
  private hits = new Map<string, number[]>();
  private callCount = 0;

  allow(key: string, limit: number): boolean {
    const now = Date.now();
    const cutoff = now - MS_PER_MINUTE;
    const timestamps = (this.hits.get(key) ?? []).filter((t) => t > cutoff);
    this.callCount += 1;
    if (this.callCount % 500 === 0) {
      this.prune(cutoff);
    }
    if (timestamps.length >= limit) {
      this.hits.set(key, timestamps);
      return false;
    }
    timestamps.push(now);
    this.hits.set(key, timestamps);
    return true;
  }

  private prune(cutoff: number): void {
    for (const [k, list] of this.hits.entries()) {
      const active = list.filter((t) => t > cutoff);
      if (active.length === 0) {
        this.hits.delete(k);
      } else {
        this.hits.set(k, active);
      }
    }
  }
}

/**
 * Emits an RFC 9457 Problem Details JSON response without exposing internal stack traces.
 */
export function sendProblem(res: Response, status: number, title: string, detail: string): void {
  res.status(status).type("application/problem+json").json({
    type: "about:blank",
    title,
    status,
    detail,
  });
}

/**
 * Resolves whether auth cookies must carry the Secure flag based on TLS headers or explicit override.
 */
export function resolveCookieSecure(req: Request, settings: AppSettings): boolean {
  const isHttps = req.secure || req.headers["x-forwarded-proto"] === "https";
  return settings.cookieSecureOverride !== null ? settings.cookieSecureOverride : isHttps;
}

/**
 * Sets an HttpOnly refresh token cookie scoped strictly to /auth endpoints,
 * adding Partitioned (CHIPS) on HTTPS so cross-site preview sandboxes remain isolated.
 */
export function setRefreshCookie(req: Request, res: Response, refreshToken: string, settings: AppSettings): void {
  const secure = resolveCookieSecure(req, settings);
  res.cookie("refresh_token", refreshToken, {
    httpOnly: true,
    secure,
    sameSite: secure ? "none" : "lax",
    partitioned: secure,
    maxAge: settings.refreshTokenDays * MS_PER_DAY,
    path: "/auth",
  });
}

/**
 * Clears the /auth-scoped refresh token cookie cleanly on sign-out or invalid session checks.
 */
export function clearRefreshCookie(req: Request, res: Response, settings: AppSettings): void {
  const secure = resolveCookieSecure(req, settings);
  res.clearCookie("refresh_token", {
    path: "/auth",
    httpOnly: true,
    secure,
    sameSite: secure ? "none" : "lax",
    partitioned: secure,
  });
}

/**
 * Mints a short-lived HS256 JWT access token alongside a persisted hashed refresh session.
 */
export function createSession(
  user: User,
  settings: AppSettings,
  appStore: AppStore,
): { accessToken: string; refreshToken: string } {
  const now = new Date();
  const refreshToken = randomToken(32);
  const id = crypto.randomUUID();
  appStore.addRefreshSession({
    id,
    user_id: user.id,
    token_hash: tokenHash(refreshToken),
    expires_at: new Date(now.getTime() + settings.refreshTokenDays * MS_PER_DAY),
    revoked_at: null,
    created_at: now,
  });
  return {
    accessToken: issueAccessToken(user.id, user.role, settings),
    refreshToken,
  };
}

/**
 * Validates the Authorization Bearer JWT and returns the corresponding persisted User record.
 */
export function authenticate(req: Request, settings: AppSettings, appStore: AppStore): User {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.toLowerCase().startsWith("bearer ")) {
    throw new DomainError(401, "Authentication required", "A valid access token is required.");
  }
  const token = authHeader.slice(7).trim();
  let claims: { sub: string; role: string };
  try {
    claims = decodeAccessToken(token, settings);
  } catch {
    throw new DomainError(401, "Authentication required", "A valid access token is required.");
  }
  const user = appStore.users.get(claims.sub);
  if (!user) {
    throw new DomainError(401, "Authentication required", "A valid access token is required.");
  }
  return user;
}

/**
 * Enforces authentication plus server-side role authorization on privileged endpoints.
 */
export function requireRoles(req: Request, settings: AppSettings, appStore: AppStore, ...roles: Role[]): User {
  const user = authenticate(req, settings, appStore);
  if (!roles.includes(user.role)) {
    throw new DomainError(403, "Forbidden", "You do not have permission to perform this action.");
  }
  return user;
}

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
 * Prevents self-moderation conflicts of interest by requiring an independent moderator or admin.
 */
export function assertModerator(moderator: User, report: FraudReport): void {
  if (!["MODERATOR", "SYSTEM_ADMIN"].includes(moderator.role) || moderator.id === report.reporter_id) {
    throw new DomainError(403, "Forbidden", "An independent moderator is required.");
  }
}

/**
 * Checks whether at least two distinct user accounts independently reported the same hashed identifier.
 */
export function hasCorroboration(report: FraudReport, appStore: AppStore): boolean {
  const reporters = new Set<string>();
  for (const r of appStore.findReportsByIdentifierHash(report.identifier_hash)) {
    reporters.add(r.reporter_id);
  }
  return reporters.size >= 2;
}

/**
 * Verifies that the configured notice waiting window has elapsed since notice was sent.
 */
export function noticeElapsed(report: FraudReport, settings: AppSettings): boolean {
  if (!report.notice_sent_at) return false;
  const deadline = report.notice_sent_at.getTime() + settings.blacklistNoticeDays * MS_PER_DAY;
  return deadline <= Date.now();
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

/**
 * Computes the effective request origin from sanitized forwarded protocol and host headers.
 */
export function requestOrigin(req: Request): string {
  const forwardedProto = typeof req.headers["x-forwarded-proto"] === "string"
    ? req.headers["x-forwarded-proto"].split(",")[0]?.trim().toLowerCase()
    : "";
  const proto = forwardedProto === "https" || forwardedProto === "http" ? forwardedProto : req.protocol || "http";
  const forwardedHost = typeof req.headers["x-forwarded-host"] === "string"
    ? req.headers["x-forwarded-host"].split(",")[0]?.trim()
    : "";
  const headerHost = typeof req.headers.host === "string" ? req.headers.host.trim() : "";
  const rawHost = forwardedHost || headerHost;
  const host = /^[a-zA-Z0-9.-]+(?::\d{1,5})?$/.test(rawHost) ? rawHost : "localhost:3000";
  return `${proto}://${host}`;
}

/**
 * Enforces same-origin CSRF validation when browser Origin, Referer, or Sec-Fetch-Site headers are present.
 */
export function assertSameOrigin(req: Request, settings: AppSettings): void {
  const secFetchSite = req.headers["sec-fetch-site"];
  const originHeader = typeof req.headers.origin === "string" ? req.headers.origin : "";
  const refererHeader = typeof req.headers.referer === "string" ? req.headers.referer : "";
  const rawCandidate = originHeader || refererHeader;

  if (!rawCandidate) {
    if (secFetchSite === "cross-site") {
      throw new DomainError(403, "Origin rejected", "Cross-origin cookie request denied.");
    }
    return;
  }

  let candidateOrigin: string;
  try {
    candidateOrigin = new URL(rawCandidate).origin.toLowerCase();
  } catch {
    throw new DomainError(403, "Origin rejected", "Malformed request origin.");
  }

  const host = (req.headers.host || "").toLowerCase();
  const allowed = new Set<string>(settings.corsOrigins.map((o) => o.toLowerCase()));
  if (host) {
    allowed.add(`http://${host}`);
    allowed.add(`https://${host}`);
  }
  allowed.add(requestOrigin(req).toLowerCase());

  if (!allowed.has(candidateOrigin)) {
    throw new DomainError(403, "Origin rejected", "Cross-origin cookie request denied.");
  }
}

/**
 * Returns true when an incoming GET navigation prefers HTML (for React Router SPA deep links)
 * rather than JSON API data.
 */
export function isHtmlBrowserNavigation(req: Request): boolean {
  if (req.method !== "GET") return false;
  const accept = req.headers.accept ?? "";
  return accept.includes("text/html") && !accept.includes("application/json");
}
