import { Link } from "react-router-dom";
import type { Offer, OfferDetail } from "../../api";
import { formatMinor } from "../../utils/format";
import { KeyValueList, TrustBadge } from "../Ui";

interface OfferVaultRowProps {
  offer: Offer;
  selectedDetail: OfferDetail | null;
  busyId: string;
  onInspect: (id: string) => void;
  onAssess: (id: string) => void;
}

/**
 * Single row in the candidate/HR offer vault supporting quick metadata preview and on-demand verification.
 */
export function OfferVaultRow({
  offer,
  selectedDetail,
  busyId,
  onInspect,
  onAssess,
}: OfferVaultRowProps): JSX.Element {
  const isExpanded = selectedDetail?.id === offer.id;
  const currency =
    selectedDetail && typeof selectedDetail.parsed.currency === "string"
      ? selectedDetail.parsed.currency
      : "INR";

  return (
    <article className="offer-row">
      <div className="offer-row-main">
        <div className="row-actions">
          <TrustBadge value={offer.trust_level} />
          <strong>{offer.filename || "Uploaded offer"}</strong>
        </div>
        <p className="meta-inline">
          <span>{offer.state}</span>
          <span aria-hidden="true">·</span>
          <span>Added {new Date(offer.created_at).toLocaleDateString()}</span>
          <span aria-hidden="true">·</span>
          <span>
            Record <code>{offer.id.slice(0, 8)}</code>
          </span>
        </p>
        {isExpanded && selectedDetail && (
          <div className="detail-box">
            <strong>Parsed compensation &amp; metadata</strong>
            <KeyValueList
              items={Object.entries(selectedDetail.parsed).map(([k, v]) => ({
                id: k,
                label: k.replace(/_/g, " "),
                value: k.endsWith("_minor") ? formatMinor(v, currency) : String(v ?? "—"),
              }))}
            />
            {selectedDetail.public_id && (
              <p>
                Public issuer verification:{" "}
                <Link to={`/verify/${selectedDetail.public_id}`}>
                  /verify/{selectedDetail.public_id}
                </Link>
              </p>
            )}
          </div>
        )}
      </div>
      <div className="row-actions">
        <div>
          <strong className="mono">{offer.risk_score ?? "—"}</strong>
          <span className="muted"> risk</span>
        </div>
        {offer.state === "PARSED" && (
          <button
            type="button"
            disabled={busyId === offer.id}
            onClick={() => onAssess(offer.id)}
          >
            {busyId === offer.id ? "Assessing…" : "Run assessment"}
          </button>
        )}
        <button className="secondary" type="button" onClick={() => onInspect(offer.id)}>
          {isExpanded ? "Collapse" : "Quick inspect"}
        </button>
        <Link className="secondary" to={`/offers/${offer.id}`}>
          Full details
        </Link>
      </div>
    </article>
  );
}
