# OfferSecure

OfferSecure is a privacy-first recruitment-offer verification application. It gives candidates a responsive desktop/mobile workspace to assess offers, share verified compensation with explicit consent, and report evidence-backed fraud.

> **Demo boundary:** DNS ownership validation, mail delivery, KMS/HSM key custody, antivirus scanning, and OCR are port interfaces with safe local/demo adapters. They are visibly marked as simulated in the application and are not represented as production controls.

## Quick start

```powershell
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -e ".[dev]"
uvicorn app.main:app --app-dir backend --reload
npm --prefix frontend run dev
```

Open `http://localhost:5173`. The API is at `http://localhost:8000`; test it with `python -m pytest backend/tests`. For an idempotent local demo seed, run `python -m scripts.seed`.

For Firebase sign-in, Google Cloud deployment, and a cost-conscious demo setup, follow [Firebase and ₹50 budget guide](docs/FIREBASE_AND_BUDGET.md) and [Google Cloud plan](docs/GOOGLE_CLOUD.md). Copy both environment templates first:

```powershell
Copy-Item .env.example .env
Copy-Item frontend/.env.example frontend/.env
```

Leave Firebase disabled to use the fully working local email/password demo. Enabling Firebase switches the same sign-in form to Firebase Authentication and securely exchanges the Firebase ID token at the API.

## Architecture

```mermaid
flowchart LR
  UI[React client] --> API[FastAPI routers]
  API --> SVC[Application services]
  SVC --> DOMAIN[Pure domain logic]
  SVC --> ADAPTERS[Storage, OCR, clock and crypto adapters]
  SVC --> DB[(SQLite / Postgres-compatible schema)]
  UI --> FIREBASE[Optional Firebase Authentication]
  ADAPTERS --> GCP[Optional GCS / KMS / Vertex AI]
```

| Requirement | Implemented capability |
| --- | --- |
| R1 | Validated offer ingestion, document fingerprints, explainable risk assessment |
| R2 | Field-scoped encrypted compensation records and revocable consent links |
| R3 | Evidence-hashed fraud reports, restricted blacklist workflow, audit chain |

Read [the traceability matrix](docs/TRACEABILITY.md) before the demo. The risk assessment is assistive: a valid issuer signature proves issuance, not employer intent.

## What works now

- Responsive role journeys: candidate local/Firebase sign-in, secure upload, deterministic risk assessment, offer history, consent sharing and immediate revocation, fraud reporting; HR signed-offer issuance; verifier restricted sender lookup; and moderated R3 review.
- Ed25519 issuer signing/verification and revocation, field allowlisting, AES-GCM storage, rotating refresh tokens, RBAC, IDOR protections, and hash-chain audit verification.
- Optional AI plain-language explanation operates only on redacted deterministic signals. It never determines trust, fraud, roles, or consent.

## Deliberately not misrepresented

This repo is a strong working foundation, not a claim that every broad specification item is complete. OCR/PDF sandboxing, malware scanning, real DNS proof, SMS/email, QR/PDF rendering, multi-instance edge rate limiting, and Alembic migrations remain necessary before real recruitment data is accepted. Use PostgreSQL and the documented Google Cloud production controls before deploying; Cloud Run with SQLite and demo secrets are intentionally rejected in production mode.
