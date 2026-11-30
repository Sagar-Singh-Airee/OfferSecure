import { useQuery } from "@tanstack/react-query";
import { fraudApi } from "../api";
import { toErrorMessage } from "../utils/format";
import { Alert, EmptyState, LoadingSkeleton, StatusBadge } from "./Ui";

/**
 * Displays verified company issuers and non-PII confirmed fraud blacklist advisories
 * to give candidates and verifiers ecosystem-wide transparency without exposing PII.
 */
export function EcosystemDirectory({ token }: { token: string }): JSX.Element {
  const directory = useQuery({
    queryKey: ["directory-summary"],
    queryFn: ({ signal }) => fraudApi.getDirectorySummary(token, signal),
  });

  return (
    <section className="grid grid--two spacer-top" aria-label="Ecosystem trust directory">
      <div className="panel">
        <h2>Verified company issuers</h2>
        <p className="muted">
          Domains verified via DNS TXT with active Ed25519 signing keys.
        </p>
        {directory.isLoading && <LoadingSkeleton count={2} label="Loading verified issuers…" />}
        {directory.isError && (
          <Alert
            variant="error"
            message={toErrorMessage(directory.error, "Could not load verified issuers.")}
          />
        )}
        {directory.data && directory.data.verified_companies.length === 0 && (
          <EmptyState message="No active domain-verified issuers registered yet." />
        )}
        {directory.data && directory.data.verified_companies.length > 0 && (
          <div className="stack-list">
            {directory.data.verified_companies.map((company) => (
              <div className="list-row" key={company.id}>
                <div>
                  <strong>{company.name}</strong>
                  <p className="meta-inline">
                    <span className="mono">{company.domain}</span>
                    <span aria-hidden="true">·</span>
                    <span className="mono">Key v{company.key_version}</span>
                  </p>
                </div>
                <StatusBadge tone="green" icon="✓" label="Active issuer" />
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="panel">
        <h2>Confirmed fraud advisories</h2>
        <p className="muted">
          Corroborated, moderated blacklist entries only. Reporter identities and raw narratives stay confidential.
        </p>
        {directory.isLoading && <LoadingSkeleton count={2} label="Loading fraud advisories…" />}
        {directory.isError && (
          <Alert
            variant="error"
            message={toErrorMessage(directory.error, "Could not load confirmed fraud advisories.")}
          />
        )}
        {directory.data && directory.data.blacklist_advisories.length === 0 && (
          <EmptyState message="No confirmed blacklist advisories are active right now." />
        )}
        {directory.data && directory.data.blacklist_advisories.length > 0 && (
          <div className="stack-list">
            {directory.data.blacklist_advisories.map((entry) => (
              <div className="list-row" key={entry.reference_id}>
                <div>
                  <strong>{entry.category}</strong>
                  <p className="meta-inline">
                    <span className="mono">Ref {entry.reference_id}</span>
                    <span aria-hidden="true">·</span>
                    <span>{entry.corroborated_reports} corroborated reports</span>
                    <span aria-hidden="true">·</span>
                    <span>{new Date(entry.decision_date).toLocaleDateString()}</span>
                  </p>
                </div>
                <StatusBadge tone="red" label={entry.status} />
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
