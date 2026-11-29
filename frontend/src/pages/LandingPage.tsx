import { FormEvent, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { VaultHeroIllustration } from "../components/Illustrations";
import { copy } from "../copy";

export function LandingPage(): JSX.Element {
  const navigate = useNavigate();
  const [publicId, setPublicId] = useState("");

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
        <Link className="brand" to="/">
          <span className="brand-mark" aria-hidden="true">
            O
          </span>
          <span className="brand-text">
            <span>{copy.appName}</span>
            <small>Trust &amp; Pay Vault</small>
          </span>
        </Link>

        <nav className="landing-nav" aria-label="Public navigation">
          <a href="#features">Features</a>
          <a href="#how-it-works">How verification works</a>
          <a href="#public-verify">Verify offer</a>
          <Link className="button-link" to="/login">
            Sign in
          </Link>
          <Link className="button-primary" to="/login?mode=register">
            Create workspace
          </Link>
        </nav>
      </header>

      <main id="main-content">
        <section className="landing-hero">
          <div className="landing-hero-copy">
            <p className="eyebrow">Recruitment Offer Security &amp; Consent Platform</p>
            <h1>
              Verify offer authenticity.
              <br />
              Share compensation only on your terms.
            </h1>
            <p className="landing-lead">
              OfferSecure helps candidates detect fake or duplicate job offers, lets verified HR
              teams issue Ed25519-signed letters, enables field-scoped compensation sharing, and
              maintains an evidence-backed fraud reporting ledger.
            </p>
            <div className="landing-cta-row">
              <Link className="button-primary" to="/login?mode=register">
                Get started free
              </Link>
              <Link className="button-secondary" to="/login">
                Sign in to workspace
              </Link>
            </div>
            <p className="landing-disclaimer">
              A valid signature confirms document integrity from a registered issuer—never
              employment intent on its own.
            </p>
          </div>

          <div className="landing-hero-visual">
            <VaultHeroIllustration />
          </div>
        </section>

        <section className="landing-section" id="features">
          <div className="landing-section-head">
            <p className="eyebrow">Core Capabilities</p>
            <h2>Built for candidates, HR teams, and trust moderators</h2>
          </div>
          <div className="landing-grid-3">
            <article className="panel panel--elevated">
              <span className="badge badge--green">Detection</span>
              <h3>Fake &amp; Duplicate Offer Checks</h3>
              <p>
                Extracts employer, candidate, designation, dates, and compensation from uploaded
                PDFs/images. Computes SHA-256 fingerprints and SimHash-64 LSH bands to catch exact
                and near-duplicate templates, payment scams, and lookalike sender domains.
              </p>
            </article>
            <article className="panel panel--elevated">
              <span className="badge badge--neutral">Consent</span>
              <h3>Field-Scoped Pay Passport</h3>
              <p>
                Share only the fields you authorize—exact figures, ±10% approximate ranges, or
                employer/role only. Every share link has an explicit expiry, view cap, and one-click
                revocation, and compensation is never exposed on public verification pages.
              </p>
            </article>
            <article className="panel panel--elevated">
              <span className="badge badge--yellow">Accountability</span>
              <h3>Evidence-Backed Fraud &amp; Blacklist</h3>
              <p>
                Submit encrypted fraud reports with SHA-256 evidence hashes. Moderation requires
                independent review, corroboration, a notice window, and recorded rationale—never
                automated blacklisting from a single AI score.
              </p>
            </article>
          </div>
        </section>

        <section className="landing-section" id="how-it-works">
          <div className="landing-section-head">
            <p className="eyebrow">Architecture</p>
            <h2>How verification works end-to-end</h2>
          </div>
          <div className="landing-steps">
            <div className="panel">
              <span className="step-num">01</span>
              <h3>Upload or Issue</h3>
              <p>
                Candidates upload an offer PDF/image into an AES-256-GCM encrypted vault, or
                domain-verified HR teams issue an Ed25519-signed offer with PDF &amp; QR artifacts.
              </p>
            </div>
            <div className="panel">
              <span className="step-num">02</span>
              <h3>Inspect Signals</h3>
              <p>
                Deterministic checks score sender domain alignment, advance-fee red flags, missing
                fields, and exact/near duplicates—with optional Vertex AI plain-language summaries.
              </p>
            </div>
            <div className="panel">
              <span className="step-num">03</span>
              <h3>Consent &amp; Share</h3>
              <p>
                Generate a single-use or view-capped token for a specific recruiter or lender. Revoke
                access anytime; every view is recorded in the tamper-evident audit chain.
              </p>
            </div>
            <div className="panel">
              <span className="step-num">04</span>
              <h3>Verify &amp; Moderate</h3>
              <p>
                Public verification returns only issuer status, company, and date—protecting
                candidate identity and pay. Confirmed fraud goes through moderated notice &amp; appeals.
              </p>
            </div>
          </div>
        </section>

        <section className="landing-section" id="public-verify">
          <div className="panel panel--elevated landing-verify-box">
            <div>
              <p className="eyebrow">Public Offer Verification</p>
              <h2>Check a signed offer ID</h2>
              <p>
                Enter an issuer public ID from an OfferSecure certificate or QR code. Returns
                privacy-safe issuance status without exposing candidate identity or compensation.
              </p>
            </div>
            <form className="landing-verify-form" onSubmit={lookupOffer}>
              <label htmlFor="landing-public-id" className="skip">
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
    </div>
  );
}
