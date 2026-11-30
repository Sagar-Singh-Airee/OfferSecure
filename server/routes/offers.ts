import express, { type NextFunction, type Request, type Response } from "express";
import multer from "multer";
import type { AppSettings } from "../config.js";
import { DomainError, type Role } from "../domain.js";
import { authenticate, isHtmlBrowserNavigation, requireRoles } from "../http.js";
import {
  assessOwnedOffer,
  generateAiExplanation,
  getOfferSignals,
  getOwnedOfferDetail,
  ingestUploadedOffer,
  listOwnedOffers,
} from "../services/offerService.js";
import type { AppStore, User } from "../store.js";
import { paginationQuerySchema, parseWithSchema, uuidSchema } from "../validation.js";

const preAuthenticatedUsers = new WeakMap<Request, User>();

function requireRolesBeforeUpload(
  settings: AppSettings,
  appStore: AppStore,
  ...roles: Role[]
): express.RequestHandler {
  return (req: Request, _res: Response, next: NextFunction) => {
    try {
      const user = requireRoles(req, settings, appStore, ...roles);
      preAuthenticatedUsers.set(req, user);
      next();
    } catch (err) {
      next(err);
    }
  };
}

/**
 * Registers candidate/HR offer upload, extraction, risk scoring, signal inspection, and AI explanation routes.
 */
export function createOffersRouter(settings: AppSettings, appStore: AppStore): express.Router {
  const router = express.Router();
  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: settings.uploadMaxBytes + 1 },
  });
  const authorizeOfferUpload = requireRolesBeforeUpload(settings, appStore, "CANDIDATE", "HR_ADMIN");

  // Enforce authentication and role checks before multer buffers up to 5 MB into server memory.
  router.post(
    "/offers",
    authorizeOfferUpload,
    upload.single("file"),
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const user =
          preAuthenticatedUsers.get(req) ?? requireRoles(req, settings, appStore, "CANDIDATE", "HR_ADMIN");
        if (!req.file) {
          throw new DomainError(422, "Invalid upload", "No file was uploaded.");
        }
        const created = await ingestUploadedOffer(req.file, user, settings, appStore);
        res.status(201).json(created);
      } catch (err) {
        next(err);
      }
    },
  );

  router.get("/offers", (req: Request, res: Response, next: NextFunction) => {
    if (isHtmlBrowserNavigation(req)) {
      next();
      return;
    }
    const user = authenticate(req, settings, appStore);
    const { limit, offset } = parseWithSchema(paginationQuerySchema, req.query);
    res.json(listOwnedOffers(user.id, limit, offset, appStore));
  });

  router.get("/offers/:offerId", (req: Request, res: Response, next: NextFunction) => {
    if (isHtmlBrowserNavigation(req)) {
      next();
      return;
    }
    const user = authenticate(req, settings, appStore);
    const offerId = parseWithSchema(uuidSchema, req.params.offerId);
    res.json(getOwnedOfferDetail(offerId, user, appStore));
  });

  router.post("/offers/:offerId/verify", (req: Request, res: Response) => {
    const user = requireRoles(req, settings, appStore, "CANDIDATE", "HR_ADMIN");
    const offerId = parseWithSchema(uuidSchema, req.params.offerId);
    res.json(assessOwnedOffer(offerId, user, settings, appStore));
  });

  router.get("/offers/:offerId/signals", (req: Request, res: Response) => {
    const user = requireRoles(req, settings, appStore, "CANDIDATE", "HR_ADMIN");
    const offerId = parseWithSchema(uuidSchema, req.params.offerId);
    res.json(getOfferSignals(offerId, user, appStore));
  });

  router.post("/offers/:offerId/ai-explanation", (req: Request, res: Response) => {
    const user = requireRoles(req, settings, appStore, "CANDIDATE", "HR_ADMIN");
    const offerId = parseWithSchema(uuidSchema, req.params.offerId);
    res.json(generateAiExplanation(offerId, user, settings, appStore));
  });

  return router;
}
