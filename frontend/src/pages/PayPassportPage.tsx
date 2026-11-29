import { FormEvent, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type Offer, type Share } from "../api";
import { Alert, CopyButton, LoadingSkeleton, Page } from "../components/Ui";

/**
 * Candidate Pay Passport workspace for minting field-scoped, time-bounded, view-capped
 * compensation shares and revoking active consent tokens.
 */
export function PayPassportPage({ token }: { token: string }): JSX.Element {
  const offers = useQuery({
    queryKey: ["offers"],
    queryFn: () => api<{ items: Offer[] }>("/offers", token),
  });
  const shares = useQuery({
    queryKey: ["shares"],
    queryFn: () => api<{ items: Share[] }>("/shares", token),
  });
  const cache = useQueryClient();

  const [recipient, setRecipient] = useState("");
  const [offerId, setOfferId] = useState("");
  const [baseMode, setBaseMode] = useState("RANGE");
  const [bonusMode, setBonusMode] = useState("HIDDEN");
  const [joiningBonusMode, setJoiningBonusMode] = useState("HIDDEN");
  const [equityMode, setEquityMode] = useState("HIDDEN");
  const [currencyMode, setCurrencyMode] = useState("EXACT");
  const [frequencyMode, setFrequencyMode] = useState("EXACT");
  const [expiryDays, setExpiryDays] = useState(7);
  const [viewCap, setViewCap] = useState(10);
  const [createdToken, setCreatedToken] = useState("");
  const [notice, setNotice] = useState("");
  const [failure, setFailure] = useState("");
  const [busy, setBusy] = useState(false);

  const eligible = useMemo(
    () => offers.data?.items.filter((offer) => offer.trust_level !== "RED") ?? [],
    [offers.data],
  );

  async function create(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setFailure("");
    setNotice("");
    setCreatedToken("");
    setBusy(true);
    try {
      const expiresAt = new Date(Date.now() + expiryDays * 86400000).toISOString();
      const share = await api<{ share_token: string }>("/shares", token, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          offer_id: offerId,
          recipient,
          fields: [
            { name: "base", mode: baseMode },
            { name: "bonus", mode: bonusMode },
            { name: "joining_bonus", mode: joiningBonusMode },
            { name: "equity", mode: equityMode },
            { name: "currency", mode: currencyMode },
            { name: "frequency", mode: frequencyMode },
          ],
          expires_at: expiresAt,
          view_cap: viewCap,
        }),
      });
      setCreatedToken(share.share_token);
      setNotice("Consent link minted. Copy it now—for your security, the raw token is shown once.");
      setRecipient("");
      await cache.invalidateQueries({ queryKey: ["shares"] });
    } catch (requestError) {
      setFailure(
        requestError instanceof Error ? requestError.message : "Could not create share.",
      );
    } finally {
      setBusy(false);
    }
  }

  async function revoke(id: string): Promise<void> {
    setFailure("");
    try {
      await api<void>(`/shares/${id}`, token, { method: "DELETE" });
      setNotice("Access revoked immediately. Existing links now return 410 Gone.");
      await cache.invalidateQueries({ queryKey: ["shares"] });
    } catch (requestError) {
      setFailure(
        requestError instanceof Error ? requestError.message : "Could not revoke share.",
      );
    }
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
              value={offerId}
              onChange={(event) => setOfferId(event.target.value)}
            >
              <option value="">Choose a verified or reviewed offer</option>
              {eligible.map((offer) => (
                <option key={offer.id} value={offer.id}>
                  {offer.trust_level ?? offer.state} · {offer.filename} ({offer.id.slice(0, 8)})
                </option>
              ))}
            </select>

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
              <div>
                <label htmlFor="base-mode">Base salary</label>
                <select
                  id="base-mode"
                  value={baseMode}
                  onChange={(event) => setBaseMode(event.target.value)}
                >
                  <option value="RANGE">Masked range (±10%)</option>
                  <option value="EXACT">Exact amount</option>
                  <option value="HIDDEN">Hidden</option>
                </select>
              </div>
              <div>
                <label htmlFor="bonus-mode">Bonus</label>
                <select
                  id="bonus-mode"
                  value={bonusMode}
                  onChange={(event) => setBonusMode(event.target.value)}
                >
                  <option value="HIDDEN">Hidden</option>
                  <option value="RANGE">Masked range (±10%)</option>
                  <option value="EXACT">Exact amount</option>
                </select>
              </div>
            </div>

            <div className="field-grid">
              <div>
                <label htmlFor="joining-bonus-mode">Joining bonus</label>
                <select
                  id="joining-bonus-mode"
                  value={joiningBonusMode}
                  onChange={(event) => setJoiningBonusMode(event.target.value)}
                >
                  <option value="HIDDEN">Hidden</option>
                  <option value="RANGE">Masked range (±10%)</option>
                  <option value="EXACT">Exact amount</option>
                </select>
              </div>
              <div>
                <label htmlFor="equity-mode">Equity / ESOP</label>
                <select
                  id="equity-mode"
                  value={equityMode}
                  onChange={(event) => setEquityMode(event.target.value)}
                >
                  <option value="HIDDEN">Hidden</option>
                  <option value="RANGE">Masked range (±10%)</option>
                  <option value="EXACT">Exact summary</option>
                </select>
              </div>
            </div>

            <div className="field-grid">
              <div>
                <label htmlFor="currency-mode">Currency code</label>
                <select
                  id="currency-mode"
                  value={currencyMode}
                  onChange={(event) => setCurrencyMode(event.target.value)}
                >
                  <option value="EXACT">Exact</option>
                  <option value="HIDDEN">Hidden</option>
                </select>
              </div>
              <div>
                <label htmlFor="frequency-mode">Pay frequency</label>
                <select
                  id="frequency-mode"
                  value={frequencyMode}
                  onChange={(event) => setFrequencyMode(event.target.value)}
                >
                  <option value="EXACT">Exact</option>
                  <option value="HIDDEN">Hidden</option>
                </select>
              </div>
            </div>

            <div className="field-grid">
              <div>
                <label htmlFor="expiry-days">Expires in (days)</label>
                <input
                  id="expiry-days"
                  type="number"
                  min={1}
                  max={30}
                  value={expiryDays}
                  onChange={(event) => setExpiryDays(Number(event.target.value) || 7)}
                />
              </div>
              <div>
                <label htmlFor="view-cap">View limit</label>
                <input
                  id="view-cap"
                  type="number"
                  min={1}
                  max={100}
                  value={viewCap}
                  onChange={(event) => setViewCap(Number(event.target.value) || 10)}
                />
              </div>
            </div>

            <p className="preview">
              <strong>Disclosure preview:</strong> {recipient || "The recipient"} will see base
              salary as <strong>{baseMode.toLowerCase()}</strong>, bonus as{" "}
              <strong>{bonusMode.toLowerCase()}</strong>, joining bonus as{" "}
              <strong>{joiningBonusMode.toLowerCase()}</strong>, equity as{" "}
              <strong>{equityMode.toLowerCase()}</strong>, currency as{" "}
              <strong>{currencyMode.toLowerCase()}</strong>, and frequency as{" "}
              <strong>{frequencyMode.toLowerCase()}</strong> for {expiryDays} day(s), capped at{" "}
              {viewCap} view(s).
            </p>
            <button disabled={!offerId || busy} type="submit">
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
            <p className="muted">No compensation links have been created yet.</p>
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
                  <span>{share.state}</span>
                </div>
              </div>
              <div className="row-actions">
                {share.state === "ACTIVE" && (
                  <button
                    className="danger-link"
                    type="button"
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
