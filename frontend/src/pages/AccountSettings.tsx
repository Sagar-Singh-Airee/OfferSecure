import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type SessionInfo, type User } from "../api";
import { Alert, CopyButton, LoadingSkeleton, Page } from "../components/Ui";
import { useAsyncAction } from "../hooks/useAsyncAction";
import { toErrorMessage } from "../utils/format";

/**
 * User profile and active refresh-session management page supporting targeted session revocation.
 */
export function AccountSettings({
  token,
  user,
  onSignOut,
}: {
  token: string;
  user: User;
  onSignOut: () => void;
}): JSX.Element {
  const cache = useQueryClient();
  const { busyKey, notice, failure, setNotice, run } = useAsyncAction();

  const sessions = useQuery({
    queryKey: ["my-sessions"],
    queryFn: () => api<{ items: SessionInfo[] }>("/me/sessions", token),
  });

  async function revokeSession(sessionId: string): Promise<void> {
    await run(
      sessionId,
      async () => {
        await api<void>(`/me/sessions/${sessionId}`, token, { method: "DELETE" });
        setNotice(`Session ${sessionId.slice(0, 8)} revoked.`);
        await cache.invalidateQueries({ queryKey: ["my-sessions"] });
      },
      { fallback: "Could not revoke session." },
    );
  }

  async function logoutAndSignOut(): Promise<void> {
    await run(
      "logout",
      async () => {
        await api<void>("/auth/logout", token, { method: "POST" }).catch(() => undefined);
        onSignOut();
      },
      { fallback: "Could not complete sign out." },
    );
  }

  return (
    <Page
      title="Account & sessions"
      subtitle="Manage your workspace identity, copy your User ID for HR-issued offers, and revoke active refresh sessions."
      eyebrow="Security Settings"
    >
      {notice && <Alert variant="ok" message={notice} />}
      {failure && <Alert variant="error" message={failure} />}

      <div className="grid grid--bento">
        <section className="panel panel--elevated">
          <h2>Workspace identity</h2>
          <dl className="kv-list">
            <div className="kv-item">
              <dt>Email</dt>
              <dd>{user.email}</dd>
            </div>
            <div className="kv-item">
              <dt>Role</dt>
              <dd>{user.role.replace("_", " ")}</dd>
            </div>
            <div className="kv-item">
              <dt>User ID (UUID)</dt>
              <dd className="mono-inline">
                <code>{user.id}</code>
                <CopyButton value={user.id} label="Copy ID" />
              </dd>
            </div>
          </dl>
          <div className="action-row">
            <button
              className="secondary"
              type="button"
              disabled={busyKey === "logout"}
              onClick={() => void logoutAndSignOut()}
            >
              {busyKey === "logout" ? "Signing out…" : "Sign out of this browser"}
            </button>
          </div>
        </section>

        <section className="panel">
          <h2>Active refresh sessions</h2>
          {sessions.isLoading && <LoadingSkeleton count={3} label="Loading active sessions…" />}
          {sessions.isError && (
            <Alert
              variant="error"
              message={toErrorMessage(sessions.error, "Unable to load sessions.")}
            />
          )}
          {sessions.data && sessions.data.items.length === 0 && (
            <p className="muted">No refresh sessions recorded.</p>
          )}
          {sessions.data && sessions.data.items.length > 0 && (
            <div className="stack-list">
              {sessions.data.items.map((item) => (
                <div className="list-row" key={item.id}>
                  <div>
                    <strong className="mono">{item.id.slice(0, 12)}…</strong>
                    <div className="muted">
                      Created {new Date(item.created_at).toLocaleString()} · Expires{" "}
                      {new Date(item.expires_at).toLocaleDateString()}
                    </div>
                  </div>
                  <div className="row-actions">
                    <span className={`badge ${item.revoked ? "badge--red" : "badge--green"}`}>
                      {item.revoked ? "Revoked" : "Active"}
                    </span>
                    {!item.revoked && (
                      <button
                        className="secondary"
                        type="button"
                        disabled={busyKey === item.id}
                        onClick={() => void revokeSession(item.id)}
                      >
                        {busyKey === item.id ? "Revoking…" : "Revoke"}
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
