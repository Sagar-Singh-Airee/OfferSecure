import { FormEvent, useState } from "react";
import { api, type User } from "../api";
import { EcosystemDirectory } from "../components/EcosystemDirectory";
import { Alert, CopyButton, Page } from "../components/Ui";
import { useAsyncAction } from "../hooks/useAsyncAction";

/**
 * Candidate identity card (for receiving signed HR offers) and confirmed-blacklist sender screening tool.
 */
export function CandidateWorkspace({ token, user }: { token: string; user: User }): JSX.Element {
  const [identifier, setIdentifier] = useState("");
  const [result, setResult] = useState<{ caution: boolean; message: string } | null>(null);
  const { busyKey, failure, run } = useAsyncAction();
  const busy = busyKey === "lookup";

  async function lookup(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    await run(
      "lookup",
      async () => {
        const res = await api<{ caution: boolean; message: string }>(
          `/blacklist?identifier=${encodeURIComponent(identifier)}`,
          token,
        );
        setResult(res);
      },
      { fallback: "Lookup failed." },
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
          <dl className="kv-list">
            <div className="kv-item">
              <dt>Account email</dt>
              <dd>{user.email}</dd>
            </div>
            <div className="kv-item">
              <dt>Role</dt>
              <dd>{user.role.replace("_", " ")}</dd>
            </div>
            <div className="kv-item">
              <dt>Candidate User ID</dt>
              <dd>
                <code>{user.id}</code>
              </dd>
            </div>
          </dl>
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
