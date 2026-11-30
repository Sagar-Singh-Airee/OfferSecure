import { useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { issuerApi } from "../api";
import {
  Alert,
  KeyValueList,
  LoadingSkeleton,
  StatusBadge,
  useDocumentTitle,
} from "../components/Ui";
import { copy } from "../copy";
import { toErrorMessage } from "../utils/format";

/**
 * Public unauthenticated verification page confirming whether an Ed25519-signed
 * offer public ID is ACTIVE, REVOKED, or INVALID without exposing candidate PII.
 */
function resolveVerifyBadgeTone(status?: string): "green" | "red" | "yellow" {
  if (status === "ACTIVE") return "green";
  if (status === "REVOKED") return "red";
  return "yellow";
}

export function PublicVerifyPage(): JSX.Element {
  useDocumentTitle("Issuer Attestation Verification");
  const { publicId = "" } = useParams();
  const result = useQuery({
    queryKey: ["public", publicId],
    queryFn: ({ signal }) => issuerApi.verifyPublicOffer(publicId, signal),
    retry: false,
  });

  const badgeTone = resolveVerifyBadgeTone(result.data?.status);

  return (
    <>
      <a className="skip" href="#main-content">
        {copy.skip}
      </a>
      <main className="public-page" id="main-content" tabIndex={-1}>
        <p className="eyebrow">OfferSecure · Cryptographic Verification</p>
        <h1>Issuer attestation status</h1>
        {result.isPending && <LoadingSkeleton count={3} label="Verifying Ed25519 signature…" />}
        {result.error && (
          <Alert
            variant="error"
            message={toErrorMessage(result.error, "This verification link is unavailable.")}
          />
        )}
        {result.data && (
          <section className="panel panel--elevated">
            <p>
              <StatusBadge tone={badgeTone} label={result.data.status} />
            </p>
            <KeyValueList
              items={[
                { label: "Issuing company", value: result.data.company },
                { label: "Issue date", value: result.data.issue_date },
                { label: "Candidate identity", value: result.data.identity },
              ]}
            />
            <p className="muted">
              A valid cryptographic signature proves authentic issuance by the named company, not
              future employer intent.
            </p>
          </section>
        )}
      </main>
    </>
  );
}
