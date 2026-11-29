import { useState } from "react";
import { Link } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { api, type Assessment, type Signal, type SignalsResponse } from "../api";
import { EmptyVaultIllustration } from "../components/Illustrations";
import { Alert, Page, RiskMeter, signalStatusMeta, TrustBadge } from "../components/Ui";
import { copy } from "../copy";
import { signalLabel } from "../utils/format";

function DocumentPicker({
  file,
  onChange,
}: {
  file: File | null;
  onChange: (next: File | null) => void;
}): JSX.Element {
  const [dragging, setDragging] = useState(false);
  return (
    <label
      className={`dropzone ${dragging ? "dropzone--active" : ""}`}
      htmlFor="offer-file"
      onDragOver={(event) => {
        event.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={(event) => {
        event.preventDefault();
        setDragging(false);
        onChange(event.dataTransfer.files.item(0));
      }}
    >
      <strong>{copy.upload.choose}</strong>
      <small>Drag and drop here, or browse from your device (PDF, PNG, JPEG · max 5 MB)</small>
      <input
        id="offer-file"
        type="file"
        accept="application/pdf,image/png,image/jpeg"
        onChange={(event) => onChange(event.target.files?.[0] ?? null)}
      />
      {file && (
        <small className="eyebrow" style={{ marginTop: "0.65rem" }}>
          Ready: {file.name} ({Math.max(1, Math.round(file.size / 1024))} KB)
        </small>
      )}
    </label>
  );
}

export function CheckOfferPage({ token }: { token: string }): JSX.Element {
  const cache = useQueryClient();
  const [file, setFile] = useState<File | null>(null);
  const [assessment, setAssessment] = useState<Assessment | null>(null);
  const [signals, setSignals] = useState<Signal[]>([]);
  const [offerId, setOfferId] = useState("");
  const [notice, setNotice] = useState("");
  const [failure, setFailure] = useState("");
  const [aiText, setAiText] = useState("");
  const [busy, setBusy] = useState(false);
  const [aiBusy, setAiBusy] = useState(false);

  async function assess(): Promise<void> {
    if (!file) {
      setFailure("Select a PDF, PNG, or JPEG document first.");
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      setFailure("This file exceeds the 5 MB upload limit.");
      return;
    }
    setBusy(true);
    setFailure("");
    setAiText("");
    setSignals([]);
    setNotice("Uploading and validating document bytes…");
    try {
      const form = new FormData();
      form.append("file", file);
      const created = await api<{ id: string }>("/offers", token, { method: "POST", body: form });
      setNotice("Evaluating deterministic risk signals…");
      const result = await api<Assessment>(`/offers/${created.id}/verify`, token, {
        method: "POST",
      });
      const breakdown = await api<SignalsResponse>(`/offers/${created.id}/signals`, token).catch(
        () => null,
      );
      setOfferId(created.id);
      setAssessment(result);
      setSignals(breakdown?.signals ?? []);
      setNotice("Assessment complete. Inspect the signal breakdown alongside.");
      await cache.invalidateQueries({ queryKey: ["offers"] });
    } catch (requestError) {
      setFailure(
        requestError instanceof Error ? requestError.message : "Unable to assess this offer.",
      );
      setNotice("");
    } finally {
      setBusy(false);
    }
  }

  async function aiExplain(): Promise<void> {
    if (!offerId) return;
    setAiBusy(true);
    setAiText("Drafting plain-language guidance from redacted signals…");
    try {
      const result = await api<{ summary: string; provider: string; disclaimer: string }>(
        `/offers/${offerId}/ai-explanation`,
        token,
        { method: "POST" },
      );
      setAiText(`${result.summary}\n\n${result.disclaimer}\nSource: ${result.provider}`);
    } catch (requestError) {
      setAiText(
        requestError instanceof Error ? requestError.message : "AI explanation is unavailable.",
      );
    } finally {
      setAiBusy(false);
    }
  }

  function reset(): void {
    setFile(null);
    setAssessment(null);
    setSignals([]);
    setOfferId("");
    setNotice("");
    setFailure("");
    setAiText("");
  }

  const duplicateSignal = signals.find((s) => s.name === "duplicate");
  const isDuplicate =
    duplicateSignal && (duplicateSignal.evidence === "exact" || duplicateSignal.evidence === "near");

  return (
    <Page title={copy.upload.title} subtitle={copy.upload.subtitle} eyebrow="Offer Integrity">
      <div className="grid grid--asymmetric">
        <section className="panel panel--elevated">
          <h2>Document ingestion</h2>
          <p className="muted">{copy.upload.instruction}</p>
          <DocumentPicker file={file} onChange={setFile} />
          <div className="row-actions">
            <button type="button" disabled={busy || !file} onClick={() => void assess()}>
              {busy ? copy.upload.checking : copy.upload.submit}
            </button>
            {(file || assessment) && (
              <button className="secondary" type="button" disabled={busy} onClick={reset}>
                Reset
              </button>
            )}
          </div>
          {notice && <Alert message={notice} variant={assessment ? "ok" : "info"} />}
          {failure && <Alert message={failure} variant="error" />}
        </section>

        <section className="panel" aria-live="polite">
          <h2>Risk breakdown</h2>
          {assessment ? (
            <>
              <TrustBadge value={assessment.trust_level} />
              <p className="risk-number">
                <strong>{assessment.risk_score}</strong> / 100 risk score
              </p>
              <RiskMeter score={assessment.risk_score} trust={assessment.trust_level} />
              {isDuplicate && (
                <Alert
                  variant="error"
                  message={
                    duplicateSignal.evidence === "exact"
                      ? "Exact duplicate detected across accounts — this offer text has been submitted before."
                      : "Near-duplicate offer detected across accounts — review carefully for recycled templates."
                  }
                />
              )}
              {signals.length > 0 && (
                <>
                  <h3>Signal breakdown</h3>
                  <ul className="signal-list">
                    {signals.map((sig) => {
                      const badge = signalStatusMeta(sig.level);
                      return (
                        <li
                          key={sig.name}
                          className={`signal-item signal-item--${sig.level.toLowerCase()}`}
                        >
                          <div>
                            <strong>{signalLabel(sig.name)}</strong>
                            <div className="signal-evidence">Evidence: {sig.evidence}</div>
                          </div>
                          <span className={badge.cls}>{badge.text}</span>
                        </li>
                      );
                    })}
                  </ul>
                </>
              )}
              <h3>Observed findings</h3>
              <ul className="reason-list">
                {assessment.reasons.map((reason) => (
                  <li key={reason}>{reason}</li>
                ))}
              </ul>
              <p className="muted">{assessment.limit}</p>
              <div className="row-actions">
                <button
                  className="secondary"
                  type="button"
                  disabled={aiBusy}
                  onClick={() => void aiExplain()}
                >
                  {aiBusy ? "Summarizing…" : "Plain-language summary"}
                </button>
                <Link className="button-link" to="/passport">
                  Create Pay Passport
                </Link>
              </div>
              {aiText && <pre className="ai-copy">{aiText}</pre>}
            </>
          ) : (
            <div className="empty-state">
              <EmptyVaultIllustration />
              <p className="muted">{copy.status}</p>
            </div>
          )}
        </section>
      </div>
    </Page>
  );
}
