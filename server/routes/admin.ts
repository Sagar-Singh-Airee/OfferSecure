import express, { type Request, type Response } from "express";
import type { AppSettings } from "../config.js";
import { DomainError } from "../domain.js";
import { requireRoles } from "../http.js";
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
    const items = Array.from(appStore.users.values())
      .sort((a, b) => b.created_at.getTime() - a.created_at.getTime())
      .slice(offset, offset + limit)
      .map((u) => ({
        id: u.id,
        email: u.email,
        role: u.role,
        company_id: u.company_id,
        created_at: u.created_at.toISOString(),
      }));
    res.json({ items, limit, offset });
  });

  router.post("/admin/users/:userId/role", (req: Request, res: Response) => {
    const actor = requireRoles(req, settings, appStore, "SYSTEM_ADMIN");
    const userId = parseWithSchema(uuidSchema, req.params.userId);
    const target = appStore.users.get(userId);
    if (!target) {
      throw new DomainError(404, "Not found", "Resource not found.");
    }
    const { role, company_id } = parseWithSchema(updateUserRoleSchema, req.body ?? {});
    if (actor.id === target.id && role !== "SYSTEM_ADMIN") {
      throw new DomainError(409, "Operation rejected", "System administrators cannot demote their own active role.");
    }
    if (company_id !== undefined && company_id !== null && !appStore.companies.has(company_id)) {
      throw new DomainError(404, "Not found", "Referenced company was not found.");
    }
    target.role = role;
    if (company_id !== undefined) {
      target.company_id = company_id;
    }
    appStore.saveUser(target);
    appStore.appendAudit(actor.id, "admin.role_updated", { target_id: target.id, role: target.role });
    res.json({ id: target.id, role: target.role });
  });

  router.get("/admin/companies", (req: Request, res: Response) => {
    requireRoles(req, settings, appStore, "SYSTEM_ADMIN");
    const items = Array.from(appStore.companies.values())
      .sort((a, b) => b.created_at.getTime() - a.created_at.getTime())
      .map((c) => ({
        id: c.id,
        name: c.name,
        domain: c.domain,
        domain_verified: c.domain_verified,
        key_revoked: c.key_revoked,
        created_at: c.created_at.toISOString(),
      }));
    res.json({ items });
  });

  router.post("/admin/companies/:companyId/revoke-key", (req: Request, res: Response) => {
    const actor = requireRoles(req, settings, appStore, "SYSTEM_ADMIN");
    const companyId = parseWithSchema(uuidSchema, req.params.companyId);
    const company = appStore.companies.get(companyId);
    if (!company) {
      throw new DomainError(404, "Not found", "Resource not found.");
    }
    if (!company.key_revoked) {
      company.key_revoked = true;
      appStore.saveCompany(company);
      appStore.appendAudit(actor.id, "company.key_revoked", { company_id: company.id });
    }
    res.json({ id: company.id, status: "key_revoked" });
  });

  return router;
}
