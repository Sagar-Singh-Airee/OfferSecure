import { useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { api } from "../api";
import { Alert, LoadingSkeleton, useDocumentTitle } from "../components/Ui";
import { formatMinor } from "../utils/format";

/**
 * Public consented Pay Passport viewer displaying only candidate-authorized fields
 * (exact, ±10% masked range, or hidden) until expiry, view-cap exhaustion, or revocation.
 */
export function PublicSharePage(): JSX.Element {
  useDocumentTitle("Pay Passport Record");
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
      {result.isPending && <LoadingSkeleton count={3} label="Decrypting permitted fields…" />}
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
          <dl className="kv-list">
            {Object.entries(result.data.fields).map(([name, value]) => (
              <div className="kv-item" key={name}>
                <dt>{name.replace(/_/g, " ").toUpperCase()}</dt>
                <dd>{renderFieldValue(value)}</dd>
              </div>
            ))}
          </dl>
        </section>
      )}
    </main>
  );
}
