import { FormEvent, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useDocumentTitle } from "../components/Ui";
import { copy } from "../copy";

const HERO_IMAGE_URL = "/assets/images/hero_trust_vault_1795961118410.jpg";
const PASSPORT_IMAGE_URL = "/assets/images/showcase_pay_passport_1795961119169.jpg";

/**
 * Public marketing and verification landing page introducing OfferSecure's
 * integrity checks, Pay Passport controls, and public attestation lookup.
 */
export function LandingPage(): JSX.Element {
  useDocumentTitle("OfferSecure — Recruitment Offer Integrity & Consent", true);
  const navigate = useNavigate();
  const [publicId, setPublicId] = useState("");
  const [heroLoaded, setHeroLoaded] = useState(true);
  const [showcaseLoaded, setShowcaseLoaded] = useState(true);

  function lookupOffer(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    const trimmed = publicId.trim();
    if (!trimmed) return;
    navigate(`/verify/${encodeURIComponent(trimmed)}`);
  }

  return (
    <div className="landing-shell">
      <a className="skip" href="#main-content">
        {copy.skip}
      </a>

      <header className="landing-header">
        <Link className="landing-brand" to="/">
          {copy.appName}
        </Link>

        <nav className="landing-nav" aria-label="Public navigation">
          <a href="#capabilities">Capabilities</a>
          <a href="#workflow">How It Works</a>
          <a href="#public-verify">Verify Offer</a>
          <Link to="/login">Sign In</Link>
        </nav>

        <div className="landing-header-cta">
          <Link className="button-primary" to="/login?mode=register">
            Create Workspace
          </Link>
        </div>
      </header>

      <main id="main-content" tabIndex={-1}>
        <section className="landing-hero">
          <div className="landing-hero-copy">
            <p className="eyebrow">Recruitment Offer Security &amp; Consent</p>
            <h1>Verify offer authenticity. Share compensation strictly on your terms.</h1>
            <p className="landing-lead">
              OfferSecure detects forged and recycled job letters, lets verified HR teams sign
              official offers with Ed25519 keys, enforces field-scoped Pay Passports, and maintains
              a moderated fraud accountability ledger.
            </p>
            <div className="landing-cta-row">
              <Link className="button-primary" to="/login?mode=register">
                Create free workspace
              </Link>
              <Link className="button-link" to="/login">
                Sign in to existing account
              </Link>
            </div>
            <p className="landing-disclaimer">
              A cryptographic signature confirms authentic document issuance by the named company,
              never future employer intent.
            </p>
          </div>

          <figure className="landing-hero-media">
            {heroLoaded ? (
              <img
                src={HERO_IMAGE_URL}
                alt="Paper recruitment offer document resting beside a brushed steel cryptographic seal stamp on a limestone desk"
                referrerPolicy="no-referrer"
                onError={() => setHeroLoaded(false)}
              />
            ) : (
              <div className="media-fallback" role="img" aria-label="Cryptographic offer seal">
                <span>Ed25519 Verified Offer Seal</span>
              </div>
            )}
          </figure>
        </section>

        <section className="landing-strip" aria-label="Core security guarantees">
          <div className="landing-strip-grid">
            <div className="strip-cell">
              <strong className="mono">Ed25519</strong>
              <span>Domain-bound HR signatures &amp; key revocation</span>
            </div>
            <div className="strip-cell">
              <strong className="mono">SimHash-64</strong>
              <span>Cross-account duplicate &amp; template LSH detection</span>
            </div>
            <div className="strip-cell">
              <strong className="mono">AES-256-GCM</strong>
              <span>Per-owner AAD encrypted vault &amp; Pay Passport</span>
            </div>
            <div className="strip-cell">
              <strong className="mono">SHA-256</strong>
              <span>Tamper-evident append-only audit chain</span>
            </div>
          </div>
        </section>

        <section className="landing-section" id="capabilities">
          <div className="landing-section-head">
            <p className="eyebrow">Core Capabilities</p>
            <h2>Built for candidates, HR issuers, and trust moderators</h2>
          </div>

          <div className="landing-bento">
            <figure className="landing-showcase-media">
              {showcaseLoaded ? (
                <img
                  src={PASSPORT_IMAGE_URL}
                  alt="Precision frosted architectural glass layers representing selective compensation field disclosure"
                  referrerPolicy="no-referrer"
                  onError={() => setShowcaseLoaded(false)}
                />
              ) : (
                <div className="media-fallback" role="img" aria-label="Selective field disclosure layers">
                  <span>Field-Scoped Pay Passport</span>
                </div>
              )}
            </figure>

            <div className="capability-ledger">
              <article className="capability-row">
                <div className="capability-meta">
                  <span>01</span>
                  <span aria-hidden="true">·</span>
                  <span>Integrity &amp; Duplicate Screening</span>
                </div>
                <h3>Fake &amp; Duplicate Offer Checks</h3>
                <p>
                  Validates PDF, PNG, and JPEG magic bytes while rejecting active scripts. Extracts
                  employer, designation, dates, and compensation; runs SHA-256 exact and SimHash-64
                  LSH duplicate checks, upfront-payment scam detection, and domain verification.
                </p>
              </article>

              <article className="capability-row">
                <div className="capability-meta">
                  <span>02</span>
                  <span aria-hidden="true">·</span>
                  <span>Consented Compensation</span>
                </div>
                <h3>Field-Scoped Pay Passport</h3>
                <p>
                  Disclose base salary, bonus, and currency as exact figures, ±10% ranges, or
                  hidden fields. Every consent link enforces an expiry up to 30 days, a strict view
                  cap, single-display token custody, and instant revocation.
                </p>
              </article>

              <article className="capability-row">
                <div className="capability-meta">
                  <span>03</span>
                  <span aria-hidden="true">·</span>
                  <span>Moderated Governance</span>
                </div>
                <h3>Evidence-Backed Fraud &amp; Blacklist</h3>
                <p>
                  Encrypted reports bind SHA-256 evidence hashes. Blacklisting requires independent
                  moderator verification, multi-reporter corroboration, a mandatory notice window,
                  recorded rationale, and an appeal lifecycle.
                </p>
              </article>
            </div>
          </div>
        </section>

        <section className="landing-section" id="workflow">
          <div className="landing-section-head">
            <p className="eyebrow">Architecture</p>
            <h2>End-to-end verification flow</h2>
          </div>
          <div className="landing-steps">
            <div className="step-item">
              <span className="step-num">01. Upload or Issue</span>
              <h3>Encrypted Intake</h3>
              <p>
                Candidates upload letters into an owner-scoped vault, or DNS-verified HR teams issue
                signed offers with PDF &amp; QR artifacts.
              </p>
            </div>
            <div className="step-item">
              <span className="step-num">02. Inspect Signals</span>
              <h3>Deterministic Scoring</h3>
              <p>
                Transparent signals flag free-mail domains, advance-fee demands, and cross-account
                duplicates with optional plain-language guidance.
              </p>
            </div>
            <div className="step-item">
              <span className="step-num">03. Consent &amp; Share</span>
              <h3>Pay Passport Links</h3>
              <p>
                Generate single-display consent links for recruiters or lenders and revoke access in
                one click whenever negotiations close.
              </p>
            </div>
            <div className="step-item">
              <span className="step-num">04. Verify &amp; Moderate</span>
              <h3>Public Attestation</h3>
              <p>
                Public verification confirms issuer status and date without exposing candidate
                identity or salary; disputes route through moderated appeals.
              </p>
            </div>
          </div>
        </section>

        <section className="landing-section" id="public-verify">
          <div className="panel landing-verify-box">
            <div>
              <p className="eyebrow">Public Offer Verification</p>
              <h2>Check a signed offer ID</h2>
              <p className="muted">
                Enter an issuer public ID from an OfferSecure PDF or QR code to confirm issuance
                status without exposing personal or compensation data.
              </p>
            </div>
            <form className="landing-verify-form" onSubmit={lookupOffer}>
              <label htmlFor="landing-public-id" className="sr-only">
                Offer Public ID
              </label>
              <input
                id="landing-public-id"
                placeholder="e.g. off_01abc..."
                value={publicId}
                onChange={(event) => setPublicId(event.target.value)}
                required
              />
              <button className="button-primary" type="submit">
                Verify status
              </button>
            </form>
          </div>
        </section>
      </main>

      <footer className="landing-footer">
        <div className="landing-footer-inner">
          <span className="landing-brand">{copy.appName}</span>
          <div className="landing-footer-links">
            <a href="#capabilities">Capabilities</a>
            <a href="#workflow">How It Works</a>
            <a href="#public-verify">Verify Offer</a>
            <Link to="/login">Workspace Login</Link>
          </div>
        </div>
      </footer>
    </div>
  );
}
