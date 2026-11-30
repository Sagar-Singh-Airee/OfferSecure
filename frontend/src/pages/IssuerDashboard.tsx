import { FormEvent, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api, downloadProtectedFile, type CompanyProfile, type IssuedOffer } from "../api";
import { CompanyProfilePanel } from "../components/issuer/CompanyProfilePanel";
import { IssuedOffersPanel } from "../components/issuer/IssuedOffersPanel";
import { Alert, CopyButton, Page } from "../components/Ui";
import { useAsyncAction } from "../hooks/useAsyncAction";

/**
 * HR issuer workspace for onboarding corporate domains, rotating/revoking Ed25519 keys,
 * and signing verifiable offer letters.
 */
export function IssuerDashboard({ token }: { token: string }): JSX.Element {
  const cache = useQueryClient();
  const [candidateId, setCandidateId] = useState("");
  const [title, setTitle] = useState("");
  const [baseMinor, setBaseMinor] = useState("");
  const [currency, setCurrency] = useState("INR");
  const [verifyUrl, setVerifyUrl] = useState("");
  const { busyKey, notice, failure, setNotice, run } = useAsyncAction();

  const profile = useQuery({
    queryKey: ["issuer-company"],
    queryFn: () => api<{ company: CompanyProfile | null }>("/issuer/company", token),
  });

  const issued = useQuery({
    queryKey: ["issued-offers"],
    queryFn: () => api<{ items: IssuedOffer[] }>("/issuer/offers", token),
  });

  async function onboardCompany(name: string, domain: string): Promise<void> {
    await run(
      "onboard",
      async () => {
        const res = await api<{ domain: string; dns_txt_host: string; dns_txt_record: string }>(
          "/issuer/company",
          token,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ name, domain }),
          },
        );
        setNotice(
          `Company ${res.domain} registered with an Ed25519 key. Publish TXT record ${res.dns_txt_record} at ${res.dns_txt_host} to verify.`,
        );
        await cache.invalidateQueries({ queryKey: ["issuer-company"] });
      },
      { fallback: "Could not onboard company." },
    );
  }

  async function verifyDomain(simulateDemo: boolean): Promise<void> {
    await run(
      simulateDemo ? "verify-demo" : "verify-dns",
      async () => {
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
      },
      { fallback: "Domain verification failed." },
    );
  }

  async function rotateKey(revokePrevious: boolean): Promise<void> {
    await run(
      "rotate-key",
      async () => {
        const res = await api<{ key_version: number; revoke_previous: boolean }>(
          "/issuer/company/rotate-key",
          token,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ revoke_previous: revokePrevious }),
          },
        );
        setNotice(
          res.revoke_previous
            ? `Emergency rotation complete (v${res.key_version}). All prior signing keys were revoked.`
            : `Rotated company Ed25519 signing key to version v${res.key_version}. Prior issued offers remain valid.`,
        );
        await cache.invalidateQueries({ queryKey: ["issuer-company"] });
      },
      { fallback: "Could not rotate key." },
    );
  }

  async function revokeKey(): Promise<void> {
    await run(
      "revoke-key",
      async () => {
        await api("/issuer/company/revoke-key", token, { method: "POST" });
        setNotice("Company Ed25519 signing key revoked permanently.");
        await cache.invalidateQueries({ queryKey: ["issuer-company"] });
      },
      { fallback: "Could not revoke key." },
    );
  }

  async function issueOffer(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setVerifyUrl("");
    await run(
      "issue",
      async () => {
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
      },
      { fallback: "Could not issue the offer." },
    );
  }

  async function revokeOffer(offerId: string): Promise<void> {
    await run(
      `revoke:${offerId}`,
      async () => {
        await api(`/issuer/offers/${offerId}/revoke`, token, { method: "POST" });
        setNotice(`Issued offer ${offerId.slice(0, 8)} revoked immediately.`);
        await cache.invalidateQueries({ queryKey: ["issued-offers"] });
      },
      { fallback: "Could not revoke offer." },
    );
  }

  async function downloadArtifact(offerId: string, kind: "pdf" | "qr"): Promise<void> {
    await run(
      `${kind}:${offerId}`,
      async () => {
        await downloadProtectedFile(
          `/issuer/offers/${offerId}/${kind}`,
          token,
          `offersecure-${offerId.slice(0, 8)}.${kind === "pdf" ? "pdf" : "svg"}`,
        );
      },
      { fallback: "Download failed.", keepNotice: true },
    );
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

      <CompanyProfilePanel
        company={company}
        isLoading={profile.isLoading}
        isLoaded={Boolean(profile.data)}
        busy={busyKey}
        onOnboard={onboardCompany}
        onVerifyDomain={verifyDomain}
        onRotateKey={rotateKey}
        onRevokeKey={revokeKey}
      />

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
              disabled={busyKey === "issue" || !company || company.key_revoked || !company.domain_verified}
            >
              {busyKey === "issue" ? "Signing…" : "Sign & issue offer"}
            </button>
            {company && !company.domain_verified && !company.key_revoked && (
              <p className="muted">Verify your company domain via DNS TXT above before signing offers.</p>
            )}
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

        <IssuedOffersPanel
          items={issued.data?.items ?? []}
          isLoading={issued.isLoading}
          isError={issued.isError}
          errorMessage={issued.error instanceof Error ? issued.error.message : undefined}
          busy={busyKey}
          onDownloadArtifact={downloadArtifact}
          onRevokeOffer={revokeOffer}
        />
      </div>
    </Page>
  );
}
