import { useState } from "react";
import { useQuery, useQueryClient, type UseQueryResult } from "@tanstack/react-query";
import {
  api,
  type AdminCompany,
  type AdminUser,
  type AuditVerification,
  type Role,
} from "../api";
import { Alert, LoadingSkeleton, Page } from "../components/Ui";
import { useAsyncAction } from "../hooks/useAsyncAction";
import { toErrorMessage } from "../utils/format";

const ALL_ROLES: Role[] = ["CANDIDATE", "HR_ADMIN", "VERIFIER", "MODERATOR", "SYSTEM_ADMIN"];

function AdminUsersPanel({
  users,
  roleDrafts,
  busyKey,
  onRoleDraftChange,
  onUpdateRole,
}: {
  users: UseQueryResult<{ items: AdminUser[] }>;
  roleDrafts: Record<string, Role>;
  busyKey: string | null;
  onRoleDraftChange: (userId: string, role: Role) => void;
  onUpdateRole: (userId: string, currentRole: Role) => void;
}): JSX.Element {
  return (
    <section className="panel">
      <h2>Users &amp; roles</h2>
      {users.isLoading && <LoadingSkeleton count={4} label="Loading users…" />}
      {users.isError && (
        <Alert variant="error" message={toErrorMessage(users.error, "Unable to load users.")} />
      )}
      {users.data && (
        <div className="stack-list">
          {users.data.items.map((u) => {
            const selected = roleDrafts[u.id] ?? u.role;
            return (
              <div className="list-row" key={u.id}>
                <div>
                  <strong>{u.email}</strong>
                  <div className="muted mono">
                    {u.id.slice(0, 8)}… {u.company_id ? `· co:${u.company_id.slice(0, 6)}` : ""}
                  </div>
                </div>
                <div className="row-actions">
                  <select
                    aria-label={`Role for ${u.email}`}
                    value={selected}
                    onChange={(e) => onRoleDraftChange(u.id, e.target.value as Role)}
                  >
                    {ALL_ROLES.map((r) => (
                      <option key={r} value={r}>
                        {r}
                      </option>
                    ))}
                  </select>
                  <button
                    className="secondary"
                    type="button"
                    disabled={busyKey === `role:${u.id}` || selected === u.role}
                    onClick={() => onUpdateRole(u.id, u.role)}
                  >
                    {busyKey === `role:${u.id}` ? "Saving…" : "Save"}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

function AdminCompaniesPanel({
  companies,
  busyKey,
  onRevokeKey,
}: {
  companies: UseQueryResult<{ items: AdminCompany[] }>;
  busyKey: string | null;
  onRevokeKey: (companyId: string, name: string) => void;
}): JSX.Element {
  return (
    <section className="panel">
      <h2>Registered companies</h2>
      {companies.isLoading && <LoadingSkeleton count={4} label="Loading companies…" />}
      {companies.isError && (
        <Alert
          variant="error"
          message={toErrorMessage(companies.error, "Unable to load companies.")}
        />
      )}
      {companies.data && companies.data.items.length === 0 && (
        <p className="muted">No companies registered yet.</p>
      )}
      {companies.data && companies.data.items.length > 0 && (
        <div className="stack-list">
          {companies.data.items.map((c) => (
            <div className="list-row" key={c.id}>
              <div>
                <strong>{c.name}</strong>
                <div className="meta-inline">
                  <span>{c.domain}</span>
                  <span aria-hidden="true">·</span>
                  <span>{c.domain_verified ? "Domain verified" : "Pending DNS"}</span>
                  <span aria-hidden="true">·</span>
                  <span>{c.key_revoked ? "Key revoked" : "Key active"}</span>
                </div>
              </div>
              <div className="row-actions">
                {!c.key_revoked && (
                  <button
                    className="secondary"
                    type="button"
                    disabled={busyKey === `key:${c.id}`}
                    onClick={() => onRevokeKey(c.id, c.name)}
                  >
                    {busyKey === `key:${c.id}` ? "Revoking…" : "Revoke key"}
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

/**
 * System Administrator governance console for RBAC provisioning, company signing key
 * emergency revocation, and SHA-256 audit log chain verification.
 */
export function AdminDashboard({ token }: { token: string }): JSX.Element {
  const cache = useQueryClient();
  const [roleDrafts, setRoleDrafts] = useState<Record<string, Role>>({});
  const [auditResult, setAuditResult] = useState<AuditVerification | null>(null);
  const { busyKey, notice, failure, setNotice, run } = useAsyncAction();

  const users = useQuery({
    queryKey: ["admin-users"],
    queryFn: () => api<{ items: AdminUser[] }>("/admin/users", token),
  });

  const companies = useQuery({
    queryKey: ["admin-companies"],
    queryFn: () => api<{ items: AdminCompany[] }>("/admin/companies", token),
  });

  async function updateUserRole(userId: string, currentRole: Role): Promise<void> {
    const nextRole = roleDrafts[userId] ?? currentRole;
    await run(
      `role:${userId}`,
      async () => {
        const updated = await api<{ id: string; role: string }>(
          `/admin/users/${userId}/role`,
          token,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ role: nextRole }),
          },
        );
        setNotice(`Updated user ${updated.id.slice(0, 8)} to ${updated.role}.`);
        setRoleDrafts((prev) => {
          const { [userId]: _removed, ...rest } = prev;
          return rest;
        });
        await cache.invalidateQueries({ queryKey: ["admin-users"] });
      },
      { fallback: "Could not update user role." },
    );
  }

  async function revokeCompanyKey(companyId: string, name: string): Promise<void> {
    await run(
      `key:${companyId}`,
      async () => {
        await api<{ id: string; status: string }>(
          `/admin/companies/${companyId}/revoke-key`,
          token,
          { method: "POST" },
        );
        setNotice(`Revoked Ed25519 signing key for ${name}.`);
        await cache.invalidateQueries({ queryKey: ["admin-companies"] });
      },
      { fallback: "Could not revoke company key." },
    );
  }

  async function verifyAuditChain(): Promise<void> {
    await run(
      "audit",
      async () => {
        const res = await api<AuditVerification>("/audit/verify", token);
        setAuditResult(res);
        setNotice(
          res.valid
            ? `Audit hash chain verified across ${res.checked} records.`
            : `Audit chain break detected at record ${res.first_broken_id}.`,
        );
      },
      { fallback: "Could not verify audit chain." },
    );
  }

  const auditSummary = auditResult
    ? auditResult.valid
      ? `Valid (${auditResult.checked})`
      : "Broken"
    : "Unchecked";

  return (
    <Page
      title="System administration"
      subtitle="Manage user roles, monitor registered issuing companies, and verify the tamper-evident audit hash chain."
      eyebrow="System Governance"
    >
      {notice && <Alert variant="ok" message={notice} />}
      {failure && <Alert variant="error" message={failure} />}

      <div className="stats-row">
        <div className="stat-card">
          <span className="stat-label">Users</span>
          <strong className="stat-value">{users.data?.items.length ?? "—"}</strong>
        </div>
        <div className="stat-card">
          <span className="stat-label">Companies</span>
          <strong className="stat-value">{companies.data?.items.length ?? "—"}</strong>
        </div>
        <div className="stat-card">
          <span className="stat-label">Audit Chain</span>
          <strong className="stat-value">{auditSummary}</strong>
        </div>
      </div>

      <section className="panel panel--elevated">
        <div className="section-head-row">
          <div>
            <h2>Tamper-evident audit log</h2>
            <p className="muted">
              Verify the SHA-256 hash chain across all recorded uploads, verifications, shares,
              reports, and moderation actions.
            </p>
          </div>
          <button
            type="button"
            disabled={busyKey === "audit"}
            onClick={() => void verifyAuditChain()}
          >
            {busyKey === "audit" ? "Verifying…" : "Verify audit chain"}
          </button>
        </div>
      </section>

      <div className="grid grid--bento">
        <AdminUsersPanel
          users={users}
          roleDrafts={roleDrafts}
          busyKey={busyKey}
          onRoleDraftChange={(userId, role) => setRoleDrafts((prev) => ({ ...prev, [userId]: role }))}
          onUpdateRole={(userId, currentRole) => void updateUserRole(userId, currentRole)}
        />
        <AdminCompaniesPanel
          companies={companies}
          busyKey={busyKey}
          onRevokeKey={(companyId, name) => void revokeCompanyKey(companyId, name)}
        />
      </div>
    </Page>
  );
}
