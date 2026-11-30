import { FormEvent, useState } from "react";
import { fraudApi, type CandidateBlacklistResponse, type User } from "../api";
import { EcosystemDirectory } from "../components/EcosystemDirectory";
import { Alert, CopyButton, KeyValueList, Page } from "../components/Ui";
import { useAsyncAction } from "../hooks/useAsyncAction";

/**
 * Candidate identity card (for receiving signed HR offers) and confirmed-blacklist sender screening tool.
 */
export function CandidateWorkspace({ token, user }: { token: string; user: User }): JSX.Element {
  const [identifier, setIdentifier] = useState("");
  const [result, setResult] = useState<CandidateBlacklistResponse | null>(null);
  const { busyKey, failure, run } = useAsyncAction();
  const busy = busyKey === "lookup";

  async function lookup(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    await run(
      "lookup",
      ({ signal }) => fraudApi.lookupCandidateBlacklist(token, identifier, signal),
      {
        fallback: "Lookup failed.",
        onSuccess: (res) => {
          setResult(res);
        },
      },
    );
  }

  return (
    <Page
      title="Identity & sender check"
      subtitle="Provide your Candidate User ID to trusted HR teams for signed offer issuance, or screen a sender before engaging."
      eyebrow="Account & Safety"
    >
      <div className="grid grid--two">
        <section className="panel">
          <h2>Your OfferSecure identity</h2>
          <KeyValueList
            items={[
              { label: "Account email", value: user.email },
              { label: "Role", value: user.role.replace("_", " ") },
              { label: "Candidate User ID", value: <code>{user.id}</code> },
            ]}
          />
          <CopyButton value={user.id} label="Copy Candidate User ID" />
        </section>

        <section className="panel panel--elevated">
          <h2>Screen a sender</h2>
          <p className="muted">
            Checks confirmed, moderated blacklist records using a server-derived hash.
          </p>
          <form onSubmit={lookup}>
            <label htmlFor="cand-sender">Company, recruiter, email, or phone</label>
            <input
              id="cand-sender"
              required
              minLength={3}
              placeholder="hr@example-company.com"
              value={identifier}
              onChange={(event) => setIdentifier(event.target.value)}
            />
            <button disabled={busy} type="submit">
              {busy ? "Screening…" : "Check sender"}
            </button>
          </form>
          {failure && <Alert variant="error" message={failure} />}
          {result && (
            <Alert message={result.message} variant={result.caution ? "error" : "ok"} />
          )}
        </section>
      </div>

      <EcosystemDirectory token={token} />
    </Page>
  );
}
