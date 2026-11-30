export const FREE_EMAIL_DOMAINS: ReadonlySet<string> = new Set([
  "gmail.com",
  "yahoo.com",
  "outlook.com",
  "hotmail.com",
  "yahoo.in",
  "icloud.com",
  "protonmail.com",
  "rediffmail.com",
]);

export const DEMO_KNOWN_DOMAINS: ReadonlySet<string> = new Set([
  "acme.com",
  "globex.com",
  "megabank.com",
]);

export const ALLOWED_UPLOAD_EXTENSIONS: ReadonlySet<string> = new Set([
  ".pdf",
  ".png",
  ".jpg",
  ".jpeg",
  ".tiff",
  ".webp",
]);

export const BLOCKED_JSON_KEYS: ReadonlySet<string> = new Set([
  "__proto__",
  "constructor",
  "prototype",
]);

export const MIN_READABLE_EXTRACTION_CHARS = 20;
export const MAX_PDF_INFLATE_BYTES = 2 * 1024 * 1024;
export const MAX_EXTRACTED_TEXT_CHARS = 512 * 1024;

export const RISK_SCORE_MIN = 0;
export const RISK_SCORE_MAX = 100;
export const RED_RISK_THRESHOLD = 60;

export const SIGNAL_WEIGHTS = {
  DOMAIN_MISSING: 10,
  DOMAIN_FREE_EMAIL: 45,
  DOMAIN_UNREGISTERED: 15,
  DOMAIN_VERIFIED: 10,
  BLACKLIST_MATCH: 75,
  LOW_READABILITY: 15,
  DUPLICATE_EXACT: 40,
  DUPLICATE_NEAR: 25,
  DUPLICATE_NONE: 0,
  PAYMENT_REQUEST: 70,
  SIGNATURE_VALID: 30,
  SIGNATURE_INVALID_OR_REVOKED: 70,
} as const;

export const WAL_COMPACT_THRESHOLD = 100;
export const FIREBASE_VERIFY_TIMEOUT_MS = 8000;
export const ACCOUNT_LOCKOUT_THRESHOLD = 5;
export const MAX_ACCOUNT_LOCKOUT_MINUTES = 30;

export const SERVER_DEFAULTS = {
  ACCESS_TOKEN_MINUTES: 15,
  REFRESH_TOKEN_DAYS: 7,
  SIMHASH_DISTANCE_THRESHOLD: 3,
  BLACKLIST_NOTICE_DAYS: 7,
  AUTH_RATE_LIMIT_PER_MINUTE: 30,
  SENSITIVE_RATE_LIMIT_PER_MINUTE: 60,
  PUBLIC_VERIFY_PER_MINUTE: 60,
} as const;
