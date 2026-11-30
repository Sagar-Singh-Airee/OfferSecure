import { useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { api } from "../api";
import { Alert, LoadingSkeleton, useDocumentTitle } from "../components/Ui";

/**
 * Public unauthenticated verification page confirming whether an Ed25519-signed
 * offer public ID is ACTIVE, REVOKED, or INVALID without exposing candidate PII.
 */
export function PublicVerifyPage(): JSX.Element {
  useDocumentTitle("Issuer Attestation Verification");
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
      {result.isPending && <LoadingSkeleton count={3} label="Verifying Ed25519 signature…" />}
      {result.error && <Alert variant="error" message="This verification link is unavailable." />}
      {result.data && (
        <section className="panel panel--elevated">
          <p>
            <span className={`badge ${badgeClass}`}>{result.data.status}</span>
          </p>
          <dl className="kv-list">
            <div className="kv-item">
              <dt>Issuing company</dt>
              <dd>{result.data.company}</dd>
            </div>
            <div className="kv-item">
              <dt>Issue date</dt>
              <dd>{result.data.issue_date}</dd>
            </div>
            <div className="kv-item">
              <dt>Candidate identity</dt>
              <dd>{result.data.identity}</dd>
            </div>
          </dl>
          <p className="muted">
            A valid cryptographic signature proves authentic issuance by the named company, not
            future employer intent.
          </p>
        </section>
      )}
    </main>
  );
}
