import { useState } from "react";
import { useQuery, useQueryClient, type UseQueryResult } from "@tanstack/react-query";
import { ROLES } from "../../../shared/constants";
import {
  adminApi,
  fraudApi,
  type AdminCompany,
  type AdminUser,
  type AuditVerification,
  type PaginatedResponse,
  type Role,
} from "../api";
import { Alert, ConfirmModal, EmptyState, LoadingSkeleton, Page, StatGrid } from "../components/Ui";
import { useAsyncAction } from "../hooks/useAsyncAction";
import { toErrorMessage } from "../utils/format";

function AdminUsersPanel({
  users,
  roleDrafts,
  busyKey,
  onRoleDraftChange,
  onUpdateRole,
}: {
  users: UseQueryResult<PaginatedResponse<AdminUser>>;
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
                    {ROLES.map((r) => (
                      <option key={r} value={r}>
                        {r}
                      </option>
                    ))}
                  </select>
                  <button
                    className="secondary"
                    type="button"
                    aria-label={`Save role for ${u.email}`}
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
  companies: UseQueryResult<PaginatedResponse<AdminCompany>>;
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
        <EmptyState message="No companies registered yet." />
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
                    aria-label={`Revoke signing key for ${c.name}`}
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
function formatAuditSummary(auditResult: AuditVerification | null): string {
  if (!auditResult) return "Unchecked";
  return auditResult.valid ? `Valid (${auditResult.checked})` : "Broken";
}

export function AdminDashboard({ token }: { token: string }): JSX.Element {
  const cache = useQueryClient();
  const [roleDrafts, setRoleDrafts] = useState<Record<string, Role>>({});
  const [auditResult, setAuditResult] = useState<AuditVerification | null>(null);
  const [pendingRevoke, setPendingRevoke] = useState<{ id: string; name: string } | null>(null);
  const { busyKey, notice, failure, setNotice, run } = useAsyncAction();

  const users = useQuery({
    queryKey: ["admin-users"],
    queryFn: ({ signal }) => adminApi.listUsers(token, signal),
  });

  const companies = useQuery({
    queryKey: ["admin-companies"],
    queryFn: ({ signal }) => adminApi.listCompanies(token, signal),
  });

  async function updateUserRole(userId: string, currentRole: Role): Promise<void> {
    const nextRole = roleDrafts[userId] ?? currentRole;
    await run(
      `role:${userId}`,
      ({ signal }) => adminApi.updateUserRole(token, userId, nextRole, signal),
      {
        fallback: "Could not update user role.",
        onSuccess: async (updated) => {
          setNotice(`Updated user ${updated.id.slice(0, 8)} to ${updated.role}.`);
          setRoleDrafts((prev) => {
            const next = { ...prev };
            delete next[userId];
            return next;
          });
          await cache.invalidateQueries({ queryKey: ["admin-users"] });
        },
      },
    );
  }

  async function revokeCompanyKey(companyId: string, name: string): Promise<void> {
    await run(
      `key:${companyId}`,
      ({ signal }) => adminApi.revokeCompanyKey(token, companyId, signal),
      {
        fallback: "Could not revoke company key.",
        onSuccess: async () => {
          setPendingRevoke(null);
          setNotice(`Revoked Ed25519 signing key for ${name}.`);
          await cache.invalidateQueries({ queryKey: ["admin-companies"] });
        },
      },
    );
  }

  async function verifyAuditChain(): Promise<void> {
    await run(
      "audit",
      ({ signal }) => fraudApi.verifyAuditChain(token, signal),
      {
        fallback: "Could not verify audit chain.",
        onSuccess: (res) => {
          setAuditResult(res);
          setNotice(
            res.valid
              ? `Audit hash chain verified across ${res.checked} records.`
              : `Audit chain break detected at record ${res.first_broken_id}.`,
          );
        },
      },
    );
  }

  const auditSummary = formatAuditSummary(auditResult);

  return (
    <Page
      title="System administration"
      subtitle="Manage user roles, monitor registered issuing companies, and verify the tamper-evident audit hash chain."
      eyebrow="System Governance"
    >
      {notice && <Alert variant="ok" message={notice} />}
      {failure && <Alert variant="error" message={failure} />}

      <StatGrid
        items={[
          { label: "Users", value: users.data?.items.length ?? "—" },
          { label: "Companies", value: companies.data?.items.length ?? "—" },
          { label: "Audit Chain", value: auditSummary },
        ]}
      />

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
          onRevokeKey={(companyId, name) => setPendingRevoke({ id: companyId, name })}
        />
      </div>

      <ConfirmModal
        open={pendingRevoke !== null}
        title="Revoke company signing key?"
        description={
          pendingRevoke
            ? `Permanently revoke the Ed25519 signing key for ${pendingRevoke.name}? New offers cannot be signed and existing checks will flag key revocation.`
            : ""
        }
        confirmLabel="Revoke key"
        busy={pendingRevoke !== null && busyKey === `key:${pendingRevoke.id}`}
        onConfirm={() => {
          if (pendingRevoke) {
            void revokeCompanyKey(pendingRevoke.id, pendingRevoke.name);
          }
        }}
        onCancel={() => setPendingRevoke(null)}
      />
    </Page>
  );
}
