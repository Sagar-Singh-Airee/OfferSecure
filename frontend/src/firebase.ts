/** Firebase Authentication REST client for optional browser sign-in.
 *
 * The Firebase Web API key identifies a web app and is intentionally public;
 * it is still restricted by Google Cloud Console. The ID token is verified by
 * the API before an OfferSecure session is created.
 */

const apiKey = import.meta.env.VITE_FIREBASE_API_KEY;
const projectId = import.meta.env.VITE_FIREBASE_PROJECT_ID;
const googleClientId = import.meta.env.VITE_GOOGLE_CLIENT_ID;

export const firebaseEnabled =
  import.meta.env.VITE_FIREBASE_ENABLED === "true" && Boolean(apiKey && projectId);

export const googleSignInEnabled = firebaseEnabled && Boolean(googleClientId);

type FirebasePasswordResult = { idToken?: string; error?: { message?: string } };

/** Create or sign into a Firebase email/password account and return its short-lived ID token. */
export async function firebasePasswordIdToken(
  email: string,
  password: string,
  register: boolean,
): Promise<string> {
  if (!firebaseEnabled || !apiKey) {
    throw new Error("Firebase sign-in is not configured for this environment.");
  }
  const action = register ? "signUp" : "signInWithPassword";
  const response = await fetch(
    `https://identitytoolkit.googleapis.com/v1/accounts:${action}?key=${encodeURIComponent(apiKey)}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password, returnSecureToken: true }),
    },
  );
  const body = (await response.json()) as FirebasePasswordResult;
  if (!response.ok || !body.idToken) throw new Error(firebaseError(body.error?.message));
  return body.idToken;
}

type GoogleCredentialResponse = { credential?: string };
type GoogleAccountsId = {
  initialize: (config: {
    client_id: string;
    callback: (response: GoogleCredentialResponse) => void;
    cancel_on_tap_outside?: boolean;
  }) => void;
  prompt: (momentListener?: (notification: { isNotDisplayed: () => boolean; isSkippedMoment: () => boolean }) => void) => void;
};

declare global {
  interface Window {
    google?: { accounts?: { id?: GoogleAccountsId } };
  }
}

async function loadGoogleIdentityScript(): Promise<GoogleAccountsId> {
  if (window.google?.accounts?.id) return window.google.accounts.id;
  await new Promise<void>((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>('script[data-offersecure-gsi="true"]');
    if (existing) {
      existing.addEventListener("load", () => resolve(), { once: true });
      existing.addEventListener("error", () => reject(new Error("Could not load Google Sign-In.")), {
        once: true,
      });
      return;
    }
    const script = document.createElement("script");
    script.src = "https://accounts.google.com/gsi/client";
    script.async = true;
    script.defer = true;
    script.dataset.offersecureGsi = "true";
    script.onload = () => resolve();
    script.onerror = () => reject(new Error("Could not load Google Sign-In."));
    document.head.appendChild(script);
  });
  if (!window.google?.accounts?.id) {
    throw new Error("Google Identity Services did not initialize.");
  }
  return window.google.accounts.id;
}

/** Obtain a Google ID token via Google Identity Services and exchange it for a Firebase ID token. */
export async function firebaseGoogleIdToken(): Promise<string> {
  if (!googleSignInEnabled || !apiKey || !googleClientId) {
    throw new Error(
      "Google sign-in requires VITE_FIREBASE_ENABLED=true, VITE_FIREBASE_API_KEY, VITE_FIREBASE_PROJECT_ID, and VITE_GOOGLE_CLIENT_ID.",
    );
  }
  const gsi = await loadGoogleIdentityScript();
  const googleIdToken = await new Promise<string>((resolve, reject) => {
    let settled = false;
    gsi.initialize({
      client_id: googleClientId,
      callback: (resp) => {
        if (settled) return;
        settled = true;
        if (resp.credential) resolve(resp.credential);
        else reject(new Error("Google sign-in was cancelled."));
      },
    });
    gsi.prompt((notification) => {
      if (settled) return;
      if (notification.isNotDisplayed() || notification.isSkippedMoment()) {
        settled = true;
        reject(new Error("Google sign-in prompt was dismissed or blocked by the browser."));
      }
    });
  });

  const response = await fetch(
    `https://identitytoolkit.googleapis.com/v1/accounts:signInWithIdp?key=${encodeURIComponent(apiKey)}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        postBody: `id_token=${encodeURIComponent(googleIdToken)}&providerId=google.com`,
        requestUri: window.location.origin,
        returnIdpCredential: true,
        returnSecureToken: true,
      }),
    },
  );
  const body = (await response.json()) as FirebasePasswordResult;
  if (!response.ok || !body.idToken) throw new Error(firebaseError(body.error?.message));
  return body.idToken;
}

function firebaseError(code?: string): string {
  const safeMessages: Record<string, string> = {
    EMAIL_EXISTS: "An account already exists with this email.",
    EMAIL_NOT_FOUND: "Invalid email or password.",
    INVALID_PASSWORD: "Invalid email or password.",
    INVALID_LOGIN_CREDENTIALS: "Invalid email or password.",
    TOO_MANY_ATTEMPTS_TRY_LATER: "Too many attempts. Please wait before trying again.",
    WEAK_PASSWORD: "Choose a stronger password with at least 12 characters.",
  };
  return safeMessages[code ?? ""] ?? "Firebase sign-in could not be completed.";
}
