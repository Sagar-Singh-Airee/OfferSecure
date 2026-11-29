import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type SessionInfo, type User } from "../api";
import { Alert, CopyButton, LoadingSkeleton, Page } from "../components/Ui";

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
  const [notice, setNotice] = useState("");
  const [failure, setFailure] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);

  const sessions = useQuery({
    queryKey: ["my-sessions"],
    queryFn: () => api<{ items: SessionInfo[] }>("/me/sessions", token),
  });

  async function revokeSession(sessionId: string): Promise<void> {
    setBusyId(sessionId);
    setNotice("");
    setFailure("");
    try {
      await api<void>(`/me/sessions/${sessionId}`, token, { method: "DELETE" });
      setNotice(`Session ${sessionId.slice(0, 8)} revoked.`);
      await cache.invalidateQueries({ queryKey: ["my-sessions"] });
    } catch (err) {
      setFailure(err instanceof Error ? err.message : "Could not revoke session.");
    } finally {
      setBusyId(null);
    }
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
              <dd>
                <span className="badge badge--neutral">{user.role}</span>
              </dd>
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
            <button className="secondary" type="button" onClick={onSignOut}>
              Sign out of this browser
            </button>
          </div>
        </section>

        <section className="panel">
          <h2>Active refresh sessions</h2>
          {sessions.isLoading && <LoadingSkeleton count={3} label="Loading active sessions…" />}
          {sessions.isError && (
            <Alert
              variant="error"
              message={sessions.error instanceof Error ? sessions.error.message : "Unable to load sessions."}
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
                        disabled={busyId === item.id}
                        onClick={() => void revokeSession(item.id)}
                      >
                        {busyId === item.id ? "Revoking…" : "Revoke"}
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
