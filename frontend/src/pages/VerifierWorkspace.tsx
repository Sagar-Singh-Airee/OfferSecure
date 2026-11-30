import { FormEvent, useState } from "react";
import { fraudApi, type BlacklistMatch } from "../api";
import { EcosystemDirectory } from "../components/EcosystemDirectory";
import { Alert, Page, StatusBadge } from "../components/Ui";
import { useAsyncAction } from "../hooks/useAsyncAction";

/**
 * Restricted verifier workspace returning confirmed blacklist status and decision dates without exposing narratives.
 */
export function VerifierWorkspace({ token }: { token: string }): JSX.Element {
  const [identifier, setIdentifier] = useState("");
  const [matches, setMatches] = useState<BlacklistMatch[] | null>(null);
  const { busyKey, failure, run } = useAsyncAction();
  const busy = busyKey === "lookup";

  async function lookup(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    await run(
      "lookup",
      ({ signal }) => fraudApi.lookupVerifierBlacklist(token, identifier, signal),
      {
        fallback: "Could not complete the restricted lookup.",
        onSuccess: (result) => {
          setMatches(result.matches);
        },
      },
    );
  }

  return (
    <Page
      title="Restricted sender lookup"
      subtitle="Returns confirmed moderation status only—never raw report narratives or candidate evidence."
      eyebrow="Verifier Access"
    >
      <section className="panel panel--narrow panel--elevated">
        <form onSubmit={lookup}>
          <label htmlFor="sender-identifier">Company, recruiter, email, or phone</label>
          <input
            id="sender-identifier"
            required
            minLength={3}
            placeholder="sender@domain.example"
            value={identifier}
            onChange={(event) => setIdentifier(event.target.value)}
          />
          <button disabled={busy} type="submit">
            {busy ? "Querying…" : "Check restricted records"}
          </button>
        </form>
        {failure && <Alert variant="error" message={failure} />}
        {matches && (
          <div aria-live="polite" className="result-block">
            <h2>Lookup result</h2>
            {matches.length === 0 ? (
              <Alert variant="ok" message="No confirmed restricted record was found." />
            ) : (
              matches.map((match, index) => (
                <article className="share-row" key={`${match.status}-${index}`}>
                  <StatusBadge tone="red" label={match.status} />
                  <p className="meta-inline">
                    <span>{match.category}</span>
                    <span aria-hidden="true">·</span>
                    <span>Decision {new Date(match.decision_date).toLocaleDateString()}</span>
                  </p>
                </article>
              ))
            )}
          </div>
        )}
      </section>

      <EcosystemDirectory token={token} />
    </Page>
  );
}
