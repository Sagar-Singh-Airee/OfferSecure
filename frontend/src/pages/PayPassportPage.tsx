import { FormEvent, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  MAX_CONSENT_DAYS,
  MAX_VIEW_CAP,
  MIN_VIEW_CAP,
  MS_PER_DAY,
} from "../../../shared/constants";
import {
  offersApi,
  sharesApi,
  type ShareFieldName,
  type ShareMode,
} from "../api";
import {
  Alert,
  CopyButton,
  EmptyState,
  LoadingSkeleton,
  Page,
  StatusBadge,
} from "../components/Ui";
import { useAsyncAction } from "../hooks/useAsyncAction";

interface PayFieldConfig {
  name: ShareFieldName;
  id: string;
  label: string;
  defaultMode: ShareMode;
  options: ReadonlyArray<{ value: ShareMode; label: string }>;
}

const COMP_MODE_OPTIONS: ReadonlyArray<{ value: ShareMode; label: string }> = [
  { value: "HIDDEN", label: "Hidden" },
  { value: "RANGE", label: "Masked range (±10%)" },
  { value: "EXACT", label: "Exact amount" },
];

const PAY_PASSPORT_FIELDS: readonly PayFieldConfig[] = [
  {
    name: "base",
    id: "base-mode",
    label: "Base salary",
    defaultMode: "RANGE",
    options: [
      { value: "RANGE", label: "Masked range (±10%)" },
      { value: "EXACT", label: "Exact amount" },
      { value: "HIDDEN", label: "Hidden" },
    ],
  },
  {
    name: "bonus",
    id: "bonus-mode",
    label: "Bonus",
    defaultMode: "HIDDEN",
    options: COMP_MODE_OPTIONS,
  },
  {
    name: "joining_bonus",
    id: "joining-bonus-mode",
    label: "Joining bonus",
    defaultMode: "HIDDEN",
    options: COMP_MODE_OPTIONS,
  },
  {
    name: "equity",
    id: "equity-mode",
    label: "Equity / ESOP",
    defaultMode: "HIDDEN",
    options: [
      { value: "HIDDEN", label: "Hidden" },
      { value: "RANGE", label: "Masked range (±10%)" },
      { value: "EXACT", label: "Exact summary" },
    ],
  },
  {
    name: "currency",
    id: "currency-mode",
    label: "Currency code",
    defaultMode: "EXACT",
    options: [
      { value: "EXACT", label: "Exact" },
      { value: "HIDDEN", label: "Hidden" },
    ],
  },
  {
    name: "frequency",
    id: "frequency-mode",
    label: "Pay frequency",
    defaultMode: "EXACT",
    options: [
      { value: "EXACT", label: "Exact" },
      { value: "HIDDEN", label: "Hidden" },
    ],
  },
];

const INITIAL_FIELD_MODES = Object.fromEntries(
  PAY_PASSPORT_FIELDS.map((field) => [field.name, field.defaultMode]),
) as Record<ShareFieldName, ShareMode>;

function clampInt(value: number, min: number, max: number, fallback: number): number {
  if (!Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, Math.trunc(value)));
}

/**
 * Candidate Pay Passport workspace for minting field-scoped, time-bounded, view-capped
 * compensation shares and revoking active consent tokens.
 */
export function PayPassportPage({ token }: { token: string }): JSX.Element {
  const cache = useQueryClient();
  const offers = useQuery({
    queryKey: ["offers"],
    queryFn: () => offersApi.list(token),
  });
  const shares = useQuery({
    queryKey: ["shares"],
    queryFn: () => sharesApi.list(token),
  });

  const [recipient, setRecipient] = useState("");
  const [offerId, setOfferId] = useState("");
  const [fieldModes, setFieldModes] = useState<Record<ShareFieldName, ShareMode>>(INITIAL_FIELD_MODES);
  const [expiryDays, setExpiryDays] = useState(7);
  const [viewCap, setViewCap] = useState(10);
  const [createdToken, setCreatedToken] = useState("");
  const { busyKey, notice, failure, setNotice, run } = useAsyncAction();
  const busy = busyKey === "create";

  // Match server eligibility: only active PARSED or VERIFIED non-RED offers can enter a Pay Passport.
  const eligible = useMemo(
    () =>
      offers.data?.items.filter(
        (offer) => (offer.state === "VERIFIED" || offer.state === "PARSED") && offer.trust_level !== "RED",
      ) ?? [],
    [offers.data],
  );

  const selectedOfferId = eligible.some((offer) => offer.id === offerId) ? offerId : "";

  async function create(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (!selectedOfferId) return;
    setCreatedToken("");
    const safeDays = clampInt(expiryDays, 1, MAX_CONSENT_DAYS, 7);
    const safeCap = clampInt(viewCap, MIN_VIEW_CAP, MAX_VIEW_CAP, 10);
    await run(
      "create",
      async () => {
        const expiresAt = new Date(Date.now() + safeDays * MS_PER_DAY).toISOString();
        const share = await sharesApi.create(token, {
          offer_id: selectedOfferId,
          recipient,
          fields: PAY_PASSPORT_FIELDS.map((field) => ({
            name: field.name,
            mode: fieldModes[field.name],
          })),
          expires_at: expiresAt,
          view_cap: safeCap,
        });
        setCreatedToken(share.share_token);
        setNotice("Consent link minted. Copy it now—for your security, the raw token is shown once.");
        setRecipient("");
        await cache.invalidateQueries({ queryKey: ["shares"] });
      },
      { fallback: "Could not create share." },
    );
  }

  async function revoke(id: string): Promise<void> {
    await run(
      `revoke:${id}`,
      async () => {
        await sharesApi.revoke(token, id);
        setNotice("Access revoked immediately. Existing links now return 410 Gone.");
        await cache.invalidateQueries({ queryKey: ["shares"] });
      },
      { fallback: "Could not revoke share." },
    );
  }

  const shareUrl = createdToken ? `${window.location.origin}/share/${createdToken}` : "";

  return (
    <Page
      title="Pay passport"
      subtitle="Share verified compensation with explicit field-level boundaries, view caps, and instant revocation."
      eyebrow="Consented Disclosure"
    >
      <div className="grid grid--bento">
        <section className="panel panel--elevated">
          <h2>Mint a consent link</h2>
          <form onSubmit={create}>
            <label htmlFor="offer">Source offer</label>
            <select
              id="offer"
              required
              value={selectedOfferId}
              onChange={(event) => setOfferId(event.target.value)}
            >
              <option value="">Choose a verified or reviewed offer</option>
              {eligible.map((offer) => (
                <option key={offer.id} value={offer.id}>
                  {offer.trust_level ?? offer.state} · {offer.filename} ({offer.id.slice(0, 8)})
                </option>
              ))}
            </select>
            {offers.data && eligible.length === 0 && (
              <p className="muted">
                No eligible offers found. <Link to="/">Upload and check an offer</Link> first to share pay details.
              </p>
            )}

            <label htmlFor="recipient">Recipient organization or email</label>
            <input
              id="recipient"
              required
              minLength={3}
              placeholder="talent@company.com"
              value={recipient}
              onChange={(event) => setRecipient(event.target.value)}
            />

            <div className="field-grid">
              {PAY_PASSPORT_FIELDS.map((field) => (
                <div key={field.name}>
                  <label htmlFor={field.id}>{field.label}</label>
                  <select
                    id={field.id}
                    value={fieldModes[field.name]}
                    onChange={(event) =>
                      setFieldModes((prev) => ({
                        ...prev,
                        [field.name]: event.target.value as ShareMode,
                      }))
                    }
                  >
                    {field.options.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>
              ))}

              <div>
                <label htmlFor="expiry-days">Expires in (days)</label>
                <input
                  id="expiry-days"
                  type="number"
                  min={1}
                  max={MAX_CONSENT_DAYS}
                  value={expiryDays}
                  onChange={(event) =>
                    setExpiryDays(clampInt(Number(event.target.value), 1, MAX_CONSENT_DAYS, 7))
                  }
                />
              </div>
              <div>
                <label htmlFor="view-cap">View limit</label>
                <input
                  id="view-cap"
                  type="number"
                  min={MIN_VIEW_CAP}
                  max={MAX_VIEW_CAP}
                  value={viewCap}
                  onChange={(event) =>
                    setViewCap(clampInt(Number(event.target.value), MIN_VIEW_CAP, MAX_VIEW_CAP, 10))
                  }
                />
              </div>
            </div>

            <p className="preview">
              <strong>Disclosure preview:</strong> {recipient || "The recipient"} will see base
              salary as <strong>{fieldModes.base.toLowerCase()}</strong>, bonus as{" "}
              <strong>{fieldModes.bonus.toLowerCase()}</strong>, joining bonus as{" "}
              <strong>{fieldModes.joining_bonus.toLowerCase()}</strong>, equity as{" "}
              <strong>{fieldModes.equity.toLowerCase()}</strong>, currency as{" "}
              <strong>{fieldModes.currency.toLowerCase()}</strong>, and frequency as{" "}
              <strong>{fieldModes.frequency.toLowerCase()}</strong> for {expiryDays} day(s), capped at{" "}
              {viewCap} view(s).
            </p>
            <button disabled={!selectedOfferId || busy} type="submit">
              {busy ? "Minting link…" : "Create revocable link"}
            </button>
          </form>

          {notice && <Alert message={notice} variant="ok" />}
          {shareUrl && (
            <div className="detail-box">
              <p>
                <strong>Shareable link:</strong>{" "}
                <Link to={`/share/${createdToken}`}>{shareUrl}</Link>
              </p>
              <div className="row-actions">
                <CopyButton value={shareUrl} label="Copy share link" />
                <CopyButton value={createdToken} label="Copy token" />
              </div>
            </div>
          )}
          {failure && <Alert message={failure} variant="error" />}
        </section>

        <section className="panel">
          <h2>Active &amp; past disclosures</h2>
          {shares.isPending && <LoadingSkeleton count={3} label="Loading shares…" />}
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
                    onClick={() => void revoke(share.id)}
                  >
                    Revoke
                  </button>
                )}
              </div>
            </article>
          ))}
        </section>
      </div>
    </Page>
  );
}
