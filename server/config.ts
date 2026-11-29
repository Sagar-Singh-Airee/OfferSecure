import path from "node:path";

const DEFAULT_JWT_SECRET = "demo-only-secret-change-me-before-production";
const DEFAULT_MASTER_KEY = "ZGVtby1vbmx5LTMyLWJ5dGUtbWFzdGVyLWtleS0xMjM=";

function decodeBase64Url(input: string): Buffer {
  const normalized = input.replace(/-/g, "+").replace(/_/g, "/");
  const pad = (4 - (normalized.length % 4)) % 4;
  return Buffer.from(normalized + "=".repeat(pad), "base64");
}

export interface AppSettings {
  env: string;
  jwtSecret: string;
  masterKeyBytes: Buffer;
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

export function getSettings(): AppSettings {
  const env = (process.env.ENV || "demo").toLowerCase();
  const isProdStrict = env === "production";

  const jwtSecretEnv = process.env.JWT_SECRET || "";
  if (isProdStrict && (jwtSecretEnv.length < 32 || jwtSecretEnv === DEFAULT_JWT_SECRET)) {
    throw new Error("ENV=production requires a unique JWT_SECRET of at least 32 characters.");
  }

  const masterKeyRaw = process.env.MASTER_KEY || DEFAULT_MASTER_KEY;
  if (isProdStrict && masterKeyRaw === DEFAULT_MASTER_KEY) {
    throw new Error("ENV=production requires a non-default 32-byte base64url MASTER_KEY.");
  }
  const decodedKey = decodeBase64Url(masterKeyRaw);
  if (isProdStrict && decodedKey.length < 32) {
    throw new Error("MASTER_KEY must decode to at least 32 bytes in production.");
  }
  const masterKeyBytes =
    decodedKey.length >= 32
      ? decodedKey.subarray(0, 32)
      : decodeBase64Url(DEFAULT_MASTER_KEY).subarray(0, 32);

  const cookieSecureEnv = process.env.COOKIE_SECURE;
  const cookieSecureOverride =
    cookieSecureEnv === "true" ? true : cookieSecureEnv === "false" ? false : null;

  const dataFilePath =
    process.env.OFFERSECURE_DATA_FILE ||
    path.resolve(process.cwd(), ".data", "offersecure-store.json");

  return {
    env,
    jwtSecret: jwtSecretEnv.length >= 32 ? jwtSecretEnv : DEFAULT_JWT_SECRET,
    masterKeyBytes,
    dataFilePath,
    accessTokenMinutes: 15,
    refreshTokenDays: 7,
    uploadMaxBytes: 5 * 1024 * 1024,
    simhashDistanceThreshold: 3,
    blacklistNoticeDays: 7,
    authRateLimitPerMinute: 30,
    sensitiveRateLimitPerMinute: 60,
    publicVerifyPerMinute: 60,
    aiExplanationsEnabled: process.env.AI_EXPLANATIONS_ENABLED === "true",
    firebaseAuthEnabled: process.env.FIREBASE_AUTH_ENABLED === "true",
    firebaseProjectId: process.env.FIREBASE_PROJECT_ID || "",
    cookieSecureOverride,
  };
}
