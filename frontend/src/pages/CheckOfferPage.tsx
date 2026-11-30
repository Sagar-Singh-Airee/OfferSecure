import { useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { UPLOAD_MAX_BYTES } from "../../../shared/constants";
import { offersApi, type Assessment, type Signal } from "../api";
import { EmptyVaultIllustration } from "../components/Illustrations";
import { Alert, EmptyState, Page, RiskMeter, signalStatusMeta, TrustBadge } from "../components/Ui";
import { copy } from "../copy";
import { useAsyncAction } from "../hooks/useAsyncAction";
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
        const dropped = event.dataTransfer.files.item(0);
        if (dropped) onChange(dropped);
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
      <span aria-live="polite">
        {file && (
          <small className="eyebrow dropzone-ready">
            Ready: {file.name} ({Math.max(1, Math.round(file.size / 1024))} KB)
          </small>
        )}
      </span>
    </label>
  );
}

/**
 * Primary offer upload and deterministic verification page with signal breakdown and optional AI summary.
 */
export function CheckOfferPage({ token }: { token: string }): JSX.Element {
  const cache = useQueryClient();
  const [file, setFile] = useState<File | null>(null);
  const [assessment, setAssessment] = useState<Assessment | null>(null);
  const [signals, setSignals] = useState<Signal[]>([]);
  const [offerId, setOfferId] = useState("");
  const [aiText, setAiText] = useState("");
  const epochRef = useRef(0);
  const { busyKey, notice, failure, setNotice, setFailure, clearMessages, run } = useAsyncAction();
  const busy = busyKey === "assess";
  const aiBusy = busyKey === "ai";

  async function assess(): Promise<void> {
    if (!file) {
      setFailure("Select a PDF, PNG, or JPEG document first.");
      return;
    }
    if (file.size > UPLOAD_MAX_BYTES) {
      setFailure("This file exceeds the 5 MB upload limit.");
      return;
    }
    const epoch = epochRef.current;
    setAiText("");
    setSignals([]);
    await run(
      "assess",
      async ({ signal, isCurrent }) => {
        if (isCurrent()) {
          setNotice("Uploading and validating document bytes…");
        }
        const created = await offersApi.upload(token, file, signal);
        if (!isCurrent() || epoch !== epochRef.current) return null;
        setNotice("Evaluating deterministic risk signals…");
        const result = await offersApi.verify(token, created.id, signal);
        if (!isCurrent() || epoch !== epochRef.current) return null;
        const breakdown = await offersApi.getSignals(token, created.id, signal).catch(() => null);
        return { id: created.id, result, signals: breakdown?.signals ?? [] };
      },
      {
        fallback: "Unable to assess this offer.",
        onSuccess: async (payload) => {
          if (!payload || epoch !== epochRef.current) return;
          setOfferId(payload.id);
          setAssessment(payload.result);
          setSignals(payload.signals);
          setNotice("Assessment complete. Inspect the signal breakdown alongside.");
          await cache.invalidateQueries({ queryKey: ["offers"] });
        },
      },
    );
  }

  async function aiExplain(): Promise<void> {
    if (!offerId) return;
    const epoch = epochRef.current;
    setAiText("");
    await run(
      "ai",
      ({ signal }) => offersApi.explainWithAi(token, offerId, signal),
      {
        fallback: "AI explanation is unavailable.",
        keepNotice: true,
        onSuccess: (result) => {
          if (epoch !== epochRef.current) return;
          setAiText(`${result.summary}\n\n${result.disclaimer}\nSource: ${result.provider}`);
        },
      },
    );
  }

  function reset(): void {
    epochRef.current += 1;
    setFile(null);
    setAssessment(null);
    setSignals([]);
    setOfferId("");
    clearMessages();
    setAiText("");
  }

  const duplicateSignal = signals.find((s) => s.name === "duplicate");
  const isDuplicate =
    duplicateSignal && (duplicateSignal.evidence === "exact" || duplicateSignal.evidence === "near");

  function selectFile(next: File | null): void {
    epochRef.current += 1;
    setFile(next);
    setAssessment(null);
    setSignals([]);
    setOfferId("");
    setAiText("");
    clearMessages();
  }

  return (
    <Page title={copy.upload.title} subtitle={copy.upload.subtitle} eyebrow="Offer Integrity">
      <div className="grid grid--asymmetric">
        <section className="panel panel--elevated">
          <h2>Document ingestion</h2>
          <p className="muted">{copy.upload.instruction}</p>
          <DocumentPicker file={file} onChange={selectFile} />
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

        <section className="panel">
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
              <div aria-live="polite">
                {aiText && <pre className="ai-copy">{aiText}</pre>}
              </div>
            </>
          ) : (
            <EmptyState illustration={<EmptyVaultIllustration />} message={copy.status} />
          )}
        </section>
      </div>
    </Page>
  );
}
