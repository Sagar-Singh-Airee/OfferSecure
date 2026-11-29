# Firebase Google Sign-In Setup Guide

OfferSecure supports real Google Sign-In backed by Firebase Authentication and server-side token verification via the official `firebase-admin` SDK.

> **Important:** Do not put service-account JSON files or private keys in `frontend/.env` or commit them to version control.

## 1. Create a Firebase Project & Enable Google Sign-In

1. Open the [Firebase Console](https://console.firebase.google.com/) and create or select a project.
2. Go to **Authentication → Sign-in method**.
3. Enable **Email/Password** (optional) and **Google**.
4. Under **Authentication → Settings → Authorized domains**, add `localhost` for local development and your production domain when deploying.

## 2. Obtain Frontend Web Credentials

1. In Firebase Console, go to **Project settings → Your apps → Web app**.
2. Copy the Web API key, Project ID, Auth Domain, and App ID.
3. In Google Cloud Console (**APIs & Services → Credentials**), locate the auto-created **Web client (auto created by Google Service)** OAuth 2.0 Client ID (looks like `123456-abc.apps.googleusercontent.com`) and ensure `http://localhost:5173` is listed under **Authorized JavaScript origins**.
4. Set these values in `frontend/.env`:

```env
VITE_FIREBASE_ENABLED=true
VITE_FIREBASE_API_KEY=your-firebase-web-api-key
VITE_FIREBASE_AUTH_DOMAIN=your-project-id.firebaseapp.com
VITE_FIREBASE_PROJECT_ID=your-project-id
VITE_FIREBASE_APP_ID=your-firebase-app-id
VITE_GOOGLE_CLIENT_ID=your-google-oauth-client-id.apps.googleusercontent.com
```

## 3. Configure Backend Token Verification

1. In Firebase Console, go to **Project settings → Service accounts**.
2. Click **Generate new private key** and save the JSON file **outside** this repository (for example `C:\secure-keys\firebase-admin.json`).
3. Update `.env` in the repository root:

```env
FIREBASE_AUTH_ENABLED=true
FIREBASE_PROJECT_ID=your-project-id
GOOGLE_APPLICATION_CREDENTIALS=C:\secure-keys\firebase-admin.json
```

## 4. How the Flow Works

1. The user clicks **Continue with Google** on `/login`.
2. Google Identity Services issues a signed Google ID token in the browser.
3. The frontend exchanges it with Firebase Identity Toolkit (`accounts:signInWithIdp`) for a Firebase ID token.
4. The frontend sends `{ "id_token": "<firebase_id_token>" }` to `POST /auth/firebase/exchange`.
5. The backend verifies the token signature, project audience, and revocation status with `firebase_admin.auth.verify_id_token(..., check_revoked=True)`.
6. OfferSecure issues its own short-lived role-aware JWT access token and HTTP-only refresh cookie—never trusting roles supplied by the browser.
