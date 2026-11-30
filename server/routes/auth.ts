import crypto from "node:crypto";
import express, { type NextFunction, type Request, type Response } from "express";
import type { AppSettings } from "../config.js";
import {
  hashPassword,
  issueAccessToken,
  randomToken,
  tokenHash,
  verifyPassword,
} from "../crypto.js";
import { DomainError } from "../domain.js";
import {
  assertSameOrigin,
  authenticate,
  clearRefreshCookie,
  createSession,
  setRefreshCookie,
} from "../http.js";
import type { AppStore, User } from "../store.js";
import {
  firebaseExchangeSchema,
  loginSchema,
  parseWithSchema,
  registerSchema,
  uuidSchema,
} from "../validation.js";

interface RotatedSession {
  accessToken: string;
  user: User;
}

function revokeActiveRefreshSessions(userId: string, now: Date, appStore: AppStore): void {
  for (const session of appStore.listRefreshSessionsForUser(userId)) {
    if (!session.revoked_at) {
      session.revoked_at = now;
      appStore.saveSession(session);
    }
  }
}

/**
 * Validates and rotates an HttpOnly refresh token cookie into a fresh session.
 * Detects replay of already-revoked refresh tokens and revokes the user's active
 * session family immediately (RFC 9700 refresh-token rotation defense).
 * Returns null only when allowAnonymous is true, allowing browser bootstrap checks
 * on GET /auth/session to avoid noisy 401 console errors on public landing pages.
 */
function rotateRefreshSession(
  req: Request,
  res: Response,
  settings: AppSettings,
  appStore: AppStore,
  allowAnonymous: boolean,
): RotatedSession | null {
  assertSameOrigin(req, settings);
  const refreshToken = req.cookies?.refresh_token as string | undefined;
  const rejectOrAnon = (): null => {
    if (allowAnonymous) {
      clearRefreshCookie(req, res, settings);
      return null;
    }
    throw new DomainError(401, "Authentication required", "Your session has expired. Sign in again.");
  };

  if (!refreshToken) return rejectOrAnon();

  const record = appStore.findRefreshByHash(tokenHash(refreshToken));
  const now = new Date();
  if (record?.revoked_at) {
    // Replaying a rotated/revoked refresh handle signals potential theft; terminate active sessions.
    revokeActiveRefreshSessions(record.user_id, now, appStore);
    appStore.appendAudit(record.user_id, "auth.refresh_replay_detected", { session_id: record.id });
    clearRefreshCookie(req, res, settings);
    return rejectOrAnon();
  }
  if (!record || record.expires_at <= now) {
    return rejectOrAnon();
  }
  const user = appStore.users.get(record.user_id);
  if (!user) {
    return rejectOrAnon();
  }

  // Revoke prior refresh handle immediately to detect and block token replay.
  record.revoked_at = now;
  appStore.saveSession(record);

  const newToken = randomToken(32);
  appStore.addRefreshSession({
    id: crypto.randomUUID(),
    user_id: user.id,
    token_hash: tokenHash(newToken),
    expires_at: new Date(now.getTime() + settings.refreshTokenDays * 86_400 * 1000),
    revoked_at: null,
    created_at: now,
  });
  appStore.appendAudit(user.id, "auth.refreshed", { user_id_hash: user.id });
  setRefreshCookie(req, res, newToken, settings);

  return {
    accessToken: issueAccessToken(user.id, user.role, settings),
    user,
  };
}

interface FirebaseTokenClaims {
  sub?: string;
  email?: string;
  email_verified?: string | boolean;
  aud?: string;
  iss?: string;
  exp?: string | number;
}

function recordFailedLoginAttempt(user: User, now: Date, appStore: AppStore): void {
  user.failed_logins += 1;
  if (user.failed_logins >= 5) {
    const mins = Math.min(30, 2 ** (user.failed_logins - 5));
    user.locked_until = new Date(now.getTime() + mins * 60_000);
    appStore.appendAudit(user.id, "auth.locked", {
      user_id_hash: user.id,
      failed_logins: String(user.failed_logins),
      lock_minutes: String(mins),
    });
  }
  appStore.saveUser(user);
}

async function verifyFirebaseIdToken(
  idToken: string,
  projectId: string,
): Promise<{ sub: string; email: string }> {
  const resp = await fetch(
    `https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(idToken)}`,
    { signal: AbortSignal.timeout(8000) },
  );
  if (!resp.ok) {
    throw new DomainError(401, "Authentication failed", "Firebase ID token could not be verified.");
  }

  const claims = (await resp.json()) as FirebaseTokenClaims;
  const expSeconds = claims.exp !== undefined ? Number(claims.exp) : null;
  const emailVerified = claims.email_verified === true || claims.email_verified === "true";
  const expectedIssuer = `https://securetoken.google.com/${projectId}`;
  const issuerValid =
    claims.iss === expectedIssuer ||
    claims.iss === "https://accounts.google.com" ||
    claims.iss === "accounts.google.com";
  const expired = expSeconds !== null && Number.isFinite(expSeconds) && expSeconds * 1000 <= Date.now();

  if (!claims.sub || !claims.email || !emailVerified || !issuerValid || claims.aud !== projectId || expired) {
    throw new DomainError(401, "Authentication failed", "Firebase ID token audience or claims mismatch.");
  }

  return { sub: claims.sub, email: claims.email.trim().toLowerCase() };
}

async function findOrCreateFirebaseUser(
  sub: string,
  email: string,
  appStore: AppStore,
): Promise<User> {
  let user = appStore.findUserByFirebaseUid(sub);
  if (!user) {
    user = appStore.findUserByEmail(email);
    if (user && user.firebase_uid && user.firebase_uid !== sub) {
      throw new DomainError(409, "Account conflict", "This email is already linked to another sign-in method.");
    }
  }
  if (!user) {
    user = {
      id: crypto.randomUUID(),
      email,
      firebase_uid: sub,
      password_hash: await hashPassword(randomToken(24)),
      role: "CANDIDATE",
      company_id: null,
      failed_logins: 0,
      locked_until: null,
      created_at: new Date(),
    };
    appStore.addUser(user);
    appStore.appendAudit(user.id, "account.firebase_registered", { user_id_hash: user.id });
    return user;
  }
  if (!user.firebase_uid) {
    appStore.linkFirebaseUid(user, sub);
  }
  return user;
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
      if (parsed.role !== "CANDIDATE" && parsed.role !== "VERIFIER") {
        throw new DomainError(403, "Registration restricted", "This role must be provisioned by an administrator.");
      }
      const normEmail = parsed.email.trim().toLowerCase();
      if (appStore.findUserByEmail(normEmail)) {
        throw new DomainError(409, "Registration failed", "An account could not be created with those details.");
      }
      const user: User = {
        id: crypto.randomUUID(),
        email: normEmail,
        firebase_uid: null,
        password_hash: await hashPassword(parsed.password),
        role: parsed.role,
        company_id: null,
        failed_logins: 0,
        locked_until: null,
        created_at: new Date(),
      };
      appStore.addUser(user);
      appStore.appendAudit(user.id, "account.registered", { user_id_hash: user.id });
      res.status(201).json({ id: user.id, role: user.role });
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
      const user = appStore.findUserByEmail(email);
      const now = new Date();
      const locked = Boolean(user?.locked_until && user.locked_until > now);

      // Always execute bcrypt verification (using an in-memory dummy hash when user is
      // absent or locked) to avoid response-timing differences that could enumerate emails.
      const passwordOk = user && !locked
        ? await verifyPassword(user.password_hash, password)
        : await verifyPassword(await dummyHashPromise, password).then(() => false);

      if (!user || locked || !passwordOk) {
        // Avoid extending lockouts or flooding audit logs while an account is already locked.
        if (user && !locked) {
          recordFailedLoginAttempt(user, now, appStore);
        }
        throw new DomainError(401, "Authentication failed", "Invalid email or password.");
      }

      user.failed_logins = 0;
      user.locked_until = null;
      appStore.saveUser(user);
      appStore.appendAudit(user.id, "auth.login", { user_id_hash: user.id });
      const { accessToken, refreshToken } = createSession(user, settings, appStore);
      setRefreshCookie(req, res, refreshToken, settings);
      res.json({ access_token: accessToken, token_type: "bearer" });
    } catch (err) {
      next(err);
    }
  });

  router.post("/auth/firebase/exchange", async (req: Request, res: Response, next: NextFunction) => {
    try {
      if (!settings.firebaseAuthEnabled || !settings.firebaseProjectId) {
        throw new DomainError(503, "Firebase disabled", "Firebase authentication is not enabled on this server.");
      }
      const { id_token: idToken } = parseWithSchema(firebaseExchangeSchema, req.body ?? {});
      const { sub, email } = await verifyFirebaseIdToken(idToken, settings.firebaseProjectId);
      const user = await findOrCreateFirebaseUser(sub, email, appStore);
      appStore.appendAudit(user.id, "auth.firebase_login", { user_id_hash: user.id });
      const { accessToken, refreshToken } = createSession(user, settings, appStore);
      setRefreshCookie(req, res, refreshToken, settings);
      res.json({ access_token: accessToken, token_type: "bearer" });
    } catch (err) {
      next(err);
    }
  });

  router.get("/auth/session", (req: Request, res: Response) => {
    const rotated = rotateRefreshSession(req, res, settings, appStore, true);
    if (!rotated) {
      res.json({ authenticated: false });
      return;
    }
    res.json({
      authenticated: true,
      access_token: rotated.accessToken,
      token_type: "bearer",
      user: { id: rotated.user.id, email: rotated.user.email, role: rotated.user.role },
    });
  });

  router.post("/auth/refresh", (req: Request, res: Response) => {
    const rotated = rotateRefreshSession(req, res, settings, appStore, false);
    if (!rotated) {
      throw new DomainError(401, "Authentication required", "Your session has expired. Sign in again.");
    }
    res.json({ access_token: rotated.accessToken, token_type: "bearer" });
  });

  router.post("/auth/logout", (req: Request, res: Response) => {
    assertSameOrigin(req, settings);
    const refreshToken = req.cookies?.refresh_token as string | undefined;
    if (refreshToken) {
      const record = appStore.findRefreshByHash(tokenHash(refreshToken));
      if (record && !record.revoked_at) {
        record.revoked_at = new Date();
        appStore.saveSession(record);
        appStore.appendAudit(record.user_id, "auth.logout", { session_id: record.id });
      }
    }
    clearRefreshCookie(req, res, settings);
    res.status(204).end();
  });

  router.get("/me", (req: Request, res: Response) => {
    const user = authenticate(req, settings, appStore);
    res.json({ id: user.id, email: user.email, role: user.role });
  });

  router.get("/me/sessions", (req: Request, res: Response) => {
    const user = authenticate(req, settings, appStore);
    const items = appStore.listRefreshSessionsForUser(user.id).map((row) => ({
      id: row.id,
      created_at: row.created_at.toISOString(),
      expires_at: row.expires_at.toISOString(),
      revoked_at: row.revoked_at ? row.revoked_at.toISOString() : null,
      active: row.revoked_at === null,
      revoked: row.revoked_at !== null,
    }));
    res.json({ items });
  });

  router.delete("/me/sessions/:sessionId", (req: Request, res: Response) => {
    const user = authenticate(req, settings, appStore);
    const sessionId = parseWithSchema(uuidSchema, req.params.sessionId);
    const row = appStore.refreshSessions.get(sessionId);
    if (!row || row.user_id !== user.id) {
      throw new DomainError(404, "Not found", "Resource not found.");
    }
    if (row.revoked_at === null) {
      row.revoked_at = new Date();
      appStore.saveSession(row);
      appStore.appendAudit(user.id, "auth.session_revoked", { session_id: row.id });
    }
    res.status(204).end();
  });

  return router;
}
