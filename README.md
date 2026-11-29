# OfferSecure

OfferSecure is a consent-first recruitment-offer verification platform running on a unified Node.js 22 + Express + React/Vite architecture. It lets candidates screen uploaded offers for forgery and cross-account duplication, share verified compensation via field-scoped Pay Passports, issue Ed25519-signed HR letters, and track evidence-backed fraud reports through a moderated accountability ledger.

## Quick start

```bash
npm install
npm run dev
```

The single-process Express + Vite server listens on **http://localhost:3000**, serving both the REST API and React SPA same-origin (so `HttpOnly` refresh cookies work seamlessly).

### Pre-seeded demo accounts

In demo mode (`ENV=demo`), OfferSecure automatically seeds `Acme Corp` (`acme.com`) and five demo accounts (password: `demo-password-change-me`):

- `alice@example.test` (`CANDIDATE`)
- `hr@acme.test` (`HR_ADMIN`)
- `verifier@example.test` (`VERIFIER`)
- `moderator@example.test` (`MODERATOR`)
- `admin@example.test` (`SYSTEM_ADMIN`)

### Scripts

| Command | Description |
| --- | --- |
| `npm run dev` | Start Express API + Vite middleware on port 3000 |
| `npm run build` | Typecheck frontend & server (`tsc --noEmit`) and build Vite bundle |
| `npm start` | Serve built production bundle + API (`NODE_ENV=production`) |
| `npm run lint` | Run ESLint (`jsx-a11y`, `typescript-eslint`, zero warnings) + TypeScript checks |
| `npm test` | Run Vitest unit, integration, and accessibility tests across `frontend/` and `server/` |

## Architecture

- **Server (`server/`)**:
  - `server/config.ts` — Environment configuration & strict production secret guards (`JWT_SECRET`, `MASTER_KEY`).
  - `server/crypto.ts` — Async `bcryptjs` password hashing, HS256 JWTs, AES-256-GCM with AAD, and Ed25519 signing/verification.
  - `server/domain.ts` — Compensation parsing, SHA-256 & SimHash-64 LSH fingerprinting, deterministic risk scoring, non-bypassable consent & blacklist state machines, PDF/QR artifact generation, and magic-byte upload validation.
  - `server/store.ts` — O(1) indexed store with inverted LSH band index, tamper-evident SHA-256 audit hash-chain, and atomic disk snapshot persistence (`.data/offersecure-store.json` or `:memory:` for tests).
  - `server/routes/` — Modular Express routers (`auth`, `offers`, `shares`, `fraud`, `issuer`, `admin`).
- **Frontend (`frontend/src/`)**:
  - React 18, TypeScript, React Router v6, TanStack Query v5, accessible CSS design tokens (`styles.css`), and role-scoped workspaces.

## Production requirements

Set `ENV=production`, `NODE_ENV=production`, a unique 32+ character `JWT_SECRET`, and a non-default 32-byte base64url `MASTER_KEY`. Server startup intentionally rejects default demo secrets when `ENV=production`.
