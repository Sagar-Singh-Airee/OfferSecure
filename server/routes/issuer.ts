import express, { type NextFunction, type Request, type Response } from "express";
import type { AppSettings } from "../config.js";
import { isHtmlBrowserNavigation, requestOrigin, requireRoles } from "../http.js";
import {
  buildOfferPdfArtifact,
  buildOfferQrArtifact,
  getIssuerCompanyProfile,
  getPublicOfferVerification,
  issueSignedOffer,
  listCompanyIssuedOffers,
  onboardIssuerCompany,
  revokeCompanyKey,
  revokeCompanyOffer,
  rotateCompanyKey,
  verifyIssuerDomain,
} from "../services/issuerService.js";
import type { AppStore } from "../store.js";
import {
  issueOfferSchema,
  nonEmptyTokenParamSchema,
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
    res.json({ company: getIssuerCompanyProfile(user, appStore) });
  });

  router.post("/issuer/company", (req: Request, res: Response) => {
    const user = requireRoles(req, settings, appStore, "HR_ADMIN");
    const payload = parseWithSchema(onboardCompanySchema, req.body ?? {});
    res.status(201).json(onboardIssuerCompany(user, payload, settings, appStore));
  });

  router.post("/issuer/company/verify-domain", async (req: Request, res: Response, next: NextFunction) => {
    try {
      const user = requireRoles(req, settings, appStore, "HR_ADMIN");
      const { simulate_demo: simulateDemo } = parseWithSchema(verifyDomainSchema, req.body ?? {});
      res.json(await verifyIssuerDomain(user, simulateDemo, settings, appStore));
    } catch (err) {
      next(err);
    }
  });

  router.post("/issuer/company/rotate-key", (req: Request, res: Response) => {
    const user = requireRoles(req, settings, appStore, "HR_ADMIN");
    const { revoke_previous } = parseWithSchema(rotateKeySchema, req.body ?? {});
    res.json(rotateCompanyKey(user, revoke_previous, settings, appStore));
  });

  router.post("/issuer/company/revoke-key", (req: Request, res: Response) => {
    const user = requireRoles(req, settings, appStore, "HR_ADMIN");
    res.json(revokeCompanyKey(user, appStore));
  });

  router.get("/issuer/offers", (req: Request, res: Response) => {
    const user = requireRoles(req, settings, appStore, "HR_ADMIN");
    res.json({ items: listCompanyIssuedOffers(user, appStore) });
  });

  router.post("/issuer/offers", (req: Request, res: Response) => {
    const user = requireRoles(req, settings, appStore, "HR_ADMIN");
    const payload = parseWithSchema(issueOfferSchema, req.body ?? {});
    res.status(201).json(issueSignedOffer(user, payload, settings, appStore));
  });

  router.post("/issuer/offers/:offerId/revoke", (req: Request, res: Response) => {
    const user = requireRoles(req, settings, appStore, "HR_ADMIN");
    const offerId = parseWithSchema(uuidSchema, req.params.offerId);
    res.json(revokeCompanyOffer(user, offerId, appStore));
  });

  router.get("/issuer/offers/:offerId/pdf", (req: Request, res: Response) => {
    const user = requireRoles(req, settings, appStore, "CANDIDATE", "HR_ADMIN");
    const offerId = parseWithSchema(uuidSchema, req.params.offerId);
    const { pdfBytes, filename } = buildOfferPdfArtifact(
      user,
      offerId,
      requestOrigin(req, settings),
      appStore,
    );
    const safeFilename = filename.replace(/[^A-Za-z0-9._-]/g, "_");
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `attachment; filename="${safeFilename}"`);
    res.send(pdfBytes);
  });

  router.get("/issuer/offers/:offerId/qr", (req: Request, res: Response) => {
    const user = requireRoles(req, settings, appStore, "CANDIDATE", "HR_ADMIN");
    const offerId = parseWithSchema(uuidSchema, req.params.offerId);
    const svg = buildOfferQrArtifact(user, offerId, requestOrigin(req, settings), appStore);
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Content-Security-Policy", "default-src 'none'; style-src 'none'; sandbox");
    res.setHeader("Content-Type", "image/svg+xml");
    res.send(svg);
  });

  router.get("/verify/:publicId", (req: Request, res: Response, next: NextFunction) => {
    if (isHtmlBrowserNavigation(req)) {
      next();
      return;
    }
    const publicId = parseWithSchema(nonEmptyTokenParamSchema, req.params.publicId);
    res.json(getPublicOfferVerification(publicId, appStore));
  });

  return router;
}
