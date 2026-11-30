import type { UseQueryResult } from "@tanstack/react-query";
import type { PaginatedResponse, UserReport } from "../../api";
import { toErrorMessage } from "../../utils/format";
import { Alert, EmptyState, LoadingSkeleton, StatusBadge } from "../Ui";

interface FiledReportsPanelProps {
  myReports: UseQueryResult<PaginatedResponse<UserReport>>;
  appealDrafts: Record<string, string>;
  busy: boolean;
  onAppealDraftChange: (reportId: string, value: string) => void;
  onSubmitAppeal: (reportId: string) => void;
}

/**
 * Displays a reporter's previously filed fraud reports and enables appeal submission on blacklisted entries.
 */
export function FiledReportsPanel({
  myReports,
  appealDrafts,
  busy,
  onAppealDraftChange,
  onSubmitAppeal,
}: FiledReportsPanelProps): JSX.Element {
  return (
    <section className="panel">
      <h2>My filed reports</h2>
      {myReports.isPending && <LoadingSkeleton count={2} label="Loading your filed reports…" />}
      {myReports.isError && (
        <Alert
          variant="error"
          message={toErrorMessage(myReports.error, "Unable to load your filed reports.")}
        />
      )}
      {myReports.data && myReports.data.items.length === 0 && (
        <EmptyState message="You have not filed any fraud reports yet." />
      )}
      {myReports.data && myReports.data.items.length > 0 && (
        <div className="stack-list">
          {myReports.data.items.map((r) => (
            <div className="list-row" key={r.id}>
              <div>
                <strong>{r.category}</strong>
                <div className="meta-inline">
                  <StatusBadge
                    tone={r.status === "BLACKLISTED" || r.status === "UPHELD" ? "red" : "neutral"}
                    label={r.status}
                  />
                  <span aria-hidden="true">·</span>
                  <span>Filed {new Date(r.created_at).toLocaleDateString()}</span>
                  <span aria-hidden="true">·</span>
                  <code>{r.id.slice(0, 8)}</code>
                </div>
              </div>
              {r.status === "BLACKLISTED" && (
                <div className="row-actions">
                  <input
                    aria-label={`Appeal rationale for ${r.id}`}
                    placeholder="Appeal rationale (10+ chars)…"
                    value={appealDrafts[r.id] ?? ""}
                    onChange={(e) => onAppealDraftChange(r.id, e.target.value)}
                  />
                  <button
                    className="secondary"
                    type="button"
                    aria-label={`Submit appeal for ${r.category} report ${r.id.slice(0, 8)}`}
                    disabled={busy}
                    onClick={() => onSubmitAppeal(r.id)}
                  >
                    Appeal
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
