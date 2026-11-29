import { FormEvent, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api, downloadProtectedFile, type CompanyProfile, type IssuedOffer } from "../api";
import { Alert, CopyButton, LoadingSkeleton, Page } from "../components/Ui";

export function IssuerDashboard({ token }: { token: string }): JSX.Element {
  const cache = useQueryClient();
  const [companyName, setCompanyName] = useState("");
  const [companyDomain, setCompanyDomain] = useState("");
  const [candidateId, setCandidateId] = useState("");
  const [title, setTitle] = useState("");
  const [baseMinor, setBaseMinor] = useState("");
  const [currency, setCurrency] = useState("INR");
  const [revokePreviousOnRotate, setRevokePreviousOnRotate] = useState(false);
  const [verifyUrl, setVerifyUrl] = useState("");
  const [notice, setNotice] = useState("");
  const [failure, setFailure] = useState("");
  const [busy, setBusy] = useState<string | null>(null);

  const profile = useQuery({
    queryKey: ["issuer-company"],
    queryFn: () => api<{ company: CompanyProfile | null }>("/issuer/company", token),
  });

  const issued = useQuery({
    queryKey: ["issued-offers"],
    queryFn: () => api<{ items: IssuedOffer[] }>("/issuer/offers", token),
  });

  async function onboardCompany(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setBusy("onboard");
    setNotice("");
    setFailure("");
    try {
      const res = await api<{ domain: string; dns_txt_host: string; dns_txt_record: string }>(
        "/issuer/company",
        token,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ name: companyName.trim(), domain: companyDomain.trim() }),
        },
      );
      setNotice(
        `Company ${res.domain} registered with an Ed25519 key. Publish TXT record ${res.dns_txt_record} at ${res.dns_txt_host} to verify.`,
      );
      await cache.invalidateQueries({ queryKey: ["issuer-company"] });
    } catch (err) {
      setFailure(err instanceof Error ? err.message : "Could not onboard company.");
    } finally {
      setBusy(null);
    }
  }

  async function verifyDomain(simulateDemo: boolean): Promise<void> {
    setBusy(simulateDemo ? "verify-demo" : "verify-dns");
    setNotice("");
    setFailure("");
    try {
      const res = await api<{ verified: boolean; mode: string; note: string }>(
        "/issuer/company/verify-domain",
        token,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ simulate_demo: simulateDemo }),
        },
      );
      setNotice(res.note);
      await cache.invalidateQueries({ queryKey: ["issuer-company"] });
    } catch (err) {
      setFailure(err instanceof Error ? err.message : "Domain verification failed.");
    } finally {
      setBusy(null);
    }
  }

  async function rotateKey(): Promise<void> {
    setBusy("rotate-key");
    setNotice("");
    setFailure("");
    try {
      const res = await api<{ key_version: number; revoke_previous: boolean }>(
        "/issuer/company/rotate-key",
        token,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ revoke_previous: revokePreviousOnRotate }),
        },
      );
      setNotice(
        res.revoke_previous
          ? `Emergency rotation complete (v${res.key_version}). All prior signing keys were revoked.`
          : `Rotated company Ed25519 signing key to version v${res.key_version}. Prior issued offers remain valid.`,
      );
      setRevokePreviousOnRotate(false);
      await cache.invalidateQueries({ queryKey: ["issuer-company"] });
    } catch (err) {
      setFailure(err instanceof Error ? err.message : "Could not rotate key.");
    } finally {
      setBusy(null);
    }
  }

  async function revokeKey(): Promise<void> {
    setBusy("revoke-key");
    setNotice("");
    setFailure("");
    try {
      await api("/issuer/company/revoke-key", token, { method: "POST" });
      setNotice("Company Ed25519 signing key revoked permanently.");
      await cache.invalidateQueries({ queryKey: ["issuer-company"] });
    } catch (err) {
      setFailure(err instanceof Error ? err.message : "Could not revoke key.");
    } finally {
      setBusy(null);
    }
  }

  async function issueOffer(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setBusy("issue");
    setNotice("");
    setFailure("");
    setVerifyUrl("");
    try {
      const res = await api<{ id: string; verify_path: string; note: string }>(
        "/issuer/offers",
        token,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            candidate_user_id: candidateId.trim(),
            title,
            base_minor: Number(baseMinor),
            currency,
          }),
        },
      );
      setVerifyUrl(`${window.location.origin}${res.verify_path}`);
      setNotice(`Signed offer issued (${res.id.slice(0, 8)}).`);
      setTitle("");
      setBaseMinor("");
      await cache.invalidateQueries({ queryKey: ["issued-offers"] });
    } catch (err) {
      setFailure(err instanceof Error ? err.message : "Could not issue the offer.");
    } finally {
      setBusy(null);
    }
  }

  async function revokeOffer(offerId: string): Promise<void> {
    setBusy(`revoke:${offerId}`);
    setNotice("");
    setFailure("");
    try {
      await api(`/issuer/offers/${offerId}/revoke`, token, { method: "POST" });
      setNotice(`Issued offer ${offerId.slice(0, 8)} revoked immediately.`);
      await cache.invalidateQueries({ queryKey: ["issued-offers"] });
    } catch (err) {
      setFailure(err instanceof Error ? err.message : "Could not revoke offer.");
    } finally {
      setBusy(null);
    }
  }

  async function downloadArtifact(offerId: string, kind: "pdf" | "qr"): Promise<void> {
    setBusy(`${kind}:${offerId}`);
    setFailure("");
    try {
      await downloadProtectedFile(
        `/issuer/offers/${offerId}/${kind}`,
        token,
        `offersecure-${offerId.slice(0, 8)}.${kind === "pdf" ? "pdf" : "svg"}`,
      );
    } catch (err) {
      setFailure(err instanceof Error ? err.message : "Download failed.");
    } finally {
      setBusy(null);
    }
  }

  const company = profile.data?.company ?? null;

  return (
    <Page
      title="HR issuer & company console"
      subtitle="Onboard your company domain via DNS TXT, manage your Ed25519 signing key, and issue verifiable offer letters."
      eyebrow="HR Administration"
    >
      {notice && <Alert variant="ok" message={notice} />}
      {failure && <Alert variant="error" message={failure} />}

      <section className="panel panel--elevated">
        <h2>Company profile &amp; domain ownership</h2>
        {profile.isLoading && <LoadingSkeleton count={2} label="Loading company profile…" />}
        {profile.data && !company && (
          <form onSubmit={onboardCompany}>
            <p className="muted">
              Register your company to generate an isolated Ed25519 signing key and DNS TXT
              verification token.
            </p>
            <div className="field-grid">
              <div>
                <label htmlFor="co-name">Legal company name</label>
                <input
                  id="co-name"
                  required
                  minLength={2}
                  maxLength={120}
                  placeholder="Acme Robotics Pvt Ltd"
                  value={companyName}
                  onChange={(e) => setCompanyName(e.target.value)}
                />
              </div>
              <div>
                <label htmlFor="co-domain">Corporate domain</label>
                <input
                  id="co-domain"
                  required
                  minLength={3}
                  maxLength={120}
                  placeholder="acmerobotics.example"
                  value={companyDomain}
                  onChange={(e) => setCompanyDomain(e.target.value)}
                />
              </div>
            </div>
            <button type="submit" disabled={busy === "onboard"}>
              {busy === "onboard" ? "Registering…" : "Onboard company & generate key"}
            </button>
          </form>
        )}

        {company && (
          <div className="company-status-grid">
            <dl className="kv-list">
              <div className="kv-item">
                <dt>Company</dt>
                <dd>{company.name}</dd>
              </div>
              <div className="kv-item">
                <dt>Domain</dt>
                <dd>{company.domain}</dd>
              </div>
              <div className="kv-item">
                <dt>Domain Status</dt>
                <dd>
                  <span className={`badge ${company.domain_verified ? "badge--green" : "badge--yellow"}`}>
                    {company.domain_verified ? "Verified" : "Pending DNS TXT"}
                  </span>
                </dd>
              </div>
              <div className="kv-item">
                <dt>Signing Key</dt>
                <dd>
                  <span className={`badge ${company.key_revoked ? "badge--red" : "badge--green"}`}>
                    {company.key_revoked ? "Revoked" : `Active Ed25519 (v${company.key_version ?? 1})`}
                  </span>
                </dd>
              </div>
            </dl>

            {!company.domain_verified && (
              <div className="dns-box">
                <strong>DNS TXT Verification Record</strong>
                <div className="muted">
                  Host: <code>{company.dns_txt_host}</code>
                </div>
                <div className="mono-inline">
                  <code>{company.dns_txt_record}</code>
                  <CopyButton value={company.dns_txt_record} label="Copy TXT" />
                </div>
                <div className="action-row">
                  <button
                    type="button"
                    disabled={busy === "verify-dns"}
                    onClick={() => void verifyDomain(false)}
                  >
                    {busy === "verify-dns" ? "Checking DNS…" : "Check live DNS TXT"}
                  </button>
                  <button
                    className="secondary"
                    type="button"
                    disabled={busy === "verify-demo"}
                    onClick={() => void verifyDomain(true)}
                  >
                    {busy === "verify-demo" ? "Simulating…" : "Simulate verification (Demo)"}
                  </button>
                </div>
              </div>
            )}

            {!company.key_revoked && (
              <div>
                <label className="checkbox-row" htmlFor="revoke-prev-keys">
                  <input
                    id="revoke-prev-keys"
                    type="checkbox"
                    checked={revokePreviousOnRotate}
                    onChange={(e) => setRevokePreviousOnRotate(e.target.checked)}
                  />
                  <span>Revoke prior signing keys on rotation (emergency key compromise)</span>
                </label>
                <div className="action-row">
                  <button
                    className="secondary"
                    type="button"
                    disabled={busy === "rotate-key"}
                    onClick={() => void rotateKey()}
                  >
                    {busy === "rotate-key" ? "Rotating…" : "Rotate signing key"}
                  </button>
                  <button
                    className="secondary"
                    type="button"
                    disabled={busy === "revoke-key"}
                    onClick={() => void revokeKey()}
                  >
                    {busy === "revoke-key" ? "Revoking…" : "Revoke signing key"}
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </section>

      <div className="grid grid--bento">
        <section className="panel panel--elevated">
          <h2>Issue signed offer</h2>
          <form onSubmit={issueOffer}>
            <label htmlFor="candidate-id">Candidate User ID (UUID)</label>
            <input
              id="candidate-id"
              required
              minLength={36}
              maxLength={36}
              placeholder="xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx"
              value={candidateId}
              onChange={(e) => setCandidateId(e.target.value)}
            />
            <label htmlFor="offer-title">Role title</label>
            <input
              id="offer-title"
              required
              minLength={2}
              maxLength={120}
              placeholder="Senior Software Engineer"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
            <div className="field-grid">
              <div>
                <label htmlFor="base-minor">Annual base (minor units)</label>
                <input
                  id="base-minor"
                  type="number"
                  required
                  min="0"
                  max="10000000000"
                  inputMode="numeric"
                  placeholder="180000000"
                  value={baseMinor}
                  onChange={(e) => setBaseMinor(e.target.value)}
                />
              </div>
              <div>
                <label htmlFor="offer-currency">Currency</label>
                <select
                  id="offer-currency"
                  value={currency}
                  onChange={(e) => setCurrency(e.target.value)}
                >
                  <option value="INR">INR</option>
                  <option value="USD">USD</option>
                  <option value="EUR">EUR</option>
                  <option value="GBP">GBP</option>
                </select>
              </div>
            </div>
            <button
              type="submit"
              disabled={busy === "issue" || !company || company.key_revoked}
            >
              {busy === "issue" ? "Signing…" : "Sign & issue offer"}
            </button>
          </form>

          {verifyUrl && (
            <div className="share-result">
              <strong>Public verification link</strong>
              <div className="mono-inline">
                <code>{verifyUrl}</code>
                <CopyButton value={verifyUrl} label="Copy URL" />
              </div>
            </div>
          )}
        </section>

        <section className="panel">
          <h2>Issued offers</h2>
          {issued.isLoading && <LoadingSkeleton count={3} label="Loading issued offers…" />}
          {issued.isError && (
            <Alert
              variant="error"
              message={issued.error instanceof Error ? issued.error.message : "Could not load issued offers."}
            />
          )}
          {issued.data && issued.data.items.length === 0 && (
            <p className="muted">No signed offers issued by your company yet.</p>
          )}
          {issued.data && issued.data.items.length > 0 && (
            <div className="stack-list">
              {issued.data.items.map((item) => (
                <div className="list-row" key={item.id}>
                  <div>
                    <strong>{item.title}</strong>
                    <div className="muted">
                      {item.currency ?? "INR"} ·{" "}
                      {item.issued_at ? new Date(item.issued_at).toLocaleDateString() : "—"}
                    </div>
                  </div>
                  <div className="row-actions">
                    <span className={`badge ${item.state === "REVOKED" ? "badge--red" : "badge--green"}`}>
                      {item.state}
                    </span>
                    {item.verify_path && (
                      <a className="secondary" href={item.verify_path} target="_blank" rel="noreferrer">
                        Public status
                      </a>
                    )}
                    <button
                      className="secondary"
                      type="button"
                      disabled={busy === `pdf:${item.id}`}
                      onClick={() => void downloadArtifact(item.id, "pdf")}
                    >
                      PDF
                    </button>
                    <button
                      className="secondary"
                      type="button"
                      disabled={busy === `qr:${item.id}`}
                      onClick={() => void downloadArtifact(item.id, "qr")}
                    >
                      QR
                    </button>
                    {item.state !== "REVOKED" && (
                      <button
                        className="secondary"
                        type="button"
                        disabled={busy === `revoke:${item.id}`}
                        onClick={() => void revokeOffer(item.id)}
                      >
                        Revoke
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </Page>
  );
}
