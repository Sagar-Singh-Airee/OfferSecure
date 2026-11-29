import crypto from "node:crypto";
import cookieParser from "cookie-parser";
import express, { type NextFunction, type Request, type Response } from "express";
import type { AppSettings } from "./config.js";
import { createApiRouter } from "./routes.js";
import { store, type AppStore } from "./store.js";

export function createExpressApp(settings: AppSettings, appStore: AppStore = store): express.Express {
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", true);

  app.use((req: Request, res: Response, next: NextFunction) => {
    const requestId = req.headers["x-request-id"];
    res.setHeader("X-Request-ID", typeof requestId === "string" ? requestId : crypto.randomUUID());
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
    res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=(), payment=()");
    res.setHeader("X-Permitted-Cross-Domain-Policies", "none");
    res.setHeader("Cross-Origin-Opener-Policy", "same-origin-allow-popups");
    if (process.env.NODE_ENV === "production") {
      res.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
      res.setHeader(
        "Content-Security-Policy",
        "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; script-src 'self'; connect-src 'self' https://*.googleapis.com https://*.firebaseio.com",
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
