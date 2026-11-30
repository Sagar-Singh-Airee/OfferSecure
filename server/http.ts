import type { Request, Response } from "express";
import { MS_PER_DAY, MS_PER_MINUTE } from "../shared/constants.js";
import type { AppSettings } from "./config.js";
import { decodeAccessToken } from "./crypto.js";
import { DomainError, type Role } from "./domain.js";
import type { AppStore, User } from "./store.js";

/**
 * In-memory 60-second sliding-window rate limiter with periodic stale-bucket pruning
 * to keep memory bounded under high-cardinality client traffic.
 */
const MAX_RATE_LIMIT_BUCKETS = 10_000;

export class RollingWindowRateLimiter {
  private hits = new Map<string, number[]>();
  private callCount = 0;

  allow(key: string, limit: number): boolean {
    const now = Date.now();
    const cutoff = now - MS_PER_MINUTE;
    const existing = this.hits.get(key);
    const timestamps = (existing ?? []).filter((t) => t > cutoff);
    this.callCount += 1;
    if (this.callCount % 500 === 0 || (!existing && this.hits.size >= MAX_RATE_LIMIT_BUCKETS)) {
      this.prune(cutoff);
      if (!existing && this.hits.size >= MAX_RATE_LIMIT_BUCKETS) {
        const oldestKey = this.hits.keys().next().value;
        if (oldestKey !== undefined) {
          this.hits.delete(oldestKey);
        }
      }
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
function resolveCookieSecure(req: Request, settings: AppSettings): boolean {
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

const SAFE_HOST_RE = /^[a-zA-Z0-9.-]+(?::\d{1,5})?$/;

function extractSafeHost(rawHost: string | undefined): string {
  const first = typeof rawHost === "string" ? rawHost.split(",")[0]?.trim() ?? "" : "";
  return SAFE_HOST_RE.test(first) ? first : "";
}

function shouldTrustForwardedHost(
  forwardedHost: string,
  headerHost: string,
  proto: string,
  settings?: Pick<AppSettings, "env" | "corsOrigins">,
): boolean {
  if (!forwardedHost) return false;
  if (!settings) return true;
  if (settings.env !== "production" && settings.corsOrigins.length === 0) return true;
  if (forwardedHost.toLowerCase() === headerHost.toLowerCase()) return true;
  const candidate = `${proto}://${forwardedHost.toLowerCase()}`;
  return settings.corsOrigins.some((origin) => origin.toLowerCase() === candidate);
}

/**
 * Computes the effective request origin from sanitized protocol and host headers,
 * ignoring untrusted X-Forwarded-Host values when strict CORS_ORIGINS or production mode applies.
 */
export function requestOrigin(req: Request, settings?: Pick<AppSettings, "env" | "corsOrigins">): string {
  const forwardedProto = typeof req.headers["x-forwarded-proto"] === "string"
    ? req.headers["x-forwarded-proto"].split(",")[0]?.trim().toLowerCase()
    : "";
  const proto = forwardedProto === "https" || forwardedProto === "http" ? forwardedProto : req.protocol || "http";
  const headerHost = extractSafeHost(typeof req.headers.host === "string" ? req.headers.host : undefined);
  const forwardedHost = extractSafeHost(
    typeof req.headers["x-forwarded-host"] === "string" ? req.headers["x-forwarded-host"] : undefined,
  );
  const host =
    (shouldTrustForwardedHost(forwardedHost, headerHost, proto, settings) ? forwardedHost : "") ||
    headerHost ||
    "localhost:3000";
  return `${proto}://${host}`;
}

/**
 * Resolves whether an incoming Origin matches the server host, configured CORS_ORIGINS,
 * or trusted proxy origin (in non-production previews without an explicit allowlist).
 */
export function isAllowedCorsOrigin(origin: string, req: Request, settings: AppSettings): boolean {
  let candidateOrigin: string;
  try {
    candidateOrigin = new URL(origin.trim()).origin.toLowerCase();
  } catch {
    return false;
  }

  const host = extractSafeHost(typeof req.headers.host === "string" ? req.headers.host : undefined).toLowerCase();
  const allowed = new Set<string>(settings.corsOrigins.map((item) => item.toLowerCase()));
  if (host) {
    allowed.add(`http://${host}`);
    allowed.add(`https://${host}`);
  }
  if (settings.env !== "production" && settings.corsOrigins.length === 0) {
    allowed.add(requestOrigin(req, settings).toLowerCase());
  }
  return allowed.has(candidateOrigin);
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

  if (!isAllowedCorsOrigin(rawCandidate, req, settings)) {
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
