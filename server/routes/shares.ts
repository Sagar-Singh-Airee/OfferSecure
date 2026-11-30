import express, { type Request, type Response } from "express";
import type { AppSettings } from "../config.js";
import { requireRoles } from "../http.js";
import {
  createPayPassportShare,
  listOwnerShares,
  redeemShareToken,
  revokeOwnerShare,
} from "../services/shareService.js";
import type { AppStore } from "../store.js";
import {
  createShareSchema,
  nonEmptyTokenParamSchema,
  paginationQuerySchema,
  parseWithSchema,
  uuidSchema,
} from "../validation.js";

/**
 * Registers consent-based Pay Passport creation, retrieval, view-cap enforcement, and revocation routes.
 */
export function createSharesRouter(settings: AppSettings, appStore: AppStore): express.Router {
  const router = express.Router();

  router.post("/shares", (req: Request, res: Response) => {
    const user = requireRoles(req, settings, appStore, "CANDIDATE");
    const payload = parseWithSchema(createShareSchema, req.body ?? {});
    res.status(201).json(createPayPassportShare(user, payload, settings, appStore));
  });

  router.get("/shares", (req: Request, res: Response) => {
    const user = requireRoles(req, settings, appStore, "CANDIDATE");
    const { limit, offset } = parseWithSchema(paginationQuerySchema, req.query);
    res.json(listOwnerShares(user.id, limit, offset, appStore));
  });

  router.get("/shares/:token", (req: Request, res: Response) => {
    res.setHeader("Cache-Control", "no-store");
    const token = parseWithSchema(nonEmptyTokenParamSchema, req.params.token);
    res.json(redeemShareToken(token, settings, appStore));
  });

  router.delete("/shares/:consentId", (req: Request, res: Response) => {
    const user = requireRoles(req, settings, appStore, "CANDIDATE");
    const consentId = parseWithSchema(uuidSchema, req.params.consentId);
    revokeOwnerShare(user.id, consentId, appStore);
    res.setHeader("Cache-Control", "no-store");
    res.status(204).end();
  });

  return router;
}
