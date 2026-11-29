import express, { type NextFunction, type Request, type Response } from "express";
import multer from "multer";
import type { AppSettings } from "./config.js";
import { DomainError } from "./domain.js";
import { RollingWindowRateLimiter, sendProblem } from "./http.js";
import { createAdminRouter } from "./routes/admin.js";
import { createAuthRouter } from "./routes/auth.js";
import { createFraudRouter } from "./routes/fraud.js";
import { createIssuerRouter } from "./routes/issuer.js";
import { createOffersRouter } from "./routes/offers.js";
import { createSharesRouter } from "./routes/shares.js";
import { store, type AppStore } from "./store.js";

const AUTH_RATE_PATHS = new Set([
  "/auth/login",
  "/auth/register",
  "/auth/firebase/exchange",
  "/auth/refresh",
  "/auth/session",
]);

const SENSITIVE_EXACT_PATHS = new Set([
  "/offers",
  "/reports",
  "/shares",
  "/blacklist",
  "/directory/summary",
]);

function isHtmlBrowserNavigation(req: Request): boolean {
  if (req.method !== "GET") return false;
  const accept = req.headers.accept ?? "";
  return accept.includes("text/html") && !accept.includes("application/json");
}

function isSensitiveApiPath(path: string, isHtmlNavigation: boolean): boolean {
  if (isHtmlNavigation && (path === "/offers" || path.startsWith("/offers/"))) {
    return false;
  }
  return (
    SENSITIVE_EXACT_PATHS.has(path) ||
    path.startsWith("/offers/") ||
    path.startsWith("/shares/") ||
    path.startsWith("/moderation/")
  );
}

function classifyRateBucket(req: Request, settings: AppSettings): [string, number] | null {
  const isHtmlNavigation = isHtmlBrowserNavigation(req);
  if (AUTH_RATE_PATHS.has(req.path)) {
    return ["auth", settings.authRateLimitPerMinute];
  }
  if (req.path.startsWith("/verify/") && !isHtmlNavigation) {
    return ["public-verify", settings.publicVerifyPerMinute];
  }
  if (isSensitiveApiPath(req.path, isHtmlNavigation)) {
    return ["sensitive", settings.sensitiveRateLimitPerMinute];
  }
  return null;
}

/**
 * Mounts sliding-window rate limiting, all domain routers, and RFC 9457 error serialization.
 */
export function createApiRouter(settings: AppSettings, appStore: AppStore = store): express.Router {
  const router = express.Router();
  const rateLimiter = new RollingWindowRateLimiter();

  router.use((req: Request, res: Response, next: NextFunction) => {
    const ip = req.ip || req.socket.remoteAddress || "unknown";
    const bucket = classifyRateBucket(req, settings);
    if (bucket && !rateLimiter.allow(`${bucket[0]}:${ip}`, bucket[1])) {
      res.setHeader("Retry-After", "60");
      sendProblem(res, 429, "Too many requests", "Try again in one minute.");
      return;
    }
    next();
  });

  router.use(createAuthRouter(settings, appStore));
  router.use(createOffersRouter(settings, appStore));
  router.use(createSharesRouter(settings, appStore));
  router.use(createFraudRouter(settings, appStore));
  router.use(createIssuerRouter(settings, appStore));
  router.use(createAdminRouter(settings, appStore));

  router.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof DomainError) {
      sendProblem(res, err.status, err.title, err.detail);
      return;
    }
    if (err instanceof multer.MulterError) {
      sendProblem(res, 413, "Invalid upload", "File exceeds maximum allowed size (5 MB).");
      return;
    }
    console.error("Unhandled API error:", err);
    sendProblem(res, 500, "Internal error", "An unexpected error occurred.");
  });

  return router;
}
