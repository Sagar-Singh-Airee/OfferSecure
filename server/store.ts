import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { AppSettings } from "./config.js";
import { encryptEnvelope, generateEd25519KeyPair, hashPassword, randomToken, sha256Hex } from "./crypto.js";
import type { BlacklistState, Role } from "./domain.js";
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

export type {
  ArchivedPublicKey,
  AuditEvent,
  Company,
  Consent,
  FraudReport,
  Offer,
  RefreshSession,
  User,
} from "./models.js";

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
  private walGeneration = 0;
  private verifiedCompaniesCache: ReturnType<AppStore["computeVerifiedCompanies"]> | null = null;
  private blacklistAdvisoriesCache: ReturnType<AppStore["computeBlacklistAdvisories"]> | null = null;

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

  private collectByIds<T>(index: Map<string, Set<string>>, key: string, table: Map<string, T>): T[] {
    const ids = index.get(key);
    if (!ids) return [];
    const results: T[] = [];
    for (const id of ids) {
      const row = table.get(id);
      if (row) results.push(row);
    }
    return results;
  }

  private collectSortedByDate<T extends { created_at: Date }>(
    index: Map<string, Set<string>>,
    key: string,
    table: Map<string, T>,
  ): T[] {
    return this.collectByIds(index, key, table).sort(
      (a, b) => b.created_at.getTime() - a.created_at.getTime(),
    );
  }

  /** Registers a newly created user and logs a WAL record. */
  addUser(user: User): void {
    this.indexUser(user);
    this.appendWal({ op: "user", data: serializeUser(user) });
  }

  /** Persists mutations to an existing user and updates secondary indexes. */
  saveUser(user: User): void {
    this.indexUser(user);
    this.appendWal({ op: "user", data: serializeUser(user) });
  }

  /** Associates a Firebase authentication UID with an existing user account. */
  linkFirebaseUid(user: User, uid: string): void {
    user.firebase_uid = uid;
    this.usersByFirebaseUid.set(uid, user);
    this.appendWal({ op: "user", data: serializeUser(user) });
  }

  /** Stores a newly minted refresh session and appends a WAL entry. */
  addRefreshSession(session: RefreshSession): void {
    this.indexSession(session);
    this.appendWal({ op: "session", data: serializeSession(session) });
  }

  /** Updates an existing refresh session (for example marking it revoked). */
  saveSession(session: RefreshSession): void {
    this.indexSession(session);
    this.appendWal({ op: "session", data: serializeSession(session) });
  }

  /** Lists all refresh sessions for a user in reverse chronological order. */
  listRefreshSessionsForUser(userId: string): RefreshSession[] {
    return this.collectSortedByDate(this.refreshByUserId, userId, this.refreshSessions);
  }

  /** Registers a company and invalidates the public directory cache. */
  addCompany(company: Company): void {
    this.indexCompany(company);
    this.verifiedCompaniesCache = null;
    this.appendWal({ op: "company", data: serializeCompany(company) });
  }

  /** Saves mutations to a company and invalidates the public directory cache. */
  saveCompany(company: Company): void {
    this.indexCompany(company);
    this.verifiedCompaniesCache = null;
    this.appendWal({ op: "company", data: serializeCompany(company) });
  }

  /** Persists a newly uploaded or issued offer and indexes its LSH bands. */
  addOffer(offer: Offer): void {
    this.indexOffer(offer);
    this.appendWal({ op: "offer", data: serializeOffer(offer) });
  }

  /** Saves updates to an offer record and refreshes indexes. */
  saveOffer(offer: Offer): void {
    this.indexOffer(offer);
    this.appendWal({ op: "offer", data: serializeOffer(offer) });
  }

  /** Returns all offers owned by a user ordered newest-first. */
  listOffersForOwner(ownerId: string): Offer[] {
    return this.collectSortedByDate(this.offersByOwner, ownerId, this.offers);
  }

  /** Returns all signed offers issued by a given company ordered newest-first. */
  listOffersForCompany(companyId: string): Offer[] {
    return this.collectSortedByDate(this.offersByCompany, companyId, this.offers);
  }

  /** Retrieves cross-account offers sharing at least one 16-bit SimHash LSH band. */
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

  /** Stores a newly created Pay Passport consent link. */
  addConsent(consent: Consent): void {
    this.indexConsent(consent);
    this.appendWal({ op: "consent", data: serializeConsent(consent) });
  }

  /** Persists mutations to a Pay Passport consent link (views or revocation). */
  saveConsent(consent: Consent): void {
    this.indexConsent(consent);
    this.appendWal({ op: "consent", data: serializeConsent(consent) });
  }

  /** Returns all Pay Passport consent links owned by a user ordered newest-first. */
  listConsentsForOwner(ownerId: string): Consent[] {
    return this.collectSortedByDate(this.consentsByOwner, ownerId, this.consents);
  }

  /** Stores a new fraud report and invalidates cached blacklist advisories. */
  addFraudReport(report: FraudReport): void {
    this.indexFraudReport(report);
    this.blacklistAdvisoriesCache = null;
    this.appendWal({ op: "report", data: serializeReport(report) });
  }

  /** Saves moderation transitions on a fraud report and invalidates cached advisories. */
  saveReport(report: FraudReport): void {
    this.indexFraudReport(report);
    this.blacklistAdvisoriesCache = null;
    this.appendWal({ op: "report", data: serializeReport(report) });
  }

  /** Lists fraud reports filed by a given reporter ordered newest-first. */
  listReportsForReporter(reporterId: string): FraudReport[] {
    return this.collectSortedByDate(this.reportsByReporter, reporterId, this.fraudReports);
  }

  /** Returns all fraud reports matching a hashed sender identifier in O(1) bucket time. */
  findReportsByIdentifierHash(identifierHash: string): FraudReport[] {
    return this.collectByIds(this.reportsByIdentifierHash, identifierHash, this.fraudReports);
  }

  /** Returns all fraud reports whose sender domain hash matches in O(1) bucket time. */
  findReportsByDomainHash(domainHash: string): FraudReport[] {
    return this.collectByIds(this.reportsByDomainHash, domainHash, this.fraudReports);
  }

  /**
   * Checks whether a sender email domain matches an active BLACKLISTED or UPHELD fraud record.
   */
  hasBlacklistedDomain(domain: string): boolean {
    const norm = domain.trim().toLowerCase();
    if (!norm) return false;
    const domainHash = sha256Hex(norm);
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

  private computeVerifiedCompanies(): Array<{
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
   * Lists domain-verified companies with active (non-revoked) Ed25519 signing keys (cached O(1) read).
   */
  listVerifiedCompanies(): Array<{
    id: string;
    name: string;
    domain: string;
    key_version: number;
    created_at: string;
  }> {
    if (!this.verifiedCompaniesCache) {
      this.verifiedCompaniesCache = this.computeVerifiedCompanies();
    }
    return this.verifiedCompaniesCache;
  }

  private computeBlacklistAdvisories(): Array<{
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

  /**
   * Summarizes confirmed blacklisted/upheld fraud records without exposing raw identifiers or PII (cached O(1) read).
   */
  listBlacklistAdvisories(): Array<{
    reference_id: string;
    category: string;
    status: BlacklistState;
    corroborated_reports: number;
    decision_date: string;
  }> {
    if (!this.blacklistAdvisoriesCache) {
      this.blacklistAdvisoriesCache = this.computeBlacklistAdvisories();
    }
    return this.blacklistAdvisoriesCache;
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
    return sha256Hex(previous + canonical);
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
    this.appendWal({ op: "audit", data: serializeAudit(entry) });
    return entry;
  }

  /**
   * Walks the full audit chain from genesis and flags the first missing ID or mismatched hash link.
   */
  verifyAuditChain(): { valid: boolean; first_broken_id: number | null; checked: number } {
    let previous = "0".repeat(64);
    let expectedId = 1;
    for (const event of this.auditEvents) {
      if (
        event.id !== expectedId ||
        event.prev_hash !== previous ||
        event.row_hash !== this.auditHash(previous, event.payload_json)
      ) {
        return { valid: false, first_broken_id: event.id, checked: expectedId };
      }
      previous = event.row_hash;
      expectedId += 1;
    }
    return { valid: true, first_broken_id: null, checked: this.auditEvents.length };
  }

  private appendWal(entry: WalEntry): void {
    if (!this.dataFilePath || this.dataFilePath === ":memory:") return;
    this.pendingWalLines.push(`${JSON.stringify(entry)}\n`);
    this.walCount += 1;
    if (this.pendingWalLines.length === 1) {
      const scheduledGen = this.walGeneration;
      this.walChain = this.walChain
        .then(() => this.drainPendingWalAsync(scheduledGen))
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

  private async drainPendingWalAsync(expectedGeneration = this.walGeneration): Promise<void> {
    if (!this.dataFilePath || this.dataFilePath === ":memory:") {
      this.pendingWalLines = [];
      return;
    }
    while (this.pendingWalLines.length > 0) {
      // Abort stale pre-compaction drain tasks if compactSnapshotSync already persisted full state.
      if (expectedGeneration !== this.walGeneration) {
        return;
      }
      const batch = this.pendingWalLines.splice(0).join("");
      if (!this.walDirReady) {
        await fs.promises.mkdir(path.dirname(this.dataFilePath), { recursive: true, mode: 0o700 });
        if (expectedGeneration !== this.walGeneration) {
          return;
        }
        this.walDirReady = true;
      }
      const handle = await fs.promises.open(this.walFilePath, "a", 0o600);
      try {
        if (expectedGeneration !== this.walGeneration) {
          return;
        }
        await handle.write(batch, null, "utf8");
      } finally {
        await handle.close();
      }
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
   * Advances walGeneration before clearing queued lines so in-flight async WAL drains
   * cannot re-append pre-compaction entries after truncation.
   */
  compactSnapshotSync(): void {
    if (!this.dataFilePath || this.dataFilePath === ":memory:") return;
    this.walGeneration += 1;
    this.pendingWalLines = [];
    const dir = path.dirname(this.dataFilePath);
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    this.walDirReady = true;
    const snapshot: SerializedSnapshot = {
      version: 2,
      users: Array.from(this.users.values()).map((u) => serializeUser(u)),
      refreshSessions: Array.from(this.refreshSessions.values()).map((s) => serializeSession(s)),
      companies: Array.from(this.companies.values()).map((c) => serializeCompany(c)),
      offers: Array.from(this.offers.values()).map((o) => serializeOffer(o)),
      consents: Array.from(this.consents.values()).map((c) => serializeConsent(c)),
      fraudReports: Array.from(this.fraudReports.values()).map((r) => serializeReport(r)),
      auditEvents: this.auditEvents.map((a) => serializeAudit(a)),
    };
    const tmpPath = `${this.dataFilePath}.${process.pid}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(snapshot), { encoding: "utf8", mode: 0o600 });
    fs.renameSync(tmpPath, this.dataFilePath);
    // Unlink before recreating so any already-in-flight libuv write targets the detached inode
    // rather than appending stale pre-compaction entries into the fresh WAL file.
    if (fs.existsSync(this.walFilePath)) {
      fs.rmSync(this.walFilePath, { force: true });
    }
    fs.writeFileSync(this.walFilePath, "", { encoding: "utf8", mode: 0o600 });
    this.walCount = 0;
  }

  private clearAllIndexes(): void {
    this.users.clear();
    this.refreshSessions.clear();
    this.companies.clear();
    this.offers.clear();
    this.consents.clear();
    this.fraudReports.clear();
    this.auditEvents = [];
    this.verifiedCompaniesCache = null;
    this.blacklistAdvisoriesCache = null;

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
  }

  private hydrateSnapshot(): void {
    const raw = fs.readFileSync(this.dataFilePath, "utf8").trim();
    if (!raw) return;
    const parsed = JSON.parse(raw) as Partial<SerializedSnapshot>;
    if (Array.isArray(parsed.users)) for (const u of parsed.users) this.indexUser(hydrateUser(u));
    if (Array.isArray(parsed.refreshSessions)) for (const s of parsed.refreshSessions) this.indexSession(hydrateSession(s));
    if (Array.isArray(parsed.companies)) for (const c of parsed.companies) this.indexCompany(hydrateCompany(c));
    if (Array.isArray(parsed.offers)) for (const o of parsed.offers) this.indexOffer(hydrateOffer(o));
    if (Array.isArray(parsed.consents)) for (const c of parsed.consents) this.indexConsent(hydrateConsent(c));
    if (Array.isArray(parsed.fraudReports)) for (const r of parsed.fraudReports) this.indexFraudReport(hydrateReport(r));
    if (Array.isArray(parsed.auditEvents)) this.auditEvents = parsed.auditEvents.map((a) => hydrateAudit(a));
  }

  private replayWalEntry(entry: WalEntry): void {
    switch (entry.op) {
      case "user":
        this.indexUser(hydrateUser(entry.data));
        break;
      case "session":
        this.indexSession(hydrateSession(entry.data));
        break;
      case "company":
        this.indexCompany(hydrateCompany(entry.data));
        break;
      case "offer":
        this.indexOffer(hydrateOffer(entry.data));
        break;
      case "consent":
        this.indexConsent(hydrateConsent(entry.data));
        break;
      case "report":
        this.indexFraudReport(hydrateReport(entry.data));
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

  private replayWalFile(): void {
    const walRaw = fs.readFileSync(this.walFilePath, "utf8");
    let replayed = 0;
    for (const line of walRaw.split("\n")) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      try {
        const entry = JSON.parse(trimmed) as WalEntry;
        replayed += 1;
        this.replayWalEntry(entry);
      } catch {
        console.warn("Skipping corrupted/partial WAL line during recovery.");
      }
    }
    this.walCount = replayed;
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

    this.clearAllIndexes();
    if (hasSnapshot) {
      this.hydrateSnapshot();
    }
    if (hasWal) {
      this.replayWalFile();
    }
    return true;
  }

  private ensureDemoCompany(settings: AppSettings): Company {
    const existing = this.findCompanyByDomain("acme.com");
    if (existing) return existing;

    const { publicKey, privateKey } = generateEd25519KeyPair();
    const company: Company = {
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
    return company;
  }

  private async ensureDemoUsers(companyId: string): Promise<void> {
    const demoAccounts: Array<[string, Role, string | null]> = [
      ["alice@example.test", "CANDIDATE", null],
      ["hr@acme.test", "HR_ADMIN", companyId],
      ["verifier@example.test", "VERIFIER", null],
      ["moderator@example.test", "MODERATOR", null],
      ["admin@example.test", "SYSTEM_ADMIN", null],
    ];

    const missingAccounts = demoAccounts.filter(([email]) => !this.findUserByEmail(email));
    if (missingAccounts.length === 0) return;

    const demoHash = await hashPassword("demo-password-change-me");
    for (const [email, role, linkedCompanyId] of missingAccounts) {
      this.addUser({
        id: crypto.randomUUID(),
        email,
        firebase_uid: null,
        password_hash: demoHash,
        role,
        company_id: linkedCompanyId,
        failed_logins: 0,
        locked_until: null,
        created_at: new Date(),
      });
    }
  }

  /**
   * Hydrates persisted disk state and, strictly outside production, seeds local demo
   * accounts and Acme Corp issuer keys without overwriting existing records.
   */
  async seedDemoData(settings: AppSettings): Promise<void> {
    if (this.seeded) return;
    this.seeded = true;

    this.loadFromDisk();
    if (settings.env === "production") {
      return;
    }

    const company = this.ensureDemoCompany(settings);
    await this.ensureDemoUsers(company.id);
  }
}

export const InMemoryStore = AppStore;
export const store = new AppStore();
