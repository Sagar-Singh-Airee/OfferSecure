import { FormEvent, type KeyboardEvent, useId, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { MIN_PASSWORD_LENGTH } from "../../../shared/constants";
import { authApi, type User } from "../api";
import { Alert, useDocumentTitle } from "../components/Ui";
import { copy } from "../copy";
import {
  firebaseEnabled,
  firebaseGoogleIdToken,
  firebasePasswordIdToken,
  googleSignInEnabled,
} from "../firebase";
import { useAsyncAction } from "../hooks/useAsyncAction";
import { passwordStrength } from "../utils/format";

const DEMO_ACCOUNTS = [
  { label: "Candidate (Alice)", email: "alice@example.test" },
  { label: "HR Issuer (Acme)", email: "hr@acme.test" },
  { label: "Verifier", email: "verifier@example.test" },
  { label: "Moderator", email: "moderator@example.test" },
  { label: "System Admin", email: "admin@example.test" },
] as const;

function GoogleSsoSection({
  busy,
  onContinue,
}: {
  busy: boolean;
  onContinue: () => void;
}): JSX.Element {
  return (
    <>
      <button className="secondary google-btn" type="button" disabled={busy} onClick={onContinue}>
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
  );
}

function PasswordField({
  registering,
  password,
  invalid,
  errorId,
  onChange,
}: {
  registering: boolean;
  password: string;
  invalid: boolean;
  errorId?: string;
  onChange: (next: string) => void;
}): JSX.Element {
  const [showPassword, setShowPassword] = useState(false);
  const strengthId = useId();
  const strength = useMemo(() => passwordStrength(password), [password]);
  const describedBy = [registering ? strengthId : null, invalid ? errorId : null]
    .filter(Boolean)
    .join(" ") || undefined;

  return (
    <div className="auth-field">
      <div className="auth-label-row">
        <label htmlFor="password">Password</label>
        <button
          type="button"
          className="auth-visibility-btn"
          aria-pressed={showPassword}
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
        aria-invalid={invalid || undefined}
        aria-describedby={describedBy}
        placeholder={
          registering
            ? `Create a ${MIN_PASSWORD_LENGTH}+ character passphrase`
            : "Enter your password"
        }
        minLength={MIN_PASSWORD_LENGTH}
        required
        value={password}
        onChange={(event) => onChange(event.target.value)}
      />
      {registering && (
        <div id={strengthId} className="password-strength" aria-live="polite">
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
          <span className={`strength-label strength-label--${strength.tone}`}>{strength.label}</span>
        </div>
      )}
    </div>
  );
}

function DemoAccountsHelper({ onSelect }: { onSelect: (email: string) => void }): JSX.Element | null {
  const demoVisible = !firebaseEnabled && (import.meta.env.DEV || import.meta.env.VITE_DEMO_MODE === "true");
  if (!demoVisible) return null;

  return (
    <details className="auth-demo-helper">
      <summary>Explore pre-seeded demo roles</summary>
      <div className="auth-demo-grid">
        {DEMO_ACCOUNTS.map((acct) => (
          <button
            key={acct.email}
            type="button"
            className="secondary auth-demo-chip"
            onClick={() => onSelect(acct.email)}
          >
            {acct.label}
          </button>
        ))}
      </div>
    </details>
  );
}

function AuthModeTabs({
  registering,
  signInTabRef,
  registerTabRef,
  onKeyDown,
  onSelectMode,
}: {
  registering: boolean;
  signInTabRef: React.RefObject<HTMLButtonElement>;
  registerTabRef: React.RefObject<HTMLButtonElement>;
  onKeyDown: (event: KeyboardEvent<HTMLButtonElement>) => void;
  onSelectMode: (registering: boolean) => void;
}): JSX.Element {
  return (
    <div className="auth-tabs" role="tablist" aria-label="Authentication mode">
      <button
        ref={signInTabRef}
        id="tab-signin"
        type="button"
        role="tab"
        aria-selected={!registering}
        aria-controls="auth-tabpanel"
        tabIndex={!registering ? 0 : -1}
        className={`auth-tab ${!registering ? "is-active" : ""}`}
        onKeyDown={onKeyDown}
        onClick={() => onSelectMode(false)}
      >
        Sign in
      </button>
      <button
        ref={registerTabRef}
        id="tab-register"
        type="button"
        role="tab"
        aria-selected={registering}
        aria-controls="auth-tabpanel"
        tabIndex={registering ? 0 : -1}
        className={`auth-tab ${registering ? "is-active" : ""}`}
        onKeyDown={onKeyDown}
        onClick={() => onSelectMode(true)}
      >
        Create account
      </button>
    </div>
  );
}

/**
 * Authentication entry page supporting credential sign-in, self-registration,
 * keyboard-accessible mode tabs, passphrase strength feedback, and optional Firebase SSO.
 */
export function AuthPage({ onReady }: { onReady: (token: string, user: User) => void }): JSX.Element {
  const [searchParams, setSearchParams] = useSearchParams();
  const [registering, setRegistering] = useState(searchParams.get("mode") === "register");
  useDocumentTitle(registering ? "Create Workspace" : "Sign In");
  const [role, setRole] = useState<"CANDIDATE" | "VERIFIER">("CANDIDATE");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const { busyKey, failure, clearMessages, run } = useAsyncAction();
  const busy = busyKey !== null;
  const authErrorId = useId();
  const signInTabRef = useRef<HTMLButtonElement>(null);
  const registerTabRef = useRef<HTMLButtonElement>(null);

  function switchMode(nextRegistering: boolean): void {
    setRegistering(nextRegistering);
    clearMessages();
    setSearchParams(nextRegistering ? { mode: "register" } : {}, { replace: true });
  }

  function handleTabKeyDown(event: KeyboardEvent<HTMLButtonElement>): void {
    if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
      event.preventDefault();
      const next = !registering;
      switchMode(next);
      (next ? registerTabRef : signInTabRef).current?.focus();
    } else if (event.key === "Home") {
      event.preventDefault();
      switchMode(false);
      signInTabRef.current?.focus();
    } else if (event.key === "End") {
      event.preventDefault();
      switchMode(true);
      registerTabRef.current?.focus();
    }
  }

  function fillDemoAccount(demoEmail: string): void {
    switchMode(false);
    setEmail(demoEmail);
    setPassword("demo-password-change-me");
  }

  async function completeFirebaseSignIn(
    idToken: string,
    signal: AbortSignal,
  ): Promise<{ accessToken: string; user: User }> {
    const answer = await authApi.firebaseExchange(idToken, signal);
    const user = await authApi.me(answer.access_token, signal);
    return { accessToken: answer.access_token, user };
  }

  async function continueWithGoogle(): Promise<void> {
    await run(
      "google",
      async ({ signal }) => completeFirebaseSignIn(await firebaseGoogleIdToken(), signal),
      {
        fallback: "Google sign-in could not be completed.",
        onSuccess: ({ accessToken, user }) => {
          onReady(accessToken, user);
        },
      },
    );
  }

  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    await run(
      "submit",
      async ({ signal }) => {
        if (firebaseEnabled) {
          return completeFirebaseSignIn(await firebasePasswordIdToken(email, password, registering), signal);
        }
        if (registering) {
          await authApi.register({ email, password, role }, signal);
        }
        const signIn = await authApi.login({ email, password }, signal);
        const user = await authApi.me(signIn.access_token, signal);
        return { accessToken: signIn.access_token, user };
      },
      {
        fallback: "Unable to continue.",
        onSuccess: ({ accessToken, user }) => {
          onReady(accessToken, user);
        },
      },
    );
  }

  const submitIdleLabel = registering ? "Create secure workspace" : "Sign in to workspace";
  const hasFailure = Boolean(failure);
  const errorTargetId = hasFailure ? authErrorId : undefined;

  return (
    <div className="auth-shell">
      <a className="skip" href="#main-content">
        {copy.skip}
      </a>
      <header className="auth-topbar">
        <Link className="brand" to="/">
          <span className="brand-mark" aria-hidden="true">
            O
          </span>
          <span className="brand-wordmark">{copy.appName}</span>
        </Link>
        <Link className="auth-back-link" to="/">
          Back to overview
        </Link>
      </header>

      <main className="auth-center" id="main-content" tabIndex={-1}>
        <section className="auth-card" aria-labelledby="auth-heading">
          <AuthModeTabs
            registering={registering}
            signInTabRef={signInTabRef}
            registerTabRef={registerTabRef}
            onKeyDown={handleTabKeyDown}
            onSelectMode={switchMode}
          />

          <div
            id="auth-tabpanel"
            role="tabpanel"
            aria-labelledby={registering ? "tab-register" : "tab-signin"}
          >
            <div className="auth-card-head">
              <h1 id="auth-heading">
                {registering ? "Create your OfferSecure workspace" : "Welcome back"}
              </h1>
              <p className="auth-subtitle">
                {registering
                  ? "Inspect offer letters, verify cryptographic signatures, and share compensation on your terms."
                  : "Sign in to access your offer vault, verification reports, and Pay Passports."}
              </p>
            </div>

            {googleSignInEnabled && (
              <GoogleSsoSection busy={busy} onContinue={() => void continueWithGoogle()} />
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
                  aria-invalid={hasFailure || undefined}
                  aria-describedby={errorTargetId}
                  placeholder="you@company.com"
                  required
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                />
              </div>

              <PasswordField
                registering={registering}
                password={password}
                invalid={hasFailure}
                errorId={errorTargetId}
                onChange={setPassword}
              />

              <button className="auth-submit-btn" disabled={busy} type="submit">
                {busy ? "Authenticating…" : submitIdleLabel}
              </button>
            </form>

            {failure && (
              <div id={authErrorId}>
                <Alert message={failure} variant="error" />
              </div>
            )}
          </div>

          <DemoAccountsHelper onSelect={fillDemoAccount} />

          <div className="auth-trust-footer">
            <span className="auth-lock-note">
              {firebaseEnabled
                ? "Firebase ID token verification active"
                : "Bcrypt hashed credentials · HttpOnly rotating refresh cookie"}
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
