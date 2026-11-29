import type {
  AuditEvent,
  Company,
  Consent,
  FraudReport,
  Offer,
  RefreshSession,
  User,
} from "./models.js";

export type SerializedUser = Omit<User, "locked_until" | "created_at"> & {
  locked_until: string | null;
  created_at: string;
};

export type SerializedSession = Omit<RefreshSession, "expires_at" | "revoked_at" | "created_at"> & {
  expires_at: string;
  revoked_at: string | null;
  created_at: string;
};

export type SerializedCompany = Omit<
  Company,
  "public_key" | "encrypted_private_key" | "previous_public_keys" | "created_at"
> & {
  public_key: string;
  encrypted_private_key: string;
  previous_public_keys?: Array<{ version: number; public_key: string; revoked: boolean }>;
  created_at: string;
};

export type SerializedOffer = Omit<
  Offer,
  "encrypted_blob" | "simhash" | "issuer_signature" | "issued_at" | "revoked_at" | "created_at"
> & {
  encrypted_blob: string;
  simhash: string;
  issuer_signature: string | null;
  issued_at: string | null;
  revoked_at: string | null;
  created_at: string;
};

export type SerializedConsent = Omit<Consent, "encrypted_values" | "expires_at" | "created_at" | "revoked_at"> & {
  encrypted_values: string;
  expires_at: string;
  created_at: string;
  revoked_at: string | null;
};

export type SerializedFraudReport = Omit<
  FraudReport,
  "encrypted_description" | "encrypted_evidence" | "notice_sent_at" | "created_at"
> & {
  encrypted_description: string | null;
  encrypted_evidence: string | null;
  notice_sent_at: string | null;
  created_at: string;
};

export type SerializedAudit = Omit<AuditEvent, "created_at"> & { created_at: string };

export interface SerializedSnapshot {
  version: number;
  users: SerializedUser[];
  refreshSessions: SerializedSession[];
  companies: SerializedCompany[];
  offers: SerializedOffer[];
  consents: SerializedConsent[];
  fraudReports: SerializedFraudReport[];
  auditEvents: SerializedAudit[];
}

export type WalEntry =
  | { op: "user"; data: SerializedUser }
  | { op: "session"; data: SerializedSession }
  | { op: "company"; data: SerializedCompany }
  | { op: "offer"; data: SerializedOffer }
  | { op: "consent"; data: SerializedConsent }
  | { op: "report"; data: SerializedFraudReport }
  | { op: "audit"; data: SerializedAudit };

export function serializeUser(u: User): SerializedUser {
  return {
    ...u,
    locked_until: u.locked_until ? u.locked_until.toISOString() : null,
    created_at: u.created_at.toISOString(),
  };
}

export function serializeSession(s: RefreshSession): SerializedSession {
  return {
    ...s,
    expires_at: s.expires_at.toISOString(),
    revoked_at: s.revoked_at ? s.revoked_at.toISOString() : null,
    created_at: s.created_at.toISOString(),
  };
}

export function serializeCompany(c: Company): SerializedCompany {
  return {
    ...c,
    public_key: c.public_key.toString("base64"),
    encrypted_private_key: c.encrypted_private_key.toString("base64"),
    previous_public_keys: c.previous_public_keys?.map((k) => ({
      version: k.version,
      public_key: k.public_key.toString("base64"),
      revoked: k.revoked,
    })),
    created_at: c.created_at.toISOString(),
  };
}

export function serializeOffer(o: Offer): SerializedOffer {
  return {
    ...o,
    encrypted_blob: o.encrypted_blob.toString("base64"),
    simhash: o.simhash.toString(),
    issuer_signature: o.issuer_signature ? o.issuer_signature.toString("base64") : null,
    issued_at: o.issued_at ? o.issued_at.toISOString() : null,
    revoked_at: o.revoked_at ? o.revoked_at.toISOString() : null,
    created_at: o.created_at.toISOString(),
  };
}

export function serializeConsent(c: Consent): SerializedConsent {
  return {
    ...c,
    encrypted_values: c.encrypted_values.toString("base64"),
    expires_at: c.expires_at.toISOString(),
    created_at: c.created_at.toISOString(),
    revoked_at: c.revoked_at ? c.revoked_at.toISOString() : null,
  };
}

export function serializeReport(r: FraudReport): SerializedFraudReport {
  return {
    ...r,
    encrypted_description: r.encrypted_description ? r.encrypted_description.toString("base64") : null,
    encrypted_evidence: r.encrypted_evidence ? r.encrypted_evidence.toString("base64") : null,
    notice_sent_at: r.notice_sent_at ? r.notice_sent_at.toISOString() : null,
    created_at: r.created_at.toISOString(),
  };
}

export function serializeAudit(a: AuditEvent): SerializedAudit {
  return {
    ...a,
    created_at: a.created_at.toISOString(),
  };
}

export function hydrateUser(u: SerializedUser): User {
  return {
    ...u,
    locked_until: u.locked_until ? new Date(u.locked_until) : null,
    created_at: new Date(u.created_at),
  };
}

export function hydrateSession(s: SerializedSession): RefreshSession {
  return {
    ...s,
    expires_at: new Date(s.expires_at),
    revoked_at: s.revoked_at ? new Date(s.revoked_at) : null,
    created_at: new Date(s.created_at),
  };
}

export function hydrateCompany(c: SerializedCompany): Company {
  return {
    ...c,
    public_key: Buffer.from(c.public_key, "base64"),
    encrypted_private_key: Buffer.from(c.encrypted_private_key, "base64"),
    previous_public_keys: c.previous_public_keys?.map((k) => ({
      version: k.version,
      public_key: Buffer.from(k.public_key, "base64"),
      revoked: k.revoked,
    })),
    created_at: new Date(c.created_at),
  };
}

export function hydrateOffer(o: SerializedOffer): Offer {
  return {
    ...o,
    encrypted_blob: Buffer.from(o.encrypted_blob, "base64"),
    simhash: BigInt(o.simhash),
    issuer_signature: o.issuer_signature ? Buffer.from(o.issuer_signature, "base64") : null,
    issued_at: o.issued_at ? new Date(o.issued_at) : null,
    revoked_at: o.revoked_at ? new Date(o.revoked_at) : null,
    created_at: new Date(o.created_at),
  };
}

export function hydrateConsent(c: SerializedConsent): Consent {
  return {
    ...c,
    encrypted_values: Buffer.from(c.encrypted_values, "base64"),
    expires_at: new Date(c.expires_at),
    created_at: new Date(c.created_at),
    revoked_at: c.revoked_at ? new Date(c.revoked_at) : null,
  };
}

export function hydrateReport(r: SerializedFraudReport): FraudReport {
  return {
    ...r,
    encrypted_description: r.encrypted_description ? Buffer.from(r.encrypted_description, "base64") : null,
    encrypted_evidence: r.encrypted_evidence ? Buffer.from(r.encrypted_evidence, "base64") : null,
    notice_sent_at: r.notice_sent_at ? new Date(r.notice_sent_at) : null,
    created_at: new Date(r.created_at),
  };
}

export function hydrateAudit(a: SerializedAudit): AuditEvent {
  return {
    ...a,
    created_at: new Date(a.created_at),
  };
}
