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
  register(
    payload: { email: string; password: string; role: "CANDIDATE" | "VERIFIER" },
    signal?: AbortSignal,
  ): Promise<User> {
    return api<User>("/auth/register", undefined, jsonRequest("POST", payload, signal));
  },
  login(payload: { email: string; password: string }, signal?: AbortSignal): Promise<AuthTokenResponse> {
    return api<AuthTokenResponse>("/auth/login", undefined, jsonRequest("POST", payload, signal));
  },
  firebaseExchange(idToken: string, signal?: AbortSignal): Promise<AuthTokenResponse> {
    return api<AuthTokenResponse>(
      "/auth/firebase/exchange",
      undefined,
      jsonRequest("POST", { id_token: idToken }, signal),
    );
  },
  session(signal?: AbortSignal): Promise<SessionStatusResponse> {
    return api<SessionStatusResponse>("/auth/session", undefined, { signal });
  },
  logout(token: string, signal?: AbortSignal): Promise<void> {
    return api<void>("/auth/logout", token, { method: "POST", signal });
  },
  me(token: string, signal?: AbortSignal): Promise<User> {
    return api<User>("/me", token, { signal });
  },
  listSessions(token: string, signal?: AbortSignal): Promise<PaginatedResponse<SessionInfo>> {
    return api<PaginatedResponse<SessionInfo>>("/me/sessions", token, { signal });
  },
  revokeSession(token: string, sessionId: string, signal?: AbortSignal): Promise<void> {
    return api<void>(`/me/sessions/${sessionId}`, token, { method: "DELETE", signal });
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
  upload(token: string, file: File, signal?: AbortSignal): Promise<UploadOfferResponse> {
    const form = new FormData();
    form.append("file", file);
    return api<UploadOfferResponse>("/offers", token, { method: "POST", body: form, signal });
  },
  verify(token: string, offerId: string, signal?: AbortSignal): Promise<Assessment> {
    return api<Assessment>(`/offers/${offerId}/verify`, token, { method: "POST", signal });
  },
  getSignals(token: string, offerId: string, signal?: AbortSignal): Promise<SignalsResponse> {
    return api<SignalsResponse>(`/offers/${offerId}/signals`, token, { signal });
  },
  explainWithAi(token: string, offerId: string, signal?: AbortSignal): Promise<AiExplanationResponse> {
    return api<AiExplanationResponse>(`/offers/${offerId}/ai-explanation`, token, { method: "POST", signal });
  },
};

/** Pay Passport consented share creation, public redemption, and instant revocation. */
export const sharesApi = {
  list(token: string, signal?: AbortSignal): Promise<PaginatedResponse<Share>> {
    return api<PaginatedResponse<Share>>("/shares", token, { signal });
  },
  create(token: string, payload: CreateShareRequest, signal?: AbortSignal): Promise<CreateShareResponse> {
    return api<CreateShareResponse>("/shares", token, jsonRequest("POST", payload, signal));
  },
  redeemPublic(shareToken: string, signal?: AbortSignal): Promise<PublicShareResponse> {
    return api<PublicShareResponse>(`/shares/${encodeURIComponent(shareToken)}`, undefined, { signal });
  },
  revoke(token: string, consentId: string, signal?: AbortSignal): Promise<void> {
    return api<void>(`/shares/${consentId}`, token, { method: "DELETE", signal });
  },
};

/** Fraud reporting, appeals, blacklist lookup, ecosystem directory, and moderation queue endpoints. */
export const fraudApi = {
  submitReport(
    token: string,
    payload: FraudReportRequest,
    signal?: AbortSignal,
  ): Promise<FraudReportStatusResponse> {
    return api<FraudReportStatusResponse>("/reports", token, jsonRequest("POST", payload, signal));
  },
  listMyReports(token: string, signal?: AbortSignal): Promise<PaginatedResponse<UserReport>> {
    return api<PaginatedResponse<UserReport>>("/reports", token, { signal });
  },
  appealReport(
    token: string,
    reportId: string,
    rationale: string,
    signal?: AbortSignal,
  ): Promise<FraudReportStatusResponse> {
    return api<FraudReportStatusResponse>(
      `/reports/${reportId}/appeal`,
      token,
      jsonRequest("POST", { rationale }, signal),
    );
  },
  lookupCandidateBlacklist(
    token: string,
    identifier: string,
    signal?: AbortSignal,
  ): Promise<CandidateBlacklistResponse> {
    return api<CandidateBlacklistResponse>(
      `/blacklist?identifier=${encodeURIComponent(identifier)}`,
      token,
      { signal },
    );
  },
  lookupVerifierBlacklist(
    token: string,
    identifier: string,
    signal?: AbortSignal,
  ): Promise<VerifierBlacklistResponse> {
    return api<VerifierBlacklistResponse>(
      `/blacklist?identifier=${encodeURIComponent(identifier)}`,
      token,
      { signal },
    );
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
    signal?: AbortSignal,
  ): Promise<ModerationTransitionResponse> {
    return api<ModerationTransitionResponse>(
      `/moderation/reports/${reportId}/transition`,
      token,
      jsonRequest("POST", payload, signal),
    );
  },
  verifyAuditChain(token: string, signal?: AbortSignal): Promise<AuditVerification> {
    return api<AuditVerification>("/audit/verify", token, { signal });
  },
};

/** HR issuer onboarding, domain verification, key lifecycle, signed offers, and public attestation. */
export const issuerApi = {
  getCompany(token: string, signal?: AbortSignal): Promise<{ company: CompanyProfile | null }> {
    return api<{ company: CompanyProfile | null }>("/issuer/company", token, { signal });
  },
  onboardCompany(
    token: string,
    payload: { name: string; domain: string },
    signal?: AbortSignal,
  ): Promise<OnboardCompanyResponse> {
    return api<OnboardCompanyResponse>("/issuer/company", token, jsonRequest("POST", payload, signal));
  },
  verifyDomain(token: string, simulateDemo: boolean, signal?: AbortSignal): Promise<VerifyDomainResponse> {
    return api<VerifyDomainResponse>(
      "/issuer/company/verify-domain",
      token,
      jsonRequest("POST", { simulate_demo: simulateDemo }, signal),
    );
  },
  rotateKey(token: string, revokePrevious: boolean, signal?: AbortSignal): Promise<RotateKeyResponse> {
    return api<RotateKeyResponse>(
      "/issuer/company/rotate-key",
      token,
      jsonRequest("POST", { revoke_previous: revokePrevious }, signal),
    );
  },
  revokeKey(token: string, signal?: AbortSignal): Promise<{ id: string; status: string }> {
    return api<{ id: string; status: string }>("/issuer/company/revoke-key", token, { method: "POST", signal });
  },
  listIssuedOffers(token: string, signal?: AbortSignal): Promise<PaginatedResponse<IssuedOffer>> {
    return api<PaginatedResponse<IssuedOffer>>("/issuer/offers", token, { signal });
  },
  issueOffer(token: string, payload: IssueOfferRequest, signal?: AbortSignal): Promise<IssueOfferResponse> {
    return api<IssueOfferResponse>("/issuer/offers", token, jsonRequest("POST", payload, signal));
  },
  revokeOffer(token: string, offerId: string, signal?: AbortSignal): Promise<{ id: string; status: string }> {
    return api<{ id: string; status: string }>(`/issuer/offers/${offerId}/revoke`, token, {
      method: "POST",
      signal,
    });
  },
  downloadArtifact(
    token: string,
    offerId: string,
    kind: "pdf" | "qr",
    signal?: AbortSignal,
  ): Promise<void> {
    const ext = kind === "pdf" ? "pdf" : "svg";
    return downloadProtectedFile(
      `/issuer/offers/${offerId}/${kind}`,
      token,
      `offersecure-${offerId.slice(0, 8)}.${ext}`,
      signal,
    );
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
  updateUserRole(
    token: string,
    userId: string,
    role: Role,
    signal?: AbortSignal,
  ): Promise<{ id: string; role: Role }> {
    return api<{ id: string; role: Role }>(`/admin/users/${userId}/role`, token, jsonRequest("POST", { role }, signal));
  },
  listCompanies(token: string, signal?: AbortSignal): Promise<PaginatedResponse<AdminCompany>> {
    return api<PaginatedResponse<AdminCompany>>("/admin/companies", token, { signal });
  },
  revokeCompanyKey(
    token: string,
    companyId: string,
    signal?: AbortSignal,
  ): Promise<{ id: string; status: string }> {
    return api<{ id: string; status: string }>(`/admin/companies/${companyId}/revoke-key`, token, {
      method: "POST",
      signal,
    });
  },
};
