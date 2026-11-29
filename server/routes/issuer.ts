import crypto from "node:crypto";
import dns from "node:dns/promises";
import express, { type NextFunction, type Request, type Response } from "express";
import type { AppSettings } from "../config.js";
import { decryptEnvelope, encryptEnvelope, generateEd25519KeyPair, randomToken, signEd25519 } from "../crypto.js";
import { DomainError, renderOfferPdf, renderVerificationQrSvg, safeParseJsonObject } from "../domain.js";
import {
  canonicalOfferPayload,
  getIssuedOfferForArtifact,
  issuerSignatureValid,
  requestOrigin,
  requireRoles,
} from "../http.js";
import type { AppStore, Company, Offer } from "../store.js";
import {
  issueOfferSchema,
  onboardCompanySchema,
  parseWithSchema,
  rotateKeySchema,
  uuidSchema,
  verifyDomainSchema,
} from "../validation.js";

/**
 * Registers HR issuer company onboarding, DNS TXT verification, Ed25519 key lifecycle,
 * signed offer issuance, artifact downloads, and public /verify attestation routes.
 */
export function createIssuerRouter(settings: AppSettings, appStore: AppStore): express.Router {
  const router = express.Router();

  router.get("/issuer/company", (req: Request, res: Response) => {
    const user = requireRoles(req, settings, appStore, "HR_ADMIN");
    if (!user.company_id) {
      res.json({ company: null });
      return;
    }
    const company = appStore.companies.get(user.company_id);
    if (!company) {
      res.json({ company: null });
      return;
    }
    if (!company.dns_verification_token) {
      company.dns_verification_token = randomToken(16);
      appStore.saveCompany(company);
    }
    res.json({
      company: {
        id: company.id,
        name: company.name,
        domain: company.domain,
        domain_verified: company.domain_verified,
        key_revoked: company.key_revoked,
        key_version: company.key_version ?? 1,
        dns_txt_host: `_offersecure.${company.domain}`,
        dns_txt_record: `offersecure-verify=${company.dns_verification_token}`,
        created_at: company.created_at.toISOString(),
      },
    });
  });

  router.post("/issuer/company", (req: Request, res: Response) => {
    const user = requireRoles(req, settings, appStore, "HR_ADMIN");
    if (user.company_id) {
      throw new DomainError(409, "Conflict", "This HR account is already linked to a company.");
    }
    const { name, domain } = parseWithSchema(onboardCompanySchema, req.body ?? {});
    const normDomain = domain.toLowerCase();
    if (appStore.findCompanyByDomainOrName(normDomain, name)) {
      throw new DomainError(409, "Conflict", "A company with that name or domain already exists.");
    }
    const { publicKey, privateKey } = generateEd25519KeyPair();
    const company: Company = {
      id: crypto.randomUUID(),
      name,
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
    res.status(201).json({
      id: company.id,
      domain: company.domain,
      domain_verified: company.domain_verified,
      dns_txt_host: `_offersecure.${company.domain}`,
      dns_txt_record: `offersecure-verify=${company.dns_verification_token}`,
      note: "Add a TXT record to your DNS and call POST /issuer/company/verify-domain.",
    });
  });

  router.post("/issuer/company/verify-domain", async (req: Request, res: Response, next: NextFunction) => {
    try {
      const user = requireRoles(req, settings, appStore, "HR_ADMIN");
      if (!user.company_id) {
        throw new DomainError(409, "Company required", "Onboard a company before verifying its domain.");
      }
      const company = appStore.companies.get(user.company_id);
      if (!company) {
        throw new DomainError(404, "Not found", "Resource not found.");
      }
      if (!company.dns_verification_token) {
        company.dns_verification_token = randomToken(16);
      }
      const { simulate_demo: simulateDemo } = parseWithSchema(verifyDomainSchema, req.body ?? {});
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
        res.json({
          verified: true,
          mode: "simulated_demo",
          note: "Demo mode: DNS TXT verification was simulated. Production requires a live TXT record.",
          dns_txt_host: `_offersecure.${company.domain}`,
          dns_txt_record: `offersecure-verify=${company.dns_verification_token}`,
        });
        return;
      }

      const host = `_offersecure.${company.domain}`;
      const expected = `offersecure-verify=${company.dns_verification_token}`;
      let matched = false;
      try {
        const records = await dns.resolveTxt(host);
        matched = records.some((chunks) => chunks.join("").includes(expected));
      } catch {
        matched = false;
      }
      if (!matched) {
        throw new DomainError(
          409,
          "DNS TXT record not found",
          `Publish TXT record '${expected}' at ${host} and retry.`,
        );
      }
      company.domain_verified = true;
      appStore.saveCompany(company);
      appStore.appendAudit(user.id, "company.domain_verified", { company_id: company.id, mode: "live_dns" });
      res.json({
        verified: true,
        mode: "live_dns",
        note: "Verified via live DNS TXT lookup.",
        dns_txt_host: host,
        dns_txt_record: expected,
      });
    } catch (err) {
      next(err);
    }
  });

  router.post("/issuer/company/rotate-key", (req: Request, res: Response) => {
    const user = requireRoles(req, settings, appStore, "HR_ADMIN");
    if (!user.company_id) {
      throw new DomainError(409, "Company required", "No company is associated with this request.");
    }
    const company = appStore.companies.get(user.company_id);
    if (!company) {
      throw new DomainError(404, "Not found", "Resource not found.");
    }
    const { revoke_previous } = parseWithSchema(rotateKeySchema, req.body ?? {});
    const currentVersion = company.key_version ?? 1;
    const archived = company.previous_public_keys ? [...company.previous_public_keys] : [];
    archived.push({
      version: currentVersion,
      public_key: company.public_key,
      revoked: revoke_previous || company.key_revoked,
    });
    if (revoke_previous) {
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
      revoke_previous: String(revoke_previous),
    });
    res.json({
      id: company.id,
      key_version: company.key_version,
      revoke_previous,
      status: "key_rotated",
    });
  });

  router.post("/issuer/company/revoke-key", (req: Request, res: Response) => {
    const user = requireRoles(req, settings, appStore, "HR_ADMIN");
    if (!user.company_id) {
      throw new DomainError(409, "Company required", "No company is associated with this request.");
    }
    const company = appStore.companies.get(user.company_id);
    if (!company) {
      throw new DomainError(404, "Not found", "Resource not found.");
    }
    company.key_revoked = true;
    appStore.saveCompany(company);
    appStore.appendAudit(user.id, "company.key_revoked", { company_id: company.id });
    res.json({ id: company.id, status: "key_revoked" });
  });

  router.get("/issuer/offers", (req: Request, res: Response) => {
    const user = requireRoles(req, settings, appStore, "HR_ADMIN");
    if (!user.company_id) {
      res.json({ items: [] });
      return;
    }
    const items = appStore.listOffersForCompany(user.company_id).map((item) => {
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
    res.json({ items });
  });

  router.post("/issuer/offers", (req: Request, res: Response) => {
    const user = requireRoles(req, settings, appStore, "HR_ADMIN");
    if (!user.company_id) {
      throw new DomainError(409, "Company required", "This HR account is not scoped to a company.");
    }
    const { candidate_user_id, base_minor, currency, title } = parseWithSchema(
      issueOfferSchema,
      req.body ?? {},
    );

    const company = appStore.companies.get(user.company_id);
    const candidate = appStore.users.get(candidate_user_id);
    if (!company || !candidate) {
      throw new DomainError(404, "Not found", "Candidate or company not found.");
    }
    if (company.key_revoked || !company.domain_verified) {
      throw new DomainError(409, "Issuer unavailable", "The company signer is not active and domain-verified.");
    }
    const parsed = { base_minor, currency, title };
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
      parsed_json: JSON.stringify(parsed),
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
    res.status(201).json({
      id: offer.id,
      verify_path: `/verify/${offer.public_id}`,
      note: "Ed25519 signature issued and verifiable via public link, PDF, or QR artifact.",
    });
  });

  router.post("/issuer/offers/:offerId/revoke", (req: Request, res: Response) => {
    const user = requireRoles(req, settings, appStore, "HR_ADMIN");
    const offerId = parseWithSchema(uuidSchema, req.params.offerId);
    const offer = appStore.offers.get(offerId);
    if (!offer || offer.company_id !== user.company_id) {
      throw new DomainError(404, "Not found", "Resource not found.");
    }
    offer.state = "REVOKED";
    offer.revoked_at = new Date();
    appStore.saveOffer(offer);
    appStore.appendAudit(user.id, "offer.revoked", { offer_id: offer.id });
    res.json({ id: offer.id, status: offer.state });
  });

  router.get("/issuer/offers/:offerId/pdf", (req: Request, res: Response) => {
    const user = requireRoles(req, settings, appStore, "CANDIDATE", "HR_ADMIN");
    const offerId = parseWithSchema(uuidSchema, req.params.offerId);
    const { offer, company } = getIssuedOfferForArtifact(user, offerId, appStore);
    const parsed = safeParseJsonObject(offer.parsed_json) as {
      title?: string;
      currency?: string;
      base_minor?: number;
    };
    const verifyUrl = `${requestOrigin(req)}/verify/${offer.public_id}`;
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
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="offersecure-${offer.public_id || offer.id.slice(0, 8)}.pdf"`,
    );
    res.send(pdfBytes);
  });

  router.get("/issuer/offers/:offerId/qr", (req: Request, res: Response) => {
    const user = requireRoles(req, settings, appStore, "CANDIDATE", "HR_ADMIN");
    const offerId = parseWithSchema(uuidSchema, req.params.offerId);
    const { offer } = getIssuedOfferForArtifact(user, offerId, appStore);
    const verifyUrl = `${requestOrigin(req)}/verify/${offer.public_id}`;
    const svg = renderVerificationQrSvg(verifyUrl, offer.public_id ?? offer.id);
    res.setHeader("Content-Type", "image/svg+xml");
    res.send(svg);
  });

  router.get("/verify/:publicId", (req: Request, res: Response, next: NextFunction) => {
    const accept = req.headers.accept ?? "";
    if (accept.includes("text/html") && !accept.includes("application/json")) {
      next();
      return;
    }
    const offer = appStore.findOfferByPublicId(String(req.params.publicId));
    if (!offer || !offer.company_id || !offer.issuer_signature) {
      throw new DomainError(404, "Not found", "Verification record not found.");
    }
    const company = appStore.companies.get(offer.company_id);
    if (!company || company.key_revoked) {
      res.json({ status: "REVOKED", company: "Unavailable", issue_date: "Unavailable", identity: "Hidden" });
      return;
    }
    if (!issuerSignatureValid(offer, appStore)) {
      res.json({ status: "INVALID", company: company.name, issue_date: "Unavailable", identity: "Hidden" });
      return;
    }
    const status = offer.state === "REVOKED" ? "REVOKED" : "ACTIVE";
    const issued = offer.issued_at ? offer.issued_at.toISOString().slice(0, 10) : "Unavailable";
    res.json({
      status,
      company: company.name,
      issue_date: issued,
      identity: "Candidate identity hidden",
    });
  });

  return router;
}
