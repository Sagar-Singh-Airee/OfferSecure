import type { ApiError } from "../types/api";

// Always use same-origin relative paths unless an external API origin is explicitly set.
// Ignore stale localhost:8000 defaults from legacy dev configs.
const rawApiUrl = (import.meta.env.VITE_API_BASE_URL ?? "").trim().replace(/\/$/, "");
const apiUrl =
  rawApiUrl === "" || rawApiUrl === "http://localhost:8000" || rawApiUrl === "http://127.0.0.1:8000"
    ? ""
    : rawApiUrl;

function createApiError(status: number | undefined, detail?: string, title?: string): ApiError {
  const error = new Error(detail ?? "Something went wrong. Please try again.") as ApiError;
  error.status = status;
  if (title) {
    error.title = title;
  }
  return error;
}

type SessionLifecycleCallbacks = {
  onRefreshed: (accessToken: string) => void;
  onExpired: () => void;
};

let lifecycleCallbacks: SessionLifecycleCallbacks | null = null;
let inflightRefresh: Promise<string | null> | null = null;

/**
 * Registers callbacks used by the API client to update the in-memory access token
 * after silent cookie rotation or clear expired sessions cleanly.
 */
export function registerSessionLifecycle(callbacks: SessionLifecycleCallbacks | null): void {
  lifecycleCallbacks = callbacks;
}

/**
 * Performs a single-flight POST /auth/refresh exchange so concurrent 401 responses
 * share one refresh request instead of tripping refresh-token replay protection.
 */
async function refreshAccessToken(): Promise<string | null> {
  if (!lifecycleCallbacks) {
    return null;
  }
  if (!inflightRefresh) {
    inflightRefresh = (async () => {
      try {
        const res = await fetch(`${apiUrl}/auth/refresh`, {
          method: "POST",
          credentials: "include",
          headers: { Accept: "application/json" },
        });
        if (!res.ok) {
          lifecycleCallbacks?.onExpired();
          return null;
        }
        const body = (await res.json()) as { access_token?: string };
        if (!body.access_token) {
          lifecycleCallbacks?.onExpired();
          return null;
        }
        lifecycleCallbacks?.onRefreshed(body.access_token);
        return body.access_token;
      } catch {
        return null;
      } finally {
        inflightRefresh = null;
      }
    })();
  }
  return inflightRefresh;
}

function shouldAttemptRefresh(path: string, token: string | undefined, status: number): boolean {
  return Boolean(token) && status === 401 && !path.startsWith("/auth/") && lifecycleCallbacks !== null;
}

function buildFetchInit(token: string | undefined, init?: RequestInit): RequestInit {
  return {
    credentials: "include",
    ...init,
    headers: {
      Accept: "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...init?.headers,
    },
  };
}

async function performFetch(path: string, init: RequestInit): Promise<Response> {
  try {
    return await fetch(`${apiUrl}${path}`, init);
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") {
      throw err;
    }
    throw createApiError(undefined, "Network request failed. Check your connection and try again.");
  }
}

async function parseErrorProblem(
  response: Response,
  fallback?: string,
): Promise<{ detail?: string; title?: string }> {
  try {
    const body = (await response.json()) as { detail?: string; title?: string };
    return {
      detail: typeof body.detail === "string" && body.detail ? body.detail : fallback,
      title: typeof body.title === "string" && body.title ? body.title : undefined,
    };
  } catch {
    return { detail: fallback };
  }
}

/**
 * Performs an authenticated JSON API call against the OfferSecure backend.
 * Automatically attempts a single silent refresh-cookie rotation on 401 responses
 * and normalizes network or malformed-JSON failures into typed ApiError instances.
 */
export async function api<T>(path: string, token?: string, init?: RequestInit): Promise<T> {
  let response = await performFetch(path, buildFetchInit(token, init));
  if (shouldAttemptRefresh(path, token, response.status)) {
    const refreshedToken = await refreshAccessToken();
    if (refreshedToken) {
      response = await performFetch(path, buildFetchInit(refreshedToken, init));
    }
  }
  if (!response.ok) {
    const problem = await parseErrorProblem(response);
    throw createApiError(response.status, problem.detail, problem.title);
  }
  if (response.status === 204) {
    return undefined as T;
  }
  try {
    return (await response.json()) as T;
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") {
      throw err;
    }
    throw createApiError(response.status, "Received an unexpected response format from the server.");
  }
}

/**
 * Downloads a protected binary artifact (PDF or QR SVG) using a Bearer token
 * and triggers a safe in-memory object-URL download.
 */
export async function downloadProtectedFile(
  path: string,
  token: string,
  filename: string,
  signal?: AbortSignal,
): Promise<void> {
  let response = await performFetch(path, {
    headers: { Authorization: `Bearer ${token}` },
    credentials: "include",
    signal,
  });
  if (shouldAttemptRefresh(path, token, response.status)) {
    const refreshedToken = await refreshAccessToken();
    if (refreshedToken) {
      response = await performFetch(path, {
        headers: { Authorization: `Bearer ${refreshedToken}` },
        credentials: "include",
        signal,
      });
    }
  }
  if (!response.ok) {
    const problem = await parseErrorProblem(response, "Could not download the requested artifact.");
    throw createApiError(response.status, problem.detail, problem.title);
  }
  const blob = await response.blob();
  const objectUrl = URL.createObjectURL(blob);
  const safeFilename = filename.replace(/[^A-Za-z0-9._-]/g, "_") || "artifact";
  const link = document.createElement("a");
  link.href = objectUrl;
  link.download = safeFilename;
  link.rel = "noopener";
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
}

const SESSION_HINT_KEY = "offersecure_session_hint";

/**
 * Reads the non-sensitive local hint indicating whether a refresh cookie may exist.
 */
export function getSessionHint(): boolean {
  try {
    return window.localStorage.getItem(SESSION_HINT_KEY) === "1";
  } catch {
    return false;
  }
}

/**
 * Persists or clears the browser session hint to avoid unauthenticated /auth/session probes.
 */
export function setSessionHint(active: boolean): void {
  try {
    if (active) {
      window.localStorage.setItem(SESSION_HINT_KEY, "1");
    } else {
      window.localStorage.removeItem(SESSION_HINT_KEY);
    }
  } catch {
    // Ignore storage access failures in private browsing contexts
  }
}
