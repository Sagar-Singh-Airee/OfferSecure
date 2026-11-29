# Firebase setup and ₹50 demo budget guide

This guide is designed to keep a student/demo deployment near zero cost. It is not a price guarantee: cloud billing is usage-based, quotas can change, and a billing budget alert does not stop resources automatically. Review the linked live pricing pages before enabling a service.

## What is free or low-cost in this app

| Use | Recommended service | Demo setting | Important boundary |
| --- | --- | --- | --- |
| Email/password sign-in | Firebase Authentication | Spark/no-cost plan | Do **not** enable phone/SMS authentication for a ₹50 target |
| Static responsive web app | Firebase Hosting | Spark/no-cost plan | Deploy the Vite `dist/` directory |
| API | Cloud Run | `min-instances=0`, 256 MiB, `max-instances=1` | Needs a persistent database for real users |
| AI explanation | Vertex AI | **Disabled** | Can incur charges; not needed for the core trust decision |
| KMS / Cloud Storage | Cloud KMS / GCS | **Disabled for low-cost demo** | Needed for a production encrypted-document deployment; may cost more |
| SQL database | Cloud SQL PostgreSQL | **Do not use for ₹50 demo** | It is the production option but is unlikely to fit this budget continuously |

Firebase documents no-cost quotas at the project level and currently lists a 3,000 daily-active-user limit for most Firebase Authentication providers on the Spark plan. Cloud Run has an always-free monthly usage tier, but its use requires monitoring and a billing account may still be required. [Firebase Auth limits](https://firebase.google.com/docs/auth/), [Firebase pricing](https://firebase.google.com/pricing), [Cloud Run pricing](https://cloud.google.com/run/pricing).

**Honest deployment choice:** the supplied SQLite database is for local/demo use only. It must not be used as persistent storage on Cloud Run because the runtime filesystem is ephemeral. A real Cloud Run deployment requires a durable repository such as Cloud SQL/PostgreSQL (the production architecture) or a separately implemented Firestore repository. The app now refuses to describe SQLite/Cloud Run as a production data setup.

## Set a ₹50 guardrail

1. In Google Cloud Console, attach billing only if a feature needs it; use one dedicated demo project.
2. Go to **Billing → Budgets & alerts → Create budget**. Enter **₹25** as an early warning and add email alerts at 50%, 90%, and 100%. Create another at **₹50** for visibility. Alerts are not a hard shutdown.
3. Keep Cloud Run at zero minimum instances, cap it at one instance for a demo, use 256 MiB memory, and remove unauthorised public endpoints. Do not run a Cloud SQL instance, Vertex AI, KMS, or SMS auth while holding this budget.
4. Watch **Billing → Reports** and shut down the Cloud Run service/project after a demo. Never assume “free tier” means unbounded free use.

## Firebase configuration (web sign-in)

1. Open [Firebase Console](https://console.firebase.google.com/), create/select a project, and click the **Web** (`</>`) icon on the project overview to register a web app.
2. Copy the Firebase configuration fields from the generated web-app config into `frontend/.env` using `frontend/.env.example` as the template:

   ```dotenv
   VITE_FIREBASE_ENABLED=true
   VITE_FIREBASE_API_KEY=AIza...
   VITE_FIREBASE_AUTH_DOMAIN=your-project.firebaseapp.com
   VITE_FIREBASE_PROJECT_ID=your-project-id
   VITE_FIREBASE_APP_ID=1:123456789:web:abc123
   VITE_API_BASE_URL=http://localhost:8000
   ```

3. In **Build → Authentication → Sign-in method**, enable **Email/Password**. Also add your production hosting domain under **Authentication → Settings → Authorized domains**. The app uses Firebase’s supported email/password browser flow, then exchanges the Firebase ID token with the API for a role-scoped OfferSecure session.
4. In [Google Cloud Console Credentials](https://console.cloud.google.com/apis/credentials), find the automatically created key that matches the Firebase web app nickname. Add HTTP-referrer restrictions for `http://localhost:5173`, your Firebase Hosting domain, and your custom production domain. Restrict APIs conservatively; do not delete/replace Firebase-managed configuration without understanding the Firebase project. Firebase states that its web API key/config is public identification rather than a secret, but it should still be restricted to reduce abuse. [Firebase API key guidance](https://firebase.google.com/docs/projects/api-keys), [web setup](https://firebase.google.com/docs/web/setup).

5. For the API, copy `FIREBASE_PROJECT_ID` into the root `.env`, then set `FIREBASE_AUTH_ENABLED=true`. On Cloud Run, use the service identity and Application Default Credentials—no key file should be baked into the image. For local Firebase Admin verification only, go to **Firebase Console → Project settings → Service accounts → Generate new private key**, save it outside this repository, and set its local filesystem path as `GOOGLE_APPLICATION_CREDENTIALS`. Never put the JSON content in `.env`, Git, the frontend, or a screenshot. [Firebase Admin setup](https://firebase.google.com/docs/admin/setup).

6. Restart the API and frontend. The existing email/password form uses Firebase only when `VITE_FIREBASE_ENABLED=true`; otherwise it uses the fully functional local demo account flow. The API rejects Firebase exchange until the backend flags and service credentials are configured.

## Google Cloud values in root `.env`

```dotenv
ENV=demo
COOKIE_SECURE=false
FIREBASE_AUTH_ENABLED=true
FIREBASE_PROJECT_ID=your-project-id
GOOGLE_CLOUD_PROJECT=your-project-id
GOOGLE_CLOUD_LOCATION=us-central1
AI_EXPLANATIONS_ENABLED=false
GOOGLE_APPLICATION_CREDENTIALS=C:\secure-path\firebase-admin-service-account.json
```

There is intentionally no `VERTEX_API_KEY` or KMS API key field. The backend uses Google Application Default Credentials / a Cloud Run service account for those privileged services. Keep `AI_EXPLANATIONS_ENABLED=false` for the ₹50 profile. If enabled later, the AI adapter sends only a risk score, trust level, and already-safe reasons—not an offer file, name, email, or compensation.

## Recommended demo run

1. Copy `.env.example` to `.env` and `frontend/.env.example` to `frontend/.env`.
2. Leave Firebase disabled for the fully local email/password demo, or configure it above for Firebase email/password sign-in.
3. Run the API locally and run `npm run dev` inside `frontend`.
4. Create an account, sign in, upload a safe test offer, share only a salary range, and revoke the link.

Use Firebase Hosting only for the built frontend until you have selected a durable, budgeted database for the API.
