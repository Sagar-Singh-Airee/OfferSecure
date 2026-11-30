import type { IssuedOffer } from "../../api";
import { Alert, EmptyState, LoadingSkeleton, StatusBadge } from "../Ui";

interface IssuedOffersPanelProps {
  items: IssuedOffer[];
  isLoading: boolean;
  isError: boolean;
  errorMessage?: string;
  busy: string | null;
  onDownloadArtifact: (offerId: string, kind: "pdf" | "qr") => Promise<void>;
  onRevokeOffer: (offerId: string) => Promise<void>;
}

/**
 * Displays offers cryptographically signed by the HR issuer company,
 * providing protected PDF/QR artifact downloads and one-click revocation.
 */
export function IssuedOffersPanel({
  items,
  isLoading,
  isError,
  errorMessage,
  busy,
  onDownloadArtifact,
  onRevokeOffer,
}: IssuedOffersPanelProps): JSX.Element {
  return (
    <section className="panel">
      <h2>Issued offers</h2>
      {isLoading && <LoadingSkeleton count={3} label="Loading issued offers…" />}
      {isError && (
        <Alert variant="error" message={errorMessage ?? "Could not load issued offers."} />
      )}
      {!isLoading && !isError && items.length === 0 && (
        <EmptyState message="No signed offers issued by your company yet." />
      )}
      {!isLoading && !isError && items.length > 0 && (
        <div className="stack-list">
          {items.map((item) => (
            <div className="list-row" key={item.id}>
              <div>
                <strong>{item.title}</strong>
                <div className="muted">
                  {item.currency ?? "INR"} ·{" "}
                  {item.issued_at ? new Date(item.issued_at).toLocaleDateString() : "—"}
                </div>
              </div>
              <div className="row-actions">
                <StatusBadge
                  tone={item.state === "REVOKED" ? "red" : "green"}
                  label={item.state}
                />
                {item.verify_path && (
                  <a
                    className="secondary"
                    href={item.verify_path}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    Public status<span className="sr-only"> (opens in new tab)</span>
                  </a>
                )}
                <button
                  className="secondary"
                  type="button"
                  aria-label={`Download PDF for ${item.title}`}
                  disabled={busy === `pdf:${item.id}`}
                  onClick={() => void onDownloadArtifact(item.id, "pdf")}
                >
                  PDF
                </button>
                <button
                  className="secondary"
                  type="button"
                  aria-label={`Download QR SVG for ${item.title}`}
                  disabled={busy === `qr:${item.id}`}
                  onClick={() => void onDownloadArtifact(item.id, "qr")}
                >
                  QR
                </button>
                {item.state !== "REVOKED" && (
                  <button
                    className="secondary"
                    type="button"
                    aria-label={`Revoke offer ${item.title}`}
                    disabled={busy === `revoke:${item.id}`}
                    onClick={() => void onRevokeOffer(item.id)}
                  >
                    Revoke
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
