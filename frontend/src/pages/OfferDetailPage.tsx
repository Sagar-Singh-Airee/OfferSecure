import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { useQuery, useQueryClient, type UseQueryResult } from "@tanstack/react-query";
import {
  issuerApi,
  offersApi,
  type OfferDetail,
  type SignalsResponse,
} from "../api";
import {
  Alert,
  KeyValueList,
  LoadingSkeleton,
  Page,
  RiskMeter,
  signalStatusMeta,
  TrustBadge,
} from "../components/Ui";
import { useAsyncAction } from "../hooks/useAsyncAction";
import { formatMinor, toErrorMessage } from "../utils/format";

function OfferDetailActions({
  offer,
  busyKey,
  onVerify,
  onAiExplain,
  onDownload,
}: {
  offer: OfferDetail;
  busyKey: string | null;
  onVerify: () => void;
  onAiExplain: () => void;
  onDownload: (kind: "pdf" | "qr") => void;
}): JSX.Element {
  const verifyIdleLabel = offer.trust_level ? "Re-run verification" : "Run verification";
  return (
    <div className="action-row">
      <Link className="secondary" to="/offers">
        ← All offers
      </Link>
      <button type="button" disabled={busyKey === "verify"} onClick={onVerify}>
        {busyKey === "verify" ? "Assessing…" : verifyIdleLabel}
      </button>
      {offer.trust_level && (
        <button className="secondary" type="button" disabled={busyKey === "ai"} onClick={onAiExplain}>
          {busyKey === "ai" ? "Generating…" : "AI plain-language explanation"}
        </button>
      )}
      {offer.public_id && (
        <>
          <button
            className="secondary"
            type="button"
            disabled={busyKey === "pdf"}
            onClick={() => onDownload("pdf")}
          >
            {busyKey === "pdf" ? "Downloading…" : "Download signed PDF"}
          </button>
          <button
            className="secondary"
            type="button"
            disabled={busyKey === "qr"}
            onClick={() => onDownload("qr")}
          >
            {busyKey === "qr" ? "Downloading…" : "Download QR SVG"}
          </button>
        </>
      )}
    </div>
  );
}

interface MetadataRow {
  label: string;
  value: string;
}

function textOrDefault(value: unknown, fallback: string): string {
  return value === undefined || value === null ? fallback : String(value);
}

function buildOptionalMetadataRows(parsed: Record<string, unknown>, currency: string): MetadataRow[] {
  const rows: MetadataRow[] = [];
  if (parsed.bonus_minor !== undefined) {
    rows.push({ label: "Performance Bonus", value: formatMinor(parsed.bonus_minor, currency) });
  }
  if (parsed.joining_bonus_minor !== undefined) {
    rows.push({ label: "Joining Bonus", value: formatMinor(parsed.joining_bonus_minor, currency) });
  }
  if (parsed.equity !== undefined) {
    rows.push({ label: "Equity / RSUs", value: String(parsed.equity) });
  }
  rows.push({
    label: "Issue / Joining Dates",
    value: `${textOrDefault(parsed.issue_date, "—")} / ${textOrDefault(parsed.joining_date, "—")}`,
  });
  if (parsed.extraction_method !== undefined || parsed.ocr_status !== undefined) {
    const ocrLabel =
      parsed.ocr_status && parsed.ocr_status !== "NOT_NEEDED" ? ` · OCR: ${String(parsed.ocr_status)}` : "";
    rows.push({
      label: "Document Extraction",
      value: `${textOrDefault(parsed.extraction_method, "text")}${ocrLabel}`,
    });
  }
  return rows;
}

function buildMetadataRows(parsed: Record<string, unknown>): MetadataRow[] {
  const currency = typeof parsed.currency === "string" ? parsed.currency : "INR";
  const baseValue =
    parsed.base_minor !== undefined
      ? `${formatMinor(parsed.base_minor, currency)} (${textOrDefault(parsed.frequency, "ANNUAL")})`
      : "Not detected";

  return [
    { label: "Employer", value: textOrDefault(parsed.employer, "Not detected") },
    { label: "Candidate", value: textOrDefault(parsed.candidate_name, "Not detected") },
    {
      label: "Designation / Role",
      value: textOrDefault(parsed.designation ?? parsed.title, "Not detected"),
    },
    { label: "Base Compensation", value: baseValue },
    ...buildOptionalMetadataRows(parsed, currency),
  ];
}

function OfferMetadataPanel({ parsed }: { parsed: Record<string, unknown> }): JSX.Element {
  const rows = buildMetadataRows(parsed);
  const missingFields = Array.isArray(parsed.missing_fields) ? parsed.missing_fields.map(String) : [];

  return (
    <section className="panel panel--elevated">
      <h2>Extracted offer metadata</h2>
      <KeyValueList items={rows} />
      {missingFields.length > 0 && (
        <Alert variant="info" message={`Missing or ambiguous fields: ${missingFields.join(", ")}.`} />
      )}
    </section>
  );
}

function OfferSignalsPanel({
  offer,
  signals,
  aiText,
}: {
  offer: OfferDetail;
  signals: UseQueryResult<SignalsResponse>;
  aiText: { summary: string; disclaimer: string } | null;
}): JSX.Element {
  return (
    <section className="panel">
      <h2>Risk &amp; duplicate signals</h2>
      {offer.trust_level && offer.risk_score !== null ? (
        <>
          <div className="row-actions">
            <TrustBadge value={offer.trust_level} />
            <RiskMeter score={offer.risk_score} trust={offer.trust_level} />
          </div>
          {signals.isLoading && <LoadingSkeleton count={3} label="Loading signals…" />}
          {signals.isError && (
            <Alert
              variant="error"
              message={toErrorMessage(signals.error, "Unable to load detailed risk signals.")}
            />
          )}
          {signals.data && (
            <ul className="signal-list">
              {signals.data.signals.map((sig, idx) => {
                const badge = signalStatusMeta(sig.level);
                return (
                  <li
                    className={`signal-item signal-item--${sig.level.toLowerCase()}`}
                    key={`${sig.name}-${idx}`}
                  >
                    <div>
                      <strong>{sig.name.replaceAll("_", " ")}</strong>
                      <div className="signal-evidence">{sig.evidence}</div>
                    </div>
                    <span className={badge.cls}>{badge.text}</span>
                  </li>
                );
              })}
            </ul>
          )}
        </>
      ) : (
        <p className="muted">
          Not yet assessed. Click &ldquo;Run verification&rdquo; to inspect sender, template,
          and duplicate signals.
        </p>
      )}

      <div aria-live="polite">
        {aiText && (
          <div className="ai-box">
            <h3>AI Plain-Language Summary</h3>
            <p>{aiText.summary}</p>
            <small className="muted">{aiText.disclaimer}</small>
          </div>
        )}
      </div>
    </section>
  );
}

/**
 * Detailed single-offer inspection page displaying extracted fields, risk signals,
 * plain-language AI explanations, and signed PDF/QR downloads.
 */
export function OfferDetailPage({ token }: { token: string }): JSX.Element {
  const { offerId = "" } = useParams();
  const cache = useQueryClient();
  const [aiText, setAiText] = useState<{ summary: string; disclaimer: string } | null>(null);
  const { busyKey, notice, failure, setNotice, clearMessages, run } = useAsyncAction();

  useEffect(() => {
    setAiText(null);
    clearMessages();
  }, [offerId, clearMessages]);

  const detail = useQuery({
    queryKey: ["offer-detail", offerId],
    queryFn: ({ signal }) => offersApi.getDetail(token, offerId, signal),
    enabled: Boolean(offerId),
  });

  const signals = useQuery({
    queryKey: ["offer-signals", offerId],
    queryFn: ({ signal }) => offersApi.getSignals(token, offerId, signal),
    enabled: Boolean(detail.data?.trust_level),
    retry: false,
  });

  async function runVerify(): Promise<void> {
    await run(
      "verify",
      ({ signal }) => offersApi.verify(token, offerId, signal),
      {
        fallback: "Could not run risk assessment.",
        onSuccess: async (res) => {
          setNotice(`Assessment complete: ${res.trust_level} (${res.risk_score}/100).`);
          await Promise.all([
            cache.invalidateQueries({ queryKey: ["offer-detail", offerId] }),
            cache.invalidateQueries({ queryKey: ["offer-signals", offerId] }),
            cache.invalidateQueries({ queryKey: ["offers"] }),
          ]);
        },
      },
    );
  }

  async function runAiExplain(): Promise<void> {
    await run(
      "ai",
      ({ signal }) => offersApi.explainWithAi(token, offerId, signal),
      {
        fallback: "Could not generate AI explanation.",
        onSuccess: (res) => {
          setAiText({ summary: res.summary, disclaimer: res.disclaimer });
        },
      },
    );
  }

  async function downloadArtifact(kind: "pdf" | "qr"): Promise<void> {
    await run(
      kind,
      ({ signal }) => issuerApi.downloadArtifact(token, offerId, kind, signal),
      { fallback: "Download failed.", keepNotice: true },
    );
  }

  if (detail.isLoading) {
    return (
      <Page title="Offer details" subtitle="Loading encrypted vault record…" eyebrow="Offer Vault">
        <LoadingSkeleton count={4} label="Loading offer details…" />
      </Page>
    );
  }

  if (detail.isError || !detail.data) {
    return (
      <Page title="Offer details" subtitle="Unable to load offer." eyebrow="Offer Vault">
        <Alert variant="error" message={toErrorMessage(detail.error, "Offer not found.")} />
        <Link className="secondary" to="/offers">
          Back to My Offers
        </Link>
      </Page>
    );
  }

  const offer = detail.data;
  const pageTitle = typeof offer.parsed.designation === "string" ? offer.parsed.designation : offer.filename;

  return (
    <Page
      title={pageTitle}
      subtitle={`State: ${offer.state} · Uploaded ${new Date(offer.created_at).toLocaleString()}`}
      eyebrow="Offer Inspection"
    >
      <OfferDetailActions
        offer={offer}
        busyKey={busyKey}
        onVerify={() => void runVerify()}
        onAiExplain={() => void runAiExplain()}
        onDownload={(kind) => void downloadArtifact(kind)}
      />

      {notice && <Alert variant="ok" message={notice} />}
      {failure && <Alert variant="error" message={failure} />}

      <div className="grid grid--bento">
        <OfferMetadataPanel parsed={offer.parsed} />
        <OfferSignalsPanel offer={offer} signals={signals} aiText={aiText} />
      </div>
    </Page>
  );
}
