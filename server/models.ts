import type {
  BlacklistState,
  ConsentState,
  OfferState,
  Role,
  TrustLevel,
} from "./domain.js";

export interface User {
  id: string;
  email: string;
  firebase_uid: string | null;
  password_hash: string;
  role: Role;
  company_id: string | null;
  failed_logins: number;
  locked_until: Date | null;
  created_at: Date;
}

export interface RefreshSession {
  id: string;
  user_id: string;
  token_hash: string;
  expires_at: Date;
  revoked_at: Date | null;
  created_at: Date;
}

export interface ArchivedPublicKey {
  version: number;
  public_key: Buffer;
  revoked: boolean;
}

export interface Company {
  id: string;
  name: string;
  domain: string;
  public_key: Buffer;
  encrypted_private_key: Buffer;
  key_revoked: boolean;
  key_version?: number;
  previous_public_keys?: ArchivedPublicKey[];
  domain_verified: boolean;
  dns_verification_token: string | null;
  created_at: Date;
}

export interface Offer {
  id: string;
  owner_id: string;
  company_id: string | null;
  public_id: string | null;
  filename: string;
  encrypted_blob: Buffer;
  fingerprint: string;
  simhash: bigint;
  simhash_bands: string[];
  state: OfferState;
  trust_level: TrustLevel | null;
  risk_score: number | null;
  parsed_json: string;
  assessment_json: string;
  issuer_signature: Buffer | null;
  key_version?: number;
  issued_at: Date | null;
  revoked_at: Date | null;
  created_at: Date;
}

export interface Consent {
  id: string;
  owner_id: string;
  offer_id: string;
  recipient: string;
  fields_json: string;
  encrypted_values: Buffer;
  token_hash: string;
  state: ConsentState;
  expires_at: Date;
  view_count: number;
  view_cap: number;
  created_at: Date;
  revoked_at: Date | null;
}

export interface FraudReport {
  id: string;
  reporter_id: string;
  offer_id: string | null;
  category: string;
  description: string;
  encrypted_description: Buffer | null;
  encrypted_evidence: Buffer | null;
  evidence_hash: string;
  status: BlacklistState;
  identifier_hash: string;
  identifier_domain_hash?: string | null;
  evidence_verified: boolean;
  notice_sent_at: Date | null;
  moderator_id: string | null;
  moderator_rationale: string | null;
  created_at: Date;
}

export interface AuditEvent {
  id: number;
  actor_id: string | null;
  event_type: string;
  payload_json: string;
  prev_hash: string;
  row_hash: string;
  created_at: Date;
}
