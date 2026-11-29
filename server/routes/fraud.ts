import crypto from "node:crypto";
import express, { type Request, type Response } from "express";
import type { AppSettings } from "../config.js";
import { decryptEnvelope, encryptEnvelope, sha256Hex } from "../crypto.js";
import { DomainError, transitionBlacklist, type BlacklistState } from "../domain.js";
import {
  assertModerator,
  authenticate,
  getOwnedOffer,
  hasCorroboration,
  noticeElapsed,
  requireRoles,
} from "../http.js";
import type { AppStore, FraudReport, User } from "../store.js";
import {
  appealReportSchema,
  blacklistQuerySchema,
  createReportSchema,
  moderationTransitionSchema,
  paginationQuerySchema,
  parseWithSchema,
  uuidSchema,
} from "../validation.js";

/**
 * Extracts a normalized domain portion from an email address or bare domain query
 * so confirmed domain-wide fraud reports flag related recruiter addresses.
 */
function extractIdentifierDomain(identifier: string): string | null {
  const norm = identifier.trim().toLowerCase();
  if (norm.includes("@")) {
    const parts = norm.split("@");
    const dom = parts[parts.length - 1];
    return dom && dom.includes(".") ? dom : null;
  }
  return /^[a-z0-9.-]+\.[a-z]{2,}$/.test(norm) ? norm : null;
}

/**
 * Determines whether the authenticated actor is authorized to submit an appeal:
 * the original reporter, an authorized moderator/admin, or the HR admin owning the reported domain.
 */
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

/**
 * Queries confirmed (BLACKLISTED or UPHELD) fraud records matching an exact identifier
 * or, when queried by bare domain, any corroborated email report on that domain.
 */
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
 * Registers fraud reporting, appeals, blacklist screening, verified directory, and moderation routes.
 */
export function createFraudRouter(settings: AppSettings, appStore: AppStore): express.Router {
  const router = express.Router();

  router.post("/reports", (req: Request, res: Response) => {
    const user = authenticate(req, settings, appStore);
    const { category, description, identifier, offer_id, evidence } = parseWithSchema(
      createReportSchema,
      req.body ?? {},
    );
    if (offer_id) {
      getOwnedOffer(offer_id, user, appStore);
    }
    const evidenceHash = sha256Hex(evidence);
    const identifierHash = sha256Hex(identifier.trim().toLowerCase());
    const domain = extractIdentifierDomain(identifier);
    const identifierDomainHash = domain ? sha256Hex(domain) : null;

    const report: FraudReport = {
      id: crypto.randomUUID(),
      reporter_id: user.id,
      offer_id: offer_id ?? null,
      category,
      description: "Restricted narrative (encrypted)",
      encrypted_description: encryptEnvelope(Buffer.from(description, "utf8"), settings, Buffer.from(user.id)),
      encrypted_evidence: encryptEnvelope(Buffer.from(evidence, "utf8"), settings, Buffer.from(user.id)),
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
    res.status(201).json({ id: report.id, status: report.status });
  });

  router.get("/reports", (req: Request, res: Response) => {
    const user = authenticate(req, settings, appStore);
    const items = appStore.listReportsForReporter(user.id).map((r) => ({
      id: r.id,
      status: r.status,
      category: r.category,
      created_at: r.created_at.toISOString(),
    }));
    res.json({ items });
  });

  router.post("/reports/:reportId/appeal", (req: Request, res: Response) => {
    const user = authenticate(req, settings, appStore);
    const reportId = parseWithSchema(uuidSchema, req.params.reportId);
    const { rationale } = parseWithSchema(appealReportSchema, req.body ?? {});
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
    res.json({ id: report.id, status: report.status });
  });

  router.get("/blacklist", (req: Request, res: Response) => {
    const user = requireRoles(req, settings, appStore, "CANDIDATE", "VERIFIER", "HR_ADMIN", "MODERATOR", "SYSTEM_ADMIN");
    const { identifier } = parseWithSchema(blacklistQuerySchema, req.query);
    const matches = findConfirmedBlacklistMatches(identifier, appStore);
    if (user.role === "CANDIDATE") {
      res.json({
        caution: matches.length > 0,
        message: matches.length > 0
          ? "This sender has confirmed fraud reports."
          : "No confirmed fraud reports found.",
      });
      return;
    }
    res.json({
      matches: matches.map((r) => ({
        status: r.status,
        category: r.category,
        decision_date: r.created_at.toISOString(),
      })),
    });
  });

  router.get("/directory/summary", (req: Request, res: Response) => {
    requireRoles(req, settings, appStore, "CANDIDATE", "VERIFIER", "HR_ADMIN", "MODERATOR", "SYSTEM_ADMIN");
    res.json({
      verified_companies: appStore.listVerifiedCompanies(),
      blacklist_advisories: appStore.listBlacklistAdvisories(),
    });
  });

  router.get("/moderation/reports", (req: Request, res: Response) => {
    requireRoles(req, settings, appStore, "MODERATOR", "SYSTEM_ADMIN");
    const { limit, offset } = parseWithSchema(paginationQuerySchema, req.query);
    const activeStates = new Set<BlacklistState>([
      "REPORTED",
      "UNDER_REVIEW",
      "NOTICE_SENT",
      "CONFIRMED",
      "BLACKLISTED",
      "APPEALED",
    ]);
    const queue = Array.from(appStore.fraudReports.values())
      .filter((r) => activeStates.has(r.status))
      .sort((a, b) => a.created_at.getTime() - b.created_at.getTime());
    const page = queue.slice(offset, offset + limit).map((r) => ({
      id: r.id,
      status: r.status,
      category: r.category,
      evidence_hash: r.evidence_hash,
      evidence_verified: r.evidence_verified,
      created_at: r.created_at.toISOString(),
    }));
    res.json({ items: page, total: queue.length, limit, offset });
  });

  router.get("/moderation/reports/:reportId", (req: Request, res: Response) => {
    const moderator = requireRoles(req, settings, appStore, "MODERATOR", "SYSTEM_ADMIN");
    res.setHeader("Cache-Control", "no-store");
    const reportId = parseWithSchema(uuidSchema, req.params.reportId);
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
    res.json({
      id: report.id,
      status: report.status,
      category: report.category,
      narrative: decryptEnvelope(report.encrypted_description, settings, aad).toString("utf8"),
      evidence: decryptEnvelope(report.encrypted_evidence, settings, aad).toString("utf8"),
      evidence_hash: report.evidence_hash,
      evidence_verified: report.evidence_verified,
      notice_sent_at: report.notice_sent_at ? report.notice_sent_at.toISOString() : undefined,
    });
  });

  router.post("/moderation/reports/:reportId/transition", (req: Request, res: Response) => {
    const moderator = requireRoles(req, settings, appStore, "MODERATOR", "SYSTEM_ADMIN");
    const reportId = parseWithSchema(uuidSchema, req.params.reportId);
    const report = appStore.fraudReports.get(reportId);
    if (!report) {
      throw new DomainError(404, "Not found", "Resource not found.");
    }
    assertModerator(moderator, report);
    const { target, rationale, evidence_verified } = parseWithSchema(
      moderationTransitionSchema,
      req.body ?? {},
    );
    if (target === "NOTICE_SENT" && !report.evidence_verified && !evidence_verified) {
      throw new DomainError(409, "Evidence review required", "Verify the evidence hash before sending notice.");
    }
    if (evidence_verified) {
      report.evidence_verified = Boolean(report.evidence_hash);
    }
    report.status = transitionBlacklist(report.status, target, {
      evidence_verified: report.evidence_verified,
      corroborated: hasCorroboration(report, appStore),
      moderator_is_independent: true,
      notice_window_elapsed: noticeElapsed(report, settings),
      rationale,
    });
    report.moderator_id = moderator.id;
    report.moderator_rationale = rationale;
    if (target === "NOTICE_SENT") {
      report.notice_sent_at = new Date();
    }
    appStore.saveReport(report);
    appStore.appendAudit(moderator.id, "blacklist.transition", {
      report_id: report.id,
      target,
    });
    res.json({
      id: report.id,
      status: report.status,
      evidence_verified: report.evidence_verified,
    });
  });

  router.get("/audit/verify", (req: Request, res: Response) => {
    requireRoles(req, settings, appStore, "SYSTEM_ADMIN");
    res.json(appStore.verifyAuditChain());
  });

  return router;
}
