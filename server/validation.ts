import { z } from "zod";
import {
  BLACKLIST_STATES,
  CURRENCIES,
  MAX_PASSWORD_LENGTH,
  MAX_VIEW_CAP,
  MIN_PASSWORD_LENGTH,
  MIN_VIEW_CAP,
  ROLES,
  SHARE_FIELD_NAMES,
  SHARE_MODES,
} from "../shared/constants.js";
import { DomainError } from "./domain.js";

/**
 * Validates untrusted request payloads against a Zod schema, surfacing the first failure as HTTP 422.
 */
export function parseWithSchema<T>(schema: z.ZodType<T>, input: unknown): T {
  const result = schema.safeParse(input);
  if (!result.success) {
    const first = result.error.issues[0];
    throw new DomainError(422, "Validation error", first?.message || "Invalid request payload.");
  }
  return result.data;
}

export const uuidSchema = z.string().uuid("A valid resource UUID is required.");
export const nonEmptyTokenParamSchema = z
  .string()
  .trim()
  .min(8, "A valid verification or share token is required.")
  .max(256, "Verification or share token is too long.")
  .regex(/^[A-Za-z0-9_-]+$/, "Token contains unsupported characters.");

export const paginationQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).max(100_000).default(0),
});

export const registerSchema = z.object({
  email: z
    .string()
    .trim()
    .email("A valid email address is required.")
    .max(254, "Email address is too long."),
  password: z
    .string()
    .min(MIN_PASSWORD_LENGTH, `Password must be between ${MIN_PASSWORD_LENGTH} and ${MAX_PASSWORD_LENGTH} characters.`)
    .max(MAX_PASSWORD_LENGTH, `Password must be between ${MIN_PASSWORD_LENGTH} and ${MAX_PASSWORD_LENGTH} characters.`),
  role: z.string().default("CANDIDATE"),
});

export const loginSchema = z.object({
  email: z.string().trim().min(1, "Invalid email or password.").max(254),
  password: z.string().min(1, "Invalid email or password.").max(256),
});

export const firebaseExchangeSchema = z.object({
  id_token: z.string().min(100, "A valid Firebase ID token is required.").max(16_384),
});

export const createShareSchema = z.object({
  offer_id: z.string().uuid("Valid offer_id is required."),
  recipient: z
    .string()
    .trim()
    .min(3, "Recipient must be between 3 and 254 characters.")
    .max(254, "Recipient must be between 3 and 254 characters."),
  fields: z
    .array(
      z.object({
        name: z.enum(SHARE_FIELD_NAMES),
        mode: z.enum(SHARE_MODES),
      }),
    )
    .min(1, "At least one share field is required.")
    .max(SHARE_FIELD_NAMES.length, `At most ${SHARE_FIELD_NAMES.length} share fields are allowed.`)
    .refine(
      (fields) => new Set(fields.map((field) => field.name)).size === fields.length,
      "Duplicate share field names are not allowed.",
    ),
  expires_at: z.string().min(1, "A valid expiry timestamp is required."),
  view_cap: z.coerce
    .number()
    .int()
    .min(MIN_VIEW_CAP, `view_cap must be between ${MIN_VIEW_CAP} and ${MAX_VIEW_CAP}.`)
    .max(MAX_VIEW_CAP)
    .default(10),
});

export const createReportSchema = z.object({
  category: z.string().trim().min(3, "Valid category is required.").max(64),
  description: z.string().trim().min(10, "Description must be at least 10 characters.").max(2000),
  identifier: z.string().trim().min(3, "Sender identifier must be at least 3 characters.").max(254),
  offer_id: z.string().uuid("Valid offer_id is required.").nullable().optional().default(null),
  evidence: z.string().trim().min(4, "Supporting evidence must be at least 4 characters.").max(100_000),
});

export const appealReportSchema = z.object({
  rationale: z.string().trim().min(10, "Appeal rationale must be at least 10 characters.").max(2000),
});

export const moderationTransitionSchema = z.object({
  target: z.enum(BLACKLIST_STATES),
  rationale: z.string().trim().min(10, "Rationale must be at least 10 characters.").max(2000),
  evidence_verified: z.boolean().optional().default(false),
});

export const blacklistQuerySchema = z.object({
  identifier: z
    .string()
    .trim()
    .min(3, "Sender identifier query must be at least 3 characters.")
    .max(254),
});

export const onboardCompanySchema = z.object({
  name: z.string().trim().min(2, "Valid company name is required.").max(160),
  domain: z
    .string()
    .trim()
    .regex(/^[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/, "Valid corporate domain is required.")
    .max(253),
});

export const verifyDomainSchema = z.object({
  simulate_demo: z.boolean().optional().default(false),
});

export const rotateKeySchema = z.object({
  revoke_previous: z.boolean().optional().default(false),
});

export const issueOfferSchema = z.object({
  candidate_user_id: z.string().uuid("Valid candidate_user_id (UUID) is required."),
  base_minor: z.coerce
    .number()
    .int("Valid base_minor integer is required.")
    .min(0)
    .max(10_000_000_000),
  currency: z.enum(CURRENCIES),
  title: z.string().trim().min(2, "Role title must be between 2 and 120 characters.").max(120),
});

export const updateUserRoleSchema = z.object({
  role: z.enum(ROLES),
  company_id: z.string().uuid("Valid company_id (UUID) is required.").nullable().optional(),
});
