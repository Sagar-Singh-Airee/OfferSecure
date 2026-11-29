import { FormEvent, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type Offer, type UserReport } from "../api";
import { Alert, LoadingSkeleton, Page } from "../components/Ui";

export function ReportFraudPage({ token }: { token: string }): JSX.Element {
  const cache = useQueryClient();
  const offers = useQuery({
    queryKey: ["offers"],
    queryFn: () => api<{ items: Offer[] }>("/offers", token),
  });
  const myReports = useQuery({
    queryKey: ["my-reports"],
    queryFn: () => api<{ items: UserReport[] }>("/reports", token),
  });
  const [category, setCategory] = useState("payment scam");
  const [identifier, setIdentifier] = useState("");
  const [offerId, setOfferId] = useState("");
  const [description, setDescription] = useState("");
  const [evidence, setEvidence] = useState("");
  const [appealDrafts, setAppealDrafts] = useState<Record<string, string>>({});
  const [notice, setNotice] = useState("");
  const [failure, setFailure] = useState("");
  const [busy, setBusy] = useState(false);

  async function submitAppeal(reportId: string): Promise<void> {
    const rationale = (appealDrafts[reportId] ?? "").trim();
    if (rationale.length < 10) {
      setFailure("Appeal rationale must be at least 10 characters.");
      return;
    }
    setBusy(true);
    setFailure("");
    setNotice("");
    try {
      const updated = await api<{ id: string; status: string }>(
        `/reports/${reportId}/appeal`,
        token,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ rationale }),
        },
      );
      setNotice(`Appeal submitted for report ${updated.id.slice(0, 8)} (${updated.status}).`);
      await cache.invalidateQueries({ queryKey: ["my-reports"] });
    } catch (err) {
      setFailure(err instanceof Error ? err.message : "Could not submit appeal.");
    } finally {
      setBusy(false);
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setFailure("");
    setNotice("");
    setBusy(true);
    try {
      const result = await api<{ id: string; status: string }>("/reports", token, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          category,
          identifier,
          offer_id: offerId || null,
          description,
          evidence,
        }),
      });
      setNotice(
        `Report ${result.id.slice(0, 8)} logged (${result.status}). Evidence is SHA-256 hashed, encrypted, and gated for independent review.`,
      );
      setDescription("");
      setEvidence("");
      setOfferId("");
      await cache.invalidateQueries({ queryKey: ["my-reports"] });
    } catch (requestError) {
      setFailure(
        requestError instanceof Error ? requestError.message : "Could not file the report.",
      );
    } finally {
      setBusy(false);
    }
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
              required
              minLength={4}
              placeholder="Paste message headers, transaction references, or offer identifiers."
              value={evidence}
              onChange={(event) => setEvidence(event.target.value)}
            />
            <p className="muted">
              Never include passwords, PINs, or sensitive government ID numbers.
            </p>
            <button disabled={busy} type="submit">
              {busy ? "Encrypting & submitting…" : "Submit evidence-backed report"}
            </button>
          </form>
          {notice && <Alert message={notice} variant="ok" />}
          {failure && <Alert message={failure} variant="error" />}
        </section>

        <section className="panel">
          <h2>My filed reports</h2>
          {myReports.isPending && <LoadingSkeleton count={2} label="Loading your filed reports…" />}
          {myReports.data && myReports.data.items.length === 0 && (
            <p className="muted">You have not filed any fraud reports yet.</p>
          )}
          {myReports.data && myReports.data.items.length > 0 && (
            <div className="stack-list">
              {myReports.data.items.map((r) => (
                <div className="list-row" key={r.id}>
                  <div>
                    <strong>{r.category}</strong>
                    <div className="meta-inline">
                      <span>{r.status}</span>
                      <span aria-hidden="true">·</span>
                      <span>Filed {new Date(r.created_at).toLocaleDateString()}</span>
                      <span aria-hidden="true">·</span>
                      <code>{r.id.slice(0, 8)}</code>
                    </div>
                  </div>
                  {r.status === "BLACKLISTED" && (
                    <div className="row-actions">
                      <input
                        aria-label={`Appeal rationale for ${r.id}`}
                        placeholder="Appeal rationale (10+ chars)…"
                        value={appealDrafts[r.id] ?? ""}
                        onChange={(e) =>
                          setAppealDrafts((prev) => ({ ...prev, [r.id]: e.target.value }))
                        }
                      />
                      <button
                        className="secondary"
                        type="button"
                        disabled={busy}
                        onClick={() => void submitAppeal(r.id)}
                      >
                        Appeal
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </Page>
  );
}
