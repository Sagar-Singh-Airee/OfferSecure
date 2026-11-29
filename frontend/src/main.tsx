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
  useSearchParams,
} from "react-router-dom";
import {
  api,
  type Assessment,
  type Offer,
  type OfferDetail,
  type Share,
  type Signal,
  type SignalsResponse,
  type User,
  type UserReport,
} from "./api";
import { EmptyVaultIllustration } from "./components/Illustrations";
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
import {
  firebaseEnabled,
  firebaseGoogleIdToken,
  firebasePasswordIdToken,
  googleSignInEnabled,
} from "./firebase";
import { AccountSettings } from "./pages/AccountSettings";
import { AdminDashboard } from "./pages/AdminDashboard";
import { IssuerDashboard } from "./pages/IssuerDashboard";
import { LandingPage } from "./pages/LandingPage";
import { ModeratorDashboard } from "./pages/ModeratorDashboard";
import { OfferDetailPage } from "./pages/OfferDetailPage";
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

function passwordStrength(password: string): { label: string; score: number; tone: string } {
  if (!password) return { label: "Minimum 12 characters", score: 0, tone: "muted" };
  let score = 0;
  if (password.length >= 12) score += 1;
  if (password.length >= 16) score += 1;
  if (/[A-Z]/.test(password) && /[a-z]/.test(password)) score += 1;
  if (/\d/.test(password) && /[^A-Za-z0-9]/.test(password)) score += 1;
  if (score <= 1) return { label: "Needs at least 12 characters & mixed case", score: 1, tone: "bad" };
  if (score === 2) return { label: "Fair — add numbers or symbols", score: 2, tone: "warn" };
  if (score === 3) return { label: "Strong passphrase", score: 3, tone: "ok" };
  return { label: "Excellent passphrase", score: 4, tone: "ok" };
}

function Auth({ onReady }: { onReady: (token: string, user: User) => void }): JSX.Element {
  const [searchParams, setSearchParams] = useSearchParams();
  const [registering, setRegistering] = useState(searchParams.get("mode") === "register");
  const [role, setRole] = useState<"CANDIDATE" | "VERIFIER">("CANDIDATE");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  const strength = useMemo(() => passwordStrength(password), [password]);

  function switchMode(nextRegistering: boolean): void {
    setRegistering(nextRegistering);
    setMessage("");
    setSearchParams(nextRegistering ? { mode: "register" } : {}, { replace: true });
  }

  async function completeFirebaseSignIn(idToken: string): Promise<void> {
    const answer = await api<{ access_token: string }>("/auth/firebase/exchange", undefined, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id_token: idToken }),
    });
    const user = await api<User>("/me", answer.access_token);
    onReady(answer.access_token, user);
  }

  async function continueWithGoogle(): Promise<void> {
    setBusy(true);
    setMessage("");
    try {
      const idToken = await firebaseGoogleIdToken();
      await completeFirebaseSignIn(idToken);
    } catch (requestError) {
      setMessage(
        requestError instanceof Error ? requestError.message : "Google sign-in could not be completed.",
      );
    } finally {
      setBusy(false);
    }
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
    <div className="auth-shell">
      <header className="auth-topbar">
        <Link className="brand" to="/">
          <span className="brand-mark" aria-hidden="true">
            O
          </span>
          <span className="brand-text">
            <span>{copy.appName}</span>
            <small>Recruitment Offer Trust</small>
          </span>
        </Link>
        <Link className="auth-back-link" to="/">
          ← Back to overview
        </Link>
      </header>

      <main className="auth-center" id="main-content">
        <section className="auth-card" aria-labelledby="auth-heading">
          <div className="auth-tabs" role="tablist" aria-label="Authentication mode">
            <button
              type="button"
              role="tab"
              aria-selected={!registering}
              className={`auth-tab ${!registering ? "is-active" : ""}`}
              onClick={() => switchMode(false)}
            >
              Sign in
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={registering}
              className={`auth-tab ${registering ? "is-active" : ""}`}
              onClick={() => switchMode(true)}
            >
              Create account
            </button>
          </div>

          <div className="auth-card-head">
            <h1 id="auth-heading">
              {registering ? "Create your OfferSecure workspace" : "Welcome back"}
            </h1>
            <p className="auth-subtitle">
              {registering
                ? "Inspect offer letters, verify cryptographic signatures, and share compensation on your terms."
                : "Sign in to access your offer vault, verification reports, and pay passports."}
            </p>
          </div>

          {googleSignInEnabled && (
            <>
              <button
                className="secondary google-btn"
                type="button"
                disabled={busy}
                onClick={() => void continueWithGoogle()}
              >
                <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
                  <path
                    fill="#4285F4"
                    d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17z"
                  />
                  <path
                    fill="#34A853"
                    d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24z"
                  />
                  <path
                    fill="#FBBC05"
                    d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14z"
                  />
                  <path
                    fill="#EA4335"
                    d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96z"
                  />
                </svg>
                Continue with Google
              </button>
              <div className="oauth-divider">
                <span>or continue with email</span>
              </div>
            </>
          )}

          <form className="auth-form" onSubmit={submit}>
            {registering && !firebaseEnabled && (
              <div className="auth-field">
                <label htmlFor="auth-role">Workspace role</label>
                <select
                  id="auth-role"
                  value={role}
                  onChange={(event) => setRole(event.target.value as "CANDIDATE" | "VERIFIER")}
                >
                  <option value="CANDIDATE">Candidate — inspect offers &amp; share pay</option>
                  <option value="VERIFIER">Verifier — restricted sender checks</option>
                </select>
              </div>
            )}

            <div className="auth-field">
              <label htmlFor="email">Email address</label>
              <input
                id="email"
                type="email"
                autoComplete="email"
                placeholder="you@company.com"
                required
                value={email}
                onChange={(event) => setEmail(event.target.value)}
              />
            </div>

            <div className="auth-field">
              <div className="auth-label-row">
                <label htmlFor="password">Password</label>
                <button
                  type="button"
                  className="auth-visibility-btn"
                  onClick={() => setShowPassword(!showPassword)}
                  aria-label={showPassword ? "Hide password" : "Show password"}
                >
                  {showPassword ? "Hide" : "Show"}
                </button>
              </div>
              <input
                id="password"
                type={showPassword ? "text" : "password"}
                autoComplete={registering ? "new-password" : "current-password"}
                placeholder={registering ? "Create a 12+ character passphrase" : "Enter your password"}
                minLength={12}
                required
                value={password}
                onChange={(event) => setPassword(event.target.value)}
              />
              {registering && (
                <div className="password-strength" aria-live="polite">
                  <div className="password-strength-bars" aria-hidden="true">
                    {[1, 2, 3, 4].map((step) => (
                      <span
                        key={step}
                        className={`strength-bar ${
                          strength.score >= step ? `strength-bar--${strength.tone}` : ""
                        }`}
                      />
                    ))}
                  </div>
                  <span className={`strength-label strength-label--${strength.tone}`}>
                    {strength.label}
                  </span>
                </div>
              )}
            </div>

            <button className="auth-submit-btn" disabled={busy} type="submit">
              {busy
                ? "Authenticating…"
                : registering
                  ? "Create secure workspace"
                  : "Sign in to workspace"}
            </button>
          </form>

          {message && <Alert message={message} variant="error" />}

          <div className="auth-trust-footer">
            <span className="auth-lock-pill">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
                <path d="M7 11V7a5 5 0 0 1 10 0v4" />
              </svg>
              {firebaseEnabled
                ? "Firebase ID token verification active"
                : "Argon2id hashed · HttpOnly refresh session"}
            </span>
            <p className="auth-role-note">
              Privileged roles (HR Admin, Moderator, System Admin) are provisioned out-of-band.
            </p>
          </div>
        </section>
      </main>
    </div>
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

  const items = data.data?.items ?? [];
  const verifiedCount = items.filter((o) => o.trust_level === "GREEN").length;
  const flaggedCount = items.filter((o) => o.trust_level === "YELLOW" || o.trust_level === "RED").length;

  return (
    <Page
      title="Offer vault"
      subtitle="Every document you upload or receive from an HR issuer is encrypted at rest and scoped strictly to your account."
      eyebrow="Private History"
    >
      <div className="stats-row">
        <div className="stat-card">
          <span className="stat-label">Stored Offers</span>
          <strong className="stat-value">{data.data ? items.length : "—"}</strong>
        </div>
        <div className="stat-card">
          <span className="stat-label">Verified Green</span>
          <strong className="stat-value">{data.data ? verifiedCount : "—"}</strong>
        </div>
        <div className="stat-card">
          <span className="stat-label">Needs Review / Flagged</span>
          <strong className="stat-value">{data.data ? flaggedCount : "—"}</strong>
        </div>
      </div>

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
                {selected?.id === offer.id ? "Collapse" : "Quick inspect"}
              </button>
              <Link className="secondary" to={`/offers/${offer.id}`}>
                Full details
              </Link>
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
  const cache = useQueryClient();
  const offers = useQuery({
    queryKey: ["offers"],
    queryFn: () => api<{ items: Offer[] }>("/offers", token),
  });
  const myReports = useQuery({
    queryKey: ["my-reports"],
    queryFn: () => api<{ items: UserReport[] }>("/reports", token),
  });
  const [category, setCategory] = useState("payment scam");
  const [identifier, setIdentifier] = useState("");
  const [offerId, setOfferId] = useState("");
  const [description, setDescription] = useState("");
  const [evidence, setEvidence] = useState("");
  const [appealDrafts, setAppealDrafts] = useState<Record<string, string>>({});
  const [notice, setNotice] = useState("");
  const [failure, setFailure] = useState("");
  const [busy, setBusy] = useState(false);

  async function submitAppeal(reportId: string): Promise<void> {
    const rationale = (appealDrafts[reportId] ?? "").trim();
    if (rationale.length < 10) {
      setFailure("Appeal rationale must be at least 10 characters.");
      return;
    }
    setBusy(true);
    setFailure("");
    setNotice("");
    try {
      const updated = await api<{ id: string; status: string }>(
        `/reports/${reportId}/appeal`,
        token,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ rationale }),
        },
      );
      setNotice(`Appeal submitted for report ${updated.id.slice(0, 8)} (${updated.status}).`);
      await cache.invalidateQueries({ queryKey: ["my-reports"] });
    } catch (err) {
      setFailure(err instanceof Error ? err.message : "Could not submit appeal.");
    } finally {
      setBusy(false);
    }
  }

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
      await cache.invalidateQueries({ queryKey: ["my-reports"] });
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

      <section className="panel" style={{ marginTop: "1.5rem" }}>
        <h2>My filed reports</h2>
        {myReports.isPending && <LoadingSkeleton count={2} label="Loading your filed reports…" />}
        {myReports.data && myReports.data.items.length === 0 && (
          <p className="muted">You have not filed any fraud reports yet.</p>
        )}
        {myReports.data && myReports.data.items.length > 0 && (
          <div className="stack-list">
            {myReports.data.items.map((r) => (
              <div className="list-row" key={r.id}>
                <div>
                  <strong>{r.category}</strong>
                  <div className="muted">
                    Filed {new Date(r.created_at).toLocaleDateString()} · <code>{r.id.slice(0, 8)}</code>
                  </div>
                </div>
                <div className="row-actions">
                  <span className="badge badge--yellow">{r.status}</span>
                  {r.status === "BLACKLISTED" && (
                    <div className="row-actions">
                      <input
                        aria-label={`Appeal rationale for ${r.id}`}
                        placeholder="Appeal rationale (10+ chars)…"
                        value={appealDrafts[r.id] ?? ""}
                        onChange={(e) =>
                          setAppealDrafts((prev) => ({ ...prev, [r.id]: e.target.value }))
                        }
                      />
                      <button
                        className="secondary"
                        type="button"
                        disabled={busy}
                        onClick={() => void submitAppeal(r.id)}
                      >
                        Appeal
                      </button>
                    </div>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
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
    return <ModeratorDashboard token={token} user={user} />;
  }
  if (user.role === "HR_ADMIN") {
    return <IssuerDashboard token={token} />;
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
            {user.role === "SYSTEM_ADMIN" && <NavLink to="/admin">System Admin</NavLink>}
            <NavLink to="/account">Sessions &amp; Security</NavLink>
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
          path="/offers/:offerId"
          element={
            user.role === "CANDIDATE" || user.role === "HR_ADMIN" ? (
              <OfferDetailPage token={token} />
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
        <Route
          path="/admin"
          element={user.role === "SYSTEM_ADMIN" ? <AdminDashboard token={token} /> : <Navigate to="/workspace" />}
        />
        <Route
          path="/account"
          element={<AccountSettings token={token} user={user} onSignOut={() => void logout()} />}
        />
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

  if (session) {
    return <Workspace token={session.token} user={session.user} signOut={() => setSession(null)} />;
  }

  return (
    <Routes>
      <Route path="/" element={<LandingPage />} />
      <Route path="/login" element={<Auth onReady={(token, user) => setSession({ token, user })} />} />
      <Route path="*" element={<Navigate to="/" />} />
    </Routes>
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
