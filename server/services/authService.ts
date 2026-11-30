import crypto from "node:crypto";
import { MS_PER_DAY, MS_PER_MINUTE } from "../../shared/constants.js";
import type { AppSettings } from "../config.js";
import {
  ACCOUNT_LOCKOUT_THRESHOLD,
  FIREBASE_VERIFY_TIMEOUT_MS,
  MAX_ACCOUNT_LOCKOUT_MINUTES,
} from "../constants.js";
import {
  hashPassword,
  issueAccessToken,
  randomToken,
  tokenHash,
  verifyPassword,
} from "../crypto.js";
import { DomainError } from "../domain.js";
import type { AppStore, User } from "../store.js";

function createSession(
  user: User,
  settings: AppSettings,
  appStore: AppStore,
): { accessToken: string; refreshToken: string } {
  const now = new Date();
  const refreshToken = randomToken(32);
  appStore.addRefreshSession({
    id: crypto.randomUUID(),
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

export interface SessionOutcome {
  accessToken: string;
  refreshToken: string;
  user: User;
}

interface FirebaseTokenClaims {
  sub?: string;
  email?: string;
  email_verified?: string | boolean;
  aud?: string;
  iss?: string;
  exp?: string | number;
}

function revokeActiveRefreshSessions(userId: string, now: Date, appStore: AppStore): void {
  for (const session of appStore.listRefreshSessionsForUser(userId)) {
    if (!session.revoked_at) {
      session.revoked_at = now;
      appStore.saveSession(session);
    }
  }
}

function recordFailedLoginAttempt(user: User, now: Date, appStore: AppStore): void {
  user.failed_logins += 1;
  if (user.failed_logins >= ACCOUNT_LOCKOUT_THRESHOLD) {
    const mins = Math.min(
      MAX_ACCOUNT_LOCKOUT_MINUTES,
      2 ** (user.failed_logins - ACCOUNT_LOCKOUT_THRESHOLD),
    );
    user.locked_until = new Date(now.getTime() + mins * MS_PER_MINUTE);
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
  fetchImpl: typeof fetch = fetch,
): Promise<{ sub: string; email: string }> {
  const resp = await fetchImpl("https://oauth2.googleapis.com/tokeninfo", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ id_token: idToken }).toString(),
    signal: AbortSignal.timeout(FIREBASE_VERIFY_TIMEOUT_MS),
  });
  if (!resp.ok) {
    throw new DomainError(401, "Authentication failed", "Firebase ID token could not be verified.");
  }

  const claims = (await resp.json()) as FirebaseTokenClaims;
  const expSeconds = claims.exp !== undefined ? Number(claims.exp) : NaN;
  const emailVerified = claims.email_verified === true || claims.email_verified === "true";
  const expectedIssuer = `https://securetoken.google.com/${projectId}`;
  const issuerValid =
    claims.iss === expectedIssuer ||
    claims.iss === "https://accounts.google.com" ||
    claims.iss === "accounts.google.com";
  const expired = !Number.isFinite(expSeconds) || expSeconds * 1000 <= Date.now();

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
 * Registers a self-service CANDIDATE or VERIFIER account with hashed password storage.
 */
export async function registerAccount(
  input: { email: string; password: string; role: string },
  appStore: AppStore,
): Promise<{ id: string; role: User["role"] }> {
  if (input.role !== "CANDIDATE" && input.role !== "VERIFIER") {
    throw new DomainError(403, "Registration restricted", "This role must be provisioned by an administrator.");
  }
  const normEmail = input.email.trim().toLowerCase();
  if (appStore.findUserByEmail(normEmail)) {
    throw new DomainError(409, "Registration failed", "An account could not be created with those details.");
  }
  const user: User = {
    id: crypto.randomUUID(),
    email: normEmail,
    firebase_uid: null,
    password_hash: await hashPassword(input.password),
    role: input.role,
    company_id: null,
    failed_logins: 0,
    locked_until: null,
    created_at: new Date(),
  };
  appStore.addUser(user);
  appStore.appendAudit(user.id, "account.registered", { user_id_hash: user.id });
  return { id: user.id, role: user.role };
}

/**
 * Verifies user credentials in constant-work fashion, enforcing exponential lockout
 * and returning a fresh access/refresh session pair.
 */
export async function authenticateWithPassword(
  email: string,
  password: string,
  dummyHashPromise: Promise<string>,
  settings: AppSettings,
  appStore: AppStore,
): Promise<SessionOutcome> {
  const user = appStore.findUserByEmail(email);
  const now = new Date();
  const locked = Boolean(user?.locked_until && user.locked_until > now);

  // Always execute bcrypt verification (using an in-memory dummy hash when absent or locked)
  // to avoid response-timing differences that could enumerate account emails.
  const passwordOk = user && !locked
    ? await verifyPassword(user.password_hash, password)
    : await verifyPassword(await dummyHashPromise, password).then(() => false);

  if (!user || locked || !passwordOk) {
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
  return { accessToken, refreshToken, user };
}

/**
 * Verifies a Firebase ID token and creates or links the corresponding OfferSecure session.
 */
export async function exchangeFirebaseToken(
  idToken: string,
  settings: AppSettings,
  appStore: AppStore,
  fetchImpl: typeof fetch = fetch,
): Promise<SessionOutcome> {
  if (!settings.firebaseAuthEnabled || !settings.firebaseProjectId) {
    throw new DomainError(503, "Firebase disabled", "Firebase authentication is not enabled on this server.");
  }
  const { sub, email } = await verifyFirebaseIdToken(idToken, settings.firebaseProjectId, fetchImpl);
  const user = await findOrCreateFirebaseUser(sub, email, appStore);
  appStore.appendAudit(user.id, "auth.firebase_login", { user_id_hash: user.id });
  const { accessToken, refreshToken } = createSession(user, settings, appStore);
  return { accessToken, refreshToken, user };
}

/**
 * Validates and rotates an HttpOnly refresh token into a new single-use token,
 * revoking the active session family immediately if replay of a revoked handle is detected.
 */
export function rotateRefreshToken(
  refreshToken: string | undefined,
  settings: AppSettings,
  appStore: AppStore,
): SessionOutcome | null {
  if (!refreshToken) return null;

  const record = appStore.findRefreshByHash(tokenHash(refreshToken));
  const now = new Date();
  if (record?.revoked_at) {
    revokeActiveRefreshSessions(record.user_id, now, appStore);
    appStore.appendAudit(record.user_id, "auth.refresh_replay_detected", { session_id: record.id });
    return null;
  }
  if (!record || record.expires_at <= now) {
    return null;
  }
  const user = appStore.users.get(record.user_id);
  if (!user) {
    return null;
  }

  record.revoked_at = now;
  appStore.saveSession(record);

  const nextToken = randomToken(32);
  appStore.addRefreshSession({
    id: crypto.randomUUID(),
    user_id: user.id,
    token_hash: tokenHash(nextToken),
    expires_at: new Date(now.getTime() + settings.refreshTokenDays * MS_PER_DAY),
    revoked_at: null,
    created_at: now,
  });
  appStore.appendAudit(user.id, "auth.refreshed", { user_id_hash: user.id });
  return {
    accessToken: issueAccessToken(user.id, user.role, settings),
    refreshToken: nextToken,
    user,
  };
}

/**
 * Revokes the refresh session associated with a sign-out token if active.
 */
export function logoutRefreshToken(refreshToken: string | undefined, appStore: AppStore): void {
  if (!refreshToken) return;
  const record = appStore.findRefreshByHash(tokenHash(refreshToken));
  if (record && !record.revoked_at) {
    record.revoked_at = new Date();
    appStore.saveSession(record);
    appStore.appendAudit(record.user_id, "auth.logout", { session_id: record.id });
  }
}

/**
 * Lists all refresh sessions belonging to the authenticated user.
 */
export function listUserSessions(userId: string, appStore: AppStore) {
  return appStore.listRefreshSessionsForUser(userId).map((row) => ({
    id: row.id,
    created_at: row.created_at.toISOString(),
    expires_at: row.expires_at.toISOString(),
    revoked_at: row.revoked_at ? row.revoked_at.toISOString() : null,
    active: row.revoked_at === null,
    revoked: row.revoked_at !== null,
  }));
}

/**
 * Revokes one target refresh session owned by the requesting user.
 */
export function revokeUserSession(userId: string, sessionId: string, appStore: AppStore): void {
  const row = appStore.refreshSessions.get(sessionId);
  if (!row || row.user_id !== userId) {
    throw new DomainError(404, "Not found", "Resource not found.");
  }
  if (row.revoked_at === null) {
    row.revoked_at = new Date();
    appStore.saveSession(row);
    appStore.appendAudit(userId, "auth.session_revoked", { session_id: row.id });
  }
}
