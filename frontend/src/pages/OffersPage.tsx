import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { DEFAULT_OFFER_PAGE_SIZE } from "../../../shared/constants";
import { offersApi, type OfferDetail, type Trust } from "../api";
import { EmptyVaultIllustration } from "../components/Illustrations";
import {
  Alert,
  EmptyState,
  KeyValueList,
  LoadingSkeleton,
  Page,
  PaginationBar,
  StatGrid,
  TrustBadge,
} from "../components/Ui";
import { useAsyncAction } from "../hooks/useAsyncAction";
import { formatMinor } from "../utils/format";

type FilterKind = "ALL" | Trust;
const VAULT_FETCH_LIMIT = 200;

/**
 * Private offer vault with client-side search, trust-level filtering, pagination, and quick inspection.
 */
export function OffersPage({ token }: { token: string }): JSX.Element {
  const cache = useQueryClient();
  const data = useQuery({
    queryKey: ["offers"],
    queryFn: () => offersApi.list(token, VAULT_FETCH_LIMIT),
  });
  const [selected, setSelected] = useState<OfferDetail | null>(null);
  const { busyKey, failure: detailError, clearMessages, run } = useAsyncAction();
  const busyId = busyKey ?? "";
  const [queryText, setQueryText] = useState("");
  const [trustFilter, setTrustFilter] = useState<FilterKind>("ALL");
  const [page, setPage] = useState(0);

  async function inspect(id: string): Promise<void> {
    clearMessages();
    if (selected?.id === id) {
      setSelected(null);
      return;
    }
    await run(
      `inspect:${id}`,
      async () => {
        const detail = await offersApi.getDetail(token, id);
        setSelected(detail);
      },
      { fallback: "Could not load offer details." },
    );
  }

  async function assessNow(id: string): Promise<void> {
    await run(
      id,
      async () => {
        await offersApi.verify(token, id);
        await cache.invalidateQueries({ queryKey: ["offers"] });
        const detail = await offersApi.getDetail(token, id);
        setSelected(detail);
      },
      { fallback: "Could not assess offer." },
    );
  }

  const items = useMemo(() => data.data?.items ?? [], [data.data?.items]);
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

  const totalPages = Math.max(1, Math.ceil(filtered.length / DEFAULT_OFFER_PAGE_SIZE));
  const currentPage = Math.min(page, totalPages - 1);
  const pageItems = filtered.slice(
    currentPage * DEFAULT_OFFER_PAGE_SIZE,
    (currentPage + 1) * DEFAULT_OFFER_PAGE_SIZE,
  );

  return (
    <Page
      title="Offer vault"
      subtitle="Every document you upload or receive from an HR issuer is encrypted at rest and scoped strictly to your account."
      eyebrow="Private History"
    >
      <StatGrid
        items={[
          { label: "Stored offers", value: data.data ? items.length : "—" },
          { label: "Verified green", value: data.data ? verifiedCount : "—" },
          { label: "Needs review or flagged", value: data.data ? flaggedCount : "—" },
        ]}
      />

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
          <EmptyState
            illustration={<EmptyVaultIllustration />}
            message="Your vault is empty. Upload an offer document to run fraud and duplicate checks."
            action={
              <Link className="button-primary" to="/">
                Inspect your first offer
              </Link>
            }
          />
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
                  <KeyValueList
                    items={Object.entries(selected.parsed).map(([k, v]) => ({
                      id: k,
                      label: k.replace(/_/g, " "),
                      value: k.endsWith("_minor")
                        ? formatMinor(
                            v,
                            typeof selected.parsed.currency === "string"
                              ? selected.parsed.currency
                              : "INR",
                          )
                        : String(v ?? "—"),
                    }))}
                  />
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

        <PaginationBar
          page={currentPage}
          totalPages={totalPages}
          totalItems={filtered.length}
          pageSize={DEFAULT_OFFER_PAGE_SIZE}
          onPageChange={setPage}
          ariaLabel="Offers pagination"
        />
      </section>
    </Page>
  );
}
