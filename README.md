# OfferSecure

OfferSecure is a consent-first recruitment-offer verification platform built on a unified **Node.js 22 + Express + TypeScript + React 18 / Vite** architecture. It enables candidates to screen uploaded offer letters for fraud and cross-account template reuse, share verified compensation via field-scoped **Pay Passports**, receive **Ed25519-signed HR letters**, and track evidence-backed fraud reports through a moderated accountability ledger.

## Folder structure

```text
├── shared/                 # Cross-stack domain enums, transitions, and operational limits
├── server.ts               # Unified HTTP server entrypoint (API + Vite dev / dist static)
├── server/
│   ├── artifacts/          # Minimal PDF and ISO/IEC 18004 QR SVG generators
│   ├── routes/             # Thin Express routers (auth, offers, shares, fraud, issuer, admin)
│   ├── services/           # Business & domain service layer decoupled from Express HTTP
│   ├── __tests__/          # Unit & supertest-style integration suites
│   ├── config.ts           # Environment parsing & strict production secret guards
│   ├── constants.ts        # Scoring weights, extraction limits, lockout & compaction constants
│   ├── crypto.ts           # bcryptjs, HS256 JWT, AES-256-GCM AAD envelopes, Ed25519
│   ├── domain.ts           # Compensation parser, SimHash-64 LSH, scoring, state machines
│   ├── extraction.ts       # PDF/PNG/JPEG magic-byte screening & safe stream extraction
│   ├── http.ts             # Auth/RBAC guards, origin validation, RFC 9457 error formatting
│   ├── ocr.ts              # Optional Cloud OCR adapter with clean noop fallback
│   ├── persistence.ts      # Atomic snapshot + compacted WAL disk persistence
│   ├── seed.ts             # Pre-seeded demo accounts & Acme Corp issuer
│   ├── store.ts            # O(1) indexed store & tamper-evident SHA-256 audit chain
│   └── validation.ts       # Shared Zod validation schemas for params, query, and body
└── frontend/
    └── src/
        ├── api/            # HTTP transport (single-flight refresh) & typed endpoint clients
        ├── components/     # Reusable UI primitives, WorkspaceShell, issuer & directory panels
        ├── hooks/          # Shared async action state hook (useAsyncAction)
        ├── pages/          # Lazy-loaded role & public workspace routes
        ├── styles/         # Modular CSS (workspace, auth, landing) + WCAG AA root tokens
        ├── types/          # Explicit frontend DTO contracts synced with shared constants
        └── utils/          # Formatting helpers & passphrase evaluator
```

## Quick start

```bash
npm install
npm run dev
```

The single-process Express + Vite server listens on **http://localhost:3000**, serving both the REST API and React SPA same-origin so `HttpOnly` refresh cookies work without cross-origin workarounds.

### Pre-seeded demo accounts (`ENV=demo`)

When `ENV=demo`, OfferSecure seeds **Acme Corp** (`acme.com`) and five demo accounts (password: `demo-password-change-me`):

- `alice@example.test` (`CANDIDATE`)
- `hr@acme.test` (`HR_ADMIN`)
- `verifier@example.test` (`VERIFIER`)
- `moderator@example.test` (`MODERATOR`)
- `admin@example.test` (`SYSTEM_ADMIN`)

### Commands

| Command | Description |
| --- | --- |
| `npm run dev` | Start unified Express API + Vite dev middleware on port 3000 |
| `npm run build` | Typecheck (`frontend` & `server`) and build production Vite bundle |
| `npm start` | Serve production build (`NODE_ENV=production tsx server.ts`) |
| `npm run lint` | Run ESLint (`--max-warnings=0`, `jsx-a11y`, complexity rules) + `tsc --noEmit` |
| `npm test` | Run Vitest unit, integration, and axe-core WCAG accessibility tests |

## Environment variables

All configuration lives in `.env` (see `.env.example`):

| Variable | Default / Required | Purpose |
| --- | --- | --- |
| `ENV` | `demo` | `demo` seeds accounts and allows simulated DNS TXT; `production` enforces strict secrets |
| `JWT_SECRET` | Required in `production` (32+ chars) | Signs short-lived HS256 access tokens |
| `MASTER_KEY` | Required in `production` (32-byte b64url) | Root AES-256-GCM envelope key for encrypted blobs/keys |
| `MASTER_KEYS` / `MASTER_KEY_ID` | Optional | Multi-key rotation keyring (`id:b64,...`) |
| `OFFERSECURE_DATA_FILE` | `.data/offersecure-store.json` | Disk snapshot/WAL persistence path (`:memory:` for tests) |
| `COOKIE_SECURE` | `false` (`true` over HTTPS) | Sets `Secure` flag on refresh cookies |
| `CORS_ORIGINS` | `http://localhost:3000` | Comma-separated allowed browser origins |
| `FIREBASE_AUTH_ENABLED` / `FIREBASE_PROJECT_ID` | `false` | Enables Google Identity Toolkit / Firebase ID token verification |
| `VITE_FIREBASE_*` / `VITE_GOOGLE_CLIENT_ID` | Optional | Public client Firebase/Google Sign-In config |
| `AI_EXPLANATIONS_ENABLED` / `VERTEX_AI_MODEL` | `false` / `gemini-2.5-flash` | Enables plain-language explanations over redacted signals |

## API summary

- **Auth & Sessions**: `GET /health`, `POST /auth/register`, `POST /auth/login`, `POST /auth/firebase/exchange`, `GET /auth/session`, `POST /auth/refresh`, `POST /auth/logout`, `GET /me`, `GET /me/sessions`, `DELETE /me/sessions/:sessionId`
- **Offers**: `POST /offers`, `GET /offers`, `GET /offers/:offerId`, `POST /offers/:offerId/verify`, `GET /offers/:offerId/signals`, `POST /offers/:offerId/ai-explanation`
- **Pay Passport Shares**: `POST /shares`, `GET /shares`, `GET /shares/:token`, `DELETE /shares/:consentId`
- **Fraud & Moderation**: `POST /reports`, `GET /reports`, `POST /reports/:reportId/appeal`, `GET /blacklist`, `GET /directory/summary`, `GET /moderation/reports`, `GET /moderation/reports/:reportId`, `POST /moderation/reports/:reportId/transition`, `GET /audit/verify`
- **HR Issuer & Public Attestation**: `GET/POST /issuer/company`, `POST /issuer/company/verify-domain`, `POST /issuer/company/rotate-key`, `POST /issuer/company/revoke-key`, `GET/POST /issuer/offers`, `POST /issuer/offers/:offerId/revoke`, `GET /issuer/offers/:offerId/pdf`, `GET /issuer/offers/:offerId/qr`, `GET /verify/:publicId`
- **System Admin**: `GET /admin/users`, `POST /admin/users/:userId/role`, `GET /admin/companies`, `POST /admin/companies/:companyId/revoke-key`

## Key business rules & algorithms

- **Cross-Account Duplicate LSH (`SimHash-64`)**: Normalizes extracted offer text into 3-token shingles, computes a 64-bit SimHash, and indexes 4×16-bit LSH bands for O(1) candidate lookup while flagging Hamming distance `<= 3` across distinct accounts.
- **Deterministic Risk Scoring**: Weighted rules combine sender domain reputation, cross-account exact/near duplicates, upfront payment triggers, verified issuer signatures, and revocation status into `GREEN` / `YELLOW` / `RED` classifications.
- **Non-Bypassable State Machines**: Consent shares enforce strict expiry (`<= 30 days`), view caps (`1–100`), single-display raw tokens, and irreversible `ACTIVE -> REVOKED/EXPIRED`. Fraud blacklisting requires independent moderator verification, multi-reporter corroboration, elapsed notice window, and recorded rationale (`BLACKLIST_TRANSITIONS`).
- **Known Limitations**: File persistence uses atomic snapshots plus an append-only WAL on disk (sufficient for single-node deployments or persistent volumes; horizontal multi-replica scaling requires replacing `AppStore` with a shared PostgreSQL/Firestore repository).
