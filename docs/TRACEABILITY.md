# Requirements traceability

| Requirement / feature | Module | Endpoint | Test | Demo step |
| --- | --- | --- | --- | --- |
| R1 / trusted ingestion | `server/extraction.ts`, `server/routes/offers.ts` | `POST /offers` | `server/__tests__/domain.test.ts`, `server/__tests__/gaps_filled.test.ts` | Upload an offer |
| R1 / duplicate detection | `server/similarity.ts`, `server/store.ts`, `server/routes/offers.ts` | `POST /offers/:offerId/verify` | `server/__tests__/domain.test.ts`, `server/__tests__/api.integration.test.ts` | Review risk explanation |
| R1 / issuer signature | `server/crypto.ts`, `server/artifacts.ts`, `server/routes/issuer.ts` | `POST /issuer/offers`, `GET /verify/:publicId` | `server/__tests__/api.integration.test.ts`, `server/__tests__/gaps_filled.test.ts` | Issue and re-scan offer |
| R2 / consent sharing | `server/domain.ts`, `server/routes/shares.ts` | `POST /shares`, `GET/DELETE /shares/:token` | `server/__tests__/api.integration.test.ts`, `server/__tests__/gaps_filled.test.ts` | Share and revoke |
| R3 / evidence reports | `server/routes/fraud.ts`, `server/store.ts` | `POST /reports`, `GET /moderation/reports/:reportId` | `server/__tests__/api.integration.test.ts` | File encrypted, evidence-hashed report and restricted moderator review |
| R3 / restricted blacklist | `server/domain.ts`, `server/routes/fraud.ts` | `GET /blacklist`, `/moderation/reports/*` | `server/__tests__/domain.test.ts`, `server/__tests__/gaps_filled.test.ts` | Moderator lifecycle |
| Audit | `server/store.ts`, `server/routes/fraud.ts` | `GET /audit/verify` | `server/__tests__/store.test.ts`, `server/__tests__/api.integration.test.ts` | Verify tamper-evident audit hash chain |
| Auth / RBAC | `server/routes/auth.ts`, `server/routes/admin.ts`, `server/http.ts` | `/auth/*`, `/admin/*`, `/me/*` | `server/__tests__/api.integration.test.ts`, `server/__tests__/gaps_filled.test.ts` | Candidate-only offer access & Admin RBAC |
| Abuse controls / production guardrails | `server/http.ts`, `server/config.ts`, `server/app.ts` | auth, offer, share, report, moderation, and verify routes | `server/__tests__/ocr_and_config.test.ts`, `server/__tests__/gaps_filled.test.ts` | Retry safely after rate limit & validate prod secrets |
| Responsive candidate & role workspaces | `frontend/src/App.tsx`, `frontend/src/pages/*` | `/`, `/offers`, `/passport`, `/report`, `/workspace`, `/admin` | `frontend/src/__tests__/interactive_and_a11y.test.tsx` | Desktop or mobile workspace + axe-core WCAG audits |
| AI assistive explanation | `server/routes/offers.ts` | `POST /offers/:offerId/ai-explanation` | `server/__tests__/api.integration.test.ts` | Review plain-language guidance from redacted signals |
| Optional OCR & Firebase Auth | `server/ocr.ts`, `server/routes/auth.ts`, `frontend/src/firebase.ts` | `POST /auth/firebase/exchange` | `server/__tests__/ocr_and_config.test.ts`, `frontend/src/firebase.test.ts` | Optional cloud OCR & Firebase ID token verification |
