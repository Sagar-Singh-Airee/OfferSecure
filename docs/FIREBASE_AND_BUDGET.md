# Firebase setup and ₹50 demo budget guide

This guide helps keep a student or hackathon deployment near zero cost. Cloud billing is usage-based and budget alerts do not automatically stop charges—always review live Google Cloud and Firebase pricing pages before enabling paid features.

## What is free or low-cost in this architecture

| Use | Recommended service | Demo setting | Important boundary |
| --- | --- | --- | --- |
| Unified app server | Cloud Run (`Dockerfile`) | `min-instances=0`, 256 MiB, `max-instances=1` | Serves Express API + Vite static build on port 3000 |
| Authentication | Firebase Authentication | Spark/no-cost plan | Avoid SMS/phone auth for low-cost demos |
| AI explanation | Local deterministic mode | `AI_EXPLANATIONS_ENABLED=false` | Zero external AI token cost |
| Persistence | Local snapshot / WAL file | `OFFERSECURE_DATA_FILE` | Ephemeral on Cloud Run unless backed by a persistent volume or DB |

## Set a ₹50 budget guardrail

1. Attach billing only if needed for Cloud Run and isolate it in one dedicated demo project.
2. Under **Billing → Budgets & alerts → Create budget**, add alerts at **₹25** and **₹50** (50%, 90%, 100%).
3. Keep Cloud Run at `min-instances=0`, `max-instances=1`, 256 MiB memory, and shut down unused revisions after your demo.

## Firebase web sign-in configuration

Configure both backend and frontend flags in root `.env` (refer to `.env.example`):

```dotenv
ENV=demo
COOKIE_SECURE=false
FIREBASE_AUTH_ENABLED=true
FIREBASE_PROJECT_ID=your-project-id
VITE_FIREBASE_ENABLED=true
VITE_FIREBASE_API_KEY=AIza...
VITE_FIREBASE_AUTH_DOMAIN=your-project.firebaseapp.com
VITE_FIREBASE_PROJECT_ID=your-project-id
VITE_FIREBASE_APP_ID=1:123456789:web:abc123
```

In Google Cloud Credentials, restrict your Firebase browser API key to `http://localhost:3000/*` and your production Cloud Run URL.
