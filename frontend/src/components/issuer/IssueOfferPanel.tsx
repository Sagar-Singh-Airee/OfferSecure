import { FormEvent } from "react";
import { CURRENCIES } from "../../../../shared/constants";
import type { CompanyProfile } from "../../api";
import { CopyButton } from "../Ui";

interface IssueOfferPanelProps {
  company: CompanyProfile | null;
  candidateId: string;
  title: string;
  baseMinor: string;
  currency: string;
  verifyUrl: string;
  busy: boolean;
  onCandidateIdChange: (value: string) => void;
  onTitleChange: (value: string) => void;
  onBaseMinorChange: (value: string) => void;
  onCurrencyChange: (value: string) => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => Promise<void>;
}

/**
 * HR issuer signing form for generating Ed25519-attested offers for registered candidates.
 */
export function IssueOfferPanel({
  company,
  candidateId,
  title,
  baseMinor,
  currency,
  verifyUrl,
  busy,
  onCandidateIdChange,
  onTitleChange,
  onBaseMinorChange,
  onCurrencyChange,
  onSubmit,
}: IssueOfferPanelProps): JSX.Element {
  const canIssue = Boolean(company && !company.key_revoked && company.domain_verified);

  return (
    <section className="panel panel--elevated">
      <h2>Issue signed offer</h2>
      <form onSubmit={onSubmit}>
        <label htmlFor="candidate-id">Candidate User ID (UUID)</label>
        <input
          id="candidate-id"
          required
          minLength={36}
          maxLength={36}
          placeholder="xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx"
          value={candidateId}
          onChange={(e) => onCandidateIdChange(e.target.value)}
        />
        <label htmlFor="offer-title">Role title</label>
        <input
          id="offer-title"
          required
          minLength={2}
          maxLength={120}
          placeholder="Senior Software Engineer"
          value={title}
          onChange={(e) => onTitleChange(e.target.value)}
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
              placeholder="180000000"
              value={baseMinor}
              onChange={(e) => onBaseMinorChange(e.target.value)}
            />
          </div>
          <div>
            <label htmlFor="offer-currency">Currency</label>
            <select
              id="offer-currency"
              value={currency}
              onChange={(e) => onCurrencyChange(e.target.value)}
            >
              {CURRENCIES.map((code) => (
                <option key={code} value={code}>
                  {code}
                </option>
              ))}
            </select>
          </div>
        </div>
        <button type="submit" disabled={busy || !canIssue}>
          {busy ? "Signing…" : "Sign & issue offer"}
        </button>
        {company && !company.domain_verified && !company.key_revoked && (
          <p className="muted">Verify your company domain via DNS TXT above before signing offers.</p>
        )}
      </form>

      {verifyUrl && (
        <div className="share-result">
          <strong>Public verification link</strong>
          <div className="mono-inline">
            <code>{verifyUrl}</code>
            <CopyButton value={verifyUrl} label="Copy URL" />
          </div>
        </div>
      )}
    </section>
  );
}
