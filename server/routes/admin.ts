import express, { type Request, type Response } from "express";
import type { AppSettings } from "../config.js";
import { requireRoles } from "../http.js";
import {
  listAdminCompanies,
  listAdminUsers,
  revokeCompanyKeyByAdmin,
  updateAdminUserRole,
} from "../services/adminService.js";
import type { AppStore } from "../store.js";
import {
  paginationQuerySchema,
  parseWithSchema,
  updateUserRoleSchema,
  uuidSchema,
} from "../validation.js";

/**
 * Registers SYSTEM_ADMIN user-role governance and emergency company key-revocation routes.
 */
export function createAdminRouter(settings: AppSettings, appStore: AppStore): express.Router {
  const router = express.Router();

  router.get("/admin/users", (req: Request, res: Response) => {
    requireRoles(req, settings, appStore, "SYSTEM_ADMIN");
    const { limit, offset } = parseWithSchema(paginationQuerySchema, req.query);
    res.json(listAdminUsers(limit, offset, appStore));
  });

  router.post("/admin/users/:userId/role", (req: Request, res: Response) => {
    const actor = requireRoles(req, settings, appStore, "SYSTEM_ADMIN");
    const userId = parseWithSchema(uuidSchema, req.params.userId);
    const { role, company_id } = parseWithSchema(updateUserRoleSchema, req.body ?? {});
    res.json(updateAdminUserRole(actor, userId, role, company_id, appStore));
  });

  router.get("/admin/companies", (req: Request, res: Response) => {
    requireRoles(req, settings, appStore, "SYSTEM_ADMIN");
    res.json({ items: listAdminCompanies(appStore) });
  });

  router.post("/admin/companies/:companyId/revoke-key", (req: Request, res: Response) => {
    const actor = requireRoles(req, settings, appStore, "SYSTEM_ADMIN");
    const companyId = parseWithSchema(uuidSchema, req.params.companyId);
    res.json(revokeCompanyKeyByAdmin(actor, companyId, appStore));
  });

  return router;
}
