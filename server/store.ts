import type { AppSettings } from "./config.js";
import type { BlacklistState } from "./domain.js";
import type {
  AuditEvent,
  Company,
  Consent,
  FraudReport,
  Offer,
  RefreshSession,
  User,
} from "./models.js";
import {
  hydrateAudit,
  hydrateCompany,
  hydrateConsent,
  hydrateOffer,
  hydrateReport,
  hydrateSession,
  hydrateUser,
  serializeAudit,
  serializeCompany,
  serializeConsent,
  serializeOffer,
  serializeReport,
  serializeSession,
  serializeUser,
  type SerializedSnapshot,
  type WalEntry,
} from "./persistence.js";
import { seedDemoAccountsAndCompany } from "./seed.js";
import { createAuditEvent, verifyAuditChainEvents } from "./store/auditChain.js";
import { StoreIndexes } from "./store/indexes.js";
import {
  WalPersistenceManager,
  type WalFlushOptions,
  type WalFlushResult,
  type WalPersistenceOptions,
} from "./store/walPersistence.js";

export type {
  AuditEvent,
  Company,
  Consent,
  FraudReport,
  Offer,
  RefreshSession,
  User,
} from "./models.js";

export interface VerifiedCompanySummary {
  id: string;
  name: string;
  domain: string;
  key_version: number;
  created_at: string;
}

export interface BlacklistAdvisorySummary {
  reference_id: string;
  category: string;
  status: BlacklistState;
  corroborated_reports: number;
  decision_date: string;
}

/**
 * Primary persistence store preserving a stable public interface while delegating
 * O(1) secondary indexing, SHA-256 audit chaining, and WAL compaction to focused modules.
 */
export class AppStore {
  private readonly indexes = new StoreIndexes();
  private readonly persistence: WalPersistenceManager;

  readonly users = this.indexes.users;
  readonly refreshSessions = this.indexes.refreshSessions;
  readonly companies = this.indexes.companies;
  readonly offers = this.indexes.offers;
  readonly consents = this.indexes.consents;
  readonly fraudReports = this.indexes.fraudReports;
  auditEvents: AuditEvent[] = [];

  private seeded = false;
  private verifiedCompaniesCache: VerifiedCompanySummary[] | null = null;
  private blacklistAdvisoriesCache: BlacklistAdvisorySummary[] | null = null;

  constructor(dataFilePath = ":memory:", persistenceOptions?: WalPersistenceOptions) {
    this.persistence = new WalPersistenceManager(dataFilePath, persistenceOptions);
  }

  setDataFilePath(dataFilePath: string): void {
    this.persistence.setDataFilePath(dataFilePath);
  }

  get walFilePath(): string {
    return this.persistence.walFilePath;
  }

  get pendingWalCount(): number {
    return this.persistence.pendingCount;
  }

  private appendWal(entry: WalEntry): void {
    this.persistence.append(entry, () => this.compactSnapshotSync());
  }

  /** Registers a newly created user and logs a WAL record. */
  addUser(user: User): void {
    this.indexes.indexUser(user);
    this.appendWal({ op: "user", data: serializeUser(user) });
  }

  /** Persists mutations to an existing user and updates secondary indexes cleanly. */
  saveUser(user: User): void {
    this.indexes.indexUser(user);
    this.appendWal({ op: "user", data: serializeUser(user) });
  }

  /** Associates a Firebase authentication UID with an existing user account. */
  linkFirebaseUid(user: User, uid: string): void {
    user.firebase_uid = uid;
    this.indexes.indexUser(user);
    this.appendWal({ op: "user", data: serializeUser(user) });
  }

  /** Stores a newly minted refresh session and appends a WAL entry. */
  addRefreshSession(session: RefreshSession): void {
    this.indexes.indexSession(session);
    this.appendWal({ op: "session", data: serializeSession(session) });
  }

  /** Updates an existing refresh session (for example marking it revoked). */
  saveSession(session: RefreshSession): void {
    this.indexes.indexSession(session);
    this.appendWal({ op: "session", data: serializeSession(session) });
  }

  /** Lists all refresh sessions for a user in reverse chronological order. */
  listRefreshSessionsForUser(userId: string): RefreshSession[] {
    return this.indexes.listRefreshSessionsForUser(userId);
  }

  /** Registers a company and invalidates the public directory cache. */
  addCompany(company: Company): void {
    this.indexes.indexCompany(company);
    this.verifiedCompaniesCache = null;
    this.appendWal({ op: "company", data: serializeCompany(company) });
  }

  /** Saves mutations to a company and invalidates the public directory cache. */
  saveCompany(company: Company): void {
    this.addCompany(company);
  }

  /** Persists a newly uploaded or issued offer and indexes its LSH bands. */
  addOffer(offer: Offer): void {
    this.indexes.indexOffer(offer);
    this.appendWal({ op: "offer", data: serializeOffer(offer) });
  }

  /** Saves updates to an offer record and refreshes secondary indexes cleanly. */
  saveOffer(offer: Offer): void {
    this.indexes.indexOffer(offer);
    this.appendWal({ op: "offer", data: serializeOffer(offer) });
  }

  /** Returns all offers owned by a user ordered newest-first. */
  listOffersForOwner(ownerId: string): Offer[] {
    return this.indexes.listOffersForOwner(ownerId);
  }

  /** Returns all signed offers issued by a given company ordered newest-first. */
  listOffersForCompany(companyId: string): Offer[] {
    return this.indexes.listOffersForCompany(companyId);
  }

  /** Retrieves cross-account offers sharing at least one 16-bit SimHash LSH band. */
  findCrossAccountLshCandidates(ownerId: string, bands: string[]): Offer[] {
    return this.indexes.findCrossAccountLshCandidates(ownerId, bands);
  }

  /** Stores a newly created Pay Passport consent link. */
  addConsent(consent: Consent): void {
    this.indexes.indexConsent(consent);
    this.appendWal({ op: "consent", data: serializeConsent(consent) });
  }

  /** Persists mutations to a Pay Passport consent link (views or revocation). */
  saveConsent(consent: Consent): void {
    this.indexes.indexConsent(consent);
    this.appendWal({ op: "consent", data: serializeConsent(consent) });
  }

  /** Returns all Pay Passport consent links owned by a user ordered newest-first. */
  listConsentsForOwner(ownerId: string): Consent[] {
    return this.indexes.listConsentsForOwner(ownerId);
  }

  /** Stores a new fraud report and invalidates cached blacklist advisories. */
  addFraudReport(report: FraudReport): void {
    this.indexes.indexFraudReport(report);
    this.blacklistAdvisoriesCache = null;
    this.appendWal({ op: "report", data: serializeReport(report) });
  }

  /** Saves moderation transitions on a fraud report and invalidates cached advisories. */
  saveReport(report: FraudReport): void {
    this.addFraudReport(report);
  }

  /** Lists fraud reports filed by a given reporter ordered newest-first. */
  listReportsForReporter(reporterId: string): FraudReport[] {
    return this.indexes.listReportsForReporter(reporterId);
  }

  /** Returns all fraud reports matching a hashed sender identifier in O(1) bucket time. */
  findReportsByIdentifierHash(identifierHash: string): FraudReport[] {
    return this.indexes.findReportsByIdentifierHash(identifierHash);
  }

  /** Returns all fraud reports whose sender domain hash matches in O(1) bucket time. */
  findReportsByDomainHash(domainHash: string): FraudReport[] {
    return this.indexes.findReportsByDomainHash(domainHash);
  }

  /** Checks whether a sender email domain matches an active BLACKLISTED or UPHELD fraud record. */
  hasBlacklistedDomain(domain: string): boolean {
    return this.indexes.hasBlacklistedDomain(domain);
  }

  private computeVerifiedCompanies(): VerifiedCompanySummary[] {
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
   * Lists domain-verified companies with active (non-revoked) Ed25519 signing keys (cached O(1) read).
   */
  listVerifiedCompanies(): VerifiedCompanySummary[] {
    if (!this.verifiedCompaniesCache) {
      this.verifiedCompaniesCache = this.computeVerifiedCompanies();
    }
    return [...this.verifiedCompaniesCache];
  }

  private computeBlacklistAdvisories(): BlacklistAdvisorySummary[] {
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

  /**
   * Summarizes confirmed blacklisted/upheld fraud records without exposing raw identifiers or PII (cached O(1) read).
   */
  listBlacklistAdvisories(): BlacklistAdvisorySummary[] {
    if (!this.blacklistAdvisoriesCache) {
      this.blacklistAdvisoriesCache = this.computeBlacklistAdvisories();
    }
    return [...this.blacklistAdvisoriesCache];
  }

  findUserByEmail(email: string): User | undefined {
    return this.indexes.findUserByEmail(email);
  }

  findUserByFirebaseUid(uid: string): User | undefined {
    return this.indexes.findUserByFirebaseUid(uid);
  }

  findRefreshByHash(hash: string): RefreshSession | undefined {
    return this.indexes.findRefreshByHash(hash);
  }

  findCompanyByDomain(domain: string): Company | undefined {
    return this.indexes.findCompanyByDomain(domain);
  }

  findCompanyByDomainOrName(domain: string, name: string): Company | undefined {
    return this.indexes.findCompanyByDomainOrName(domain, name);
  }

  findOfferByPublicId(publicId: string): Offer | undefined {
    return this.indexes.findOfferByPublicId(publicId);
  }

  findConsentByTokenHash(hash: string): Consent | undefined {
    return this.indexes.findConsentByTokenHash(hash);
  }

  /** Appends a tamper-evident audit entry chained to the previous row's SHA-256 digest. */
  appendAudit(actorId: string | null, eventType: string, payload: Record<string, string>): AuditEvent {
    const entry = createAuditEvent(this.auditEvents, actorId, eventType, payload);
    this.auditEvents.push(entry);
    this.appendWal({ op: "audit", data: serializeAudit(entry) });
    return entry;
  }

  /** Walks the full audit chain from genesis and flags the first missing ID or mismatched hash link. */
  verifyAuditChain(): { valid: boolean; first_broken_id: number | null; checked: number } {
    return verifyAuditChainEvents(this.auditEvents);
  }

  /** Awaits completion of all queued async WAL append operations and reports persistence status. */
  async flushAsync(options?: WalFlushOptions): Promise<WalFlushResult> {
    return this.persistence.flushAsync(options);
  }

  save(): void {
    this.compactSnapshotSync();
  }

  persist(): void {
    this.compactSnapshotSync();
  }

  flushSync(): void {
    this.persistence.clearCompactTimer();
    this.compactSnapshotSync();
  }

  /** Atomically rewrites the full snapshot via temp-file rename and truncates the WAL. */
  compactSnapshotSync(): void {
    this.persistence.compactSnapshotSync((): SerializedSnapshot => ({
      version: 2,
      users: Array.from(this.users.values()).map((u) => serializeUser(u)),
      refreshSessions: Array.from(this.refreshSessions.values()).map((s) => serializeSession(s)),
      companies: Array.from(this.companies.values()).map((c) => serializeCompany(c)),
      offers: Array.from(this.offers.values()).map((o) => serializeOffer(o)),
      consents: Array.from(this.consents.values()).map((c) => serializeConsent(c)),
      fraudReports: Array.from(this.fraudReports.values()).map((r) => serializeReport(r)),
      auditEvents: this.auditEvents.map((a) => serializeAudit(a)),
    }));
  }

  private resetAll(): void {
    this.indexes.clear();
    this.auditEvents = [];
    this.verifiedCompaniesCache = null;
    this.blacklistAdvisoriesCache = null;
  }

  private hydrateCollection<T>(items: T[] | undefined, apply: (item: T) => void): void {
    if (!Array.isArray(items)) return;
    for (const item of items) {
      apply(item);
    }
  }

  private hydrateSnapshot(parsed: Partial<SerializedSnapshot>): void {
    this.hydrateCollection(parsed.users, (u) => this.indexes.indexUser(hydrateUser(u)));
    this.hydrateCollection(parsed.refreshSessions, (s) => this.indexes.indexSession(hydrateSession(s)));
    this.hydrateCollection(parsed.companies, (c) => this.indexes.indexCompany(hydrateCompany(c)));
    this.hydrateCollection(parsed.offers, (o) => this.indexes.indexOffer(hydrateOffer(o)));
    this.hydrateCollection(parsed.consents, (c) => this.indexes.indexConsent(hydrateConsent(c)));
    this.hydrateCollection(parsed.fraudReports, (r) => this.indexes.indexFraudReport(hydrateReport(r)));
    if (Array.isArray(parsed.auditEvents)) {
      this.auditEvents = parsed.auditEvents.map((a) => hydrateAudit(a));
    }
  }

  private replayWalEntry(entry: WalEntry): void {
    switch (entry.op) {
      case "user":
        this.indexes.indexUser(hydrateUser(entry.data));
        break;
      case "session":
        this.indexes.indexSession(hydrateSession(entry.data));
        break;
      case "company":
        this.indexes.indexCompany(hydrateCompany(entry.data));
        this.verifiedCompaniesCache = null;
        break;
      case "offer":
        this.indexes.indexOffer(hydrateOffer(entry.data));
        break;
      case "consent":
        this.indexes.indexConsent(hydrateConsent(entry.data));
        break;
      case "report":
        this.indexes.indexFraudReport(hydrateReport(entry.data));
        this.blacklistAdvisoriesCache = null;
        break;
      case "audit": {
        const event = hydrateAudit(entry.data);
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

  /** Hydrates the store from disk snapshot and replays any trailing NDJSON WAL entries. */
  loadFromDisk(): boolean {
    return this.persistence.loadFromDisk(
      () => this.resetAll(),
      (snapshot) => this.hydrateSnapshot(snapshot),
      (entry) => this.replayWalEntry(entry),
    );
  }

  /**
   * Hydrates persisted disk state and, strictly outside production, seeds local demo
   * accounts and Acme Corp issuer keys without overwriting existing records.
   */
  async seedDemoData(settings: AppSettings): Promise<void> {
    if (this.seeded) return;
    this.seeded = true;

    this.loadFromDisk();
    await seedDemoAccountsAndCompany(this, settings);
  }
}

export const store = new AppStore();
