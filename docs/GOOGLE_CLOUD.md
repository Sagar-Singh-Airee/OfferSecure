# Google Cloud deployment architecture

OfferSecure is packaged via the root `Dockerfile` as a unified Node.js 22 Cloud Run container serving both the Express API and the pre-built React/Vite frontend bundle on port 3000. Deploy behind an HTTPS Load Balancer or Cloud Armor where feasible, using immutable container image digests in Cloud Build (`cloudbuild.yaml`). [Cloud Run deployment documentation](https://cloud.google.com/run/docs/deploying)

For constrained student/demo budgets, see [Firebase setup and budget guardrails](FIREBASE_AND_BUDGET.md). Do not rely on Cloud Run's ephemeral container filesystem without a persistent volume or database for long-lived production state.

## Recommended Google Cloud services

| Concern | Google Cloud service | Service-account privilege |
| --- | --- | --- |
| App/API runtime | Cloud Run (`Dockerfile`) | Minimal runtime service identity |
| Secrets | Secret Manager | Secret Accessor (`JWT_SECRET`, `MASTER_KEY`) |
| Persistent volume / DB | Persistent Cloud Storage volume / Cloud SQL | Scoped storage/SQL client role |
| Optional AI explanations | Vertex AI (`GOOGLE_CLOUD_PROJECT`) | Vertex AI User only when enabled |
| Optional OCR | Cloud Vision / Document OCR endpoint | Minimal OCR reader identity |
| Logs & alerts | Cloud Logging / Monitoring | Log Writer, Metric Writer |

## Encryption & key management design

OfferSecure encrypts offer blobs, Pay Passport consent fields, Ed25519 private keys, and fraud evidence envelopes using **AES-256-GCM** bound to per-record Additional Authenticated Data (AAD), with multi-key rotation supported through `MASTER_KEYS` and `MASTER_KEY_ID`. When deploying to Google Cloud, manage `JWT_SECRET` and `MASTER_KEY` / `MASTER_KEYS` in **Secret Manager** and inject them as Cloud Run secret environment variables—never commit key material or JSON credentials into the repository.

## AI explanation guardrails

Set `AI_EXPLANATIONS_ENABLED=true` only after reviewing data governance requirements. The explanation route sends **only** deterministic trust level, numeric risk score, and pre-redacted finding strings—never raw offer files, candidate PII, employer contacts, or compensation figures. Output is strictly assistive and cannot mutate offer trust, blacklist state, or consent permissions.

## Deployment checklist

1. Provision Cloud Run, Artifact Registry, and Secret Manager secrets (`JWT_SECRET`, `MASTER_KEY`).
2. Configure `ENV=production`, `NODE_ENV=production`, `COOKIE_SECURE=true`, and your exact HTTPS origin in `CORS_ORIGINS`.
3. Mount persistent storage at `/data` and set `OFFERSECURE_DATA_FILE=/data/offersecure-store.json` (or migrate `AppStore` to Cloud SQL / Firestore for multi-instance horizontal scaling).
4. Build and deploy via `cloudbuild.yaml`.
5. Configure Cloud Armor rate limits, Cloud Audit Logs, and secret rotation alerts before onboarding real candidate data.
