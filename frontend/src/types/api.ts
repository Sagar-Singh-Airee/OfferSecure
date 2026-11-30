import type {
  Role,
  ShareFieldName,
  ShareMode,
  SignalLevel,
  TrustLevel,
} from "../../../shared/constants";

export type {
  Role,
  ShareFieldName,
  ShareMode,
  SignalLevel,
};

export type Trust = TrustLevel;

export interface User {
  id: string;
  email: string;
  role: Role;
}

export interface AuthTokenResponse {
  access_token: string;
  token_type: string;
}

export interface SessionStatusResponse {
  authenticated: boolean;
  access_token?: string;
  token_type?: string;
  user?: User;
}

export interface PaginatedResponse<T> {
  items: T[];
  total?: number;
  limit?: number;
  offset?: number;
}

export interface Offer {
  id: string;
  filename: string;
  public_id: string | null;
  state: string;
  trust_level: Trust | null;
  risk_score: number | null;
  created_at: string;
}

export interface OfferDetail extends Offer {
  parsed: Record<string, unknown>;
}

export interface UploadOfferResponse {
  id: string;
  state: string;
  filename: string;
}

export interface Signal {
  name: string;
  level: SignalLevel;
  evidence: string;
}

export interface SignalsResponse {
  risk_score: number | null;
  trust_level: Trust | null;
  signals: Signal[];
  reasons: string[];
}

export interface Assessment {
  risk_score: number;
  trust_level: Trust;
  reasons: string[];
  limit: string;
}

export interface AiExplanationResponse {
  summary: string;
  mode: string;
  provider: string;
  disclaimer: string;
}

export interface Share {
  id: string;
  offer_id?: string;
  recipient: string;
  state: string;
  expires_at: string;
  view_count: number;
  view_cap: number;
  fields: Record<string, string>;
}

interface CreateShareFieldInput {
  name: ShareFieldName;
  mode: ShareMode;
}

export interface CreateShareRequest {
  offer_id: string;
  recipient: string;
  fields: CreateShareFieldInput[];
  expires_at: string;
  view_cap: number;
}

export interface CreateShareResponse {
  id: string;
  share_token: string;
  recipient: string;
  expires_at: string;
  view_cap: number;
}

export interface PublicShareResponse {
  fields: Record<string, unknown>;
  expires_at?: string;
  remaining_views?: number;
}

export interface IssuedOffer {
  id: string;
  public_id: string | null;
  verify_path: string | null;
  state: string;
  title: string;
  currency: string | null;
  issued_at: string | null;
  revoked_at: string | null;
}

export interface IssueOfferRequest {
  candidate_user_id: string;
  title: string;
  base_minor: number;
  currency: string;
}

export interface IssueOfferResponse {
  id: string;
  verify_path: string;
  note: string;
}

export interface PublicVerifyResponse {
  status: string;
  company: string;
  issue_date: string;
  identity: string;
}

export interface ModerationReport {
  id: string;
  status: string;
  category: string;
  evidence_hash: string;
  evidence_verified: boolean;
  created_at: string;
}

export interface ModerationReportDetail {
  id: string;
  status: string;
  category: string;
  narrative: string;
  evidence: string;
  evidence_hash: string;
  evidence_verified: boolean;
  notice_sent_at?: string;
}

export interface ModerationTransitionRequest {
  target: string;
  rationale: string;
  evidence_verified: boolean;
}

export interface ModerationTransitionResponse {
  id: string;
  status: string;
  evidence_verified: boolean;
}

export interface AuditVerification {
  valid: boolean;
  first_broken_id: number | null;
  checked: number;
}

export interface CompanyProfile {
  id: string;
  name: string;
  domain: string;
  domain_verified: boolean;
  key_revoked: boolean;
  key_version?: number;
  dns_txt_host: string;
  dns_txt_record: string;
  created_at: string;
}

export interface OnboardCompanyResponse {
  id: string;
  domain: string;
  domain_verified: boolean;
  dns_txt_host: string;
  dns_txt_record: string;
  note: string;
}

export interface VerifyDomainResponse {
  verified: boolean;
  mode: string;
  note: string;
  dns_txt_host: string;
  dns_txt_record: string;
}

export interface RotateKeyResponse {
  id: string;
  key_version: number;
  revoke_previous: boolean;
  status: string;
}

export interface SessionInfo {
  id: string;
  created_at: string;
  expires_at: string;
  revoked: boolean;
}

export interface UserReport {
  id: string;
  status: string;
  category: string;
  created_at: string;
}

export interface FraudReportRequest {
  category: string;
  identifier: string;
  offer_id: string | null;
  description: string;
  evidence: string;
}

export interface FraudReportStatusResponse {
  id: string;
  status: string;
}

export interface CandidateBlacklistResponse {
  caution: boolean;
  message: string;
}

export interface BlacklistMatch {
  status: string;
  category: string;
  decision_date: string;
}

export interface VerifierBlacklistResponse {
  matches: BlacklistMatch[];
}

export interface AdminUser {
  id: string;
  email: string;
  role: Role;
  company_id: string | null;
  created_at: string;
}

export interface AdminCompany {
  id: string;
  name: string;
  domain: string;
  domain_verified: boolean;
  key_revoked: boolean;
  created_at: string;
}

interface VerifiedCompanySummary {
  id: string;
  name: string;
  domain: string;
  key_version: number;
  created_at: string;
}

interface BlacklistAdvisorySummary {
  reference_id: string;
  category: string;
  status: string;
  corroborated_reports: number;
  decision_date: string;
}

export interface DirectorySummary {
  verified_companies: VerifiedCompanySummary[];
  blacklist_advisories: BlacklistAdvisorySummary[];
}

export type ApiError = Error & { status?: number; title?: string };
