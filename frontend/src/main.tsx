import { FormEvent, useEffect, useMemo, useState } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  BrowserRouter,
  Link,
  NavLink,
  Navigate,
  Route,
  Routes,
  useNavigate,
  useParams,
} from "react-router-dom";
import {
  api,
  type Assessment,
  type AuditVerification,
  type IssuedOffer,
  type ModerationReport,
  type Offer,
  type OfferDetail,
  type Share,
  type Signal,
  type SignalsResponse,
  type User,
} from "./api";
import { EmptyVaultIllustration, VaultHeroIllustration } from "./components/Illustrations";
import {
  Alert,
  CopyButton,
  ErrorBoundary,
  LoadingSkeleton,
  Page,
  RiskMeter,
  TrustBadge,
} from "./components/Ui";
import { copy } from "./copy";
import { firebaseEnabled, firebasePasswordIdToken } from "./firebase";
import "./styles.css";

function formatMinor(minor: unknown, currency = "INR"): string {
  if (typeof minor !== "number") return String(minor ?? "—");
  const major = minor / 100;
  try {
    return new Intl.NumberFormat(undefined, { style: "currency", currency }).format(major);
  } catch {
    return `${currency} ${major.toLocaleString()}`;
  }
}

function Auth({ onReady }: { onReady: (token: string, user: User) => void }): JSX.Element {
  const [registering, setRegistering] = useState(false);
  const [role, setRole] = useState<"CANDIDATE" | "VERIFIER">("CANDIDATE");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  async function completeFirebaseSignIn(idToken: string): Promise<void> {
    const answer = await api<{ access_token: string }>("/auth/firebase/exchange", undefined, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id_token: idToken }),
    });
    const user = await api<User>("/me", answer.access_token);
    onReady(answer.access_token, user);
  }

  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setBusy(true);
    setMessage("");
    try {
      if (firebaseEnabled) {
        await completeFirebaseSignIn(await firebasePasswordIdToken(email, password, registering));
      } else {
        if (registering) {
          await api("/auth/register", undefined, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ email, password, role }),
          });
        }
        const signIn = await api<{ access_token: string }>("/auth/login", undefined, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email, password }),
        });
        const user = await api<User>("/me", signIn.access_token);
        onReady(signIn.access_token, user);
      }
    } catch (requestError) {
      setMessage(requestError instanceof Error ? requestError.message : "Unable to continue.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="auth-page" id="main-content">
      <section className="auth-hero">
        <p className="eyebrow">{copy.appName} · Privacy-First Trust</p>
        <h1>
          Verify every offer.
          <br />
          Consent every pay.
        </h1>
        <p className="auth-hero-lead">
          Inspect recruitment offers for tampering and sender risk, share encrypted compensation
          ranges on your terms, and report verified fraud without public exposure.
        </p>

        <div className="auth-visual">
          <VaultHeroIllustration />
        </div>

        <div className="auth-pillars">
          <div className="pillar-card">
            <strong>Explainable Risk</strong>
            Deterministic scoring with clear, inspectable reasons.
          </div>
          <div className="pillar-card">
            <strong>Field-Scoped Pay</strong>
            Exact, ±10% range, or hidden fields with instant revocation.
          </div>
          <div className="pillar-card">
            <strong>Ed25519 Signed</strong>
            Cryptographic issuer verification and tamper-evident audit logs.
          </div>
        </div>
      </section>

      <section className="auth-card">
        <p className="demo-note">
          {firebaseEnabled
            ? "Firebase Authentication is active. Every ID token is verified server-side before session issuance."
            : copy.demo}
        </p>
        <h2>{registering ? "Create your workspace" : "Sign in to OfferSecure"}</h2>
        <form onSubmit={submit}>
          {registering && !firebaseEnabled && (
            <>
              <label htmlFor="auth-role">Workspace role</label>
              <select
                id="auth-role"
                value={role}
                onChange={(event) => setRole(event.target.value as "CANDIDATE" | "VERIFIER")}
              >
                <option value="CANDIDATE">Candidate — inspect offers &amp; share pay</option>
                <option value="VERIFIER">Verifier — restricted sender checks</option>
              </select>
            </>
          )}
          <label htmlFor="email">Work or personal email</label>
          <input
            id="email"
            type="email"
            autoComplete="email"
            placeholder="you@domain.com"
            required
            value={email}
            onChange={(event) => setEmail(event.target.value)}
          />
          <label htmlFor="password">Password (12+ characters)</label>
          <input
            id="password"
            type="password"
            autoComplete={registering ? "new-password" : "current-password"}
            minLength={12}
            required
            value={password}
            onChange={(event) => setPassword(event.target.value)}
          />
          <button style={{ width: "100%" }} disabled={busy} type="submit">
            {busy ? "Authenticating…" : registering ? "Create workspace" : "Continue"}
          </button>
        </form>
        {message && <Alert message={message} variant="error" />}
        <p style={{ marginTop: "1.1rem" }}>
          <button
            className="button-link"
            type="button"
            onClick={() => {
              setRegistering(!registering);
              setMessage("");
            }}
          >
            {registering ? "Already have an account? Sign in" : "New to OfferSecure? Create an account"}
          </button>
        </p>
        <small>
          Privileged roles (HR Admin, Moderator, System Admin) are provisioned out-of-band.
        </small>
      </section>
    </main>
  );
}

function DocumentPicker({
  file,
  onChange,
}: {
  file: File | null;
  onChange: (next: File | null) => void;
}): JSX.Element {
  const [dragging, setDragging] = useState(false);
  return (
    <label
      className={`dropzone ${dragging ? "dropzone--active" : ""}`}
      htmlFor="offer-file"
      onDragOver={(event) => {
        event.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={(event) => {
        event.preventDefault();
        setDragging(false);
        onChange(event.dataTransfer.files.item(0));
      }}
    >
      <strong>{copy.upload.choose}</strong>
      <small>Drag and drop here, or browse from your device (PDF, PNG, JPEG · max 5 MB)</small>
      <input
        id="offer-file"
        type="file"
        accept="application/pdf,image/png,image/jpeg"
        onChange={(event) => onChange(event.target.files?.[0] ?? null)}
      />
      {file && (
        <small style={{ marginTop: "0.5rem", fontWeight: 700, color: "#0f4c5c" }}>
          Ready: {file.name} ({Math.max(1, Math.round(file.size / 1024))} KB)
        </small>
      )}
    </label>
  );
}

function signalLabel(name: string): string {
  const labels: Record<string, string> = {
    domain: "Sender domain",
    duplicate: "Cross-account duplicate check",
    payment_request: "Upfront payment language",
    issuer_signature: "Ed25519 issuer signature",
  };
  return labels[name] ?? name.replace(/_/g, " ");
}

function signalLevelBadge(level: Signal["level"]): { cls: string; text: string } {
  switch (level) {
    case "HARD_RED_FLAG":
      return { cls: "badge badge--red", text: "Critical flag" };
    case "RISK":
      return { cls: "badge badge--yellow", text: "Risk signal" };
    case "POSITIVE":
      return { cls: "badge badge--green", text: "Verified" };
    default:
      return { cls: "badge badge--neutral", text: "Clear" };
  }
}

function CheckOffer({ token }: { token: string }): JSX.Element {
  const cache = useQueryClient();
  const [file, setFile] = useState<File | null>(null);
  const [assessment, setAssessment] = useState<Assessment | null>(null);
  const [signals, setSignals] = useState<Signal[]>([]);
  const [offerId, setOfferId] = useState("");
  const [notice, setNotice] = useState("");
  const [failure, setFailure] = useState("");
  const [aiText, setAiText] = useState("");
  const [busy, setBusy] = useState(false);
  const [aiBusy, setAiBusy] = useState(false);

  async function assess(): Promise<void> {
    if (!file) {
      setFailure("Select a PDF, PNG, or JPEG document first.");
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      setFailure("This file exceeds the 5 MB upload limit.");
      return;
    }
    setBusy(true);
    setFailure("");
    setAiText("");
    setSignals([]);
    setNotice("Uploading and validating document bytes…");
    try {
      const form = new FormData();
      form.append("file", file);
      const created = await api<{ id: string }>("/offers", token, { method: "POST", body: form });
      setNotice("Evaluating deterministic risk signals…");
      const result = await api<Assessment>(`/offers/${created.id}/verify`, token, {
        method: "POST",
      });
      const breakdown = await api<SignalsResponse>(`/offers/${created.id}/signals`, token).catch(
        () => null,
      );
      setOfferId(created.id);
      setAssessment(result);
      setSignals(breakdown?.signals ?? []);
      setNotice("Assessment complete. Inspect the signal breakdown alongside.");
      await cache.invalidateQueries({ queryKey: ["offers"] });
    } catch (requestError) {
      setFailure(
        requestError instanceof Error ? requestError.message : "Unable to assess this offer.",
      );
      setNotice("");
    } finally {
      setBusy(false);
    }
  }

  async function aiExplain(): Promise<void> {
    if (!offerId) return;
    setAiBusy(true);
    setAiText("Drafting plain-language guidance from redacted signals…");
    try {
      const result = await api<{ summary: string; provider: string; disclaimer: string }>(
        `/offers/${offerId}/ai-explanation`,
        token,
        { method: "POST" },
      );
      setAiText(`${result.summary}\n\n${result.disclaimer}\nSource: ${result.provider}`);
    } catch (requestError) {
      setAiText(
        requestError instanceof Error ? requestError.message : "AI explanation is unavailable.",
      );
    } finally {
      setAiBusy(false);
    }
  }

  function reset(): void {
    setFile(null);
    setAssessment(null);
    setSignals([]);
    setOfferId("");
    setNotice("");
    setFailure("");
    setAiText("");
  }

  const duplicateSignal = signals.find((s) => s.name === "duplicate");
  const isDuplicate = duplicateSignal && (duplicateSignal.evidence === "exact" || duplicateSignal.evidence === "near");

  return (
    <Page title={copy.upload.title} subtitle={copy.upload.subtitle} eyebrow="R1 · Offer Integrity">
      <div className="grid grid--asymmetric">
        <section className="panel panel--elevated">
          <h2>Document ingestion</h2>
          <p className="muted">{copy.upload.instruction}</p>
          <DocumentPicker file={file} onChange={setFile} />
          <div className="row-actions">
            <button type="button" disabled={busy || !file} onClick={assess}>
              {busy ? copy.upload.checking : copy.upload.submit}
            </button>
            {(file || assessment) && (
              <button className="secondary" type="button" disabled={busy} onClick={reset}>
                Reset
              </button>
            )}
          </div>
          {notice && <Alert message={notice} variant={assessment ? "ok" : "info"} />}
          {failure && <Alert message={failure} variant="error" />}
        </section>

        <section className="panel" aria-live="polite">
          <h2>Risk breakdown</h2>
          {assessment ? (
            <>
              <TrustBadge value={assessment.trust_level} />
              <p className="risk-number">
                <strong>{assessment.risk_score}</strong> / 100 risk score
              </p>
              <RiskMeter score={assessment.risk_score} trust={assessment.trust_level} />
              {isDuplicate && (
                <Alert
                  variant="error"
                  message={
                    duplicateSignal.evidence === "exact"
                      ? "Exact duplicate detected across accounts — this offer text has been submitted before."
                      : "Near-duplicate offer detected across accounts — review carefully for recycled templates."
                  }
                />
              )}
              {signals.length > 0 && (
                <>
                  <h3>Signal breakdown</h3>
                  <ul className="signal-list">
                    {signals.map((sig) => {
                      const badge = signalLevelBadge(sig.level);
                      return (
                        <li
                          key={sig.name}
                          className={`signal-item signal-item--${sig.level.toLowerCase()}`}
                        >
                          <div>
                            <strong>{signalLabel(sig.name)}</strong>
                            <div className="signal-evidence">Evidence: {sig.evidence}</div>
                          </div>
                          <span className={badge.cls}>{badge.text}</span>
                        </li>
                      );
                    })}
                  </ul>
                </>
              )}
              <h3>Observed findings</h3>
              <ul className="reason-list">
                {assessment.reasons.map((reason) => (
                  <li key={reason}>{reason}</li>
                ))}
              </ul>
              <p className="muted">{assessment.limit}</p>
              <div className="row-actions">
                <button
                  className="secondary"
                  type="button"
                  disabled={aiBusy}
                  onClick={aiExplain}
                >
                  {aiBusy ? "Summarizing…" : "Plain-language summary"}
                </button>
                <Link to="/passport">Create Pay Passport →</Link>
              </div>
              {aiText && <pre className="ai-copy">{aiText}</pre>}
            </>
          ) : (
            <div className="empty-state">
              <EmptyVaultIllustration />
              <p className="muted">{copy.status}</p>
            </div>
          )}
        </section>
      </div>
    </Page>
  );
}

function Offers({ token }: { token: string }): JSX.Element {
  const cache = useQueryClient();
  const data = useQuery({
    queryKey: ["offers"],
    queryFn: () => api<{ items: Offer[] }>("/offers", token),
  });
  const [selected, setSelected] = useState<OfferDetail | null>(null);
  const [detailError, setDetailError] = useState("");
  const [busyId, setBusyId] = useState("");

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

  return (
    <Page
      title="Offer vault"
      subtitle="Every document you upload or receive from an HR issuer is encrypted at rest and scoped strictly to your account."
      eyebrow="Private History"
    >
      <section className="panel">
        <h2>Stored offers</h2>
        {data.isPending && <LoadingSkeleton count={3} label="Loading your encrypted vault…" />}
        {data.error && <Alert variant="error" message={data.error.message} />}
        {detailError && <Alert variant="error" message={detailError} />}
        {data.data?.items.length === 0 && (
          <div className="empty-state">
            <EmptyVaultIllustration />
            <p className="muted">
              Your vault is empty. <Link to="/">Inspect your first offer</Link> to get started.
            </p>
          </div>
        )}
        {data.data?.items.map((offer) => (
          <article className="offer-row" key={offer.id}>
            <div style={{ flex: 1 }}>
              <div className="row-actions">
                <TrustBadge value={offer.trust_level} />
                <span className="badge badge--neutral">{offer.state}</span>
                <strong>{offer.filename}</strong>
              </div>
              <p className="muted">
                Added {new Date(offer.created_at).toLocaleDateString()} · Record{" "}
                <code>{offer.id.slice(0, 8)}</code>
              </p>
              {selected?.id === offer.id && (
                <div className="detail-box">
                  <strong>Parsed compensation &amp; metadata</strong>
                  <div className="kv-list">
                    {Object.entries(selected.parsed).map(([k, v]) => (
                      <div className="kv-item" key={k}>
                        <span>{k}</span>
                        <strong>
                          {k.endsWith("_minor")
                            ? formatMinor(
                                v,
                                typeof selected.parsed.currency === "string"
                                  ? selected.parsed.currency
                                  : "INR",
                              )
                            : String(v)}
                        </strong>
                      </div>
                    ))}
                  </div>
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
                  onClick={() => assessNow(offer.id)}
                >
                  {busyId === offer.id ? "Assessing…" : "Run assessment"}
                </button>
              )}
              <button className="secondary" type="button" onClick={() => inspect(offer.id)}>
                {selected?.id === offer.id ? "Collapse" : "Inspect"}
              </button>
            </div>
          </article>
        ))}
      </section>
    </Page>
  );
}

function Passport({ token }: { token: string }): JSX.Element {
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
            { name: "currency", mode: "EXACT" },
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
      eyebrow="R2 · Consented Disclosure"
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
              salary as <strong>{baseMode.toLowerCase()}</strong> and bonus as{" "}
              <strong>{bonusMode.toLowerCase()}</strong> for {expiryDays} day(s), capped at{" "}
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
          {shares.isPending && <p>Loading shares…</p>}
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
                <small>
                  {share.view_count}/{share.view_cap} views · expires{" "}
                  {new Date(share.expires_at).toLocaleDateString()}
                </small>
              </div>
              <div className="row-actions">
                <span className="badge badge--neutral">{share.state}</span>
                {share.state === "ACTIVE" && (
                  <button
                    className="danger-link"
                    type="button"
                    onClick={() => revoke(share.id)}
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

function PublicShare(): JSX.Element {
  const { token = "" } = useParams();
  const result = useQuery({
    queryKey: ["public-share", token],
    queryFn: () => api<{ fields: Record<string, unknown> }>(`/shares/${token}`),
    retry: false,
  });

  const currency =
    typeof result.data?.fields.currency === "string" ? result.data.fields.currency : "INR";

  function renderFieldValue(val: unknown): string {
    if (typeof val === "string") return val;
    if (typeof val === "number") return formatMinor(val, currency);
    if (val && typeof val === "object" && "minimum_minor" in val && "maximum_minor" in val) {
      const range = val as { minimum_minor: number; maximum_minor: number };
      return `${formatMinor(range.minimum_minor, currency)} – ${formatMinor(range.maximum_minor, currency)}`;
    }
    return String(val ?? "—");
  }

  return (
    <main className="public-page" id="main-content">
      <p className="eyebrow">OfferSecure · Pay Passport</p>
      <h1>Consented compensation record</h1>
      {result.isPending && <p role="status">Decrypting permitted fields…</p>}
      {result.error && (
        <Alert
          variant="error"
          message={
            result.error instanceof Error
              ? result.error.message
              : "This share link is expired, revoked, or unavailable."
          }
        />
      )}
      {result.data && (
        <section className="panel panel--elevated">
          <p className="muted">
            Only fields explicitly authorized by the candidate are disclosed below.
          </p>
          <div className="kv-list">
            {Object.entries(result.data.fields).map(([name, value]) => (
              <div className="kv-item" key={name}>
                <span>{name.replace("_", " ").toUpperCase()}</span>
                <strong>{renderFieldValue(value)}</strong>
              </div>
            ))}
          </div>
        </section>
      )}
    </main>
  );
}

function Report({ token }: { token: string }): JSX.Element {
  const offers = useQuery({
    queryKey: ["offers"],
    queryFn: () => api<{ items: Offer[] }>("/offers", token),
  });
  const [category, setCategory] = useState("payment scam");
  const [identifier, setIdentifier] = useState("");
  const [offerId, setOfferId] = useState("");
  const [description, setDescription] = useState("");
  const [evidence, setEvidence] = useState("");
  const [notice, setNotice] = useState("");
  const [failure, setFailure] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setFailure("");
    setNotice("");
    setBusy(true);
    try {
      const result = await api<{ id: string; status: string }>("/reports", token, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          category,
          identifier,
          offer_id: offerId || null,
          description,
          evidence,
        }),
      });
      setNotice(
        `Report ${result.id.slice(0, 8)} logged (${result.status}). Evidence is SHA-256 hashed, encrypted, and gated for independent review.`,
      );
      setDescription("");
      setEvidence("");
      setOfferId("");
    } catch (requestError) {
      setFailure(
        requestError instanceof Error ? requestError.message : "Could not file the report.",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <Page
      title="Report suspected fraud"
      subtitle="Submissions are hashed, encrypted, and reviewed by independent moderators—never published as unverified accusations."
      eyebrow="R3 · Evidence-Backed Reporting"
    >
      <section className="panel panel--narrow panel--elevated">
        <form onSubmit={submit}>
          <label htmlFor="category">Fraud category</label>
          <select
            id="category"
            value={category}
            onChange={(event) => setCategory(event.target.value)}
          >
            <option value="payment scam">Upfront payment or deposit demand</option>
            <option value="impersonation">Company or recruiter impersonation</option>
            <option value="forged document">Forged or altered offer letter</option>
          </select>

          <label htmlFor="identifier">Sender identifier (company, email, or phone)</label>
          <input
            id="identifier"
            required
            minLength={3}
            placeholder="recruiter@suspicious-domain.example"
            value={identifier}
            onChange={(event) => setIdentifier(event.target.value)}
          />

          <label htmlFor="report-offer">Linked offer in your vault (optional)</label>
          <select
            id="report-offer"
            value={offerId}
            onChange={(event) => setOfferId(event.target.value)}
          >
            <option value="">None / external message</option>
            {offers.data?.items.map((o) => (
              <option key={o.id} value={o.id}>
                {o.filename} ({o.id.slice(0, 8)})
              </option>
            ))}
          </select>

          <label htmlFor="description">Incident summary</label>
          <textarea
            id="description"
            required
            minLength={10}
            placeholder="Describe what happened, including timelines and any payment or data requests."
            value={description}
            onChange={(event) => setDescription(event.target.value)}
          />

          <label htmlFor="evidence">Supporting evidence or reference</label>
          <textarea
            id="evidence"
            required
            minLength={4}
            placeholder="Paste message headers, transaction references, or offer identifiers."
            value={evidence}
            onChange={(event) => setEvidence(event.target.value)}
          />
          <p className="muted">
            Never include passwords, PINs, or sensitive government ID numbers.
          </p>
          <button disabled={busy} type="submit">
            {busy ? "Encrypting & submitting…" : "Submit evidence-backed report"}
          </button>
        </form>
        {notice && <Alert message={notice} variant="ok" />}
        {failure && <Alert message={failure} variant="error" />}
      </section>
    </Page>
  );
}

function CandidateWorkspace({ token, user }: { token: string; user: User }): JSX.Element {
  const [identifier, setIdentifier] = useState("");
  const [result, setResult] = useState<{ caution: boolean; message: string } | null>(null);
  const [failure, setFailure] = useState("");
  const [busy, setBusy] = useState(false);

  async function lookup(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setFailure("");
    setBusy(true);
    try {
      const res = await api<{ caution: boolean; message: string }>(
        `/blacklist?identifier=${encodeURIComponent(identifier)}`,
        token,
      );
      setResult(res);
    } catch (err) {
      setFailure(err instanceof Error ? err.message : "Lookup failed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Page
      title="Identity & sender check"
      subtitle="Provide your Candidate User ID to trusted HR teams for signed offer issuance, or screen a sender before engaging."
      eyebrow="Account & Safety"
    >
      <div className="grid grid--two">
        <section className="panel">
          <h2>Your OfferSecure identity</h2>
          <div className="kv-list">
            <div className="kv-item">
              <span>Account email</span>
              <strong>{user.email}</strong>
            </div>
            <div className="kv-item">
              <span>Role</span>
              <span className="badge badge--neutral">{user.role}</span>
            </div>
            <div className="kv-item">
              <span>Candidate User ID</span>
              <code>{user.id}</code>
            </div>
          </div>
          <CopyButton value={user.id} label="Copy Candidate User ID" />
        </section>

        <section className="panel panel--elevated">
          <h2>Screen a sender</h2>
          <p className="muted">
            Checks confirmed, moderated blacklist records using a server-derived hash.
          </p>
          <form onSubmit={lookup}>
            <label htmlFor="cand-sender">Company, recruiter, email, or phone</label>
            <input
              id="cand-sender"
              required
              minLength={3}
              placeholder="hr@example-company.com"
              value={identifier}
              onChange={(event) => setIdentifier(event.target.value)}
            />
            <button disabled={busy} type="submit">
              {busy ? "Screening…" : "Check sender"}
            </button>
          </form>
          {failure && <Alert variant="error" message={failure} />}
          {result && (
            <Alert message={result.message} variant={result.caution ? "error" : "ok"} />
          )}
        </section>
      </div>
    </Page>
  );
}

function ModeratorQueue({ token, user }: { token: string; user: User }): JSX.Element {
  const cache = useQueryClient();
  const [message, setMessage] = useState("");
  const [failure, setFailure] = useState("");
  const [rationale, setRationale] = useState(
    "Independent moderator reviewed evidence hash and lifecycle gates.",
  );
  const [review, setReview] = useState<{ id: string; narrative: string; evidence: string } | null>(
    null,
  );
  const [audit, setAudit] = useState<AuditVerification | null>(null);
  const [auditBusy, setAuditBusy] = useState(false);

  const queue = useQuery({
    queryKey: ["moderation"],
    queryFn: () => api<{ items: ModerationReport[] }>("/moderation/reports", token),
  });

  async function transition(report: ModerationReport, target: string): Promise<void> {
    setFailure("");
    setMessage("");
    try {
      const result = await api<{ status: string }>(
        `/moderation/reports/${report.id}/transition`,
        token,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            target,
            rationale: rationale.trim().length >= 10 ? rationale : `Moderator action: ${target}.`,
            evidence_verified: target === "NOTICE_SENT" || report.evidence_verified,
          }),
        },
      );
      setMessage(`Report ${report.id.slice(0, 8)} transitioned to ${result.status}.`);
      await cache.invalidateQueries({ queryKey: ["moderation"] });
    } catch (requestError) {
      setFailure(
        requestError instanceof Error ? requestError.message : "Transition was not allowed.",
      );
    }
  }

  async function inspect(report: ModerationReport): Promise<void> {
    setFailure("");
    if (review?.id === report.id) {
      setReview(null);
      return;
    }
    try {
      const detail = await api<{ narrative: string; evidence: string }>(
        `/moderation/reports/${report.id}`,
        token,
      );
      setReview({ id: report.id, ...detail });
    } catch (requestError) {
      setFailure(
        requestError instanceof Error ? requestError.message : "Restricted material is unavailable.",
      );
    }
  }

  async function verifyAudit(): Promise<void> {
    setAuditBusy(true);
    setFailure("");
    try {
      const res = await api<AuditVerification>("/audit/verify", token);
      setAudit(res);
    } catch (err) {
      setFailure(err instanceof Error ? err.message : "Audit verification failed.");
    } finally {
      setAuditBusy(false);
    }
  }

  const next: Record<string, string> = {
    REPORTED: "UNDER_REVIEW",
    UNDER_REVIEW: "NOTICE_SENT",
    NOTICE_SENT: "CONFIRMED",
    CONFIRMED: "BLACKLISTED",
  };

  return (
    <Page
      title={user.role === "SYSTEM_ADMIN" ? "Trust, safety & audit" : "Moderation queue"}
      subtitle="Restricted evidence is decrypted on demand and every state transition requires independent gates."
      eyebrow="Governance"
    >
      <div className="stack">
        {user.role === "SYSTEM_ADMIN" && (
          <section className="panel panel--elevated">
            <h2>Audit hash-chain integrity</h2>
            <p className="muted">
              Verify cryptographic continuity across every recorded security and moderation event.
            </p>
            <button type="button" disabled={auditBusy} onClick={verifyAudit}>
              {auditBusy ? "Verifying chain…" : "Verify audit chain"}
            </button>
            {audit && (
              <Alert
                variant={audit.valid ? "ok" : "error"}
                message={
                  audit.valid
                    ? `Audit chain verified (${audit.checked} entries intact).`
                    : `Integrity break detected at entry ${audit.first_broken_id} (checked ${audit.checked}).`
                }
              />
            )}
          </section>
        )}

        <section className="panel">
          <h2>Moderation queue</h2>
          <p className="muted">
            Acting as {user.email}. Opening restricted evidence is logged to the audit chain.
          </p>
          <label htmlFor="mod-rationale">Decision rationale (recorded in audit log)</label>
          <input
            id="mod-rationale"
            minLength={10}
            value={rationale}
            onChange={(event) => setRationale(event.target.value)}
          />
          {queue.isPending && <p role="status">Loading restricted queue…</p>}
          {queue.error && <Alert variant="error" message={queue.error.message} />}
          {queue.data?.items.length === 0 && <p className="muted">No reports await review.</p>}
          {queue.data?.items.map((report) => (
            <article className="share-row" key={report.id}>
              <div style={{ flex: 1 }}>
                <div className="row-actions">
                  <span className="badge badge--neutral">{report.status}</span>
                  <strong>{report.category}</strong>
                </div>
                <small>
                  Evidence SHA-256: <code>{report.evidence_hash.slice(0, 16)}…</code> · verified:{" "}
                  {report.evidence_verified ? "yes" : "no"}
                </small>
                {review?.id === report.id && (
                  <div className="restricted-evidence">
                    <strong>Restricted review material</strong>
                    <p>{review.narrative}</p>
                    <pre>{review.evidence}</pre>
                  </div>
                )}
              </div>
              <div className="row-actions">
                <button className="secondary" type="button" onClick={() => inspect(report)}>
                  {review?.id === report.id ? "Hide material" : "Review material"}
                </button>
                {next[report.status] && (
                  <button type="button" onClick={() => transition(report, next[report.status])}>
                    Move to {next[report.status].replace("_", " ")}
                  </button>
                )}
                {report.status !== "DISMISSED" && (
                  <button
                    className="danger"
                    type="button"
                    onClick={() => transition(report, "DISMISSED")}
                  >
                    Dismiss
                  </button>
                )}
              </div>
            </article>
          ))}
          {message && <Alert message={message} variant="ok" />}
          {failure && <Alert message={failure} variant="error" />}
        </section>
      </div>
    </Page>
  );
}

function IssuerWorkspace({ token }: { token: string }): JSX.Element {
  const cache = useQueryClient();
  const [candidateId, setCandidateId] = useState("");
  const [title, setTitle] = useState("");
  const [baseMinor, setBaseMinor] = useState("");
  const [currency, setCurrency] = useState("INR");
  const [verifyUrl, setVerifyUrl] = useState("");
  const [notice, setNotice] = useState("");
  const [failure, setFailure] = useState("");
  const [busy, setBusy] = useState(false);

  const issued = useQuery({
    queryKey: ["issued-offers"],
    queryFn: () => api<{ items: IssuedOffer[] }>("/issuer/offers", token),
  });

  async function issue(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setFailure("");
    setNotice("");
    setVerifyUrl("");
    setBusy(true);
    try {
      const result = await api<{ id: string; verify_path: string; note: string }>(
        "/issuer/offers",
        token,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            candidate_user_id: candidateId.trim(),
            title,
            base_minor: Number(baseMinor),
            currency,
          }),
        },
      );
      setVerifyUrl(`${window.location.origin}${result.verify_path}`);
      setNotice(`Signed offer issued. ${result.note}`);
      setTitle("");
      setBaseMinor("");
      await cache.invalidateQueries({ queryKey: ["issued-offers"] });
    } catch (requestError) {
      setFailure(
        requestError instanceof Error ? requestError.message : "Could not issue the offer.",
      );
    } finally {
      setBusy(false);
    }
  }

  async function revoke(offerId: string): Promise<void> {
    setFailure("");
    try {
      await api(`/issuer/offers/${offerId}/revoke`, token, { method: "POST" });
      setNotice(`Issued offer ${offerId.slice(0, 8)} revoked immediately.`);
      await cache.invalidateQueries({ queryKey: ["issued-offers"] });
    } catch (err) {
      setFailure(err instanceof Error ? err.message : "Could not revoke offer.");
    }
  }

  return (
    <Page
      title="Issuer console"
      subtitle="Sign authoritative offers with your company’s Ed25519 key and revoke them instantly if withdrawn."
      eyebrow="HR Administration"
    >
      <div className="grid grid--bento">
        <section className="panel panel--elevated">
          <h2>Issue signed offer</h2>
          <form onSubmit={issue}>
            <label htmlFor="candidate-id">Candidate User ID (UUID)</label>
            <input
              id="candidate-id"
              required
              minLength={36}
              maxLength={36}
              placeholder="xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx"
              value={candidateId}
              onChange={(event) => setCandidateId(event.target.value)}
            />
            <label htmlFor="offer-title">Role title</label>
            <input
              id="offer-title"
              required
              minLength={2}
              maxLength={120}
              placeholder="Senior Software Engineer"
              value={title}
              onChange={(event) => setTitle(event.target.value)}
            />
            <div className="field-grid">
              <div>
                <label htmlFor="base-minor">Annual base (minor units)</label>
                <input
                  id="base-minor"
                  type="number"
                  required
                  min="0"
                  max="10000000000"
                  inputMode="numeric"
                  value={baseMinor}
                  onChange={(event) => setBaseMinor(event.target.value)}
                />
              </div>
              <div>
                <label htmlFor="issue-currency">Currency</label>
                <select
                  id="issue-currency"
                  value={currency}
                  onChange={(event) => setCurrency(event.target.value)}
                >
                  <option>INR</option>
                  <option>USD</option>
                  <option>EUR</option>
                  <option>GBP</option>
                </select>
              </div>
            </div>
            <p className="muted">
              Example: ₹1,800,000 INR is entered as <code>180000000</code> paise. Domain ownership
              and signer key status are enforced server-side.
            </p>
            <button disabled={busy} type="submit">
              {busy ? "Signing record…" : "Sign & issue offer"}
            </button>
          </form>
          {notice && <Alert message={notice} variant="ok" />}
          {verifyUrl && (
            <div className="detail-box">
              <p>
                <strong>Public verification URL:</strong>{" "}
                <a href={verifyUrl} target="_blank" rel="noreferrer">
                  {verifyUrl}
                </a>
              </p>
              <CopyButton value={verifyUrl} label="Copy verification link" />
            </div>
          )}
          {failure && <Alert message={failure} variant="error" />}
        </section>

        <section className="panel">
          <h2>Company issued offers</h2>
          {issued.isPending && <p>Loading issued records…</p>}
          {issued.data?.items.length === 0 && (
            <p className="muted">No offers have been issued by your company yet.</p>
          )}
          {issued.data?.items.map((item) => (
            <article className="share-row" key={item.id}>
              <div>
                <div className="row-actions">
                  <span
                    className={`badge ${item.state === "REVOKED" ? "badge--red" : "badge--green"}`}
                  >
                    {item.state}
                  </span>
                  <strong>{item.title}</strong>
                </div>
                <small>
                  {item.issued_at
                    ? `Issued ${new Date(item.issued_at).toLocaleDateString()}`
                    : "Issued"}
                  {item.verify_path && (
                    <>
                      {" "}
                      · <Link to={item.verify_path}>Public status</Link>
                    </>
                  )}
                </small>
              </div>
              <div className="row-actions">
                {item.verify_path && (
                  <CopyButton
                    value={`${window.location.origin}${item.verify_path}`}
                    label="Copy link"
                  />
                )}
                {item.state !== "REVOKED" && (
                  <button className="danger" type="button" onClick={() => revoke(item.id)}>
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

function VerifierWorkspace({ token }: { token: string }): JSX.Element {
  const [identifier, setIdentifier] = useState("");
  const [matches, setMatches] = useState<Array<{
    status: string;
    category: string;
    decision_date: string;
  }> | null>(null);
  const [failure, setFailure] = useState("");
  const [busy, setBusy] = useState(false);

  async function lookup(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setFailure("");
    setBusy(true);
    try {
      const result = await api<{
        matches: Array<{ status: string; category: string; decision_date: string }>;
      }>(`/blacklist?identifier=${encodeURIComponent(identifier)}`, token);
      setMatches(result.matches);
    } catch (requestError) {
      setFailure(
        requestError instanceof Error
          ? requestError.message
          : "Could not complete the restricted lookup.",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <Page
      title="Restricted sender lookup"
      subtitle="Returns confirmed moderation status only—never raw report narratives or candidate evidence."
      eyebrow="Verifier Access"
    >
      <section className="panel panel--narrow panel--elevated">
        <form onSubmit={lookup}>
          <label htmlFor="sender-identifier">Company, recruiter, email, or phone</label>
          <input
            id="sender-identifier"
            required
            minLength={3}
            placeholder="sender@domain.example"
            value={identifier}
            onChange={(event) => setIdentifier(event.target.value)}
          />
          <button disabled={busy} type="submit">
            {busy ? "Querying…" : "Check restricted records"}
          </button>
        </form>
        {failure && <Alert variant="error" message={failure} />}
        {matches && (
          <div aria-live="polite" style={{ marginTop: "1rem" }}>
            <h2>Lookup result</h2>
            {matches.length === 0 ? (
              <Alert variant="ok" message="No confirmed restricted record was found." />
            ) : (
              matches.map((match, index) => (
                <article className="share-row" key={`${match.status}-${index}`}>
                  <span className="badge badge--red">{match.status}</span>
                  <p>
                    {match.category} · decision{" "}
                    {new Date(match.decision_date).toLocaleDateString()}
                  </p>
                </article>
              ))
            )}
          </div>
        )}
      </section>
    </Page>
  );
}

function RoleScreen({ user, token }: { user: User; token: string }): JSX.Element {
  if (user.role === "MODERATOR" || user.role === "SYSTEM_ADMIN") {
    return <ModeratorQueue token={token} user={user} />;
  }
  if (user.role === "HR_ADMIN") {
    return <IssuerWorkspace token={token} />;
  }
  if (user.role === "VERIFIER") {
    return <VerifierWorkspace token={token} />;
  }
  return <CandidateWorkspace token={token} user={user} />;
}

function PublicVerify(): JSX.Element {
  const { publicId = "" } = useParams();
  const result = useQuery({
    queryKey: ["public", publicId],
    queryFn: () =>
      api<{ status: string; company: string; issue_date: string; identity: string }>(
        `/verify/${publicId}`,
      ),
    retry: false,
  });

  const badgeClass =
    result.data?.status === "ACTIVE"
      ? "badge--green"
      : result.data?.status === "REVOKED"
        ? "badge--red"
        : "badge--yellow";

  return (
    <main className="public-page" id="main-content">
      <p className="eyebrow">OfferSecure · Cryptographic Verification</p>
      <h1>Issuer attestation status</h1>
      {result.isPending && <p role="status">Verifying Ed25519 signature…</p>}
      {result.error && <Alert variant="error" message="This verification link is unavailable." />}
      {result.data && (
        <section className="panel panel--elevated">
          <p>
            <span className={`badge ${badgeClass}`}>{result.data.status}</span>
          </p>
          <div className="kv-list">
            <div className="kv-item">
              <span>Issuing company</span>
              <strong>{result.data.company}</strong>
            </div>
            <div className="kv-item">
              <span>Issue date</span>
              <strong>{result.data.issue_date}</strong>
            </div>
            <div className="kv-item">
              <span>Candidate identity</span>
              <strong>{result.data.identity}</strong>
            </div>
          </div>
          <p className="muted">
            A valid cryptographic signature proves authentic issuance by the named company, not
            future employer intent.
          </p>
        </section>
      )}
    </main>
  );
}

function Workspace({
  token,
  user,
  signOut,
}: {
  token: string;
  user: User;
  signOut: () => void;
}): JSX.Element {
  const navigate = useNavigate();
  async function logout(): Promise<void> {
    await api<void>("/auth/logout", token, { method: "POST" }).catch(() => undefined);
    signOut();
    navigate("/");
  }

  return (
    <div className="app-shell">
      <a className="skip" href="#main-content">
        {copy.skip}
      </a>
      <aside className="sidebar">
        <div>
          <NavLink className="brand" to="/">
            <span className="brand-mark" aria-hidden="true">
              O
            </span>
            <span className="brand-text">
              <span>{copy.appName}</span>
              <small>Trust &amp; Pay Vault</small>
            </span>
          </NavLink>
          <nav className="sidebar-nav" aria-label="Primary navigation">
            {(user.role === "CANDIDATE" || user.role === "HR_ADMIN") && (
              <>
                <NavLink to="/">{copy.nav.verify}</NavLink>
                <NavLink to="/offers">{copy.nav.offers}</NavLink>
              </>
            )}
            {user.role === "CANDIDATE" && (
              <>
                <NavLink to="/passport">{copy.nav.passport}</NavLink>
                <NavLink to="/report">{copy.nav.reports}</NavLink>
                <NavLink to="/workspace">{copy.nav.account}</NavLink>
              </>
            )}
            {user.role !== "CANDIDATE" && (
              <NavLink to="/workspace">
                {user.role === "HR_ADMIN"
                  ? copy.nav.issuer
                  : user.role === "VERIFIER"
                    ? copy.nav.verifier
                    : copy.nav.moderation}
              </NavLink>
            )}
          </nav>
        </div>

        <div className="sidebar-footer">
          <div className="account-pill">
            <strong>{user.email}</strong>
            <span className="badge badge--neutral">{user.role}</span>
          </div>
          <button className="button-link" type="button" onClick={logout}>
            Sign out
          </button>
        </div>
      </aside>

      <Routes>
        <Route
          path="/"
          element={
            user.role === "CANDIDATE" || user.role === "HR_ADMIN" ? (
              <CheckOffer token={token} />
            ) : (
              <Navigate to="/workspace" />
            )
          }
        />
        <Route
          path="/offers"
          element={
            user.role === "CANDIDATE" || user.role === "HR_ADMIN" ? (
              <Offers token={token} />
            ) : (
              <Navigate to="/workspace" />
            )
          }
        />
        <Route
          path="/passport"
          element={user.role === "CANDIDATE" ? <Passport token={token} /> : <Navigate to="/workspace" />}
        />
        <Route
          path="/report"
          element={user.role === "CANDIDATE" ? <Report token={token} /> : <Navigate to="/workspace" />}
        />
        <Route path="/workspace" element={<RoleScreen user={user} token={token} />} />
        <Route path="*" element={<Navigate to="/" />} />
      </Routes>
    </div>
  );
}

function RootApp(): JSX.Element {
  const [session, setSession] = useState<{ token: string; user: User } | null>(null);
  useEffect(() => {
    let active = true;
    api<{ access_token: string }>("/auth/refresh", undefined, { method: "POST" })
      .then(async (answer) => {
        const user = await api<User>("/me", answer.access_token);
        if (active) setSession({ token: answer.access_token, user });
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);

  return session ? (
    <Workspace token={session.token} user={session.user} signOut={() => setSession(null)} />
  ) : (
    <Auth onReady={(token, user) => setSession({ token, user })} />
  );
}

const client = new QueryClient();
createRoot(document.getElementById("root")!).render(
  <ErrorBoundary>
    <QueryClientProvider client={client}>
      <BrowserRouter>
        <Routes>
          <Route path="/verify/:publicId" element={<PublicVerify />} />
          <Route path="/share/:token" element={<PublicShare />} />
          <Route path="*" element={<RootApp />} />
        </Routes>
      </BrowserRouter>
    </QueryClientProvider>
  </ErrorBoundary>,
);
