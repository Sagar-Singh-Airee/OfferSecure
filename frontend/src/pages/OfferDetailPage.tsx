import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  api,
  apiUrl,
  type Assessment,
  type OfferDetail,
  type Signal,
  type SignalsResponse,
} from "../api";
import { Alert, LoadingSkeleton, Page, RiskMeter, TrustBadge } from "../components/Ui";

function formatMinor(minor: unknown, currency = "INR"): string {
  if (typeof minor !== "number") return String(minor ?? "—");
  const major = minor / 100;
  try {
    return new Intl.NumberFormat(undefined, { style: "currency", currency }).format(major);
  } catch {
    return `${currency} ${major.toLocaleString()}`;
  }
}

function signalBadge(level: Signal["level"]): { cls: string; text: string } {
  switch (level) {
    case "HARD_RED_FLAG":
      return { cls: "badge badge--red", text: "Critical flag" };
    case "RISK":
      return { cls: "badge badge--yellow", text: "Risk signal" };
    case "POSITIVE":
      return { cls: "badge badge--green", text: "Verified" };
    default:
      return { cls: "badge badge--neutral", text: "Info" };
  }
}

export function OfferDetailPage({ token }: { token: string }): JSX.Element {
  const { offerId = "" } = useParams();
  const cache = useQueryClient();
  const [notice, setNotice] = useState("");
  const [failure, setFailure] = useState("");
  const [aiText, setAiText] = useState<{ summary: string; disclaimer: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const detail = useQuery({
    queryKey: ["offer-detail", offerId],
    queryFn: () => api<OfferDetail>(`/offers/${offerId}`, token),
    enabled: Boolean(offerId),
  });

  const signals = useQuery({
    queryKey: ["offer-signals", offerId],
    queryFn: () => api<SignalsResponse>(`/offers/${offerId}/signals`, token),
    enabled: Boolean(detail.data?.trust_level),
    retry: false,
  });

  async function runVerify(): Promise<void> {
    setBusy("verify");
    setNotice("");
    setFailure("");
    try {
      const res = await api<Assessment>(`/offers/${offerId}/verify`, token, { method: "POST" });
      setNotice(`Assessment complete: ${res.trust_level} (${res.risk_score}/100).`);
      await cache.invalidateQueries({ queryKey: ["offer-detail", offerId] });
      await cache.invalidateQueries({ queryKey: ["offer-signals", offerId] });
      await cache.invalidateQueries({ queryKey: ["offers"] });
    } catch (err) {
      setFailure(err instanceof Error ? err.message : "Could not run risk assessment.");
    } finally {
      setBusy(null);
    }
  }

  async function runAiExplain(): Promise<void> {
    setBusy("ai");
    setNotice("");
    setFailure("");
    try {
      const res = await api<{ summary: string; mode: string; disclaimer: string }>(
        `/offers/${offerId}/ai-explanation`,
        token,
        { method: "POST" },
      );
      setAiText({ summary: res.summary, disclaimer: res.disclaimer });
    } catch (err) {
      setFailure(err instanceof Error ? err.message : "Could not generate AI explanation.");
    } finally {
      setBusy(null);
    }
  }

  async function downloadArtifact(kind: "pdf" | "qr"): Promise<void> {
    setBusy(kind);
    setFailure("");
    try {
      const resp = await fetch(`${apiUrl}/issuer/offers/${offerId}/${kind}`, {
        headers: { Authorization: `Bearer ${token}` },
        credentials: "include",
      });
      if (!resp.ok) {
        const body = (await resp.json().catch(() => ({}))) as { detail?: string };
        throw new Error(body.detail ?? `Could not download ${kind.toUpperCase()} artifact.`);
      }
      const blob = await resp.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `offersecure-${offerId.slice(0, 8)}.${kind === "pdf" ? "pdf" : "svg"}`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      setFailure(err instanceof Error ? err.message : "Download failed.");
    } finally {
      setBusy(null);
    }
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
        <Alert
          variant="error"
          message={detail.error instanceof Error ? detail.error.message : "Offer not found."}
        />
        <Link className="secondary" to="/offers">
          Back to My Offers
        </Link>
      </Page>
    );
  }

  const offer = detail.data;
  const parsed = offer.parsed;
  const currency = typeof parsed.currency === "string" ? parsed.currency : "INR";
  const missingFields = Array.isArray(parsed.missing_fields)
    ? parsed.missing_fields.map(String)
    : [];

  return (
    <Page
      title={typeof parsed.designation === "string" ? parsed.designation : offer.filename}
      subtitle={`State: ${offer.state} · Uploaded ${new Date(offer.created_at).toLocaleString()}`}
      eyebrow="Offer Inspection"
    >
      <div className="action-row">
        <Link className="secondary" to="/offers">
          ← All offers
        </Link>
        <button
          type="button"
          disabled={busy === "verify"}
          onClick={() => void runVerify()}
        >
          {busy === "verify" ? "Assessing…" : offer.trust_level ? "Re-run verification" : "Run verification"}
        </button>
        {offer.trust_level && (
          <button
            className="secondary"
            type="button"
            disabled={busy === "ai"}
            onClick={() => void runAiExplain()}
          >
            {busy === "ai" ? "Generating…" : "AI plain-language explanation"}
          </button>
        )}
        {offer.public_id && (
          <>
            <button
              className="secondary"
              type="button"
              disabled={busy === "pdf"}
              onClick={() => void downloadArtifact("pdf")}
            >
              {busy === "pdf" ? "Downloading…" : "Download signed PDF"}
            </button>
            <button
              className="secondary"
              type="button"
              disabled={busy === "qr"}
              onClick={() => void downloadArtifact("qr")}
            >
              {busy === "qr" ? "Downloading…" : "Download QR SVG"}
            </button>
          </>
        )}
      </div>

      {notice && <Alert variant="ok" message={notice} />}
      {failure && <Alert variant="error" message={failure} />}

      <div className="grid grid--bento">
        <section className="panel panel--elevated">
          <h2>Extracted offer metadata</h2>
          <dl className="kv-list">
            <div className="kv-item">
              <dt>Employer</dt>
              <dd>{String(parsed.employer ?? "Not detected")}</dd>
            </div>
            <div className="kv-item">
              <dt>Candidate</dt>
              <dd>{String(parsed.candidate_name ?? "Not detected")}</dd>
            </div>
            <div className="kv-item">
              <dt>Designation / Role</dt>
              <dd>{String(parsed.designation ?? parsed.title ?? "Not detected")}</dd>
            </div>
            <div className="kv-item">
              <dt>Base Compensation</dt>
              <dd>
                {parsed.base_minor !== undefined
                  ? `${formatMinor(parsed.base_minor, currency)} (${String(parsed.frequency ?? "ANNUAL")})`
                  : "Not detected"}
              </dd>
            </div>
            {parsed.bonus_minor !== undefined && (
              <div className="kv-item">
                <dt>Performance Bonus</dt>
                <dd>{formatMinor(parsed.bonus_minor, currency)}</dd>
              </div>
            )}
            {parsed.joining_bonus_minor !== undefined && (
              <div className="kv-item">
                <dt>Joining Bonus</dt>
                <dd>{formatMinor(parsed.joining_bonus_minor, currency)}</dd>
              </div>
            )}
            {parsed.equity !== undefined && (
              <div className="kv-item">
                <dt>Equity / RSUs</dt>
                <dd>{String(parsed.equity)}</dd>
              </div>
            )}
            <div className="kv-item">
              <dt>Issue / Joining Dates</dt>
              <dd>
                {String(parsed.issue_date ?? "—")} / {String(parsed.joining_date ?? "—")}
              </dd>
            </div>
            {(parsed.extraction_method !== undefined || parsed.ocr_status !== undefined) && (
              <div className="kv-item">
                <dt>Document Extraction</dt>
                <dd>
                  {String(parsed.extraction_method ?? "text")}
                  {parsed.ocr_status && parsed.ocr_status !== "NOT_NEEDED"
                    ? ` · OCR: ${String(parsed.ocr_status)}`
                    : ""}
                </dd>
              </div>
            )}
          </dl>
          {missingFields.length > 0 && (
            <Alert
              variant="info"
              message={`Missing or ambiguous fields: ${missingFields.join(", ")}.`}
            />
          )}
        </section>

        <section className="panel">
          <h2>Risk &amp; duplicate signals</h2>
          {offer.trust_level && offer.risk_score !== null ? (
            <>
              <div className="row-actions">
                <TrustBadge value={offer.trust_level} />
                <RiskMeter score={offer.risk_score} trust={offer.trust_level} />
              </div>
              {signals.isLoading && <LoadingSkeleton count={3} label="Loading signals…" />}
              {signals.data && (
                <div className="signal-list">
                  {signals.data.signals.map((sig, idx) => {
                    const badge = signalBadge(sig.level);
                    return (
                      <div
                        className={`signal-item signal-item--${sig.level.toLowerCase()}`}
                        key={`${sig.name}-${idx}`}
                      >
                        <div className="signal-item-head">
                          <strong>{sig.name.replaceAll("_", " ")}</strong>
                          <span className={badge.cls}>{badge.text}</span>
                        </div>
                        <p>{sig.evidence}</p>
                      </div>
                    );
                  })}
                </div>
              )}
            </>
          ) : (
            <p className="muted">
              Not yet assessed. Click &ldquo;Run verification&rdquo; to inspect sender, template,
              and duplicate signals.
            </p>
          )}

          {aiText && (
            <div className="ai-box">
              <h3>AI Plain-Language Summary</h3>
              <p>{aiText.summary}</p>
              <small className="muted">{aiText.disclaimer}</small>
            </div>
          )}
        </section>
      </div>
    </Page>
  );
}
