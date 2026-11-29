import { FormEvent, useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  api,
  type AuditVerification,
  type ModerationReport,
  type ModerationReportDetail,
  type User,
} from "../api";
import { Alert, LoadingSkeleton, Page } from "../components/Ui";

/**
 * Mirrors server-side report lifecycle state transitions so moderators only pick valid next steps.
 */
const VALID_NEXT_STATES: Record<string, readonly string[]> = {
  SUBMITTED: ["UNDER_REVIEW"],
  UNDER_REVIEW: ["NOTICE_SENT", "DISMISSED"],
  NOTICE_SENT: ["CONFIRMED", "DISMISSED"],
  CONFIRMED: ["BLACKLISTED", "DISMISSED"],
  BLACKLISTED: ["REMOVED"],
  APPEALED: ["UPHELD", "REMOVED"],
  DISMISSED: [],
  UPHELD: [],
  REMOVED: [],
};

/**
 * Moderator and System Admin review queue for encrypted fraud evidence,
 * corroboration/notice-period gating, appeal adjudication, and audit-chain verification.
 */
export function ModeratorDashboard({ token, user }: { token: string; user: User }): JSX.Element {
  const cache = useQueryClient();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [target, setTarget] = useState<string>("UNDER_REVIEW");
  const [rationale, setRationale] = useState("");
  const [evidenceVerified, setEvidenceVerified] = useState(false);
  const [notice, setNotice] = useState("");
  const [failure, setFailure] = useState("");
  const [audit, setAudit] = useState<AuditVerification | null>(null);
  const [busy, setBusy] = useState(false);

  const queue = useQuery({
    queryKey: ["moderation-queue"],
    queryFn: () => api<{ items: ModerationReport[]; total: number }>("/moderation/reports", token),
  });

  const detail = useQuery({
    queryKey: ["moderation-detail", selectedId],
    queryFn: () => api<ModerationReportDetail>(`/moderation/reports/${selectedId}`, token),
    enabled: Boolean(selectedId),
    retry: false,
  });

  const allowedTargets = useMemo(() => {
    const status = detail.data?.status;
    return status ? (VALID_NEXT_STATES[status] ?? []) : [];
  }, [detail.data?.status]);

  useEffect(() => {
    if (allowedTargets.length > 0 && !allowedTargets.includes(target)) {
      setTarget(allowedTargets[0]);
    }
  }, [allowedTargets, target]);

  async function applyTransition(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (!selectedId) return;
    setBusy(true);
    setNotice("");
    setFailure("");
    try {
      const res = await api<{ id: string; status: string; evidence_verified: boolean }>(
        `/moderation/reports/${selectedId}/transition`,
        token,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            target,
            rationale: rationale.trim(),
            evidence_verified: evidenceVerified,
          }),
        },
      );
      setNotice(`Report ${res.id.slice(0, 8)} moved to ${res.status}.`);
      setRationale("");
      await cache.invalidateQueries({ queryKey: ["moderation-queue"] });
      await cache.invalidateQueries({ queryKey: ["moderation-detail", selectedId] });
    } catch (err) {
      setFailure(err instanceof Error ? err.message : "Could not apply moderation transition.");
    } finally {
      setBusy(false);
    }
  }

  async function verifyAudit(): Promise<void> {
    setFailure("");
    try {
      const res = await api<AuditVerification>("/audit/verify", token);
      setAudit(res);
    } catch (err) {
      setFailure(err instanceof Error ? err.message : "Audit check failed.");
    }
  }

  return (
    <Page
      title="Moderation & blacklist queue"
      subtitle="Review encrypted fraud evidence, enforce notice periods and corroboration gates, and adjudicate appeals."
      eyebrow="Trust & Safety"
    >
      {notice && <Alert variant="ok" message={notice} />}
      {failure && <Alert variant="error" message={failure} />}

      {user.role === "SYSTEM_ADMIN" && (
        <section className="panel">
          <div className="section-head-row">
            <div>
              <strong>Audit chain verification</strong>
              <p className="muted">
                {audit
                  ? audit.valid
                    ? `Verified ${audit.checked} audit entries with zero tampering.`
                    : `Integrity failure at audit ID ${audit.first_broken_id}.`
                  : "Verify hash-chain integrity across all moderation decisions."}
              </p>
            </div>
            <button className="secondary" type="button" onClick={() => void verifyAudit()}>
              Verify audit chain
            </button>
          </div>
        </section>
      )}

      <div className="grid grid--bento">
        <section className="panel">
          <h2>Incoming &amp; active reports ({queue.data?.total ?? 0})</h2>
          {queue.isLoading && <LoadingSkeleton count={4} label="Loading moderation queue…" />}
          {queue.isError && (
            <Alert
              variant="error"
              message={queue.error instanceof Error ? queue.error.message : "Unable to load moderation queue."}
            />
          )}
          {queue.data && queue.data.items.length === 0 && (
            <p className="muted">No reports currently awaiting moderation.</p>
          )}
          {queue.data && queue.data.items.length > 0 && (
            <div className="stack-list">
              {queue.data.items.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  aria-pressed={selectedId === item.id}
                  className={`list-row list-row--button ${selectedId === item.id ? "is-selected" : ""}`}
                  onClick={() => {
                    setSelectedId(item.id);
                    setEvidenceVerified(item.evidence_verified);
                    setRationale("");
                    setNotice("");
                    setFailure("");
                  }}
                >
                  <div>
                    <strong>{item.category}</strong>
                    <div className="meta-inline mono">
                      <span>{item.id.slice(0, 8)}</span>
                      <span aria-hidden="true">·</span>
                      <span>sha256:{item.evidence_hash.slice(0, 10)}</span>
                      <span aria-hidden="true">·</span>
                      <span>{item.evidence_verified ? "Evidence verified" : "Unverified"}</span>
                    </div>
                  </div>
                  <span className="badge badge--yellow">{item.status}</span>
                </button>
              ))}
            </div>
          )}
        </section>

        <section className="panel panel--elevated">
          <h2>Evidence review &amp; decision</h2>
          {!selectedId && (
            <p className="muted">Select a report from the queue to decrypt evidence and record a decision.</p>
          )}
          {selectedId && detail.isLoading && <LoadingSkeleton count={3} label="Decrypting evidence…" />}
          {selectedId && detail.isError && (
            <Alert
              variant="error"
              message={
                detail.error instanceof Error
                  ? detail.error.message
                  : "Could not load decrypted report evidence."
              }
            />
          )}
          {detail.data && (
            <>
              <dl className="kv-list">
                <div className="kv-item">
                  <dt>Status</dt>
                  <dd>
                    <span className="badge badge--yellow">{detail.data.status}</span>
                  </dd>
                </div>
                <div className="kv-item">
                  <dt>Category</dt>
                  <dd>{detail.data.category}</dd>
                </div>
                <div className="kv-item">
                  <dt>Narrative</dt>
                  <dd>{detail.data.narrative}</dd>
                </div>
                <div className="kv-item">
                  <dt>Encrypted Evidence</dt>
                  <dd>{detail.data.evidence}</dd>
                </div>
                <div className="kv-item">
                  <dt>Evidence Hash</dt>
                  <dd className="mono">{detail.data.evidence_hash}</dd>
                </div>
              </dl>

              {allowedTargets.length === 0 ? (
                <p className="muted">
                  This report is in terminal state <strong>{detail.data.status}</strong>; no further
                  transitions are permitted.
                </p>
              ) : (
                <form onSubmit={applyTransition}>
                  <label htmlFor="mod-target">Next lifecycle state</label>
                  <select
                    id="mod-target"
                    value={target}
                    onChange={(e) => setTarget(e.target.value)}
                  >
                    {allowedTargets.map((state) => (
                      <option key={state} value={state}>
                        {state}
                      </option>
                    ))}
                  </select>

                  <label className="checkbox-row" htmlFor="mod-verified">
                    <input
                      id="mod-verified"
                      type="checkbox"
                      checked={evidenceVerified}
                      onChange={(e) => setEvidenceVerified(e.target.checked)}
                    />
                    Mark submitted evidence as verified
                  </label>

                  <label htmlFor="mod-rationale">Moderator rationale (recorded in audit log)</label>
                  <textarea
                    id="mod-rationale"
                    required
                    minLength={10}
                    maxLength={1000}
                    rows={3}
                    placeholder="Document the evidence reviewed, corroboration check, or dismissal reason…"
                    value={rationale}
                    onChange={(e) => setRationale(e.target.value)}
                  />

                  <button type="submit" disabled={busy}>
                    {busy ? "Recording decision…" : "Record moderation decision"}
                  </button>
                </form>
              )}
            </>
          )}
        </section>
      </div>
    </Page>
  );
}
