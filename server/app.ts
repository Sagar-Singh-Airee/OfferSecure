import crypto from "node:crypto";
import cookieParser from "cookie-parser";
import express, { type NextFunction, type Request, type Response } from "express";
import type { AppSettings } from "./config.js";
import { requestOrigin } from "./http.js";
import { createApiRouter } from "./routes.js";
import { store, type AppStore } from "./store.js";

const SENSITIVE_NO_STORE_PREFIXES = [
  "/auth/",
  "/me",
  "/offers",
  "/shares",
  "/reports",
  "/blacklist",
  "/moderation",
  "/issuer",
  "/admin",
  "/audit",
  "/directory",
];

const SAFE_REQUEST_ID_RE = /^[A-Za-z0-9_.-]{1,64}$/;

/**
 * Resolves whether an incoming Origin header matches the server origin or configured CORS_ORIGINS.
 */
function isAllowedCorsOrigin(origin: string, req: Request, settings: AppSettings): boolean {
  const normalized = origin.trim().replace(/\/$/, "").toLowerCase();
  const host = (req.headers.host || "").toLowerCase();
  const allowed = new Set<string>(settings.corsOrigins.map((item) => item.toLowerCase()));
  if (host) {
    allowed.add(`http://${host}`);
    allowed.add(`https://${host}`);
  }
  allowed.add(requestOrigin(req).toLowerCase());
  return allowed.has(normalized);
}

/**
 * Builds the configured OfferSecure Express application with defensive headers,
 * strict origin allowlist CORS, no-store cache controls for private routes, and API routing.
 */
export function createExpressApp(settings: AppSettings, appStore: AppStore = store): express.Express {
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", true);

  app.use((req: Request, res: Response, next: NextFunction) => {
    const incomingId = req.headers["x-request-id"];
    const safeRequestId =
      typeof incomingId === "string" && SAFE_REQUEST_ID_RE.test(incomingId)
        ? incomingId
        : crypto.randomUUID();
    res.setHeader("X-Request-ID", safeRequestId);
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
    res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=(), payment=()");
    res.setHeader("X-Permitted-Cross-Domain-Policies", "none");
    res.setHeader("Cross-Origin-Opener-Policy", "same-origin-allow-popups");

    // Enforce strict origin-matched CORS only (never wildcard `*` on credentialed routes)
    const originHeader = req.headers.origin;
    if (typeof originHeader === "string" && isAllowedCorsOrigin(originHeader, req, settings)) {
      res.setHeader("Vary", "Origin");
      res.setHeader("Access-Control-Allow-Origin", originHeader);
      res.setHeader("Access-Control-Allow-Credentials", "true");
      res.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type, X-Request-ID");
      res.setHeader("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS");
      if (req.method === "OPTIONS") {
        res.status(204).end();
        return;
      }
    }

    if (SENSITIVE_NO_STORE_PREFIXES.some((prefix) => req.path.startsWith(prefix))) {
      res.setHeader("Cache-Control", "no-store");
    }

    if (process.env.NODE_ENV === "production") {
      res.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
      // Use CSP frame-ancestors instead of X-Frame-Options: DENY so hosted sandbox previews remain embeddable
      res.setHeader(
        "Content-Security-Policy",
        "default-src 'self'; base-uri 'self'; form-action 'self'; object-src 'none'; frame-ancestors 'self' https://aistudio.google.com https://*.aistudio.google.com; img-src 'self' data: blob:; style-src 'self' https://fonts.googleapis.com; style-src-attr 'unsafe-inline'; font-src 'self' https://fonts.gstatic.com; script-src 'self'; connect-src 'self' https://*.googleapis.com https://*.firebaseio.com",
      );
    }
    next();
  });

  app.use(cookieParser());
  app.use(express.json({ limit: "1mb" }));
  app.use((err: unknown, _req: Request, res: Response, next: NextFunction) => {
    if (err instanceof SyntaxError && "body" in err) {
      res.status(400).type("application/problem+json").json({
        type: "about:blank",
        title: "Invalid JSON",
        status: 400,
        detail: "Malformed JSON request body.",
      });
      return;
    }
    next(err);
  });

  app.use(createApiRouter(settings, appStore));
  return app;
}
