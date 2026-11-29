import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { AppSettings } from "./config.js";
import { encryptEnvelope, generateEd25519KeyPair, hashPassword, randomToken } from "./crypto.js";
import type {
  BlacklistState,
  ConsentState,
  OfferState,
  Role,
  TrustLevel,
} from "./domain.js";

export interface User {
  id: string;
  email: string;
  firebase_uid: string | null;
  password_hash: string;
  role: Role;
  company_id: string | null;
  failed_logins: number;
  locked_until: Date | null;
  created_at: Date;
}

export interface RefreshSession {
  id: string;
  user_id: string;
  token_hash: string;
  expires_at: Date;
  revoked_at: Date | null;
  created_at: Date;
}

export interface ArchivedPublicKey {
  version: number;
  public_key: Buffer;
  revoked: boolean;
}

export interface Company {
  id: string;
  name: string;
  domain: string;
  public_key: Buffer;
  encrypted_private_key: Buffer;
  key_revoked: boolean;
  key_version?: number;
  previous_public_keys?: ArchivedPublicKey[];
  domain_verified: boolean;
  dns_verification_token: string | null;
  created_at: Date;
}

export interface Offer {
  id: string;
  owner_id: string;
  company_id: string | null;
  public_id: string | null;
  filename: string;
  encrypted_blob: Buffer;
  fingerprint: string;
  simhash: bigint;
  simhash_bands: string[];
  state: OfferState;
  trust_level: TrustLevel | null;
  risk_score: number | null;
  parsed_json: string;
  assessment_json: string;
  issuer_signature: Buffer | null;
  key_version?: number;
  issued_at: Date | null;
  revoked_at: Date | null;
  created_at: Date;
}

export interface Consent {
  id: string;
  owner_id: string;
  offer_id: string;
  recipient: string;
  fields_json: string;
  encrypted_values: Buffer;
  token_hash: string;
  state: ConsentState;
  expires_at: Date;
  view_count: number;
  view_cap: number;
  created_at: Date;
  revoked_at: Date | null;
}

export interface FraudReport {
  id: string;
  reporter_id: string;
  offer_id: string | null;
  category: string;
  description: string;
  encrypted_description: Buffer | null;
  encrypted_evidence: Buffer | null;
  evidence_hash: string;
  status: BlacklistState;
  identifier_hash: string;
  identifier_domain_hash?: string | null;
  evidence_verified: boolean;
  notice_sent_at: Date | null;
  moderator_id: string | null;
  moderator_rationale: string | null;
  created_at: Date;
}

export interface AuditEvent {
  id: number;
  actor_id: string | null;
  event_type: string;
  payload_json: string;
  prev_hash: string;
  row_hash: string;
  created_at: Date;
}

type SerializedUser = Omit<User, "locked_until" | "created_at"> & {
  locked_until: string | null;
  created_at: string;
};

type SerializedSession = Omit<RefreshSession, "expires_at" | "revoked_at" | "created_at"> & {
  expires_at: string;
  revoked_at: string | null;
  created_at: string;
};

type SerializedCompany = Omit<
  Company,
  "public_key" | "encrypted_private_key" | "previous_public_keys" | "created_at"
> & {
  public_key: string;
  encrypted_private_key: string;
  previous_public_keys?: Array<{ version: number; public_key: string; revoked: boolean }>;
  created_at: string;
};

type SerializedOffer = Omit<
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

type SerializedConsent = Omit<Consent, "encrypted_values" | "expires_at" | "created_at" | "revoked_at"> & {
  encrypted_values: string;
  expires_at: string;
  created_at: string;
  revoked_at: string | null;
};

type SerializedFraudReport = Omit<
  FraudReport,
  "encrypted_description" | "encrypted_evidence" | "notice_sent_at" | "created_at"
> & {
  encrypted_description: string | null;
  encrypted_evidence: string | null;
  notice_sent_at: string | null;
  created_at: string;
};

type SerializedAudit = Omit<AuditEvent, "created_at"> & { created_at: string };

interface SerializedSnapshot {
  version: number;
  users: SerializedUser[];
  refreshSessions: SerializedSession[];
  companies: SerializedCompany[];
  offers: SerializedOffer[];
  consents: SerializedConsent[];
  fraudReports: SerializedFraudReport[];
  auditEvents: SerializedAudit[];
}

type WalEntry =
  | { op: "user"; data: SerializedUser }
  | { op: "session"; data: SerializedSession }
  | { op: "company"; data: SerializedCompany }
  | { op: "offer"; data: SerializedOffer }
  | { op: "consent"; data: SerializedConsent }
  | { op: "report"; data: SerializedFraudReport }
  | { op: "audit"; data: SerializedAudit };

const WAL_COMPACT_THRESHOLD = 100;

/**
 * Primary persistence store backed by O(1) secondary lookup maps and an
 * append-only NDJSON write-ahead log with atomic snapshot compaction.
 */
export class AppStore {
  users = new Map<string, User>();
  refreshSessions = new Map<string, RefreshSession>();
  companies = new Map<string, Company>();
  offers = new Map<string, Offer>();
  consents = new Map<string, Consent>();
  fraudReports = new Map<string, FraudReport>();
  auditEvents: AuditEvent[] = [];

  // O(1) Secondary indexes maintained synchronously on every write
  private usersByEmail = new Map<string, User>();
  private usersByFirebaseUid = new Map<string, User>();
  private refreshByHash = new Map<string, RefreshSession>();
  private refreshByUserId = new Map<string, Set<string>>();
  private companiesByDomain = new Map<string, Company>();
  private companiesByName = new Map<string, Company>();
  private offersByOwner = new Map<string, Set<string>>();
  private offersByCompany = new Map<string, Set<string>>();
  private offersByPublicId = new Map<string, Offer>();
  private offersByLshBand = new Map<string, Set<string>>();
  private consentsByOwner = new Map<string, Set<string>>();
  private consentsByTokenHash = new Map<string, Consent>();
  private reportsByReporter = new Map<string, Set<string>>();
  private reportsByIdentifierHash = new Map<string, Set<string>>();
  private reportsByDomainHash = new Map<string, Set<string>>();

  private seeded = false;
  private dataFilePath: string;
  private walCount = 0;
  private compactTimer: NodeJS.Immediate | null = null;
  private pendingWalLines: string[] = [];
  private walChain: Promise<void> = Promise.resolve();
  private walDirReady = false;

  constructor(dataFilePath = ":memory:") {
    this.dataFilePath = dataFilePath;
  }

  setDataFilePath(dataFilePath: string): void {
    this.dataFilePath = dataFilePath;
  }

  get walFilePath(): string {
    return `${this.dataFilePath}.wal.ndjson`;
  }

  private addToBucket(index: Map<string, Set<string>>, key: string, id: string): void {
    let bucket = index.get(key);
    if (!bucket) {
      bucket = new Set<string>();
      index.set(key, bucket);
    }
    bucket.add(id);
  }

  private indexUser(user: User): void {
    this.users.set(user.id, user);
    this.usersByEmail.set(user.email.trim().toLowerCase(), user);
    if (user.firebase_uid) {
      this.usersByFirebaseUid.set(user.firebase_uid, user);
    }
  }

  private indexSession(session: RefreshSession): void {
    this.refreshSessions.set(session.id, session);
    this.refreshByHash.set(session.token_hash, session);
    this.addToBucket(this.refreshByUserId, session.user_id, session.id);
  }

  private indexCompany(company: Company): void {
    this.companies.set(company.id, company);
    this.companiesByDomain.set(company.domain.trim().toLowerCase(), company);
    this.companiesByName.set(company.name.trim(), company);
  }

  private indexOffer(offer: Offer): void {
    this.offers.set(offer.id, offer);
    this.addToBucket(this.offersByOwner, offer.owner_id, offer.id);
    if (offer.company_id) {
      this.addToBucket(this.offersByCompany, offer.company_id, offer.id);
    }
    if (offer.public_id) {
      this.offersByPublicId.set(offer.public_id, offer);
    }
    for (const band of offer.simhash_bands) {
      this.addToBucket(this.offersByLshBand, band, offer.id);
    }
  }

  private indexConsent(consent: Consent): void {
    this.consents.set(consent.id, consent);
    this.addToBucket(this.consentsByOwner, consent.owner_id, consent.id);
    this.consentsByTokenHash.set(consent.token_hash, consent);
  }

  private indexFraudReport(report: FraudReport): void {
    this.fraudReports.set(report.id, report);
    this.addToBucket(this.reportsByReporter, report.reporter_id, report.id);
    this.addToBucket(this.reportsByIdentifierHash, report.identifier_hash, report.id);
    if (report.identifier_domain_hash) {
      this.addToBucket(this.reportsByDomainHash, report.identifier_domain_hash, report.id);
    }
  }

  addUser(user: User): void {
    this.indexUser(user);
    this.appendWal({ op: "user", data: this.serializeUser(user) });
  }

  saveUser(user: User): void {
    this.indexUser(user);
    this.appendWal({ op: "user", data: this.serializeUser(user) });
  }

  linkFirebaseUid(user: User, uid: string): void {
    user.firebase_uid = uid;
    this.usersByFirebaseUid.set(uid, user);
    this.appendWal({ op: "user", data: this.serializeUser(user) });
  }

  addRefreshSession(session: RefreshSession): void {
    this.indexSession(session);
    this.appendWal({ op: "session", data: this.serializeSession(session) });
  }

  saveSession(session: RefreshSession): void {
    this.indexSession(session);
    this.appendWal({ op: "session", data: this.serializeSession(session) });
  }

  listRefreshSessionsForUser(userId: string): RefreshSession[] {
    const ids = this.refreshByUserId.get(userId);
    if (!ids) return [];
    const list: RefreshSession[] = [];
    for (const id of ids) {
      const row = this.refreshSessions.get(id);
      if (row) list.push(row);
    }
    return list.sort((a, b) => b.created_at.getTime() - a.created_at.getTime());
  }

  addCompany(company: Company): void {
    this.indexCompany(company);
    this.appendWal({ op: "company", data: this.serializeCompany(company) });
  }

  saveCompany(company: Company): void {
    this.indexCompany(company);
    this.appendWal({ op: "company", data: this.serializeCompany(company) });
  }

  addOffer(offer: Offer): void {
    this.indexOffer(offer);
    this.appendWal({ op: "offer", data: this.serializeOffer(offer) });
  }

  saveOffer(offer: Offer): void {
    this.indexOffer(offer);
    this.appendWal({ op: "offer", data: this.serializeOffer(offer) });
  }

  listOffersForOwner(ownerId: string): Offer[] {
    const ids = this.offersByOwner.get(ownerId);
    if (!ids) return [];
    const list: Offer[] = [];
    for (const id of ids) {
      const row = this.offers.get(id);
      if (row) list.push(row);
    }
    return list.sort((a, b) => b.created_at.getTime() - a.created_at.getTime());
  }

  listOffersForCompany(companyId: string): Offer[] {
    const ids = this.offersByCompany.get(companyId);
    if (!ids) return [];
    const list: Offer[] = [];
    for (const id of ids) {
      const row = this.offers.get(id);
      if (row) list.push(row);
    }
    return list.sort((a, b) => b.created_at.getTime() - a.created_at.getTime());
  }

  findCrossAccountLshCandidates(ownerId: string, bands: string[]): Offer[] {
    const seen = new Set<string>();
    const results: Offer[] = [];
    for (const band of bands) {
      const bucket = this.offersByLshBand.get(band);
      if (!bucket) continue;
      for (const id of bucket) {
        if (seen.has(id)) continue;
        seen.add(id);
        const offer = this.offers.get(id);
        if (offer && offer.owner_id !== ownerId) {
          results.push(offer);
        }
      }
    }
    return results;
  }

  addConsent(consent: Consent): void {
    this.indexConsent(consent);
    this.appendWal({ op: "consent", data: this.serializeConsent(consent) });
  }

  saveConsent(consent: Consent): void {
    this.indexConsent(consent);
    this.appendWal({ op: "consent", data: this.serializeConsent(consent) });
  }

  listConsentsForOwner(ownerId: string): Consent[] {
    const ids = this.consentsByOwner.get(ownerId);
    if (!ids) return [];
    const list: Consent[] = [];
    for (const id of ids) {
      const row = this.consents.get(id);
      if (row) list.push(row);
    }
    return list.sort((a, b) => b.created_at.getTime() - a.created_at.getTime());
  }

  addFraudReport(report: FraudReport): void {
    this.indexFraudReport(report);
    this.appendWal({ op: "report", data: this.serializeReport(report) });
  }

  saveReport(report: FraudReport): void {
    this.indexFraudReport(report);
    this.appendWal({ op: "report", data: this.serializeReport(report) });
  }

  listReportsForReporter(reporterId: string): FraudReport[] {
    const ids = this.reportsByReporter.get(reporterId);
    if (!ids) return [];
    const list: FraudReport[] = [];
    for (const id of ids) {
      const row = this.fraudReports.get(id);
      if (row) list.push(row);
    }
    return list.sort((a, b) => b.created_at.getTime() - a.created_at.getTime());
  }

  findReportsByIdentifierHash(identifierHash: string): FraudReport[] {
    const ids = this.reportsByIdentifierHash.get(identifierHash);
    if (!ids) return [];
    const list: FraudReport[] = [];
    for (const id of ids) {
      const row = this.fraudReports.get(id);
      if (row) list.push(row);
    }
    return list;
  }

  /**
   * Checks whether a sender email domain matches an active BLACKLISTED or UPHELD fraud record.
   */
  hasBlacklistedDomain(domain: string): boolean {
    const norm = domain.trim().toLowerCase();
    if (!norm) return false;
    const domainHash = crypto.createHash("sha256").update(norm, "utf8").digest("hex");
    const isActiveBlacklist = (r: FraudReport) => r.status === "BLACKLISTED" || r.status === "UPHELD";
    if (this.findReportsByIdentifierHash(domainHash).some(isActiveBlacklist)) {
      return true;
    }
    const domainBucket = this.reportsByDomainHash.get(domainHash);
    if (!domainBucket) return false;
    for (const id of domainBucket) {
      const r = this.fraudReports.get(id);
      if (r && isActiveBlacklist(r)) return true;
    }
    return false;
  }

  /**
   * Lists domain-verified companies with active (non-revoked) Ed25519 signing keys.
   */
  listVerifiedCompanies(): Array<{
    id: string;
    name: string;
    domain: string;
    key_version: number;
    created_at: string;
  }> {
    return Array.from(this.companies.values())
      .filter((c) => c.domain_verified && !c.key_revoked)
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((c) => ({
        id: c.id,
        name: c.name,
        domain: c.domain,
        key_version: c.key_version ?? 1,
        created_at: c.created_at.toISOString(),
      }));
  }

  /**
   * Summarizes confirmed blacklisted/upheld fraud records without exposing raw identifiers or PII.
   */
  listBlacklistAdvisories(): Array<{
    reference_id: string;
    category: string;
    status: BlacklistState;
    corroborated_reports: number;
    decision_date: string;
  }> {
    const grouped = new Map<
      string,
      {
        reference_id: string;
        category: string;
        status: BlacklistState;
        reporters: Set<string>;
        decision_date: Date;
      }
    >();

    for (const report of this.fraudReports.values()) {
      if (report.status !== "BLACKLISTED" && report.status !== "UPHELD") continue;
      const existing = grouped.get(report.identifier_hash);
      if (!existing) {
        grouped.set(report.identifier_hash, {
          reference_id: report.identifier_hash.slice(0, 12),
          category: report.category,
          status: report.status,
          reporters: new Set([report.reporter_id]),
          decision_date: report.created_at,
        });
      } else {
        existing.reporters.add(report.reporter_id);
        if (report.created_at > existing.decision_date) {
          existing.decision_date = report.created_at;
        }
        if (report.status === "UPHELD") {
          existing.status = "UPHELD";
        }
      }
    }

    return Array.from(grouped.values())
      .sort((a, b) => b.decision_date.getTime() - a.decision_date.getTime())
      .map((entry) => ({
        reference_id: entry.reference_id,
        category: entry.category,
        status: entry.status,
        corroborated_reports: entry.reporters.size,
        decision_date: entry.decision_date.toISOString(),
      }));
  }

  findUserByEmail(email: string): User | undefined {
    return this.usersByEmail.get(email.trim().toLowerCase());
  }

  findUserByFirebaseUid(uid: string): User | undefined {
    return this.usersByFirebaseUid.get(uid);
  }

  findRefreshByHash(hash: string): RefreshSession | undefined {
    return this.refreshByHash.get(hash);
  }

  findCompanyByDomain(domain: string): Company | undefined {
    return this.companiesByDomain.get(domain.trim().toLowerCase());
  }

  findCompanyByDomainOrName(domain: string, name: string): Company | undefined {
    return (
      this.companiesByDomain.get(domain.trim().toLowerCase()) ??
      this.companiesByName.get(name.trim())
    );
  }

  findOfferByPublicId(publicId: string): Offer | undefined {
    return this.offersByPublicId.get(publicId);
  }

  findConsentByTokenHash(hash: string): Consent | undefined {
    return this.consentsByTokenHash.get(hash);
  }

  private canonicalAudit(eventType: string, actorId: string | null, payload: Record<string, string>): string {
    const sortedPayload: Record<string, string> = {};
    for (const key of Object.keys(payload).sort()) {
      sortedPayload[key] = payload[key];
    }
    return JSON.stringify({
      actor_id: actorId,
      event_type: eventType,
      payload: sortedPayload,
    });
  }

  private auditHash(previous: string, canonical: string): string {
    return crypto.createHash("sha256").update(previous + canonical, "utf8").digest("hex");
  }

  /**
   * Appends a tamper-evident audit entry chained to the previous row's SHA-256 digest.
   */
  appendAudit(actorId: string | null, eventType: string, payload: Record<string, string>): AuditEvent {
    const prev = this.auditEvents.length > 0
      ? this.auditEvents[this.auditEvents.length - 1].row_hash
      : "0".repeat(64);
    const canonical = this.canonicalAudit(eventType, actorId, payload);
    const entry: AuditEvent = {
      id: this.auditEvents.length + 1,
      actor_id: actorId,
      event_type: eventType,
      payload_json: canonical,
      prev_hash: prev,
      row_hash: this.auditHash(prev, canonical),
      created_at: new Date(),
    };
    this.auditEvents.push(entry);
    this.appendWal({ op: "audit", data: this.serializeAudit(entry) });
    return entry;
  }

  /**
   * Walks the full audit chain from genesis and flags the first mismatched link if tampered.
   */
  verifyAuditChain(): { valid: boolean; first_broken_id: number | null; checked: number } {
    let previous = "0".repeat(64);
    for (const event of this.auditEvents) {
      if (event.prev_hash !== previous || event.row_hash !== this.auditHash(previous, event.payload_json)) {
        return { valid: false, first_broken_id: event.id, checked: event.id };
      }
      previous = event.row_hash;
    }
    return { valid: true, first_broken_id: null, checked: this.auditEvents.length };
  }

  private serializeUser(u: User): SerializedUser {
    return {
      ...u,
      locked_until: u.locked_until ? u.locked_until.toISOString() : null,
      created_at: u.created_at.toISOString(),
    };
  }

  private serializeSession(s: RefreshSession): SerializedSession {
    return {
      ...s,
      expires_at: s.expires_at.toISOString(),
      revoked_at: s.revoked_at ? s.revoked_at.toISOString() : null,
      created_at: s.created_at.toISOString(),
    };
  }

  private serializeCompany(c: Company): SerializedCompany {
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

  private serializeOffer(o: Offer): SerializedOffer {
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

  private serializeConsent(c: Consent): SerializedConsent {
    return {
      ...c,
      encrypted_values: c.encrypted_values.toString("base64"),
      expires_at: c.expires_at.toISOString(),
      created_at: c.created_at.toISOString(),
      revoked_at: c.revoked_at ? c.revoked_at.toISOString() : null,
    };
  }

  private serializeReport(r: FraudReport): SerializedFraudReport {
    return {
      ...r,
      encrypted_description: r.encrypted_description ? r.encrypted_description.toString("base64") : null,
      encrypted_evidence: r.encrypted_evidence ? r.encrypted_evidence.toString("base64") : null,
      notice_sent_at: r.notice_sent_at ? r.notice_sent_at.toISOString() : null,
      created_at: r.created_at.toISOString(),
    };
  }

  private serializeAudit(a: AuditEvent): SerializedAudit {
    return {
      ...a,
      created_at: a.created_at.toISOString(),
    };
  }

  private hydrateUser(u: SerializedUser): User {
    return {
      ...u,
      locked_until: u.locked_until ? new Date(u.locked_until) : null,
      created_at: new Date(u.created_at),
    };
  }

  private hydrateSession(s: SerializedSession): RefreshSession {
    return {
      ...s,
      expires_at: new Date(s.expires_at),
      revoked_at: s.revoked_at ? new Date(s.revoked_at) : null,
      created_at: new Date(s.created_at),
    };
  }

  private hydrateCompany(c: SerializedCompany): Company {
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

  private hydrateOffer(o: SerializedOffer): Offer {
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

  private hydrateConsent(c: SerializedConsent): Consent {
    return {
      ...c,
      encrypted_values: Buffer.from(c.encrypted_values, "base64"),
      expires_at: new Date(c.expires_at),
      created_at: new Date(c.created_at),
      revoked_at: c.revoked_at ? new Date(c.revoked_at) : null,
    };
  }

  private hydrateReport(r: SerializedFraudReport): FraudReport {
    return {
      ...r,
      encrypted_description: r.encrypted_description ? Buffer.from(r.encrypted_description, "base64") : null,
      encrypted_evidence: r.encrypted_evidence ? Buffer.from(r.encrypted_evidence, "base64") : null,
      notice_sent_at: r.notice_sent_at ? new Date(r.notice_sent_at) : null,
      created_at: new Date(r.created_at),
    };
  }

  private hydrateAudit(a: SerializedAudit): AuditEvent {
    return {
      ...a,
      created_at: new Date(a.created_at),
    };
  }

  private appendWal(entry: WalEntry): void {
    if (!this.dataFilePath || this.dataFilePath === ":memory:") return;
    this.pendingWalLines.push(`${JSON.stringify(entry)}\n`);
    this.walCount += 1;
    if (this.pendingWalLines.length === 1) {
      this.walChain = this.walChain
        .then(() => this.drainPendingWalAsync())
        .catch((err) => {
          console.error("Failed async WAL append:", err);
        });
    }
    if (this.walCount >= WAL_COMPACT_THRESHOLD && !this.compactTimer) {
      this.compactTimer = setImmediate(() => {
        this.compactTimer = null;
        this.compactSnapshotSync();
      });
    }
  }

  private async drainPendingWalAsync(): Promise<void> {
    if (!this.dataFilePath || this.dataFilePath === ":memory:") {
      this.pendingWalLines = [];
      return;
    }
    while (this.pendingWalLines.length > 0) {
      const batch = this.pendingWalLines.splice(0).join("");
      if (!this.walDirReady) {
        await fs.promises.mkdir(path.dirname(this.dataFilePath), { recursive: true });
        this.walDirReady = true;
      }
      await fs.promises.appendFile(this.walFilePath, batch, "utf8");
    }
  }

  /**
   * Awaits completion of all queued async WAL append operations.
   */
  async flushAsync(): Promise<void> {
    if (this.compactTimer) {
      clearImmediate(this.compactTimer);
      this.compactTimer = null;
    }
    if (this.pendingWalLines.length > 0) {
      this.walChain = this.walChain
        .then(() => this.drainPendingWalAsync())
        .catch((err) => {
          console.error("Failed async WAL flush:", err);
        });
    }
    await this.walChain;
  }

  save(): void {
    this.compactSnapshotSync();
  }

  persist(): void {
    this.compactSnapshotSync();
  }

  flushSync(): void {
    if (this.compactTimer) {
      clearImmediate(this.compactTimer);
      this.compactTimer = null;
    }
    this.compactSnapshotSync();
  }

  /**
   * Atomically rewrites the full snapshot via temp-file rename and truncates the WAL.
   */
  compactSnapshotSync(): void {
    if (!this.dataFilePath || this.dataFilePath === ":memory:") return;
    this.pendingWalLines = [];
    const dir = path.dirname(this.dataFilePath);
    fs.mkdirSync(dir, { recursive: true });
    this.walDirReady = true;
    const snapshot: SerializedSnapshot = {
      version: 2,
      users: Array.from(this.users.values()).map((u) => this.serializeUser(u)),
      refreshSessions: Array.from(this.refreshSessions.values()).map((s) => this.serializeSession(s)),
      companies: Array.from(this.companies.values()).map((c) => this.serializeCompany(c)),
      offers: Array.from(this.offers.values()).map((o) => this.serializeOffer(o)),
      consents: Array.from(this.consents.values()).map((c) => this.serializeConsent(c)),
      fraudReports: Array.from(this.fraudReports.values()).map((r) => this.serializeReport(r)),
      auditEvents: this.auditEvents.map((a) => this.serializeAudit(a)),
    };
    const tmpPath = `${this.dataFilePath}.${process.pid}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(snapshot), "utf8");
    fs.renameSync(tmpPath, this.dataFilePath);
    if (fs.existsSync(this.walFilePath)) {
      fs.writeFileSync(this.walFilePath, "", "utf8");
    }
    this.walCount = 0;
  }

  /**
   * Hydrates the store from disk snapshot and replays any trailing NDJSON WAL entries.
   */
  loadFromDisk(): boolean {
    if (!this.dataFilePath || this.dataFilePath === ":memory:") {
      return false;
    }
    const hasSnapshot = fs.existsSync(this.dataFilePath);
    const hasWal = fs.existsSync(this.walFilePath);
    if (!hasSnapshot && !hasWal) {
      return false;
    }

    this.users.clear();
    this.refreshSessions.clear();
    this.companies.clear();
    this.offers.clear();
    this.consents.clear();
    this.fraudReports.clear();
    this.auditEvents = [];

    this.usersByEmail.clear();
    this.usersByFirebaseUid.clear();
    this.refreshByHash.clear();
    this.refreshByUserId.clear();
    this.companiesByDomain.clear();
    this.companiesByName.clear();
    this.offersByOwner.clear();
    this.offersByCompany.clear();
    this.offersByPublicId.clear();
    this.offersByLshBand.clear();
    this.consentsByOwner.clear();
    this.consentsByTokenHash.clear();
    this.reportsByReporter.clear();
    this.reportsByIdentifierHash.clear();
    this.reportsByDomainHash.clear();

    if (hasSnapshot) {
      const raw = fs.readFileSync(this.dataFilePath, "utf8");
      const parsed = JSON.parse(raw) as SerializedSnapshot;
      for (const u of parsed.users) this.indexUser(this.hydrateUser(u));
      for (const s of parsed.refreshSessions) this.indexSession(this.hydrateSession(s));
      for (const c of parsed.companies) this.indexCompany(this.hydrateCompany(c));
      for (const o of parsed.offers) this.indexOffer(this.hydrateOffer(o));
      for (const c of parsed.consents) this.indexConsent(this.hydrateConsent(c));
      for (const r of parsed.fraudReports) this.indexFraudReport(this.hydrateReport(r));
      this.auditEvents = parsed.auditEvents.map((a) => this.hydrateAudit(a));
    }

    if (hasWal) {
      const walRaw = fs.readFileSync(this.walFilePath, "utf8");
      let replayed = 0;
      for (const line of walRaw.split("\n")) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        const entry = JSON.parse(trimmed) as WalEntry;
        replayed += 1;
        switch (entry.op) {
          case "user":
            this.indexUser(this.hydrateUser(entry.data));
            break;
          case "session":
            this.indexSession(this.hydrateSession(entry.data));
            break;
          case "company":
            this.indexCompany(this.hydrateCompany(entry.data));
            break;
          case "offer":
            this.indexOffer(this.hydrateOffer(entry.data));
            break;
          case "consent":
            this.indexConsent(this.hydrateConsent(entry.data));
            break;
          case "report":
            this.indexFraudReport(this.hydrateReport(entry.data));
            break;
          case "audit": {
            const event = this.hydrateAudit(entry.data);
            const idx = this.auditEvents.findIndex((existing) => existing.id === event.id);
            if (idx >= 0) {
              this.auditEvents[idx] = event;
            } else {
              this.auditEvents.push(event);
            }
            break;
          }
        }
      }
      this.walCount = replayed;
    }

    return true;
  }

  /**
   * Seeds local demo accounts and Acme Corp issuer keys without overwriting persisted state.
   */
  async seedDemoData(settings: AppSettings): Promise<void> {
    if (this.seeded) return;
    this.seeded = true;

    this.loadFromDisk();

    let company = this.findCompanyByDomain("acme.com");
    if (!company) {
      const { publicKey, privateKey } = generateEd25519KeyPair();
      company = {
        id: crypto.randomUUID(),
        name: "Acme Corp",
        domain: "acme.com",
        public_key: publicKey,
        encrypted_private_key: encryptEnvelope(privateKey, settings, Buffer.from("acme.com")),
        key_revoked: false,
        key_version: 1,
        previous_public_keys: [],
        domain_verified: settings.env === "demo",
        dns_verification_token: randomToken(16),
        created_at: new Date(),
      };
      this.addCompany(company);
    }

    const demoAccounts: Array<[string, Role, string | null]> = [
      ["alice@example.test", "CANDIDATE", null],
      ["hr@acme.test", "HR_ADMIN", company.id],
      ["verifier@example.test", "VERIFIER", null],
      ["moderator@example.test", "MODERATOR", null],
      ["admin@example.test", "SYSTEM_ADMIN", null],
    ];

    const missingAccounts = demoAccounts.filter(([email]) => !this.findUserByEmail(email));
    if (missingAccounts.length > 0) {
      const demoHash = await hashPassword("demo-password-change-me");
      for (const [email, role, companyId] of missingAccounts) {
        this.addUser({
          id: crypto.randomUUID(),
          email,
          firebase_uid: null,
          password_hash: demoHash,
          role,
          company_id: companyId,
          failed_logins: 0,
          locked_until: null,
          created_at: new Date(),
        });
      }
    }
  }
}

export const InMemoryStore = AppStore;
export const store = new AppStore();
