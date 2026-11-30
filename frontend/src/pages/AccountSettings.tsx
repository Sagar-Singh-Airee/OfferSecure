import { useQuery, useQueryClient } from "@tanstack/react-query";
import { authApi, type User } from "../api";
import {
  Alert,
  CopyButton,
  EmptyState,
  KeyValueList,
  LoadingSkeleton,
  Page,
  StatusBadge,
} from "../components/Ui";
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
    queryFn: ({ signal }) => authApi.listSessions(token, signal),
  });

  async function revokeSession(sessionId: string): Promise<void> {
    await run(
      sessionId,
      ({ signal }) => authApi.revokeSession(token, sessionId, signal),
      {
        fallback: "Could not revoke session.",
        onSuccess: async () => {
          setNotice(`Session ${sessionId.slice(0, 8)} revoked.`);
          await cache.invalidateQueries({ queryKey: ["my-sessions"] });
        },
      },
    );
  }

  async function logoutAndSignOut(): Promise<void> {
    await run(
      "logout",
      ({ signal }) => authApi.logout(token, signal).catch(() => undefined),
      {
        fallback: "Could not complete sign out.",
        onSuccess: () => {
          onSignOut();
        },
      },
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
          <KeyValueList
            items={[
              { label: "Email", value: user.email },
              { label: "Role", value: user.role.replace("_", " ") },
              {
                label: "User ID (UUID)",
                value: (
                  <span className="mono-inline">
                    <code>{user.id}</code>
                    <CopyButton value={user.id} label="Copy ID" />
                  </span>
                ),
              },
            ]}
          />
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
            <EmptyState message="No refresh sessions recorded." />
          )}
          {sessions.data && sessions.data.items.length > 0 && (
            <div className="stack-list">
              {sessions.data.items.map((item) => (
                <div className="list-row" key={item.id}>
                  <div>
                    <strong id={`session-label-${item.id}`} className="mono">
                      {item.id.slice(0, 12)}…
                    </strong>
                    <div className="muted">
                      Created {new Date(item.created_at).toLocaleString()} · Expires{" "}
                      {new Date(item.expires_at).toLocaleDateString()}
                    </div>
                  </div>
                  <div className="row-actions">
                    <StatusBadge
                      tone={item.revoked ? "red" : "green"}
                      label={item.revoked ? "Revoked" : "Active"}
                    />
                    {!item.revoked && (
                      <button
                        className="secondary"
                        type="button"
                        aria-describedby={`session-label-${item.id}`}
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
