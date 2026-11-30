export type Role = "CANDIDATE" | "HR_ADMIN" | "VERIFIER" | "MODERATOR" | "SYSTEM_ADMIN";
export type Trust = "GREEN" | "YELLOW" | "RED";
export type SignalLevel = "POSITIVE" | "NEUTRAL" | "RISK" | "HARD_RED_FLAG";

export type User = {
  id: string;
  email: string;
  role: Role;
};

export type Offer = {
  id: string;
  filename: string;
  public_id: string | null;
  state: string;
  trust_level: Trust | null;
  risk_score: number | null;
  created_at: string;
};

export type OfferDetail = Offer & {
  parsed: Record<string, unknown>;
};

export type Signal = {
  name: string;
  level: SignalLevel;
  evidence: string;
};

export type SignalsResponse = {
  risk_score: number | null;
  trust_level: Trust | null;
  signals: Signal[];
  reasons: string[];
};

export type Assessment = {
  risk_score: number;
  trust_level: Trust;
  reasons: string[];
  limit: string;
};

export type Share = {
  id: string;
  offer_id: string;
  recipient: string;
  state: string;
  expires_at: string;
  view_count: number;
  view_cap: number;
  fields: Record<string, string>;
};

export type IssuedOffer = {
  id: string;
  public_id: string | null;
  verify_path: string | null;
  state: string;
  title: string;
  currency: string | null;
  issued_at: string | null;
  revoked_at: string | null;
};

export type ModerationReport = {
  id: string;
  status: string;
  category: string;
  evidence_hash: string;
  evidence_verified: boolean;
  created_at: string;
};

export type AuditVerification = {
  valid: boolean;
  first_broken_id: number | null;
  checked: number;
};

export type CompanyProfile = {
  id: string;
  name: string;
  domain: string;
  domain_verified: boolean;
  key_revoked: boolean;
  key_version?: number;
  dns_txt_host: string;
  dns_txt_record: string;
  created_at: string;
};

export type SessionInfo = {
  id: string;
  created_at: string;
  expires_at: string;
  revoked: boolean;
};

export type UserReport = {
  id: string;
  status: string;
  category: string;
  created_at: string;
};

export type ModerationReportDetail = {
  id: string;
  status: string;
  category: string;
  narrative: string;
  evidence: string;
  evidence_hash: string;
  evidence_verified: boolean;
  notice_sent_at?: string;
};

export type AdminUser = {
  id: string;
  email: string;
  role: Role;
  company_id: string | null;
  created_at: string;
};

export type AdminCompany = {
  id: string;
  name: string;
  domain: string;
  domain_verified: boolean;
  key_revoked: boolean;
  created_at: string;
};

export type VerifiedCompanySummary = {
  id: string;
  name: string;
  domain: string;
  key_version: number;
  created_at: string;
};

export type BlacklistAdvisorySummary = {
  reference_id: string;
  category: string;
  status: string;
  corroborated_reports: number;
  decision_date: string;
};

export type DirectorySummary = {
  verified_companies: VerifiedCompanySummary[];
  blacklist_advisories: BlacklistAdvisorySummary[];
};

export type ApiError = Error & { status?: number };

// Always use same-origin relative paths unless an external API origin is explicitly set.
// Ignore stale localhost:8000 defaults from legacy Python dev configs.
const rawApiUrl = (import.meta.env.VITE_API_BASE_URL ?? "").trim().replace(/\/$/, "");
export const apiUrl =
  rawApiUrl === "" || rawApiUrl === "http://localhost:8000" || rawApiUrl === "http://127.0.0.1:8000"
    ? ""
    : rawApiUrl;

function errorFor(response: Response, detail?: string): ApiError {
  const error = new Error(detail ?? "Something went wrong. Please try again.") as ApiError;
  error.status = response.status;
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

/**
 * Performs an authenticated JSON API call against the OfferSecure backend.
 * Automatically attempts a single silent refresh-cookie rotation on 401 responses.
 */
export async function api<T>(path: string, token?: string, init?: RequestInit): Promise<T> {
  let response = await fetch(`${apiUrl}${path}`, buildFetchInit(token, init));
  if (shouldAttemptRefresh(path, token, response.status)) {
    const refreshedToken = await refreshAccessToken();
    if (refreshedToken) {
      response = await fetch(`${apiUrl}${path}`, buildFetchInit(refreshedToken, init));
    }
  }
  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as { detail?: string };
    throw errorFor(response, body.detail);
  }
  return response.status === 204 ? (undefined as T) : ((await response.json()) as Promise<T>);
}

/**
 * Downloads a protected binary artifact (PDF or QR SVG) using a Bearer token
 * and triggers a safe in-memory object-URL download.
 */
export async function downloadProtectedFile(
  path: string,
  token: string,
  filename: string,
): Promise<void> {
  let response = await fetch(`${apiUrl}${path}`, {
    headers: { Authorization: `Bearer ${token}` },
    credentials: "include",
  });
  if (shouldAttemptRefresh(path, token, response.status)) {
    const refreshedToken = await refreshAccessToken();
    if (refreshedToken) {
      response = await fetch(`${apiUrl}${path}`, {
        headers: { Authorization: `Bearer ${refreshedToken}` },
        credentials: "include",
      });
    }
  }
  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as { detail?: string };
    throw errorFor(response, body.detail ?? "Could not download the requested artifact.");
  }
  const blob = await response.blob();
  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = objectUrl;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(objectUrl);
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
