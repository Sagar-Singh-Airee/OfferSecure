import crypto from "node:crypto";
import { MS_PER_DAY } from "../../shared/constants.js";
import type { AppSettings } from "../config.js";
import { decryptEnvelope, encryptEnvelope, sha256Hex } from "../crypto.js";
import { DomainError, transitionBlacklist, type BlacklistState } from "../domain.js";
import type { AppStore, FraudReport, User } from "../store.js";
import { getOwnedOffer } from "./domainGuards.js";

function assertModerator(moderator: User, report: FraudReport): void {
  if (!["MODERATOR", "SYSTEM_ADMIN"].includes(moderator.role) || moderator.id === report.reporter_id) {
    throw new DomainError(403, "Forbidden", "An independent moderator is required.");
  }
}

function hasCorroboration(report: FraudReport, appStore: AppStore): boolean {
  const reporters = new Set<string>();
  for (const r of appStore.findReportsByIdentifierHash(report.identifier_hash)) {
    reporters.add(r.reporter_id);
  }
  return reporters.size >= 2;
}

function noticeElapsed(report: FraudReport, settings: AppSettings): boolean {
  if (!report.notice_sent_at) return false;
  const deadline = report.notice_sent_at.getTime() + settings.blacklistNoticeDays * MS_PER_DAY;
  return deadline <= Date.now();
}

const ACTIVE_MODERATION_STATES: ReadonlySet<BlacklistState> = new Set([
  "REPORTED",
  "UNDER_REVIEW",
  "NOTICE_SENT",
  "CONFIRMED",
  "BLACKLISTED",
  "APPEALED",
]);

function extractIdentifierDomain(identifier: string): string | null {
  const norm = identifier.trim().toLowerCase();
  if (norm.includes("@")) {
    const parts = norm.split("@");
    const dom = parts[parts.length - 1];
    return dom && dom.includes(".") ? dom : null;
  }
  return /^[a-z0-9.-]+\.[a-z]{2,}$/.test(norm) ? norm : null;
}

function canAppealReport(user: User, report: FraudReport, appStore: AppStore): boolean {
  if (report.reporter_id === user.id || user.role === "MODERATOR" || user.role === "SYSTEM_ADMIN") {
    return true;
  }
  if (user.role === "HR_ADMIN" && user.company_id) {
    const company = appStore.companies.get(user.company_id);
    if (company) {
      const companyDomainHash = sha256Hex(company.domain.trim().toLowerCase());
      return (
        report.identifier_domain_hash === companyDomainHash ||
        report.identifier_hash === companyDomainHash
      );
    }
  }
  return false;
}

function findConfirmedBlacklistMatches(identifier: string, appStore: AppStore): FraudReport[] {
  const norm = identifier.trim().toLowerCase();
  const identifierHash = sha256Hex(norm);
  const domain = extractIdentifierDomain(norm);
  const byId = appStore.findReportsByIdentifierHash(identifierHash);
  const byDomain = domain && domain === norm ? appStore.findReportsByDomainHash(identifierHash) : [];
  const seen = new Set<string>();
  return [...byId, ...byDomain].filter((r) => {
    if (seen.has(r.id)) return false;
    seen.add(r.id);
    return r.status === "BLACKLISTED" || r.status === "UPHELD";
  });
}

/**
 * Encrypts and stores an evidence-backed fraud report with hashed sender identifiers.
 */
export function submitFraudReport(
  user: User,
  input: {
    category: string;
    description: string;
    identifier: string;
    offer_id: string | null;
    evidence: string;
  },
  settings: AppSettings,
  appStore: AppStore,
): { id: string; status: BlacklistState } {
  if (input.offer_id) {
    getOwnedOffer(input.offer_id, user, appStore);
  }
  const evidenceHash = sha256Hex(input.evidence);
  const identifierHash = sha256Hex(input.identifier.trim().toLowerCase());
  const domain = extractIdentifierDomain(input.identifier);
  const identifierDomainHash = domain ? sha256Hex(domain) : null;

  const report: FraudReport = {
    id: crypto.randomUUID(),
    reporter_id: user.id,
    offer_id: input.offer_id ?? null,
    category: input.category,
    description: "Restricted narrative (encrypted)",
    encrypted_description: encryptEnvelope(Buffer.from(input.description, "utf8"), settings, Buffer.from(user.id)),
    encrypted_evidence: encryptEnvelope(Buffer.from(input.evidence, "utf8"), settings, Buffer.from(user.id)),
    evidence_hash: evidenceHash,
    status: "REPORTED",
    identifier_hash: identifierHash,
    identifier_domain_hash: identifierDomainHash,
    evidence_verified: false,
    notice_sent_at: null,
    moderator_id: null,
    moderator_rationale: null,
    created_at: new Date(),
  };

  appStore.addFraudReport(report);
  appStore.appendAudit(user.id, "fraud.reported", { report_id: report.id, evidence_hash: evidenceHash });
  return { id: report.id, status: report.status };
}

/**
 * Lists fraud reports filed by the authenticated user.
 */
export function listReportsByReporter(userId: string, appStore: AppStore) {
  return appStore.listReportsForReporter(userId).map((r) => ({
    id: r.id,
    status: r.status,
    category: r.category,
    created_at: r.created_at.toISOString(),
  }));
}

/**
 * Files an appeal on a BLACKLISTED report for reporter, affected company HR, or moderator review.
 */
export function appealFraudReport(
  user: User,
  reportId: string,
  rationale: string,
  appStore: AppStore,
): { id: string; status: BlacklistState } {
  const report = appStore.fraudReports.get(reportId);
  if (!report) {
    throw new DomainError(404, "Not found", "Resource not found.");
  }
  if (!canAppealReport(user, report, appStore)) {
    throw new DomainError(
      403,
      "Forbidden",
      "Only the reporter, affected company HR admin, or an authorized reviewer can file an appeal.",
    );
  }
  report.status = transitionBlacklist(report.status, "APPEALED");
  report.moderator_rationale = rationale;
  appStore.saveReport(report);
  appStore.appendAudit(user.id, "blacklist.appealed", { report_id: report.id });
  return { id: report.id, status: report.status };
}

/**
 * Queries confirmed blacklist entries using redacted caution responses for candidates
 * and structured match metadata for verifiers and reviewers.
 */
export function lookupBlacklist(user: User, identifier: string, appStore: AppStore) {
  const matches = findConfirmedBlacklistMatches(identifier, appStore);
  if (user.role === "CANDIDATE") {
    return {
      caution: matches.length > 0,
      message: matches.length > 0
        ? "This sender has confirmed fraud reports."
        : "No confirmed fraud reports found.",
    };
  }
  return {
    matches: matches.map((r) => ({
      status: r.status,
      category: r.category,
      decision_date: r.created_at.toISOString(),
    })),
  };
}

/**
 * Lists active moderation queue items ordered FIFO for reviewer triage.
 */
export function listModerationQueue(limit: number, offset: number, appStore: AppStore) {
  const queue = Array.from(appStore.fraudReports.values())
    .filter((r) => ACTIVE_MODERATION_STATES.has(r.status))
    .sort((a, b) => a.created_at.getTime() - b.created_at.getTime());

  const items = queue.slice(offset, offset + limit).map((r) => ({
    id: r.id,
    status: r.status,
    category: r.category,
    evidence_hash: r.evidence_hash,
    evidence_verified: r.evidence_verified,
    created_at: r.created_at.toISOString(),
  }));

  return { items, total: queue.length, limit, offset };
}

/**
 * Decrypts a fraud report narrative and evidence payload for an independent moderator.
 */
export function inspectModerationReport(
  moderator: User,
  reportId: string,
  settings: AppSettings,
  appStore: AppStore,
) {
  const report = appStore.fraudReports.get(reportId);
  if (!report) {
    throw new DomainError(404, "Not found", "Resource not found.");
  }
  assertModerator(moderator, report);
  if (!report.encrypted_description || !report.encrypted_evidence) {
    throw new DomainError(409, "Legacy report", "This legacy report has no encrypted material to review.");
  }
  const aad = Buffer.from(report.reporter_id);
  appStore.appendAudit(moderator.id, "fraud.reviewed", {
    report_id: report.id,
    evidence_hash: report.evidence_hash,
  });
  return {
    id: report.id,
    status: report.status,
    category: report.category,
    narrative: decryptEnvelope(report.encrypted_description, settings, aad).toString("utf8"),
    evidence: decryptEnvelope(report.encrypted_evidence, settings, aad).toString("utf8"),
    evidence_hash: report.evidence_hash,
    evidence_verified: report.evidence_verified,
    notice_sent_at: report.notice_sent_at ? report.notice_sent_at.toISOString() : undefined,
  };
}

/**
 * Executes a non-bypassable moderation lifecycle transition with corroboration and notice gating.
 */
export function transitionModerationReport(
  moderator: User,
  reportId: string,
  input: { target: BlacklistState; rationale: string; evidence_verified: boolean },
  settings: AppSettings,
  appStore: AppStore,
): { id: string; status: BlacklistState; evidence_verified: boolean } {
  const report = appStore.fraudReports.get(reportId);
  if (!report) {
    throw new DomainError(404, "Not found", "Resource not found.");
  }
  assertModerator(moderator, report);

  const nextEvidenceVerified = input.evidence_verified
    ? Boolean(report.evidence_hash)
    : report.evidence_verified;
  if (input.target === "NOTICE_SENT" && !nextEvidenceVerified) {
    throw new DomainError(409, "Evidence review required", "Verify the evidence hash before sending notice.");
  }
  const nextStatus = transitionBlacklist(report.status, input.target, {
    evidence_verified: nextEvidenceVerified,
    corroborated: hasCorroboration(report, appStore),
    moderator_is_independent: true,
    notice_window_elapsed: noticeElapsed(report, settings),
    rationale: input.rationale,
  });
  report.evidence_verified = nextEvidenceVerified;
  report.status = nextStatus;
  report.moderator_id = moderator.id;
  report.moderator_rationale = input.rationale;
  if (input.target === "NOTICE_SENT") {
    report.notice_sent_at = new Date();
  }

  appStore.saveReport(report);
  appStore.appendAudit(moderator.id, "blacklist.transition", {
    report_id: report.id,
    target: input.target,
  });
  return {
    id: report.id,
    status: report.status,
    evidence_verified: report.evidence_verified,
  };
}

/**
 * Returns the public verified-company and non-PII confirmed blacklist directory summary.
 */
export function getDirectorySummary(appStore: AppStore) {
  return {
    verified_companies: appStore.listVerifiedCompanies(),
    blacklist_advisories: appStore.listBlacklistAdvisories(),
  };
}

/**
 * Verifies integrity of the tamper-evident SHA-256 audit log chain.
 */
export function verifyAuditChainHealth(appStore: AppStore) {
  return appStore.verifyAuditChain();
}
