import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { DEFAULT_OFFER_PAGE_SIZE } from "../../../shared/constants";
import { offersApi, type OfferDetail, type Trust } from "../api";
import { EmptyVaultIllustration } from "../components/Illustrations";
import { OfferVaultRow } from "../components/offers/OfferVaultRow";
import {
  Alert,
  EmptyState,
  LoadingSkeleton,
  Page,
  PaginationBar,
  StatGrid,
} from "../components/Ui";
import { useAsyncAction } from "../hooks/useAsyncAction";
import { toErrorMessage } from "../utils/format";

type FilterKind = "ALL" | Trust;
const VAULT_FETCH_LIMIT = 200;

/**
 * Private offer vault with client-side search, trust-level filtering, pagination, and quick inspection.
 */
export function OffersPage({ token }: { token: string }): JSX.Element {
  const cache = useQueryClient();
  const data = useQuery({
    queryKey: ["offers"],
    queryFn: ({ signal }) => offersApi.list(token, VAULT_FETCH_LIMIT, signal),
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
      ({ signal }) => offersApi.getDetail(token, id, signal),
      {
        fallback: "Could not load offer details.",
        onSuccess: (detail) => {
          setSelected(detail);
        },
      },
    );
  }

  async function assessNow(id: string): Promise<void> {
    await run(
      id,
      async ({ signal }) => {
        await offersApi.verify(token, id, signal);
        return offersApi.getDetail(token, id, signal);
      },
      {
        fallback: "Could not assess offer.",
        onSuccess: async (detail) => {
          setSelected(detail);
          await cache.invalidateQueries({ queryKey: ["offers"] });
        },
      },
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
        {data.error && (
          <Alert variant="error" message={toErrorMessage(data.error, "Unable to load stored offers.")} />
        )}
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
          <OfferVaultRow
            key={offer.id}
            offer={offer}
            selectedDetail={selected}
            busyId={busyId}
            onInspect={(id) => void inspect(id)}
            onAssess={(id) => void assessNow(id)}
          />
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
