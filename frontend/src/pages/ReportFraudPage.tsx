import { FormEvent, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { fraudApi, offersApi } from "../api";
import { FiledReportsPanel } from "../components/fraud/FiledReportsPanel";
import { Alert, Page } from "../components/Ui";
import { useAsyncAction } from "../hooks/useAsyncAction";
import { toErrorMessage } from "../utils/format";

/**
 * Evidence-backed fraud reporting form and appeal submission workspace.
 */
export function ReportFraudPage({ token }: { token: string }): JSX.Element {
  const cache = useQueryClient();
  const offers = useQuery({
    queryKey: ["offers"],
    queryFn: ({ signal }) => offersApi.list(token, undefined, signal),
  });
  const myReports = useQuery({
    queryKey: ["my-reports"],
    queryFn: ({ signal }) => fraudApi.listMyReports(token, signal),
  });
  const [category, setCategory] = useState("payment scam");
  const [identifier, setIdentifier] = useState("");
  const [offerId, setOfferId] = useState("");
  const [description, setDescription] = useState("");
  const [evidence, setEvidence] = useState("");
  const [appealDrafts, setAppealDrafts] = useState<Record<string, string>>({});
  const { busyKey, notice, failure, setNotice, setFailure, run } = useAsyncAction();
  const busy = busyKey !== null;

  async function submitAppeal(reportId: string): Promise<void> {
    const rationale = (appealDrafts[reportId] ?? "").trim();
    if (rationale.length < 10) {
      setFailure("Appeal rationale must be at least 10 characters.");
      return;
    }
    await run(
      `appeal:${reportId}`,
      ({ signal }) => fraudApi.appealReport(token, reportId, rationale, signal),
      {
        fallback: "Could not submit appeal.",
        onSuccess: async (updated) => {
          setNotice(`Appeal submitted for report ${updated.id.slice(0, 8)} (${updated.status}).`);
          await cache.invalidateQueries({ queryKey: ["my-reports"] });
        },
      },
    );
  }

  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    await run(
      "report",
      ({ signal }) =>
        fraudApi.submitReport(
          token,
          {
            category,
            identifier,
            offer_id: offerId || null,
            description,
            evidence,
          },
          signal,
        ),
      {
        fallback: "Could not file the report.",
        onSuccess: async (result) => {
          setNotice(
            `Report ${result.id.slice(0, 8)} logged (${result.status}). Evidence is SHA-256 hashed, encrypted, and gated for independent review.`,
          );
          setDescription("");
          setEvidence("");
          setOfferId("");
          await cache.invalidateQueries({ queryKey: ["my-reports"] });
        },
      },
    );
  }

  return (
    <Page
      title="Report suspected fraud"
      subtitle="Submissions are hashed, encrypted, and reviewed by independent moderators—never published as unverified accusations."
      eyebrow="Evidence-Backed Reporting"
    >
      <div className="grid grid--bento">
        <section className="panel panel--elevated">
          <h2>File a fraud report</h2>
          {offers.isError && (
            <Alert
              variant="error"
              message={toErrorMessage(offers.error, "Unable to load your vault offers for linking.")}
            />
          )}
          <form onSubmit={submit}>
            <label htmlFor="category">Fraud category</label>
            <select
              id="category"
              value={category}
              onChange={(event) => setCategory(event.target.value)}
            >
              <option value="payment scam">Upfront payment or deposit demand</option>
              <option value="impersonation">Company or recruiter impersonation</option>
              <option value="forged document">Forged or altered offer letter</option>
            </select>

            <label htmlFor="identifier">Sender identifier (company, email, or phone)</label>
            <input
              id="identifier"
              required
              minLength={3}
              placeholder="recruiter@suspicious-domain.example"
              value={identifier}
              onChange={(event) => setIdentifier(event.target.value)}
            />

            <label htmlFor="report-offer">Linked offer in your vault (optional)</label>
            <select
              id="report-offer"
              value={offerId}
              onChange={(event) => setOfferId(event.target.value)}
            >
              <option value="">None / external message</option>
              {offers.data?.items.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.filename} ({o.id.slice(0, 8)})
                </option>
              ))}
            </select>

            <label htmlFor="description">Incident summary</label>
            <textarea
              id="description"
              required
              minLength={10}
              placeholder="Describe what happened, including timelines and any payment or data requests."
              value={description}
              onChange={(event) => setDescription(event.target.value)}
            />

            <label htmlFor="evidence">Supporting evidence or reference</label>
            <textarea
              id="evidence"
              aria-describedby="evidence-safety-note"
              required
              minLength={4}
              placeholder="Paste message headers, transaction references, or offer identifiers."
              value={evidence}
              onChange={(event) => setEvidence(event.target.value)}
            />
            <p id="evidence-safety-note" className="muted">
              Never include passwords, PINs, or sensitive government ID numbers.
            </p>
            <button disabled={busy} type="submit">
              {busy ? "Encrypting & submitting…" : "Submit evidence-backed report"}
            </button>
          </form>
          {notice && <Alert message={notice} variant="ok" />}
          {failure && <Alert message={failure} variant="error" />}
        </section>

        <FiledReportsPanel
          myReports={myReports}
          appealDrafts={appealDrafts}
          busy={busy}
          onAppealDraftChange={(id, value) => setAppealDrafts((prev) => ({ ...prev, [id]: value }))}
          onSubmitAppeal={(id) => void submitAppeal(id)}
        />
      </div>
    </Page>
  );
}
