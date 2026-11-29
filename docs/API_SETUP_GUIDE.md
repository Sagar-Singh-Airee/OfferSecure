# OfferSecure API & Environment Setup Guide

This guide explains every variable in `.env` (backend) and `frontend/.env` (frontend), how to generate local secrets, and how to obtain each external API credential.

> **Quick start (Local Demo Mode):** The `.env` and `frontend/.env` files created in this repo already work out of the box in **local demo mode** (`ENV=demo`, `FIREBASE_AUTH_ENABLED=false`, `AI_EXPLANATIONS_ENABLED=false`). You only need external APIs if you want Firebase Authentication, Vertex AI explanations, Cloud Storage, or Cloud KMS.

---

## 1. Local Security Secrets (`JWT_SECRET`, `MASTER_KEY`)

These are generated locally on your machine—no external API needed.

### `JWT_SECRET`
Used to sign short-lived OfferSecure access tokens (minimum 32 characters).
```powershell
python -c "import secrets; print(secrets.token_urlsafe(48))"
```

### `MASTER_KEY`
A base64-encoded 32-byte key used for AES-256-GCM encryption of stored compensation fields and fraud evidence.
```powershell
python -c "import base64, os; print(base64.urlsafe_b64encode(os.urandom(32)).decode())"
```
Paste the output into `.env` as `MASTER_KEY=...`.

---

## 2. Database (`DATABASE_URL`)

- **Local Demo:** `sqlite:///./offersecure.db` (already configured, zero setup).
- **Production (PostgreSQL):** Required when `ENV=production`.
  - **Google Cloud SQL:** Create a PostgreSQL instance in [Google Cloud Console → SQL](https://console.cloud.google.com/sql) and use `postgresql+psycopg://USER:PASSWORD@HOST:5432/offersecure`.
  - **Managed Postgres (e.g., Supabase / Neon):** Create a free-tier PostgreSQL database and copy its connection URI (using `postgresql+psycopg://...`).

---

## 3. Firebase Authentication (Optional)

Variables:
- Backend `.env`: `FIREBASE_AUTH_ENABLED`, `FIREBASE_PROJECT_ID`, `GOOGLE_APPLICATION_CREDENTIALS`
- Frontend `frontend/.env`: `VITE_FIREBASE_ENABLED`, `VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_AUTH_DOMAIN`, `VITE_FIREBASE_PROJECT_ID`, `VITE_FIREBASE_APP_ID`

### How to get them:
1. Go to the [Firebase Console](https://console.firebase.google.com/) and click **Add project** (or select an existing project).
2. In the left sidebar, go to **Build → Authentication → Get started**, then under **Sign-in method**, enable **Email/Password**.
3. Go to **Project Overview** (gear icon → **Project settings** → **General**), scroll to **Your apps**, and click the **Web (`</>`)** icon to register a web app.
4. Firebase will display a `firebaseConfig` object. Copy these values into `frontend/.env`:
   - `apiKey` → `VITE_FIREBASE_API_KEY`
   - `authDomain` → `VITE_FIREBASE_AUTH_DOMAIN`
   - `projectId` → `VITE_FIREBASE_PROJECT_ID` (and `FIREBASE_PROJECT_ID` in root `.env`)
   - `appId` → `VITE_FIREBASE_APP_ID`
   - Set `VITE_FIREBASE_ENABLED=true` and `FIREBASE_AUTH_ENABLED=true`.
5. **(Local backend verification)** In **Project settings → Service accounts**, click **Generate new private key**. Save the downloaded JSON file **outside** this repository (e.g., `C:\Users\<you>\secrets\firebase-admin.json`) and set:
   ```dotenv
   GOOGLE_APPLICATION_CREDENTIALS=C:\Users\<you>\secrets\firebase-admin.json
   ```
6. **(Recommended)** In [Google Cloud Console → APIs & Services → Credentials](https://console.cloud.google.com/apis/credentials), restrict your Firebase Web API key by HTTP referrer (`http://localhost:5173/*` and your production domain).

---

## 4. Vertex AI Plain-Language Explanations (Optional)

Variables:
- `AI_EXPLANATIONS_ENABLED=true`
- `GOOGLE_CLOUD_PROJECT=your-gcp-project-id`
- `GOOGLE_CLOUD_LOCATION=us-central1`
- `VERTEX_AI_MODEL=gemini-2.5-flash`

> Note: OfferSecure uses Vertex AI via **Application Default Credentials (ADC)** (`google-genai`), not a raw Gemini API key. When `AI_EXPLANATIONS_ENABLED=false`, it uses a safe local deterministic explainer at zero cost.

### How to enable it:
1. Open [Google Cloud Console](https://console.cloud.google.com/) and select/create a project. Copy the **Project ID** into `GOOGLE_CLOUD_PROJECT`.
2. Enable the **Vertex AI API** at [APIs & Services → Library → Vertex AI API](https://console.cloud.google.com/apis/library/aiplatform.googleapis.com).
3. Install the optional GCP Python dependencies:
   ```powershell
   pip install -e ".[gcp]"
   ```
4. Authenticate locally with Google Cloud CLI (or use a service account JSON via `GOOGLE_APPLICATION_CREDENTIALS` with the **Vertex AI User** role):
   ```powershell
   gcloud auth application-default login
   ```
5. Set `AI_EXPLANATIONS_ENABLED=true` in `.env`.

---

## 5. Google Cloud Storage & Cloud KMS (Optional, Production)

Variables:
- `GOOGLE_CLOUD_STORAGE_BUCKET`
- `GOOGLE_CLOUD_KMS_KEY_NAME`

### How to get them:
1. **Cloud Storage:** In [Cloud Storage → Buckets](https://console.cloud.google.com/storage/browser), create a private bucket (enforce public access prevention) and set `GOOGLE_CLOUD_STORAGE_BUCKET=<bucket-name>`.
2. **Cloud KMS:** Enable the **Cloud Key Management Service (KMS) API**, go to [Security → Key Management](https://console.cloud.google.com/security/kms), create a Key Ring (e.g. `offersecure` in `us-central1`) and a symmetric encryption key (e.g. `data-kek`). Copy its full resource name:
   ```dotenv
   GOOGLE_CLOUD_KMS_KEY_NAME=projects/<PROJECT_ID>/locations/us-central1/keyRings/offersecure/cryptoKeys/data-kek
   ```
3. Grant your Cloud Run service account (or local ADC user) **Storage Object User** on the bucket and **Cloud KMS CryptoKey Encrypter/Decrypter** on the key.
