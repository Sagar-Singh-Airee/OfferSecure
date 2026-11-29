# OfferSecure

OfferSecure is a privacy-first recruitment-offer verification application. It gives candidates a responsive desktop/mobile workspace to assess offers, share verified compensation with explicit consent, and report evidence-backed fraud.

> **Demo boundary:** DNS ownership validation, mail delivery, KMS/HSM key custody, antivirus scanning, and OCR are port interfaces with safe local/demo adapters. They are visibly marked as simulated in the application and are not represented as production controls.

## Quick start

> **Windows one-command start:**
>
> ```powershell
> .\start.ps1
> ```
>
> This starts the FastAPI backend on `:8000` **and** the Vite frontend on `:5173` together.
> The Vite dev server **proxies** all API calls through itself — the browser stays same-origin,
> so CORS is irrelevant and the HttpOnly refresh cookie works without any extra configuration.

Or manually in two terminals:

```powershell
# Terminal 1 — backend
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -e ".[dev]"
uvicorn app.main:app --app-dir backend --reload
```

```powershell
# Terminal 2 — frontend
npm --prefix frontend run dev
```

Open **http://localhost:5173**. Create an account, sign in, and you are in the workspace.

For an idempotent demo seed (creates candidate, HR, moderator, admin accounts):

```powershell
python -m scripts.seed
```

For Firebase sign-in, Google Sign-In, Google Cloud deployment, and API credentials, follow [Firebase Google Auth setup](docs/FIREBASE_GOOGLE_AUTH_SETUP.md), [API setup guide](docs/API_SETUP_GUIDE.md), and [Google Cloud plan](docs/GOOGLE_CLOUD.md). Copy both environment templates first:

```powershell
Copy-Item .env.example .env
Copy-Item frontend/.env.example frontend/.env
```

Leave Firebase disabled to use the fully working local email/password demo. Enabling Firebase switches the same sign-in form to Firebase Authentication and securely exchanges the Firebase ID token at the API.

## Docker deployment

```powershell
# 1. Copy and fill the production env file
Copy-Item .env.docker.example .env.docker
# Edit .env.docker — replace every CHANGE_ME / REPLACE_WITH value

# 2. Start
docker compose up --build
```

The `web` nginx container proxies all `/auth`, `/offers`, `/shares`, `/me`, `/reports`,
`/blacklist`, `/issuer`, `/moderation`, `/admin`, and `/verify` requests to the `api` container.
The browser stays same-origin — no CORS configuration needed for end users.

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

- **Public & Auth:** SaaS landing page, product overview, public Ed25519 offer verification (`/verify/:publicId`), email/password auth, and optional Google Sign-In via Firebase + `/auth/firebase/exchange`.
- **Candidate:** Encrypted offer upload, rich metadata extraction (employer, candidate, designation, compensation, dates, equity), exact & SimHash-64 near-duplicate detection, per-signal risk breakdown, optional Vertex AI plain-language explanations, field-scoped Pay Passport sharing (exact / ±10% range / hidden) with expiry & view caps, fraud reporting, and blacklist appeals.
- **HR / Issuer:** Company onboarding, live DNS TXT ownership verification (`_offersecure.<domain>`) + explicit demo simulation, Ed25519 offer signing, PDF certificate & QR SVG generation, and instant offer/key revocation.
- **Moderator & Admin:** Encrypted report & evidence review, gated 8-state moderation/blacklist lifecycle, user & role management, company key revocation, session management, and tamper-evident SHA-256 audit hash-chain verification.

## Production requirements

Before deploying with real recruitment data, configure PostgreSQL (`DATABASE_URL`), Alembic migrations, Redis-backed distributed rate limiting, isolated OCR/PDF sandboxing & malware scanning, and the Google Cloud KMS/GCS adapters (`ENV=production`). Demo SQLite databases are intentionally rejected when `ENV=production`.
