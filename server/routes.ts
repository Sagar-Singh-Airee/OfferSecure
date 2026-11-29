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

/**
 * Mounts sliding-window rate limiting, all domain routers, and RFC 9457 error serialization.
 */
export function createApiRouter(settings: AppSettings, appStore: AppStore = store): express.Router {
  const router = express.Router();
  const rateLimiter = new RollingWindowRateLimiter();

  router.use((req: Request, res: Response, next: NextFunction) => {
    const p = req.path;
    const ip = req.ip || req.socket.remoteAddress || "unknown";
    const isHtmlNavigation =
      req.method === "GET" &&
      Boolean(req.headers.accept?.includes("text/html") && !req.headers.accept?.includes("application/json"));
    let bucket: [string, number] | null = null;
    if (["/auth/login", "/auth/register", "/auth/firebase/exchange", "/auth/refresh", "/auth/session"].includes(p)) {
      bucket = ["auth", settings.authRateLimitPerMinute];
    } else if (p.startsWith("/verify/") && !isHtmlNavigation) {
      bucket = ["public-verify", settings.publicVerifyPerMinute];
    } else if (
      ((["/offers", "/reports", "/shares", "/blacklist", "/directory/summary"].includes(p) ||
        p.startsWith("/offers/") ||
        p.startsWith("/shares/") ||
        p.startsWith("/moderation/")) &&
        !(isHtmlNavigation && (p === "/offers" || p.startsWith("/offers/"))))
    ) {
      bucket = ["sensitive", settings.sensitiveRateLimitPerMinute];
    }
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
