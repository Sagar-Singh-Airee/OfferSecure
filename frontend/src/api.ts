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

export type ApiError = Error & { status?: number };

const apiUrl = import.meta.env.VITE_API_BASE_URL ?? "http://localhost:8000";

function errorFor(response: Response, detail?: string): ApiError {
  const error = new Error(detail ?? "Something went wrong. Please try again.") as ApiError;
  error.status = response.status;
  return error;
}

export async function api<T>(path: string, token?: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${apiUrl}${path}`, {
    credentials: "include",
    ...init,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...init?.headers,
    },
  });
  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as { detail?: string };
    throw errorFor(response, body.detail);
  }
  return response.status === 204 ? (undefined as T) : ((await response.json()) as Promise<T>);
}
