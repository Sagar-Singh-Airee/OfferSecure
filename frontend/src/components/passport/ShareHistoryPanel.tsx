import type { UseQueryResult } from "@tanstack/react-query";
import type { PaginatedResponse, Share } from "../../api";
import { toErrorMessage } from "../../utils/format";
import { Alert, EmptyState, LoadingSkeleton, StatusBadge } from "../Ui";

interface ShareHistoryPanelProps {
  shares: UseQueryResult<PaginatedResponse<Share>>;
  busyKey: string | null;
  onRevoke: (id: string) => void;
}

/**
 * Displays active and revoked/expired Pay Passport consent links with instant revocation controls.
 */
export function ShareHistoryPanel({
  shares,
  busyKey,
  onRevoke,
}: ShareHistoryPanelProps): JSX.Element {
  return (
    <section className="panel">
      <h2>Active &amp; past disclosures</h2>
      {shares.isPending && <LoadingSkeleton count={3} label="Loading shares…" />}
      {shares.isError && (
        <Alert
          variant="error"
          message={toErrorMessage(shares.error, "Unable to load your Pay Passport disclosures.")}
        />
      )}
      {shares.data?.items.length === 0 && (
        <EmptyState message="No compensation links have been created yet." />
      )}
      {shares.data?.items.map((share) => (
        <article className="share-row" key={share.id}>
          <div>
            <strong>{share.recipient}</strong>
            <p>
              {Object.entries(share.fields)
                .map(([field, mode]) => `${field}: ${mode}`)
                .join(" · ")}
            </p>
            <div className="meta-inline">
              <span className="mono">
                {share.view_count}/{share.view_cap} views
              </span>
              <span aria-hidden="true">·</span>
              <span>Expires {new Date(share.expires_at).toLocaleDateString()}</span>
              <span aria-hidden="true">·</span>
              <StatusBadge
                tone={share.state === "ACTIVE" ? "green" : "neutral"}
                label={share.state}
              />
            </div>
          </div>
          <div className="row-actions">
            {share.state === "ACTIVE" && (
              <button
                className="danger-link"
                type="button"
                disabled={busyKey === `revoke:${share.id}`}
                onClick={() => onRevoke(share.id)}
              >
                {busyKey === `revoke:${share.id}` ? "Revoking…" : "Revoke"}
              </button>
            )}
          </div>
        </article>
      ))}
    </section>
  );
}
