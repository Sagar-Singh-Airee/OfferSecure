import crypto from "node:crypto";
import dns from "node:dns/promises";
import type { Currency } from "../../shared/constants.js";
import type { AppSettings } from "../config.js";
import { decryptEnvelope, encryptEnvelope, generateEd25519KeyPair, randomToken, signEd25519 } from "../crypto.js";
import { DomainError, renderOfferPdf, renderVerificationQrSvg, safeParseJsonObject } from "../domain.js";
import type { AppStore, Company, Offer, User } from "../store.js";
import {
  canonicalOfferPayload,
  getHrCompany,
  getIssuedOfferForArtifact,
  issuerSignatureValid,
} from "./domainGuards.js";

function toCompanyProfileDto(company: Company) {
  return {
    id: company.id,
    name: company.name,
    domain: company.domain,
    domain_verified: company.domain_verified,
    key_revoked: company.key_revoked,
    key_version: company.key_version ?? 1,
    dns_txt_host: `_offersecure.${company.domain}`,
    dns_txt_record: `offersecure-verify=${company.dns_verification_token}`,
    created_at: company.created_at.toISOString(),
  };
}

async function verifyLiveDnsTxt(host: string, expectedRecord: string): Promise<boolean> {
  try {
    const records = await dns.resolveTxt(host);
    return records.some((chunks) => chunks.join("").includes(expectedRecord));
  } catch {
    // NXDOMAIN or missing TXT record yields false so the caller surfaces 409 with DNS setup steps
    return false;
  }
}

/**
 * Fetches the HR admin's linked issuing company profile, backfilling a DNS TXT token if missing.
 */
export function getIssuerCompanyProfile(user: User, appStore: AppStore) {
  if (!user.company_id) {
    return null;
  }
  const company = appStore.companies.get(user.company_id);
  if (!company) {
    return null;
  }
  if (!company.dns_verification_token) {
    company.dns_verification_token = randomToken(16);
    appStore.saveCompany(company);
  }
  return toCompanyProfileDto(company);
}

/**
 * Onboards a new issuing company with an isolated Ed25519 signing keypair and DNS TXT token.
 */
export function onboardIssuerCompany(
  user: User,
  input: { name: string; domain: string },
  settings: AppSettings,
  appStore: AppStore,
) {
  if (user.company_id) {
    throw new DomainError(409, "Conflict", "This HR account is already linked to a company.");
  }
  const normDomain = input.domain.toLowerCase();
  if (appStore.findCompanyByDomainOrName(normDomain, input.name)) {
    throw new DomainError(409, "Conflict", "A company with that name or domain already exists.");
  }
  const { publicKey, privateKey } = generateEd25519KeyPair();
  const company: Company = {
    id: crypto.randomUUID(),
    name: input.name,
    domain: normDomain,
    public_key: publicKey,
    encrypted_private_key: encryptEnvelope(privateKey, settings, Buffer.from(normDomain)),
    key_revoked: false,
    key_version: 1,
    previous_public_keys: [],
    domain_verified: false,
    dns_verification_token: randomToken(16),
    created_at: new Date(),
  };
  user.company_id = company.id;
  appStore.saveUser(user);
  appStore.addCompany(company);
  appStore.appendAudit(user.id, "company.onboarded", { company_id: company.id, domain: company.domain });

  return {
    id: company.id,
    domain: company.domain,
    domain_verified: company.domain_verified,
    dns_txt_host: `_offersecure.${company.domain}`,
    dns_txt_record: `offersecure-verify=${company.dns_verification_token}`,
    note: "Add a TXT record to your DNS and call POST /issuer/company/verify-domain.",
  };
}

/**
 * Verifies corporate domain ownership via live DNS TXT lookup or demo simulation (demo env only).
 */
export async function verifyIssuerDomain(
  user: User,
  simulateDemo: boolean,
  settings: AppSettings,
  appStore: AppStore,
) {
  const company = getHrCompany(user, appStore);
  if (!company.dns_verification_token) {
    company.dns_verification_token = randomToken(16);
  }
  const host = `_offersecure.${company.domain}`;
  const expected = `offersecure-verify=${company.dns_verification_token}`;

  if (simulateDemo) {
    if (settings.env !== "demo") {
      throw new DomainError(
        403,
        "Demo simulation disabled",
        "Live DNS TXT verification is required outside demo mode.",
      );
    }
    company.domain_verified = true;
    appStore.saveCompany(company);
    appStore.appendAudit(user.id, "company.domain_verified", {
      company_id: company.id,
      mode: "simulated_demo",
    });
    return {
      verified: true,
      mode: "simulated_demo",
      note: "Demo mode: DNS TXT verification was simulated. Production requires a live TXT record.",
      dns_txt_host: host,
      dns_txt_record: expected,
    };
  }

  if (!(await verifyLiveDnsTxt(host, expected))) {
    throw new DomainError(
      409,
      "DNS TXT record not found",
      `Publish TXT record '${expected}' at ${host} and retry.`,
    );
  }
  company.domain_verified = true;
  appStore.saveCompany(company);
  appStore.appendAudit(user.id, "company.domain_verified", { company_id: company.id, mode: "live_dns" });
  return {
    verified: true,
    mode: "live_dns",
    note: "Verified via live DNS TXT lookup.",
    dns_txt_host: host,
    dns_txt_record: expected,
  };
}

/**
 * Rotates an issuing company's Ed25519 keypair, optionally revoking all prior public keys.
 */
export function rotateCompanyKey(
  user: User,
  revokePrevious: boolean,
  settings: AppSettings,
  appStore: AppStore,
) {
  const company = getHrCompany(user, appStore);
  if (company.key_revoked) {
    throw new DomainError(
      409,
      "Key permanently revoked",
      "Cannot rotate or reinstate a permanently revoked company signing key.",
    );
  }
  const currentVersion = company.key_version ?? 1;
  const archived = company.previous_public_keys ? [...company.previous_public_keys] : [];
  archived.push({
    version: currentVersion,
    public_key: company.public_key,
    revoked: revokePrevious || company.key_revoked,
  });
  if (revokePrevious) {
    for (const item of archived) {
      item.revoked = true;
    }
  }
  const { publicKey, privateKey } = generateEd25519KeyPair();
  company.previous_public_keys = archived;
  company.key_version = currentVersion + 1;
  company.public_key = publicKey;
  company.encrypted_private_key = encryptEnvelope(privateKey, settings, Buffer.from(company.domain));
  company.key_revoked = false;
  appStore.saveCompany(company);
  appStore.appendAudit(user.id, "company.key_rotated", {
    company_id: company.id,
    key_version: String(company.key_version),
    revoke_previous: String(revokePrevious),
  });
  return {
    id: company.id,
    key_version: company.key_version,
    revoke_previous: revokePrevious,
    status: "key_rotated",
  };
}

/**
 * Permanently revokes the company signing key so no new offers can be signed and existing checks flag revoked.
 */
export function revokeCompanyKey(user: User, appStore: AppStore): { id: string; status: string } {
  const company = getHrCompany(user, appStore);
  if (!company.key_revoked) {
    company.key_revoked = true;
    appStore.saveCompany(company);
    appStore.appendAudit(user.id, "company.key_revoked", { company_id: company.id });
  }
  return { id: company.id, status: "key_revoked" };
}

/**
 * Lists all offers cryptographically issued by an HR admin's company.
 */
export function listCompanyIssuedOffers(user: User, appStore: AppStore) {
  if (!user.company_id) {
    return [];
  }
  return appStore.listOffersForCompany(user.company_id).map((item) => {
    const parsed = safeParseJsonObject(item.parsed_json) as { title?: string; currency?: string };
    return {
      id: item.id,
      public_id: item.public_id,
      verify_path: item.public_id ? `/verify/${item.public_id}` : null,
      state: item.state,
      title: parsed.title ?? "Offer",
      currency: parsed.currency ?? null,
      issued_at: item.issued_at ? item.issued_at.toISOString() : null,
      revoked_at: item.revoked_at ? item.revoked_at.toISOString() : null,
    };
  });
}

/**
 * Issues and Ed25519-signs an official offer letter bound to a candidate user UUID.
 */
export function issueSignedOffer(
  user: User,
  input: { candidate_user_id: string; base_minor: number; currency: Currency; title: string },
  settings: AppSettings,
  appStore: AppStore,
) {
  const company = getHrCompany(user, appStore);
  const candidate = appStore.users.get(input.candidate_user_id);
  if (!candidate) {
    throw new DomainError(404, "Not found", "Candidate or company not found.");
  }
  if (company.key_revoked || !company.domain_verified) {
    throw new DomainError(409, "Issuer unavailable", "The company signer is not active and domain-verified.");
  }
  const now = new Date();
  const offer: Offer = {
    id: crypto.randomUUID(),
    owner_id: candidate.id,
    company_id: company.id,
    public_id: randomToken(16),
    filename: "issuer-generated",
    encrypted_blob: Buffer.alloc(0),
    fingerprint: "0".repeat(64),
    simhash: 0n,
    simhash_bands: ["0:0000"],
    state: "VERIFIED",
    trust_level: "GREEN",
    risk_score: 0,
    parsed_json: JSON.stringify({
      base_minor: input.base_minor,
      currency: input.currency,
      title: input.title,
    }),
    assessment_json: "{}",
    issuer_signature: null,
    key_version: company.key_version ?? 1,
    issued_at: now,
    revoked_at: null,
    created_at: now,
  };
  const privDer = decryptEnvelope(company.encrypted_private_key, settings, Buffer.from(company.domain));
  offer.issuer_signature = signEd25519(privDer, canonicalOfferPayload(offer));
  appStore.addOffer(offer);
  appStore.appendAudit(user.id, "offer.issued", {
    offer_id: offer.id,
    company_id: company.id,
    key_version: String(offer.key_version ?? 1),
  });
  return {
    id: offer.id,
    verify_path: `/verify/${offer.public_id}`,
    note: "Ed25519 signature issued and verifiable via public link, PDF, or QR artifact.",
  };
}

/**
 * Revokes an issued offer scoped strictly to the issuing company.
 */
export function revokeCompanyOffer(user: User, offerId: string, appStore: AppStore) {
  const offer = appStore.offers.get(offerId);
  if (!offer || offer.company_id !== user.company_id) {
    throw new DomainError(404, "Not found", "Resource not found.");
  }
  if (offer.state !== "REVOKED") {
    offer.state = "REVOKED";
    offer.revoked_at = new Date();
    appStore.saveOffer(offer);
    appStore.appendAudit(user.id, "offer.revoked", { offer_id: offer.id });
  }
  return { id: offer.id, status: offer.state };
}

/**
 * Generates a PDF verification artifact for an issued offer scoped to owner or tenant HR admin.
 */
export function buildOfferPdfArtifact(
  user: User,
  offerId: string,
  origin: string,
  appStore: AppStore,
): { pdfBytes: Buffer; filename: string } {
  const { offer, company } = getIssuedOfferForArtifact(user, offerId, appStore);
  const parsed = safeParseJsonObject(offer.parsed_json) as {
    title?: string;
    currency?: string;
    base_minor?: number;
  };
  const verifyUrl = `${origin}/verify/${offer.public_id}`;
  const pdfBytes = renderOfferPdf({
    companyName: company.name,
    title: parsed.title ?? "Offer",
    currency: parsed.currency ?? "INR",
    baseMinor: typeof parsed.base_minor === "number" ? parsed.base_minor : 0,
    publicId: offer.public_id ?? "",
    issuedAt: offer.issued_at ? offer.issued_at.toISOString().slice(0, 10) : "N/A",
    verifyUrl,
    status: offer.state,
  });
  return {
    pdfBytes,
    filename: `offersecure-${offer.public_id || offer.id.slice(0, 8)}.pdf`,
  };
}

/**
 * Generates an ISO/IEC 18004 QR SVG verification artifact for an issued offer.
 */
export function buildOfferQrArtifact(
  user: User,
  offerId: string,
  origin: string,
  appStore: AppStore,
): string {
  const { offer } = getIssuedOfferForArtifact(user, offerId, appStore);
  const verifyUrl = `${origin}/verify/${offer.public_id}`;
  return renderVerificationQrSvg(verifyUrl, offer.public_id ?? offer.id);
}

/**
 * Verifies a public offer attestation ID without exposing candidate identity or compensation PII.
 */
export function getPublicOfferVerification(publicId: string, appStore: AppStore) {
  const offer = appStore.findOfferByPublicId(publicId);
  if (!offer || !offer.company_id || !offer.issuer_signature) {
    throw new DomainError(404, "Not found", "Verification record not found.");
  }
  const company = appStore.companies.get(offer.company_id);
  if (!company || company.key_revoked) {
    return { status: "REVOKED", company: "Unavailable", issue_date: "Unavailable", identity: "Hidden" };
  }
  if (!issuerSignatureValid(offer, appStore)) {
    return { status: "INVALID", company: company.name, issue_date: "Unavailable", identity: "Hidden" };
  }
  const status = offer.state === "REVOKED" ? "REVOKED" : "ACTIVE";
  const issued = offer.issued_at ? offer.issued_at.toISOString().slice(0, 10) : "Unavailable";
  return {
    status,
    company: company.name,
    issue_date: issued,
    identity: "Candidate identity hidden",
  };
}
