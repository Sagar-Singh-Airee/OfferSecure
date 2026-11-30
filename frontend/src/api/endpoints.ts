import type {
  AdminCompany,
  AdminUser,
  AiExplanationResponse,
  Assessment,
  AuditVerification,
  AuthTokenResponse,
  CandidateBlacklistResponse,
  CompanyProfile,
  CreateShareRequest,
  CreateShareResponse,
  DirectorySummary,
  FraudReportRequest,
  FraudReportStatusResponse,
  IssuedOffer,
  IssueOfferRequest,
  IssueOfferResponse,
  ModerationReport,
  ModerationReportDetail,
  ModerationTransitionRequest,
  ModerationTransitionResponse,
  Offer,
  OfferDetail,
  OnboardCompanyResponse,
  PaginatedResponse,
  PublicShareResponse,
  PublicVerifyResponse,
  Role,
  RotateKeyResponse,
  SessionInfo,
  SessionStatusResponse,
  Share,
  SignalsResponse,
  UploadOfferResponse,
  User,
  UserReport,
  VerifierBlacklistResponse,
  VerifyDomainResponse,
} from "../types/api";
import { api, downloadProtectedFile } from "./client";

function jsonRequest(method: string, body?: unknown, signal?: AbortSignal): RequestInit {
  return {
    method,
    signal,
    headers: { "Content-Type": "application/json" },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  };
}

/** Authentication, registration, and user session management endpoints. */
export const authApi = {
  register(payload: { email: string; password: string; role: "CANDIDATE" | "VERIFIER" }): Promise<User> {
    return api<User>("/auth/register", undefined, jsonRequest("POST", payload));
  },
  login(payload: { email: string; password: string }): Promise<AuthTokenResponse> {
    return api<AuthTokenResponse>("/auth/login", undefined, jsonRequest("POST", payload));
  },
  firebaseExchange(idToken: string): Promise<AuthTokenResponse> {
    return api<AuthTokenResponse>("/auth/firebase/exchange", undefined, jsonRequest("POST", { id_token: idToken }));
  },
  session(signal?: AbortSignal): Promise<SessionStatusResponse> {
    return api<SessionStatusResponse>("/auth/session", undefined, { signal });
  },
  logout(token: string): Promise<void> {
    return api<void>("/auth/logout", token, { method: "POST" });
  },
  me(token: string, signal?: AbortSignal): Promise<User> {
    return api<User>("/me", token, { signal });
  },
  listSessions(token: string, signal?: AbortSignal): Promise<PaginatedResponse<SessionInfo>> {
    return api<PaginatedResponse<SessionInfo>>("/me/sessions", token, { signal });
  },
  revokeSession(token: string, sessionId: string): Promise<void> {
    return api<void>(`/me/sessions/${sessionId}`, token, { method: "DELETE" });
  },
};

/** Offer upload, vault listing, risk verification, signal inspection, and AI summaries. */
export const offersApi = {
  list(token: string, limit?: number, signal?: AbortSignal): Promise<PaginatedResponse<Offer>> {
    const query = limit !== undefined ? `?limit=${limit}` : "";
    return api<PaginatedResponse<Offer>>(`/offers${query}`, token, { signal });
  },
  getDetail(token: string, offerId: string, signal?: AbortSignal): Promise<OfferDetail> {
    return api<OfferDetail>(`/offers/${offerId}`, token, { signal });
  },
  upload(token: string, file: File): Promise<UploadOfferResponse> {
    const form = new FormData();
    form.append("file", file);
    return api<UploadOfferResponse>("/offers", token, { method: "POST", body: form });
  },
  verify(token: string, offerId: string): Promise<Assessment> {
    return api<Assessment>(`/offers/${offerId}/verify`, token, { method: "POST" });
  },
  getSignals(token: string, offerId: string, signal?: AbortSignal): Promise<SignalsResponse> {
    return api<SignalsResponse>(`/offers/${offerId}/signals`, token, { signal });
  },
  explainWithAi(token: string, offerId: string): Promise<AiExplanationResponse> {
    return api<AiExplanationResponse>(`/offers/${offerId}/ai-explanation`, token, { method: "POST" });
  },
};

/** Pay Passport consented share creation, public redemption, and instant revocation. */
export const sharesApi = {
  list(token: string, signal?: AbortSignal): Promise<PaginatedResponse<Share>> {
    return api<PaginatedResponse<Share>>("/shares", token, { signal });
  },
  create(token: string, payload: CreateShareRequest): Promise<CreateShareResponse> {
    return api<CreateShareResponse>("/shares", token, jsonRequest("POST", payload));
  },
  redeemPublic(shareToken: string, signal?: AbortSignal): Promise<PublicShareResponse> {
    return api<PublicShareResponse>(`/shares/${encodeURIComponent(shareToken)}`, undefined, { signal });
  },
  revoke(token: string, consentId: string): Promise<void> {
    return api<void>(`/shares/${consentId}`, token, { method: "DELETE" });
  },
};

/** Fraud reporting, appeals, blacklist lookup, ecosystem directory, and moderation queue endpoints. */
export const fraudApi = {
  submitReport(token: string, payload: FraudReportRequest): Promise<FraudReportStatusResponse> {
    return api<FraudReportStatusResponse>("/reports", token, jsonRequest("POST", payload));
  },
  listMyReports(token: string, signal?: AbortSignal): Promise<PaginatedResponse<UserReport>> {
    return api<PaginatedResponse<UserReport>>("/reports", token, { signal });
  },
  appealReport(token: string, reportId: string, rationale: string): Promise<FraudReportStatusResponse> {
    return api<FraudReportStatusResponse>(`/reports/${reportId}/appeal`, token, jsonRequest("POST", { rationale }));
  },
  lookupCandidateBlacklist(token: string, identifier: string): Promise<CandidateBlacklistResponse> {
    return api<CandidateBlacklistResponse>(`/blacklist?identifier=${encodeURIComponent(identifier)}`, token);
  },
  lookupVerifierBlacklist(token: string, identifier: string): Promise<VerifierBlacklistResponse> {
    return api<VerifierBlacklistResponse>(`/blacklist?identifier=${encodeURIComponent(identifier)}`, token);
  },
  getDirectorySummary(token: string, signal?: AbortSignal): Promise<DirectorySummary> {
    return api<DirectorySummary>("/directory/summary", token, { signal });
  },
  listModerationQueue(token: string, signal?: AbortSignal): Promise<PaginatedResponse<ModerationReport>> {
    return api<PaginatedResponse<ModerationReport>>("/moderation/reports", token, { signal });
  },
  getModerationReport(token: string, reportId: string, signal?: AbortSignal): Promise<ModerationReportDetail> {
    return api<ModerationReportDetail>(`/moderation/reports/${reportId}`, token, { signal });
  },
  transitionModerationReport(
    token: string,
    reportId: string,
    payload: ModerationTransitionRequest,
  ): Promise<ModerationTransitionResponse> {
    return api<ModerationTransitionResponse>(
      `/moderation/reports/${reportId}/transition`,
      token,
      jsonRequest("POST", payload),
    );
  },
  verifyAuditChain(token: string): Promise<AuditVerification> {
    return api<AuditVerification>("/audit/verify", token);
  },
};

/** HR issuer onboarding, domain verification, key lifecycle, signed offers, and public attestation. */
export const issuerApi = {
  getCompany(token: string, signal?: AbortSignal): Promise<{ company: CompanyProfile | null }> {
    return api<{ company: CompanyProfile | null }>("/issuer/company", token, { signal });
  },
  onboardCompany(token: string, payload: { name: string; domain: string }): Promise<OnboardCompanyResponse> {
    return api<OnboardCompanyResponse>("/issuer/company", token, jsonRequest("POST", payload));
  },
  verifyDomain(token: string, simulateDemo: boolean): Promise<VerifyDomainResponse> {
    return api<VerifyDomainResponse>(
      "/issuer/company/verify-domain",
      token,
      jsonRequest("POST", { simulate_demo: simulateDemo }),
    );
  },
  rotateKey(token: string, revokePrevious: boolean): Promise<RotateKeyResponse> {
    return api<RotateKeyResponse>(
      "/issuer/company/rotate-key",
      token,
      jsonRequest("POST", { revoke_previous: revokePrevious }),
    );
  },
  revokeKey(token: string): Promise<{ id: string; status: string }> {
    return api<{ id: string; status: string }>("/issuer/company/revoke-key", token, { method: "POST" });
  },
  listIssuedOffers(token: string, signal?: AbortSignal): Promise<PaginatedResponse<IssuedOffer>> {
    return api<PaginatedResponse<IssuedOffer>>("/issuer/offers", token, { signal });
  },
  issueOffer(token: string, payload: IssueOfferRequest): Promise<IssueOfferResponse> {
    return api<IssueOfferResponse>("/issuer/offers", token, jsonRequest("POST", payload));
  },
  revokeOffer(token: string, offerId: string): Promise<{ id: string; status: string }> {
    return api<{ id: string; status: string }>(`/issuer/offers/${offerId}/revoke`, token, { method: "POST" });
  },
  downloadArtifact(token: string, offerId: string, kind: "pdf" | "qr"): Promise<void> {
    const ext = kind === "pdf" ? "pdf" : "svg";
    return downloadProtectedFile(`/issuer/offers/${offerId}/${kind}`, token, `offersecure-${offerId.slice(0, 8)}.${ext}`);
  },
  verifyPublicOffer(publicId: string, signal?: AbortSignal): Promise<PublicVerifyResponse> {
    return api<PublicVerifyResponse>(`/verify/${encodeURIComponent(publicId)}`, undefined, { signal });
  },
};

/** System Administrator RBAC user management and emergency company key revocation endpoints. */
export const adminApi = {
  listUsers(token: string, signal?: AbortSignal): Promise<PaginatedResponse<AdminUser>> {
    return api<PaginatedResponse<AdminUser>>("/admin/users", token, { signal });
  },
  updateUserRole(token: string, userId: string, role: Role): Promise<{ id: string; role: Role }> {
    return api<{ id: string; role: Role }>(`/admin/users/${userId}/role`, token, jsonRequest("POST", { role }));
  },
  listCompanies(token: string, signal?: AbortSignal): Promise<PaginatedResponse<AdminCompany>> {
    return api<PaginatedResponse<AdminCompany>>("/admin/companies", token, { signal });
  },
  revokeCompanyKey(token: string, companyId: string): Promise<{ id: string; status: string }> {
    return api<{ id: string; status: string }>(`/admin/companies/${companyId}/revoke-key`, token, { method: "POST" });
  },
};
