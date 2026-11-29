/**
 * Formats an integer amount in minor currency units (for example paise or cents) into localized currency text.
 */
export function formatMinor(minor: unknown, currency = "INR"): string {
  if (typeof minor !== "number") return String(minor ?? "—");
  const major = minor / 100;
  try {
    return new Intl.NumberFormat(undefined, { style: "currency", currency }).format(major);
  } catch {
    // Fallback for unrecognized ISO currency codes returned by unparsed offer documents
    return `${currency} ${major.toLocaleString()}`;
  }
}

/**
 * Extracts a safe displayable error message from an unknown thrown value.
 */
export function toErrorMessage(err: unknown, fallback: string): string {
  return err instanceof Error && err.message ? err.message : fallback;
}

/**
 * Evaluates client-side passphrase strength against the 12-character baseline and character diversity.
 */
export function passwordStrength(password: string): { label: string; score: number; tone: string } {
  if (!password) return { label: "Minimum 12 characters", score: 0, tone: "muted" };
  let score = 0;
  if (password.length >= 12) score += 1;
  if (password.length >= 16) score += 1;
  if (/[A-Z]/.test(password) && /[a-z]/.test(password)) score += 1;
  if (/\d/.test(password) && /[^A-Za-z0-9]/.test(password)) score += 1;
  if (score <= 1) return { label: "Needs at least 12 characters & mixed case", score: 1, tone: "bad" };
  if (score === 2) return { label: "Fair — add numbers or symbols", score: 2, tone: "warn" };
  if (score === 3) return { label: "Strong passphrase", score: 3, tone: "ok" };
  return { label: "Excellent passphrase", score: 4, tone: "ok" };
}

/**
 * Converts backend assessment signal identifiers into human-readable labels for inspection UI.
 */
export function signalLabel(name: string): string {
  const labels: Record<string, string> = {
    domain: "Sender domain",
    duplicate: "Cross-account duplicate check",
    payment_request: "Upfront payment language",
    issuer_signature: "Ed25519 issuer signature",
  };
  return labels[name] ?? name.replace(/_/g, " ");
}
