import { useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { sharesApi } from "../api";
import { Alert, KeyValueList, LoadingSkeleton, useDocumentTitle } from "../components/Ui";
import { copy } from "../copy";
import { formatMinor, toErrorMessage } from "../utils/format";

/**
 * Public consented Pay Passport viewer displaying only candidate-authorized fields
 * (exact, ±10% masked range, or hidden) until expiry, view-cap exhaustion, or revocation.
 */
export function PublicSharePage(): JSX.Element {
  useDocumentTitle("Pay Passport Record");
  const { token = "" } = useParams();
  const result = useQuery({
    queryKey: ["public-share", token],
    queryFn: ({ signal }) => sharesApi.redeemPublic(token, signal),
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
    <>
      <a className="skip" href="#main-content">
        {copy.skip}
      </a>
      <main className="public-page" id="main-content" tabIndex={-1}>
        <p className="eyebrow">OfferSecure · Pay Passport</p>
        <h1>Consented compensation record</h1>
        {result.isPending && <LoadingSkeleton count={3} label="Decrypting permitted fields…" />}
        {result.error && (
          <Alert
            variant="error"
            message={toErrorMessage(
              result.error,
              "This share link is expired, revoked, or unavailable.",
            )}
          />
        )}
        {result.data && (
          <section className="panel panel--elevated">
            <p className="muted">
              Only fields explicitly authorized by the candidate are disclosed below.
            </p>
            <KeyValueList
              items={Object.entries(result.data.fields).map(([name, value]) => ({
                id: name,
                label: name.replace(/_/g, " ").toUpperCase(),
                value: renderFieldValue(value),
              }))}
            />
          </section>
        )}
      </main>
    </>
  );
}
