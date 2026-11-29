import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  api,
  type AdminCompany,
  type AdminUser,
  type AuditVerification,
  type Role,
} from "../api";
import { Alert, LoadingSkeleton, Page } from "../components/Ui";

const ALL_ROLES: Role[] = ["CANDIDATE", "HR_ADMIN", "VERIFIER", "MODERATOR", "SYSTEM_ADMIN"];

export function AdminDashboard({ token }: { token: string }): JSX.Element {
  const cache = useQueryClient();
  const [roleDrafts, setRoleDrafts] = useState<Record<string, Role>>({});
  const [auditResult, setAuditResult] = useState<AuditVerification | null>(null);
  const [notice, setNotice] = useState("");
  const [failure, setFailure] = useState("");
  const [busyKey, setBusyKey] = useState<string | null>(null);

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
    setBusyKey(`role:${userId}`);
    setNotice("");
    setFailure("");
    try {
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
      await cache.invalidateQueries({ queryKey: ["admin-users"] });
    } catch (err) {
      setFailure(err instanceof Error ? err.message : "Could not update user role.");
    } finally {
      setBusyKey(null);
    }
  }

  async function revokeCompanyKey(companyId: string, name: string): Promise<void> {
    setBusyKey(`key:${companyId}`);
    setNotice("");
    setFailure("");
    try {
      await api<{ id: string; status: string }>(
        `/admin/companies/${companyId}/revoke-key`,
        token,
        { method: "POST" },
      );
      setNotice(`Revoked Ed25519 signing key for ${name}.`);
      await cache.invalidateQueries({ queryKey: ["admin-companies"] });
    } catch (err) {
      setFailure(err instanceof Error ? err.message : "Could not revoke company key.");
    } finally {
      setBusyKey(null);
    }
  }

  async function verifyAuditChain(): Promise<void> {
    setBusyKey("audit");
    setNotice("");
    setFailure("");
    try {
      const res = await api<AuditVerification>("/audit/verify", token);
      setAuditResult(res);
      setNotice(
        res.valid
          ? `Audit hash chain verified across ${res.checked} records.`
          : `Audit chain break detected at record ${res.first_broken_id}.`,
      );
    } catch (err) {
      setFailure(err instanceof Error ? err.message : "Could not verify audit chain.");
    } finally {
      setBusyKey(null);
    }
  }

  return (
    <Page
      title="System administration"
      subtitle="Manage user roles, monitor registered issuing companies, and verify the tamper-evident audit hash chain."
      eyebrow="SYSTEM_ADMIN"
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
          <strong className="stat-value">
            {auditResult ? (auditResult.valid ? `Valid (${auditResult.checked})` : "Broken") : "Unchecked"}
          </strong>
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
        <section className="panel">
          <h2>Users &amp; roles</h2>
          {users.isLoading && <LoadingSkeleton count={4} label="Loading users…" />}
          {users.isError && (
            <Alert
              variant="error"
              message={users.error instanceof Error ? users.error.message : "Unable to load users."}
            />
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
                        onChange={(e) =>
                          setRoleDrafts((prev) => ({ ...prev, [u.id]: e.target.value as Role }))
                        }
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
                        onClick={() => void updateUserRole(u.id, u.role)}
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

        <section className="panel">
          <h2>Registered companies</h2>
          {companies.isLoading && <LoadingSkeleton count={4} label="Loading companies…" />}
          {companies.isError && (
            <Alert
              variant="error"
              message={
                companies.error instanceof Error ? companies.error.message : "Unable to load companies."
              }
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
                    <div className="muted">{c.domain}</div>
                  </div>
                  <div className="row-actions">
                    <span className={`badge ${c.domain_verified ? "badge--green" : "badge--yellow"}`}>
                      {c.domain_verified ? "Domain verified" : "Unverified"}
                    </span>
                    <span className={`badge ${c.key_revoked ? "badge--red" : "badge--neutral"}`}>
                      {c.key_revoked ? "Key revoked" : "Key active"}
                    </span>
                    {!c.key_revoked && (
                      <button
                        className="secondary"
                        type="button"
                        disabled={busyKey === `key:${c.id}`}
                        onClick={() => void revokeCompanyKey(c.id, c.name)}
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
      </div>
    </Page>
  );
}
