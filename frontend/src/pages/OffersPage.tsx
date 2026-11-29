import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type Assessment, type Offer, type OfferDetail, type Trust } from "../api";
import { EmptyVaultIllustration } from "../components/Illustrations";
import { Alert, LoadingSkeleton, Page, TrustBadge } from "../components/Ui";
import { formatMinor } from "../utils/format";

type FilterKind = "ALL" | Trust;
const PAGE_SIZE = 10;

/**
 * Private offer vault with client-side search, trust-level filtering, pagination, and quick inspection.
 */
export function OffersPage({ token }: { token: string }): JSX.Element {
  const cache = useQueryClient();
  const data = useQuery({
    queryKey: ["offers"],
    queryFn: () => api<{ items: Offer[]; total?: number }>("/offers?limit=200", token),
  });
  const [selected, setSelected] = useState<OfferDetail | null>(null);
  const [detailError, setDetailError] = useState("");
  const [busyId, setBusyId] = useState("");
  const [queryText, setQueryText] = useState("");
  const [trustFilter, setTrustFilter] = useState<FilterKind>("ALL");
  const [page, setPage] = useState(0);

  async function inspect(id: string): Promise<void> {
    setDetailError("");
    if (selected?.id === id) {
      setSelected(null);
      return;
    }
    try {
      const detail = await api<OfferDetail>(`/offers/${id}`, token);
      setSelected(detail);
    } catch (err) {
      setDetailError(err instanceof Error ? err.message : "Could not load offer details.");
    }
  }

  async function assessNow(id: string): Promise<void> {
    setBusyId(id);
    setDetailError("");
    try {
      await api<Assessment>(`/offers/${id}/verify`, token, { method: "POST" });
      await cache.invalidateQueries({ queryKey: ["offers"] });
      const detail = await api<OfferDetail>(`/offers/${id}`, token);
      setSelected(detail);
    } catch (err) {
      setDetailError(err instanceof Error ? err.message : "Could not assess offer.");
    } finally {
      setBusyId("");
    }
  }

  const items = data.data?.items ?? [];
  const verifiedCount = items.filter((o) => o.trust_level === "GREEN").length;
  const flaggedCount = items.filter((o) => o.trust_level === "YELLOW" || o.trust_level === "RED").length;

  const filtered = useMemo(() => {
    const q = queryText.trim().toLowerCase();
    return items.filter((offer) => {
      if (trustFilter !== "ALL" && offer.trust_level !== trustFilter) return false;
      if (q) {
        const hay = `${offer.filename} ${offer.id} ${offer.state} ${offer.public_id ?? ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [items, queryText, trustFilter]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const currentPage = Math.min(page, totalPages - 1);
  const pageItems = filtered.slice(currentPage * PAGE_SIZE, (currentPage + 1) * PAGE_SIZE);

  return (
    <Page
      title="Offer vault"
      subtitle="Every document you upload or receive from an HR issuer is encrypted at rest and scoped strictly to your account."
      eyebrow="Private History"
    >
      <div className="stats-row">
        <div className="stat-card">
          <span className="stat-label">Stored offers</span>
          <strong className="stat-value">{data.data ? items.length : "—"}</strong>
        </div>
        <div className="stat-card">
          <span className="stat-label">Verified green</span>
          <strong className="stat-value">{data.data ? verifiedCount : "—"}</strong>
        </div>
        <div className="stat-card">
          <span className="stat-label">Needs review or flagged</span>
          <strong className="stat-value">{data.data ? flaggedCount : "—"}</strong>
        </div>
      </div>

      <section className="panel">
        <div className="section-head-row section-head-row--spaced">
          <h2>Stored offers</h2>
          <Link className="button-primary" to="/">
            Check another offer
          </Link>
        </div>

        <div className="filter-toolbar">
          <label className="sr-only" htmlFor="vault-search">
            Filter stored offers
          </label>
          <input
            id="vault-search"
            className="filter-search"
            type="search"
            placeholder="Search by file type, ID, or status…"
            value={queryText}
            onChange={(e) => {
              setQueryText(e.target.value);
              setPage(0);
            }}
          />
          <div className="segmented-control" role="group" aria-label="Filter by trust status">
            {(
              [
                ["ALL", "All"],
                ["GREEN", "Verified"],
                ["YELLOW", "Needs review"],
                ["RED", "High risk"],
              ] as const
            ).map(([val, label]) => (
              <button
                key={val}
                type="button"
                aria-pressed={trustFilter === val}
                className={`segmented-btn ${trustFilter === val ? "is-active" : ""}`}
                onClick={() => {
                  setTrustFilter(val);
                  setPage(0);
                }}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {data.isPending && <LoadingSkeleton count={3} label="Loading your encrypted vault…" />}
        {data.error && <Alert variant="error" message={data.error.message} />}
        {detailError && <Alert variant="error" message={detailError} />}

        {data.data && items.length === 0 && (
          <div className="empty-state">
            <EmptyVaultIllustration />
            <p className="muted">
              Your vault is empty. Upload an offer document to run fraud and duplicate checks.
            </p>
            <Link className="button-primary" to="/">
              Inspect your first offer
            </Link>
          </div>
        )}

        {data.data && items.length > 0 && filtered.length === 0 && (
          <p className="muted">No offers match your current filter.</p>
        )}

        {pageItems.map((offer) => (
          <article className="offer-row" key={offer.id}>
            <div className="offer-row-main">
              <div className="row-actions">
                <TrustBadge value={offer.trust_level} />
                <strong>{offer.filename || "Uploaded offer"}</strong>
              </div>
              <p className="meta-inline">
                <span>{offer.state}</span>
                <span aria-hidden="true">·</span>
                <span>Added {new Date(offer.created_at).toLocaleDateString()}</span>
                <span aria-hidden="true">·</span>
                <span>
                  Record <code>{offer.id.slice(0, 8)}</code>
                </span>
              </p>
              {selected?.id === offer.id && (
                <div className="detail-box">
                  <strong>Parsed compensation &amp; metadata</strong>
                  <dl className="kv-list">
                    {Object.entries(selected.parsed).map(([k, v]) => (
                      <div className="kv-item" key={k}>
                        <dt>{k.replace(/_/g, " ")}</dt>
                        <dd>
                          {k.endsWith("_minor")
                            ? formatMinor(
                                v,
                                typeof selected.parsed.currency === "string"
                                  ? selected.parsed.currency
                                  : "INR",
                              )
                            : String(v ?? "—")}
                        </dd>
                      </div>
                    ))}
                  </dl>
                  {selected.public_id && (
                    <p>
                      Public issuer verification:{" "}
                      <Link to={`/verify/${selected.public_id}`}>
                        /verify/{selected.public_id}
                      </Link>
                    </p>
                  )}
                </div>
              )}
            </div>
            <div className="row-actions">
              <div>
                <strong className="mono">{offer.risk_score ?? "—"}</strong>
                <span className="muted"> risk</span>
              </div>
              {offer.state === "PARSED" && (
                <button
                  type="button"
                  disabled={busyId === offer.id}
                  onClick={() => void assessNow(offer.id)}
                >
                  {busyId === offer.id ? "Assessing…" : "Run assessment"}
                </button>
              )}
              <button className="secondary" type="button" onClick={() => void inspect(offer.id)}>
                {selected?.id === offer.id ? "Collapse" : "Quick inspect"}
              </button>
              <Link className="secondary" to={`/offers/${offer.id}`}>
                Full details
              </Link>
            </div>
          </article>
        ))}

        {filtered.length > PAGE_SIZE && (
          <nav className="pagination-bar" aria-label="Offers pagination">
            <span className="muted mono">
              Showing {currentPage * PAGE_SIZE + 1}–{Math.min((currentPage + 1) * PAGE_SIZE, filtered.length)} of{" "}
              {filtered.length}
            </span>
            <div className="row-actions">
              <button
                type="button"
                className="secondary"
                disabled={currentPage === 0}
                onClick={() => setPage((p) => Math.max(0, p - 1))}
              >
                Previous
              </button>
              <button
                type="button"
                className="secondary"
                disabled={currentPage >= totalPages - 1}
                onClick={() => setPage((p) => Math.min(totalPages - 1, p + 1))}
              >
                Next
              </button>
            </div>
          </nav>
        )}
      </section>
    </Page>
  );
}
