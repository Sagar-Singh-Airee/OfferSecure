import os from "node:os";
import path from "node:path";
import { UPLOAD_MAX_BYTES } from "../shared/constants.js";
import { SERVER_DEFAULTS } from "./constants.js";

const DEFAULT_JWT_SECRET = "demo-only-secret-change-me-before-production";
const DEFAULT_MASTER_KEY = "ZGVtby1vbmx5LTMyLWJ5dGUtbWFzdGVyLWtleS0xMjM=";

/**
 * Decodes a base64 or base64url string cleanly into raw key bytes.
 */
function decodeBase64Url(input: string): Buffer {
  const normalized = input.replace(/-/g, "+").replace(/_/g, "/");
  const pad = (4 - (normalized.length % 4)) % 4;
  return Buffer.from(normalized + "=".repeat(pad), "base64");
}

/** Runtime configuration settings resolved once at startup or request-test creation. */
export interface AppSettings {
  env: string;
  jwtSecret: string;
  masterKeyBytes: Buffer;
  activeKeyId: string;
  keyRing: Map<string, Buffer>;
  corsOrigins: string[];
  googleCloudOcrEndpoint: string;
  dataFilePath: string;
  accessTokenMinutes: number;
  refreshTokenDays: number;
  uploadMaxBytes: number;
  simhashDistanceThreshold: number;
  blacklistNoticeDays: number;
  authRateLimitPerMinute: number;
  sensitiveRateLimitPerMinute: number;
  publicVerifyPerMinute: number;
  aiExplanationsEnabled: boolean;
  firebaseAuthEnabled: boolean;
  firebaseProjectId: string;
  cookieSecureOverride: boolean | null;
}

/**
 * Parses comma-delimited `MASTER_KEYS` entries (`keyId:base64urlKey`), preserving the legacy
 * `v1` key derived from `MASTER_KEY` so older ciphertexts remain decryptable after rotation.
 */
export function buildKeyRing(
  masterKeyBytes: Buffer,
  masterKeysEnv = "",
  preferredActiveId = "",
): { activeKeyId: string; keyRing: Map<string, Buffer> } {
  const keyRing = new Map<string, Buffer>();
  let firstParsedId = "";

  for (const rawEntry of masterKeysEnv.split(",")) {
    const trimmed = rawEntry.trim();
    if (!trimmed) continue;
    const sep = trimmed.indexOf(":");
    if (sep <= 0) continue;
    const keyId = trimmed.slice(0, sep).trim();
    const keyVal = trimmed.slice(sep + 1).trim();
    if (!keyId || Buffer.byteLength(keyId, "utf8") > 64) continue;
    const decoded = decodeBase64Url(keyVal);
    if (decoded.length < 32) continue;
    keyRing.set(keyId, decoded.subarray(0, 32));
    if (!firstParsedId) {
      firstParsedId = keyId;
    }
  }

  if (!keyRing.has("v1")) {
    keyRing.set("v1", masterKeyBytes);
  }

  const activeKeyId =
    preferredActiveId && keyRing.has(preferredActiveId)
      ? preferredActiveId
      : firstParsedId || "v1";

  return { activeKeyId, keyRing };
}

function parseCookieSecureOverride(raw: string | undefined): boolean | null {
  if (raw === "true") return true;
  if (raw === "false") return false;
  return null;
}

function resolveJwtSecret(isProdStrict: boolean): string {
  const jwtSecretEnv = process.env.JWT_SECRET || "";
  if (isProdStrict && (jwtSecretEnv.length < 32 || jwtSecretEnv === DEFAULT_JWT_SECRET)) {
    throw new Error("ENV=production requires a unique JWT_SECRET of at least 32 characters.");
  }
  return jwtSecretEnv.length >= 32 ? jwtSecretEnv : DEFAULT_JWT_SECRET;
}

function resolveMasterKeyConfig(isProdStrict: boolean): {
  masterKeyBytes: Buffer;
  activeKeyId: string;
  keyRing: Map<string, Buffer>;
} {
  const masterKeyRaw = process.env.MASTER_KEY || DEFAULT_MASTER_KEY;
  const masterKeysEnv = process.env.MASTER_KEYS || "";
  const hasMasterKeys = Boolean(masterKeysEnv.trim());

  if (isProdStrict && masterKeyRaw === DEFAULT_MASTER_KEY && !hasMasterKeys) {
    throw new Error("ENV=production requires a non-default 32-byte base64url MASTER_KEY or MASTER_KEYS.");
  }

  const decodedKey = decodeBase64Url(masterKeyRaw);
  if (isProdStrict && !hasMasterKeys && decodedKey.length < 32) {
    throw new Error("MASTER_KEY must decode to at least 32 bytes in production.");
  }

  const baseKeyBytes =
    decodedKey.length >= 32
      ? decodedKey.subarray(0, 32)
      : decodeBase64Url(DEFAULT_MASTER_KEY).subarray(0, 32);

  const { activeKeyId, keyRing } = buildKeyRing(
    baseKeyBytes,
    masterKeysEnv,
    (process.env.MASTER_KEY_ID || "").trim(),
  );
  if (isProdStrict && hasMasterKeys && activeKeyId === "v1" && masterKeyRaw === DEFAULT_MASTER_KEY) {
    throw new Error("ENV=production requires at least one valid 32-byte key in MASTER_KEYS.");
  }

  return {
    masterKeyBytes: keyRing.get(activeKeyId) ?? baseKeyBytes,
    activeKeyId,
    keyRing,
  };
}

function resolveDataFilePath(): string {
  if (process.env.OFFERSECURE_DATA_FILE) {
    return process.env.OFFERSECURE_DATA_FILE;
  }
  return process.env.VERCEL
    ? path.join(os.tmpdir(), "offersecure-store.json")
    : path.resolve(process.cwd(), ".data", "offersecure-store.json");
}

function parseCorsOrigins(raw: string | undefined): string[] {
  return (raw || "")
    .split(",")
    .map((origin) => origin.trim().replace(/\/$/, ""))
    .filter(Boolean);
}

/**
 * Resolves runtime configuration from environment variables and enforces strict
 * production secret hygiene whenever ENV=production or NODE_ENV=production.
 */
export function getSettings(): AppSettings {
  const fallbackEnv = process.env.NODE_ENV === "production" ? "production" : "demo";
  const env = (process.env.ENV || fallbackEnv).toLowerCase();
  const isProdStrict = env === "production";
  const jwtSecret = resolveJwtSecret(isProdStrict);
  const { masterKeyBytes, activeKeyId, keyRing } = resolveMasterKeyConfig(isProdStrict);

  return {
    env,
    jwtSecret,
    masterKeyBytes,
    activeKeyId,
    keyRing,
    corsOrigins: parseCorsOrigins(process.env.CORS_ORIGINS),
    googleCloudOcrEndpoint: (process.env.GOOGLE_CLOUD_OCR_ENDPOINT || "").trim(),
    dataFilePath: resolveDataFilePath(),
    accessTokenMinutes: SERVER_DEFAULTS.ACCESS_TOKEN_MINUTES,
    refreshTokenDays: SERVER_DEFAULTS.REFRESH_TOKEN_DAYS,
    uploadMaxBytes: UPLOAD_MAX_BYTES,
    simhashDistanceThreshold: SERVER_DEFAULTS.SIMHASH_DISTANCE_THRESHOLD,
    blacklistNoticeDays: SERVER_DEFAULTS.BLACKLIST_NOTICE_DAYS,
    authRateLimitPerMinute: SERVER_DEFAULTS.AUTH_RATE_LIMIT_PER_MINUTE,
    sensitiveRateLimitPerMinute: SERVER_DEFAULTS.SENSITIVE_RATE_LIMIT_PER_MINUTE,
    publicVerifyPerMinute: SERVER_DEFAULTS.PUBLIC_VERIFY_PER_MINUTE,
    aiExplanationsEnabled: process.env.AI_EXPLANATIONS_ENABLED === "true",
    firebaseAuthEnabled: process.env.FIREBASE_AUTH_ENABLED === "true",
    firebaseProjectId: process.env.FIREBASE_PROJECT_ID || "",
    cookieSecureOverride: parseCookieSecureOverride(process.env.COOKIE_SECURE),
  };
}
