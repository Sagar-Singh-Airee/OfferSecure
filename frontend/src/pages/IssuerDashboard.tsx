import { FormEvent, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { issuerApi } from "../api";
import { CompanyProfilePanel } from "../components/issuer/CompanyProfilePanel";
import { IssuedOffersPanel } from "../components/issuer/IssuedOffersPanel";
import { IssueOfferPanel } from "../components/issuer/IssueOfferPanel";
import { Alert, Page } from "../components/Ui";
import { useAsyncAction } from "../hooks/useAsyncAction";
import { toErrorMessage } from "../utils/format";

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
    queryFn: ({ signal }) => issuerApi.getCompany(token, signal),
  });

  const issued = useQuery({
    queryKey: ["issued-offers"],
    queryFn: ({ signal }) => issuerApi.listIssuedOffers(token, signal),
  });

  async function onboardCompany(name: string, domain: string): Promise<void> {
    await run(
      "onboard",
      ({ signal }) => issuerApi.onboardCompany(token, { name, domain }, signal),
      {
        fallback: "Could not onboard company.",
        onSuccess: async (res) => {
          setNotice(
            `Company ${res.domain} registered with an Ed25519 key. Publish TXT record ${res.dns_txt_record} at ${res.dns_txt_host} to verify.`,
          );
          await cache.invalidateQueries({ queryKey: ["issuer-company"] });
        },
      },
    );
  }

  async function verifyDomain(simulateDemo: boolean): Promise<void> {
    await run(
      simulateDemo ? "verify-demo" : "verify-dns",
      ({ signal }) => issuerApi.verifyDomain(token, simulateDemo, signal),
      {
        fallback: "Domain verification failed.",
        onSuccess: async (res) => {
          setNotice(res.note);
          await cache.invalidateQueries({ queryKey: ["issuer-company"] });
        },
      },
    );
  }

  async function rotateKey(revokePrevious: boolean): Promise<void> {
    await run(
      "rotate-key",
      ({ signal }) => issuerApi.rotateKey(token, revokePrevious, signal),
      {
        fallback: "Could not rotate key.",
        onSuccess: async (res) => {
          setNotice(
            res.revoke_previous
              ? `Emergency rotation complete (v${res.key_version}). All prior signing keys were revoked.`
              : `Rotated company Ed25519 signing key to version v${res.key_version}. Prior issued offers remain valid.`,
          );
          await cache.invalidateQueries({ queryKey: ["issuer-company"] });
        },
      },
    );
  }

  async function revokeKey(): Promise<void> {
    await run(
      "revoke-key",
      ({ signal }) => issuerApi.revokeKey(token, signal),
      {
        fallback: "Could not revoke key.",
        onSuccess: async () => {
          setNotice("Company Ed25519 signing key revoked permanently.");
          await cache.invalidateQueries({ queryKey: ["issuer-company"] });
        },
      },
    );
  }

  async function issueOffer(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setVerifyUrl("");
    await run(
      "issue",
      ({ signal }) =>
        issuerApi.issueOffer(
          token,
          {
            candidate_user_id: candidateId.trim(),
            title,
            base_minor: Number(baseMinor),
            currency,
          },
          signal,
        ),
      {
        fallback: "Could not issue the offer.",
        onSuccess: async (res) => {
          setVerifyUrl(`${window.location.origin}${res.verify_path}`);
          setNotice(`Signed offer issued (${res.id.slice(0, 8)}).`);
          setTitle("");
          setBaseMinor("");
          await cache.invalidateQueries({ queryKey: ["issued-offers"] });
        },
      },
    );
  }

  async function revokeOffer(offerId: string): Promise<void> {
    await run(
      `revoke:${offerId}`,
      ({ signal }) => issuerApi.revokeOffer(token, offerId, signal),
      {
        fallback: "Could not revoke offer.",
        onSuccess: async () => {
          setNotice(`Issued offer ${offerId.slice(0, 8)} revoked immediately.`);
          await cache.invalidateQueries({ queryKey: ["issued-offers"] });
        },
      },
    );
  }

  async function downloadArtifact(offerId: string, kind: "pdf" | "qr"): Promise<void> {
    await run(
      `${kind}:${offerId}`,
      ({ signal }) => issuerApi.downloadArtifact(token, offerId, kind, signal),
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
        isError={profile.isError}
        errorMessage={toErrorMessage(profile.error, "Unable to load company profile.")}
        busy={busyKey}
        onOnboard={onboardCompany}
        onVerifyDomain={verifyDomain}
        onRotateKey={rotateKey}
        onRevokeKey={revokeKey}
      />

      <div className="grid grid--bento">
        <IssueOfferPanel
          company={company}
          candidateId={candidateId}
          title={title}
          baseMinor={baseMinor}
          currency={currency}
          verifyUrl={verifyUrl}
          busy={busyKey === "issue"}
          onCandidateIdChange={setCandidateId}
          onTitleChange={setTitle}
          onBaseMinorChange={setBaseMinor}
          onCurrencyChange={setCurrency}
          onSubmit={issueOffer}
        />

        <IssuedOffersPanel
          items={issued.data?.items ?? []}
          isLoading={issued.isLoading}
          isError={issued.isError}
          errorMessage={toErrorMessage(issued.error, "Unable to load issued offers.")}
          busy={busyKey}
          onDownloadArtifact={downloadArtifact}
          onRevokeOffer={revokeOffer}
        />
      </div>
    </Page>
  );
}
