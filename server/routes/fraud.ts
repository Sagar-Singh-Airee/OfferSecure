import express, { type Request, type Response } from "express";
import type { AppSettings } from "../config.js";
import { authenticate, requireRoles } from "../http.js";
import {
  appealFraudReport,
  inspectModerationReport,
  listModerationQueue,
  listReportsByReporter,
  lookupBlacklist,
  submitFraudReport,
  transitionModerationReport,
} from "../services/fraudService.js";
import type { AppStore } from "../store.js";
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
 * Registers fraud reporting, appeals, blacklist screening, verified directory, and moderation routes.
 */
export function createFraudRouter(settings: AppSettings, appStore: AppStore): express.Router {
  const router = express.Router();

  router.post("/reports", (req: Request, res: Response) => {
    const user = authenticate(req, settings, appStore);
    const payload = parseWithSchema(createReportSchema, req.body ?? {});
    res.status(201).json(submitFraudReport(user, payload, settings, appStore));
  });

  router.get("/reports", (req: Request, res: Response) => {
    const user = authenticate(req, settings, appStore);
    res.json({ items: listReportsByReporter(user.id, appStore) });
  });

  router.post("/reports/:reportId/appeal", (req: Request, res: Response) => {
    const user = authenticate(req, settings, appStore);
    const reportId = parseWithSchema(uuidSchema, req.params.reportId);
    const { rationale } = parseWithSchema(appealReportSchema, req.body ?? {});
    res.json(appealFraudReport(user, reportId, rationale, appStore));
  });

  router.get("/blacklist", (req: Request, res: Response) => {
    const user = requireRoles(req, settings, appStore, "CANDIDATE", "VERIFIER", "HR_ADMIN", "MODERATOR", "SYSTEM_ADMIN");
    const { identifier } = parseWithSchema(blacklistQuerySchema, req.query);
    res.json(lookupBlacklist(user, identifier, appStore));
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
    res.json(listModerationQueue(limit, offset, appStore));
  });

  router.get("/moderation/reports/:reportId", (req: Request, res: Response) => {
    const moderator = requireRoles(req, settings, appStore, "MODERATOR", "SYSTEM_ADMIN");
    res.setHeader("Cache-Control", "no-store");
    const reportId = parseWithSchema(uuidSchema, req.params.reportId);
    res.json(inspectModerationReport(moderator, reportId, settings, appStore));
  });

  router.post("/moderation/reports/:reportId/transition", (req: Request, res: Response) => {
    const moderator = requireRoles(req, settings, appStore, "MODERATOR", "SYSTEM_ADMIN");
    const reportId = parseWithSchema(uuidSchema, req.params.reportId);
    const payload = parseWithSchema(moderationTransitionSchema, req.body ?? {});
    res.json(transitionModerationReport(moderator, reportId, payload, settings, appStore));
  });

  router.get("/audit/verify", (req: Request, res: Response) => {
    requireRoles(req, settings, appStore, "SYSTEM_ADMIN");
    res.json(appStore.verifyAuditChain());
  });

  return router;
}
