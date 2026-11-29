import { FormEvent, useState } from "react";
import { api } from "../api";
import { EcosystemDirectory } from "../components/EcosystemDirectory";
import { Alert, Page } from "../components/Ui";

export function VerifierWorkspace({ token }: { token: string }): JSX.Element {
  const [identifier, setIdentifier] = useState("");
  const [matches, setMatches] = useState<Array<{
    status: string;
    category: string;
    decision_date: string;
  }> | null>(null);
  const [failure, setFailure] = useState("");
  const [busy, setBusy] = useState(false);

  async function lookup(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setFailure("");
    setBusy(true);
    try {
      const result = await api<{
        matches: Array<{ status: string; category: string; decision_date: string }>;
      }>(`/blacklist?identifier=${encodeURIComponent(identifier)}`, token);
      setMatches(result.matches);
    } catch (requestError) {
      setFailure(
        requestError instanceof Error
          ? requestError.message
          : "Could not complete the restricted lookup.",
      );
    } finally {
      setBusy(false);
    }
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
                  <span className="badge badge--red">{match.status}</span>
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
