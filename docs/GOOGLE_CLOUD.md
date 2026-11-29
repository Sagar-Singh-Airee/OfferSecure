# Google Cloud production plan

OfferSecure is deployable as two Cloud Run services: the FastAPI API and the responsive React web client. Deploy the API privately behind an HTTPS load balancer or IAP where feasible; expose only the public verification route through a separately rate-limited edge policy. Cloud Run runs container images as immutable revisions, so build image digests into deployment records. [Cloud Run deployment documentation](https://cloud.google.com/run/docs/deploying)

For the constrained demo profile, follow [Firebase setup and budget guardrails](FIREBASE_AND_BUDGET.md). Do not place the stateful API on Cloud Run with SQLite; its filesystem is not a durable database.

## Required services and identities

| Concern | Google Cloud service | Service-account privilege |
| --- | --- | --- |
| API/runtime | Cloud Run | Minimal service identity |
| Relational data | Cloud SQL for PostgreSQL | Cloud SQL Client only |
| Encrypted documents | Private Cloud Storage bucket | Storage Object User scoped to the bucket |
| Data key wrapping | Cloud KMS | Encrypt/Decrypt on exactly one KEK |
| AI explanations | Vertex AI through `google-genai` | Vertex AI User only when AI is enabled |
| Secrets | Secret Manager | Secret Accessor on individual secrets |
| Logs/alerts | Cloud Logging / Monitoring | Log Writer, metric writer as needed |

The API has lazy Google adapters in `backend/app/adapters/gcp.py`, so local tests do not need cloud credentials. Install the optional extra in Cloud Build: `pip install '.[gcp]'`. Use Application Default Credentials with a Cloud Run service identity—never a downloaded JSON key in the repository or browser.

## Encryption design

Generate a unique local AES-256-GCM data-encryption key (DEK) per protected object, encrypt the object locally, and use Cloud KMS only to wrap that DEK with a centrally managed KEK. Persist ciphertext, wrapped DEK, key version, and algorithm; never persist a plaintext DEK. This follows Google’s Cloud KMS envelope-encryption guidance. [Cloud KMS envelope encryption](https://cloud.google.com/kms/docs/envelope-encryption)

## AI guardrails

Set `AI_EXPLANATIONS_ENABLED=true` only after a data-protection review. The Vertex adapter sends **only** deterministic risk level, score, and already-safe reason strings. It never sends documents, candidate identity, employer contact details, or compensation values; its output is labelled assistive and cannot alter trust, blacklist, or consent state. Google’s current guidance is to use the Google Gen AI SDK for generative AI rather than the deprecated Vertex generative modules. [Vertex AI SDK guidance](https://cloud.google.com/python/docs/reference/vertexai/latest)

## Deployment sequence

1. Create a project, regional Artifact Registry repository, Cloud SQL Postgres instance, private bucket, KMS key, and least-privilege Cloud Run service accounts.
2. Set production secrets through Secret Manager and deploy them as environment variables; set `ENV=production`, `COOKIE_SECURE=true`, `DATABASE_URL` to Cloud SQL, and an exact `CORS_ORIGINS` value.
3. Apply Alembic migrations before sending traffic. SQLite is only for the local/demo profile and must not be used on Cloud Run’s ephemeral filesystem.
4. Build the API image, deploy it, then build the web image with `VITE_API_BASE_URL` set to the HTTPS API URL. `cloudbuild.yaml` is a starting build recipe.
5. Enable Cloud Armor/rate limits, Cloud Audit Logs, alerting, bucket retention policy, database backup/PITR, and vulnerability scanning before any real candidate data is processed.

Cloud Storage uploads should use randomized, private object names and never make a bucket/object public. [Cloud Storage upload guidance](https://cloud.google.com/storage/docs/uploading-objects)
