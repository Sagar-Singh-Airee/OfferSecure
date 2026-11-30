import express, { type NextFunction, type Request, type Response } from "express";
import type { AppSettings } from "../config.js";
import { hashPassword, randomToken } from "../crypto.js";
import { DomainError } from "../domain.js";
import {
  assertSameOrigin,
  authenticate,
  clearRefreshCookie,
  setRefreshCookie,
} from "../http.js";
import {
  authenticateWithPassword,
  exchangeFirebaseToken,
  listUserSessions,
  logoutRefreshToken,
  registerAccount,
  revokeUserSession,
  rotateRefreshToken,
} from "../services/authService.js";
import type { AppStore } from "../store.js";
import {
  firebaseExchangeSchema,
  loginSchema,
  parseWithSchema,
  registerSchema,
  uuidSchema,
} from "../validation.js";

function sendAccessTokenSession(
  req: Request,
  res: Response,
  session: { accessToken: string; refreshToken: string },
  settings: AppSettings,
): void {
  setRefreshCookie(req, res, session.refreshToken, settings);
  res.json({ access_token: session.accessToken, token_type: "bearer" });
}

function rotateCookieSession(req: Request, res: Response, settings: AppSettings, appStore: AppStore) {
  assertSameOrigin(req, settings);
  const refreshToken = req.cookies?.refresh_token as string | undefined;
  const rotated = rotateRefreshToken(refreshToken, settings, appStore);
  if (!rotated) {
    clearRefreshCookie(req, res, settings);
  }
  return rotated;
}

/**
 * Registers authentication, session lifecycle, registration, and health endpoints.
 */
export function createAuthRouter(settings: AppSettings, appStore: AppStore): express.Router {
  const router = express.Router();
  const dummyHashPromise = hashPassword(randomToken(16));

  router.get("/health", (_req: Request, res: Response) => {
    res.json({ status: "ok" });
  });

  router.post("/auth/register", async (req: Request, res: Response, next: NextFunction) => {
    try {
      const parsed = parseWithSchema(registerSchema, req.body ?? {});
      const created = await registerAccount(parsed, appStore);
      res.status(201).json(created);
    } catch (err) {
      next(err);
    }
  });

  router.post("/auth/login", async (req: Request, res: Response, next: NextFunction) => {
    try {
      const result = loginSchema.safeParse(req.body ?? {});
      if (!result.success) {
        throw new DomainError(401, "Authentication failed", "Invalid email or password.");
      }
      const { email, password } = result.data;
      const session = await authenticateWithPassword(email, password, dummyHashPromise, settings, appStore);
      sendAccessTokenSession(req, res, session, settings);
    } catch (err) {
      next(err);
    }
  });

  router.post("/auth/firebase/exchange", async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { id_token: idToken } = parseWithSchema(firebaseExchangeSchema, req.body ?? {});
      const session = await exchangeFirebaseToken(idToken, settings, appStore);
      sendAccessTokenSession(req, res, session, settings);
    } catch (err) {
      next(err);
    }
  });

  router.get("/auth/session", (req: Request, res: Response) => {
    const rotated = rotateCookieSession(req, res, settings, appStore);
    if (!rotated) {
      res.json({ authenticated: false });
      return;
    }
    setRefreshCookie(req, res, rotated.refreshToken, settings);
    res.json({
      authenticated: true,
      access_token: rotated.accessToken,
      token_type: "bearer",
      user: { id: rotated.user.id, email: rotated.user.email, role: rotated.user.role },
    });
  });

  router.post("/auth/refresh", (req: Request, res: Response) => {
    const rotated = rotateCookieSession(req, res, settings, appStore);
    if (!rotated) {
      throw new DomainError(401, "Authentication required", "Your session has expired. Sign in again.");
    }
    sendAccessTokenSession(req, res, rotated, settings);
  });

  router.post("/auth/logout", (req: Request, res: Response) => {
    assertSameOrigin(req, settings);
    const refreshToken = req.cookies?.refresh_token as string | undefined;
    logoutRefreshToken(refreshToken, appStore);
    clearRefreshCookie(req, res, settings);
    res.status(204).end();
  });

  router.get("/me", (req: Request, res: Response) => {
    const user = authenticate(req, settings, appStore);
    res.json({ id: user.id, email: user.email, role: user.role });
  });

  router.get("/me/sessions", (req: Request, res: Response) => {
    const user = authenticate(req, settings, appStore);
    res.json({ items: listUserSessions(user.id, appStore) });
  });

  router.delete("/me/sessions/:sessionId", (req: Request, res: Response) => {
    const user = authenticate(req, settings, appStore);
    const sessionId = parseWithSchema(uuidSchema, req.params.sessionId);
    revokeUserSession(user.id, sessionId, appStore);
    res.status(204).end();
  });

  return router;
}
