# OfferSecure API & Environment Setup Guide

This guide explains every variable in `.env` (see `.env.example`), how to generate local secrets in Node.js, and how to configure optional Firebase or Google Cloud integrations.

> **Quick start (Local Demo Mode):** OfferSecure runs cleanly out of the box with zero `.env` configuration in local demo mode (`ENV=demo`, `FIREBASE_AUTH_ENABLED=false`, `AI_EXPLANATIONS_ENABLED=false`) on **http://localhost:3000**.

---

## 1. Security Secrets (`JWT_SECRET`, `MASTER_KEY`)

Generate strong secrets locally with Node.js:

### `JWT_SECRET`
Signs short-lived HS256 access tokens (minimum 32 characters in production):
```bash
node -e "console.log(require('crypto').randomBytes(36).toString('base64url'))"
```

### `MASTER_KEY`
A base64url-encoded 32-byte key for AES-256-GCM encryption of uploaded offers, Pay Passport disclosures, issuer private keys, and fraud evidence:
```bash
node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"
```

---

## 2. Persistence (`OFFERSECURE_DATA_FILE`)

- **Local Development / Single-Node:** Leave unset to default to `.data/offersecure-store.json`, or set an explicit path such as `OFFERSECURE_DATA_FILE=/data/store.json`.
- **Isolated Tests:** Vitest suites pass `:memory:` cleanly so disk files are never polluted.

---

## 3. Firebase Authentication (Optional)

Variables (all defined in root `.env`):
- Server: `FIREBASE_AUTH_ENABLED`, `FIREBASE_PROJECT_ID`
- Client (`VITE_*`): `VITE_FIREBASE_ENABLED`, `VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_AUTH_DOMAIN`, `VITE_FIREBASE_PROJECT_ID`, `VITE_FIREBASE_APP_ID`

### Setup steps:
1. Open the [Firebase Console](https://console.firebase.google.com/) and create or select a project.
2. Under **Build → Authentication → Sign-in method**, enable **Email/Password** (and optionally **Google**).
3. Under **Project settings → General → Your apps**, register a Web (`</>`) app and copy the config values into `.env`:
   - `VITE_FIREBASE_API_KEY`
   - `VITE_FIREBASE_AUTH_DOMAIN`
   - `VITE_FIREBASE_PROJECT_ID` (and `FIREBASE_PROJECT_ID`)
   - `VITE_FIREBASE_APP_ID`
   - Set `VITE_FIREBASE_ENABLED=true` and `FIREBASE_AUTH_ENABLED=true`.
4. Restrict your Firebase Web API key in Google Cloud Credentials to `http://localhost:3000/*` and your production domain.

---

## 4. Plain-Language Explanations & Vertex AI (Optional)

Variables:
- `AI_EXPLANATIONS_ENABLED=true`
- `GOOGLE_CLOUD_PROJECT=your-gcp-project-id`
- `GOOGLE_CLOUD_LOCATION=us-central1`
- `VERTEX_AI_MODEL=gemini-2.5-flash`

When `AI_EXPLANATIONS_ENABLED=false`, OfferSecure falls back to a safe local deterministic explainer at zero cost.

---

## 5. Google Cloud KMS, Cloud Storage & OCR (Optional)

Variables:
- `GOOGLE_CLOUD_STORAGE_BUCKET`
- `GOOGLE_CLOUD_KMS_KEY_NAME`
- `GOOGLE_CLOUD_OCR_ENDPOINT`

See [GOOGLE_CLOUD.md](GOOGLE_CLOUD.md) for production Cloud Run, Secret Manager, and Cloud Armor recommendations.
