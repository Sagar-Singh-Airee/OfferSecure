import type { Role } from "../../shared/constants.js";
import { DomainError } from "../domain.js";
import type { AppStore, User } from "../store.js";

/**
 * Lists users in reverse chronological order with pagination.
 */
export function listAdminUsers(limit: number, offset: number, appStore: AppStore) {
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
  return { items, limit, offset };
}

/**
 * Assigns a role and optional company linkage to a target user while blocking self-demotion.
 */
export function updateAdminUserRole(
  actor: User,
  userId: string,
  role: Role,
  companyId: string | null | undefined,
  appStore: AppStore,
): { id: string; role: Role } {
  const target = appStore.users.get(userId);
  if (!target) {
    throw new DomainError(404, "Not found", "Resource not found.");
  }
  if (actor.id === target.id && role !== "SYSTEM_ADMIN") {
    throw new DomainError(409, "Operation rejected", "System administrators cannot demote their own active role.");
  }
  if (companyId !== undefined && companyId !== null && !appStore.companies.has(companyId)) {
    throw new DomainError(404, "Not found", "Referenced company was not found.");
  }
  target.role = role;
  if (companyId !== undefined) {
    target.company_id = companyId;
  }
  appStore.saveUser(target);
  appStore.appendAudit(actor.id, "admin.role_updated", { target_id: target.id, role: target.role });
  return { id: target.id, role: target.role };
}

/**
 * Lists all onboarded companies ordered newest-first for governance visibility.
 */
export function listAdminCompanies(appStore: AppStore) {
  return Array.from(appStore.companies.values())
    .sort((a, b) => b.created_at.getTime() - a.created_at.getTime())
    .map((c) => ({
      id: c.id,
      name: c.name,
      domain: c.domain,
      domain_verified: c.domain_verified,
      key_revoked: c.key_revoked,
      created_at: c.created_at.toISOString(),
    }));
}

/**
 * Emergency-revokes an issuing company's Ed25519 signing key under admin authority.
 */
export function revokeCompanyKeyByAdmin(
  actor: User,
  companyId: string,
  appStore: AppStore,
): { id: string; status: string } {
  const company = appStore.companies.get(companyId);
  if (!company) {
    throw new DomainError(404, "Not found", "Resource not found.");
  }
  if (!company.key_revoked) {
    company.key_revoked = true;
    appStore.saveCompany(company);
    appStore.appendAudit(actor.id, "company.key_revoked", { company_id: company.id });
  }
  return { id: company.id, status: "key_revoked" };
}
