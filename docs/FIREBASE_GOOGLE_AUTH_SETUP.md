# Firebase Google Sign-In Setup Guide

OfferSecure supports optional Google Sign-In and Firebase Authentication verified server-side against Google's JWK / Identity Toolkit keys.

> **Important:** Never commit downloaded service-account JSON keys or `.env` secrets to version control.

## 1. Create a Firebase Project & Enable Google Sign-In

1. Open the [Firebase Console](https://console.firebase.google.com/) and create or select a project.
2. Go to **Authentication → Sign-in method**.
3. Enable **Email/Password** (optional) and **Google**.
4. Under **Authentication → Settings → Authorized domains**, ensure `localhost` is enabled for local development alongside your production domain.

## 2. Configure Root `.env` Variables

Because Express and Vite run same-origin from the workspace root, configure both server and `VITE_*` client variables in root `.env`:

1. In Firebase Console (**Project settings → Your apps → Web app**), copy your Web API key, Project ID, Auth Domain, and App ID.
2. In Google Cloud Console (**APIs & Services → Credentials**), open your Web OAuth 2.0 Client ID and ensure `http://localhost:3000` is listed under **Authorized JavaScript origins**.
3. Set these values in `.env`:

```env
FIREBASE_AUTH_ENABLED=true
FIREBASE_PROJECT_ID=your-project-id
VITE_FIREBASE_ENABLED=true
VITE_FIREBASE_API_KEY=your-firebase-web-api-key
VITE_FIREBASE_AUTH_DOMAIN=your-project-id.firebaseapp.com
VITE_FIREBASE_PROJECT_ID=your-project-id
VITE_FIREBASE_APP_ID=your-firebase-app-id
VITE_GOOGLE_CLIENT_ID=your-google-oauth-client-id.apps.googleusercontent.com
```

## 3. How the Flow Works

1. The user clicks **Continue with Google** on `/login`.
2. Google Identity Services issues a signed Google ID token in the browser.
3. The frontend exchanges it with Firebase Identity Toolkit (`accounts:signInWithIdp`) for a Firebase ID token.
4. The frontend posts `{ "id_token": "<firebase_id_token>" }` to `POST /auth/firebase/exchange`.
5. The Node.js server verifies the RS256 signature against Google's X.509 certificates, audience, issuer, and token freshness.
6. OfferSecure issues its own short-lived role-aware JWT access token and `HttpOnly` rotating refresh cookie—never trusting roles supplied by the client.
