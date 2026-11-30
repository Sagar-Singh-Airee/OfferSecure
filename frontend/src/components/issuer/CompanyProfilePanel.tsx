import { FormEvent, useState } from "react";
import type { CompanyProfile } from "../../api";
import { Alert, ConfirmModal, CopyButton, KeyValueList, LoadingSkeleton, StatusBadge } from "../Ui";

interface CompanyProfilePanelProps {
  company: CompanyProfile | null;
  isLoading: boolean;
  isLoaded: boolean;
  isError?: boolean;
  errorMessage?: string;
  busy: string | null;
  onOnboard: (name: string, domain: string) => Promise<void>;
  onVerifyDomain: (simulateDemo: boolean) => Promise<void>;
  onRotateKey: (revokePrevious: boolean) => Promise<void>;
  onRevokeKey: () => Promise<void>;
}

function CompanyOnboardForm({
  busy,
  onOnboard,
}: {
  busy: string | null;
  onOnboard: (name: string, domain: string) => Promise<void>;
}): JSX.Element {
  const [companyName, setCompanyName] = useState("");
  const [companyDomain, setCompanyDomain] = useState("");

  async function handleSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    await onOnboard(companyName.trim(), companyDomain.trim());
  }

  return (
    <form onSubmit={handleSubmit}>
      <p className="muted">
        Register your company to generate an isolated Ed25519 signing key and DNS TXT
        verification token.
      </p>
      <div className="field-grid">
        <div>
          <label htmlFor="co-name">Legal company name</label>
          <input
            id="co-name"
            required
            minLength={2}
            maxLength={120}
            placeholder="Acme Robotics Pvt Ltd"
            value={companyName}
            onChange={(e) => setCompanyName(e.target.value)}
          />
        </div>
        <div>
          <label htmlFor="co-domain">Corporate domain</label>
          <input
            id="co-domain"
            required
            minLength={3}
            maxLength={120}
            placeholder="acmerobotics.example"
            value={companyDomain}
            onChange={(e) => setCompanyDomain(e.target.value)}
          />
        </div>
      </div>
      <button type="submit" disabled={busy === "onboard"}>
        {busy === "onboard" ? "Registering…" : "Onboard company & generate key"}
      </button>
    </form>
  );
}

function CompanyDnsVerificationBox({
  company,
  busy,
  onVerifyDomain,
}: {
  company: CompanyProfile;
  busy: string | null;
  onVerifyDomain: (simulateDemo: boolean) => Promise<void>;
}): JSX.Element {
  return (
    <div className="dns-box">
      <strong>DNS TXT Verification Record</strong>
      <div className="muted">
        Host: <code>{company.dns_txt_host}</code>
      </div>
      <div className="mono-inline">
        <code>{company.dns_txt_record}</code>
        <CopyButton value={company.dns_txt_record} label="Copy TXT" />
      </div>
      <div className="action-row">
        <button
          type="button"
          disabled={busy === "verify-dns"}
          onClick={() => void onVerifyDomain(false)}
        >
          {busy === "verify-dns" ? "Checking DNS…" : "Check live DNS TXT"}
        </button>
        <button
          className="secondary"
          type="button"
          disabled={busy === "verify-demo"}
          onClick={() => void onVerifyDomain(true)}
        >
          {busy === "verify-demo" ? "Simulating…" : "Simulate verification (Demo)"}
        </button>
      </div>
    </div>
  );
}

function CompanyKeyControls({
  busy,
  onRotateKey,
  onRevokeKey,
}: {
  busy: string | null;
  onRotateKey: (revokePrevious: boolean) => Promise<void>;
  onRevokeKey: () => Promise<void>;
}): JSX.Element {
  const [revokePreviousOnRotate, setRevokePreviousOnRotate] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);

  async function handleRotate(): Promise<void> {
    await onRotateKey(revokePreviousOnRotate);
    setRevokePreviousOnRotate(false);
  }

  async function handleConfirmedRevoke(): Promise<void> {
    await onRevokeKey();
    setConfirmOpen(false);
  }

  return (
    <div>
      <label className="checkbox-row" htmlFor="revoke-prev-keys">
        <input
          id="revoke-prev-keys"
          type="checkbox"
          checked={revokePreviousOnRotate}
          onChange={(e) => setRevokePreviousOnRotate(e.target.checked)}
        />
        <span>Revoke prior signing keys on rotation (emergency key compromise)</span>
      </label>
      <div className="action-row">
        <button
          className="secondary"
          type="button"
          disabled={busy === "rotate-key"}
          onClick={() => void handleRotate()}
        >
          {busy === "rotate-key" ? "Rotating…" : "Rotate signing key"}
        </button>
        <button
          className="secondary"
          type="button"
          disabled={busy === "revoke-key"}
          onClick={() => setConfirmOpen(true)}
        >
          {busy === "revoke-key" ? "Revoking…" : "Revoke signing key"}
        </button>
      </div>
      <ConfirmModal
        open={confirmOpen}
        title="Permanently revoke company signing key?"
        description="This immediately blocks new offer issuance and flags all offers signed by this company as revoked. This cannot be undone."
        confirmLabel="Revoke permanently"
        busy={busy === "revoke-key"}
        onConfirm={() => void handleConfirmedRevoke()}
        onCancel={() => setConfirmOpen(false)}
      />
    </div>
  );
}

/**
 * Renders HR issuer company onboarding, DNS TXT ownership verification,
 * and Ed25519 key rotation/revocation controls.
 */
export function CompanyProfilePanel({
  company,
  isLoading,
  isLoaded,
  isError = false,
  errorMessage,
  busy,
  onOnboard,
  onVerifyDomain,
  onRotateKey,
  onRevokeKey,
}: CompanyProfilePanelProps): JSX.Element {
  return (
    <section className="panel panel--elevated">
      <h2>Company profile &amp; domain ownership</h2>
      {isLoading && <LoadingSkeleton count={2} label="Loading company profile…" />}
      {isError && (
        <Alert
          variant="error"
          message={errorMessage ?? "Unable to load company profile."}
        />
      )}
      {isLoaded && !company && <CompanyOnboardForm busy={busy} onOnboard={onOnboard} />}

      {company && (
        <div className="company-status-grid">
          <KeyValueList
            items={[
              { label: "Company", value: company.name },
              { label: "Domain", value: company.domain },
              {
                label: "Domain Status",
                value: (
                  <StatusBadge
                    tone={company.domain_verified ? "green" : "yellow"}
                    label={company.domain_verified ? "Verified" : "Pending DNS TXT"}
                  />
                ),
              },
              {
                label: "Signing Key",
                value: (
                  <StatusBadge
                    tone={company.key_revoked ? "red" : "green"}
                    label={
                      company.key_revoked
                        ? "Revoked"
                        : `Active Ed25519 (v${company.key_version ?? 1})`
                    }
                  />
                ),
              },
            ]}
          />

          {!company.domain_verified && (
            <CompanyDnsVerificationBox company={company} busy={busy} onVerifyDomain={onVerifyDomain} />
          )}

          {company.key_revoked ? (
            <Alert
              variant="error"
              message="This company signing key is permanently revoked. New offer issuance is disabled."
            />
          ) : (
            <CompanyKeyControls busy={busy} onRotateKey={onRotateKey} onRevokeKey={onRevokeKey} />
          )}
        </div>
      )}
    </section>
  );
}
