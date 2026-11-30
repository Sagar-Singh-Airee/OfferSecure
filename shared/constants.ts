export const ROLES = [
  "CANDIDATE",
  "HR_ADMIN",
  "VERIFIER",
  "MODERATOR",
  "SYSTEM_ADMIN",
] as const;

export type Role = (typeof ROLES)[number];

export const OFFER_STATES = [
  "UPLOADED",
  "PARSED",
  "VERIFIED",
  "FLAGGED",
  "FAILED",
  "REVOKED",
] as const;

export type OfferState = (typeof OFFER_STATES)[number];

export const TRUST_LEVELS = ["GREEN", "YELLOW", "RED"] as const;
export type TrustLevel = (typeof TRUST_LEVELS)[number];

export const CONSENT_STATES = ["ACTIVE", "REVOKED", "EXPIRED"] as const;
export type ConsentState = (typeof CONSENT_STATES)[number];

export const BLACKLIST_STATES = [
  "REPORTED",
  "UNDER_REVIEW",
  "NOTICE_SENT",
  "CONFIRMED",
  "DISMISSED",
  "BLACKLISTED",
  "APPEALED",
  "UPHELD",
  "REMOVED",
] as const;

export type BlacklistState = (typeof BLACKLIST_STATES)[number];

export const SIGNAL_LEVELS = ["POSITIVE", "NEUTRAL", "RISK", "HARD_RED_FLAG"] as const;
export type SignalLevel = (typeof SIGNAL_LEVELS)[number];

export const CURRENCIES = ["INR", "USD", "EUR", "GBP"] as const;
export type Currency = (typeof CURRENCIES)[number];

export const SHARE_FIELD_NAMES = [
  "base",
  "bonus",
  "joining_bonus",
  "equity",
  "currency",
  "frequency",
] as const;

export type ShareFieldName = (typeof SHARE_FIELD_NAMES)[number];

export const SHARE_MODES = ["EXACT", "RANGE", "HIDDEN"] as const;
export type ShareMode = (typeof SHARE_MODES)[number];

export const CONSENT_TRANSITIONS: Record<ConsentState, readonly ConsentState[]> = {
  ACTIVE: ["REVOKED", "EXPIRED"],
  REVOKED: [],
  EXPIRED: [],
};

export const BLACKLIST_TRANSITIONS: Record<BlacklistState, readonly BlacklistState[]> = {
  REPORTED: ["UNDER_REVIEW"],
  UNDER_REVIEW: ["NOTICE_SENT", "DISMISSED"],
  NOTICE_SENT: ["CONFIRMED", "DISMISSED"],
  CONFIRMED: ["BLACKLISTED"],
  DISMISSED: [],
  BLACKLISTED: ["APPEALED"],
  APPEALED: ["UPHELD", "REMOVED"],
  UPHELD: [],
  REMOVED: [],
};

export const MS_PER_SECOND = 1000;
export const MS_PER_MINUTE = 60 * MS_PER_SECOND;
export const MS_PER_DAY = 86_400 * MS_PER_SECOND;
export const UPLOAD_MAX_BYTES = 5 * 1024 * 1024;
export const MAX_CONSENT_DAYS = 30;
export const MIN_VIEW_CAP = 1;
export const MAX_VIEW_CAP = 100;
export const MIN_PASSWORD_LENGTH = 12;
export const MAX_PASSWORD_LENGTH = 128;
export const DEFAULT_OFFER_PAGE_SIZE = 10;
