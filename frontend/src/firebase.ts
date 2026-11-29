/** Firebase Authentication REST client for optional browser sign-in.
 *
 * The Firebase Web API key identifies a web app and is intentionally public;
 * it is still restricted by Google Cloud Console. The ID token is verified by
 * the API before an OfferSecure session is created.
 */

const apiKey = import.meta.env.VITE_FIREBASE_API_KEY;
const projectId = import.meta.env.VITE_FIREBASE_PROJECT_ID;

export const firebaseEnabled = import.meta.env.VITE_FIREBASE_ENABLED === "true" && Boolean(
  apiKey && projectId,
);

type FirebasePasswordResult = { idToken?: string; error?: { message?: string } };

/** Create or sign into a Firebase email/password account and return its short-lived ID token. */
export async function firebasePasswordIdToken(
  email: string,
  password: string,
  register: boolean,
): Promise<string> {
  if (!firebaseEnabled || !apiKey) throw new Error("Firebase sign-in is not configured for this environment.");
  const action = register ? "signUp" : "signInWithPassword";
  const response = await fetch(
    `https://identitytoolkit.googleapis.com/v1/accounts:${action}?key=${encodeURIComponent(apiKey)}`,
    { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email, password, returnSecureToken: true }) },
  );
  const body = await response.json() as FirebasePasswordResult;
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
