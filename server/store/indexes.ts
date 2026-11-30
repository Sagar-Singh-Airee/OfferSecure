import { sha256Hex } from "../crypto.js";
import type {
  Company,
  Consent,
  FraudReport,
  Offer,
  RefreshSession,
  User,
} from "../models.js";

interface UserIndexKeys {
  email: string;
  firebaseUid: string | null;
}

interface SessionIndexKeys {
  userId: string;
  tokenHash: string;
}

interface CompanyIndexKeys {
  domain: string;
  name: string;
}

interface OfferIndexKeys {
  ownerId: string;
  companyId: string | null;
  publicId: string | null;
  bands: string[];
}

interface ConsentIndexKeys {
  ownerId: string;
  tokenHash: string;
}

interface ReportIndexKeys {
  reporterId: string;
  identifierHash: string;
  domainHash: string | null;
}

/**
 * Maintains primary tables and O(1) secondary lookup indexes with per-entity previous-key
 * tracking so in-place mutations or replacements never leave dangling secondary-index entries.
 */
export class StoreIndexes {
  readonly users = new Map<string, User>();
  readonly refreshSessions = new Map<string, RefreshSession>();
  readonly companies = new Map<string, Company>();
  readonly offers = new Map<string, Offer>();
  readonly consents = new Map<string, Consent>();
  readonly fraudReports = new Map<string, FraudReport>();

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

  // Reverse key trackers ensure stale secondary entries are evicted even after in-place mutations.
  private indexedUserKeys = new Map<string, UserIndexKeys>();
  private indexedSessionKeys = new Map<string, SessionIndexKeys>();
  private indexedCompanyKeys = new Map<string, CompanyIndexKeys>();
  private indexedOfferKeys = new Map<string, OfferIndexKeys>();
  private indexedConsentKeys = new Map<string, ConsentIndexKeys>();
  private indexedReportKeys = new Map<string, ReportIndexKeys>();

  private addToBucket(index: Map<string, Set<string>>, key: string, id: string): void {
    let bucket = index.get(key);
    if (!bucket) {
      bucket = new Set<string>();
      index.set(key, bucket);
    }
    bucket.add(id);
  }

  private removeFromBucket(index: Map<string, Set<string>>, key: string, id: string): void {
    const bucket = index.get(key);
    if (!bucket) return;
    bucket.delete(id);
    if (bucket.size === 0) {
      index.delete(key);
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

  indexUser(user: User): void {
    const prev = this.indexedUserKeys.get(user.id);
    if (prev) {
      if (this.usersByEmail.get(prev.email)?.id === user.id) {
        this.usersByEmail.delete(prev.email);
      }
      if (prev.firebaseUid && this.usersByFirebaseUid.get(prev.firebaseUid)?.id === user.id) {
        this.usersByFirebaseUid.delete(prev.firebaseUid);
      }
    }
    const emailKey = user.email.trim().toLowerCase();
    const firebaseUid = user.firebase_uid || null;
    this.users.set(user.id, user);
    this.usersByEmail.set(emailKey, user);
    if (firebaseUid) {
      this.usersByFirebaseUid.set(firebaseUid, user);
    }
    this.indexedUserKeys.set(user.id, { email: emailKey, firebaseUid });
  }

  indexSession(session: RefreshSession): void {
    const prev = this.indexedSessionKeys.get(session.id);
    if (prev) {
      if (this.refreshByHash.get(prev.tokenHash)?.id === session.id) {
        this.refreshByHash.delete(prev.tokenHash);
      }
      this.removeFromBucket(this.refreshByUserId, prev.userId, session.id);
    }
    this.refreshSessions.set(session.id, session);
    this.refreshByHash.set(session.token_hash, session);
    this.addToBucket(this.refreshByUserId, session.user_id, session.id);
    this.indexedSessionKeys.set(session.id, { userId: session.user_id, tokenHash: session.token_hash });
  }

  indexCompany(company: Company): void {
    const prev = this.indexedCompanyKeys.get(company.id);
    if (prev) {
      if (this.companiesByDomain.get(prev.domain)?.id === company.id) {
        this.companiesByDomain.delete(prev.domain);
      }
      if (this.companiesByName.get(prev.name)?.id === company.id) {
        this.companiesByName.delete(prev.name);
      }
    }
    const domainKey = company.domain.trim().toLowerCase();
    const nameKey = company.name.trim();
    this.companies.set(company.id, company);
    this.companiesByDomain.set(domainKey, company);
    this.companiesByName.set(nameKey, company);
    this.indexedCompanyKeys.set(company.id, { domain: domainKey, name: nameKey });
  }

  indexOffer(offer: Offer): void {
    const prev = this.indexedOfferKeys.get(offer.id);
    if (prev) {
      this.removeFromBucket(this.offersByOwner, prev.ownerId, offer.id);
      if (prev.companyId) {
        this.removeFromBucket(this.offersByCompany, prev.companyId, offer.id);
      }
      if (prev.publicId && this.offersByPublicId.get(prev.publicId)?.id === offer.id) {
        this.offersByPublicId.delete(prev.publicId);
      }
      for (const band of prev.bands) {
        this.removeFromBucket(this.offersByLshBand, band, offer.id);
      }
    }
    const bands = [...offer.simhash_bands];
    this.offers.set(offer.id, offer);
    this.addToBucket(this.offersByOwner, offer.owner_id, offer.id);
    if (offer.company_id) {
      this.addToBucket(this.offersByCompany, offer.company_id, offer.id);
    }
    if (offer.public_id) {
      this.offersByPublicId.set(offer.public_id, offer);
    }
    for (const band of bands) {
      this.addToBucket(this.offersByLshBand, band, offer.id);
    }
    this.indexedOfferKeys.set(offer.id, {
      ownerId: offer.owner_id,
      companyId: offer.company_id,
      publicId: offer.public_id,
      bands,
    });
  }

  indexConsent(consent: Consent): void {
    const prev = this.indexedConsentKeys.get(consent.id);
    if (prev) {
      this.removeFromBucket(this.consentsByOwner, prev.ownerId, consent.id);
      if (this.consentsByTokenHash.get(prev.tokenHash)?.id === consent.id) {
        this.consentsByTokenHash.delete(prev.tokenHash);
      }
    }
    this.consents.set(consent.id, consent);
    this.addToBucket(this.consentsByOwner, consent.owner_id, consent.id);
    this.consentsByTokenHash.set(consent.token_hash, consent);
    this.indexedConsentKeys.set(consent.id, {
      ownerId: consent.owner_id,
      tokenHash: consent.token_hash,
    });
  }

  indexFraudReport(report: FraudReport): void {
    const prev = this.indexedReportKeys.get(report.id);
    if (prev) {
      this.removeFromBucket(this.reportsByReporter, prev.reporterId, report.id);
      this.removeFromBucket(this.reportsByIdentifierHash, prev.identifierHash, report.id);
      if (prev.domainHash) {
        this.removeFromBucket(this.reportsByDomainHash, prev.domainHash, report.id);
      }
    }
    const domainHash = report.identifier_domain_hash ?? null;
    this.fraudReports.set(report.id, report);
    this.addToBucket(this.reportsByReporter, report.reporter_id, report.id);
    this.addToBucket(this.reportsByIdentifierHash, report.identifier_hash, report.id);
    if (domainHash) {
      this.addToBucket(this.reportsByDomainHash, domainHash, report.id);
    }
    this.indexedReportKeys.set(report.id, {
      reporterId: report.reporter_id,
      identifierHash: report.identifier_hash,
      domainHash,
    });
  }

  clear(): void {
    this.users.clear();
    this.refreshSessions.clear();
    this.companies.clear();
    this.offers.clear();
    this.consents.clear();
    this.fraudReports.clear();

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

    this.indexedUserKeys.clear();
    this.indexedSessionKeys.clear();
    this.indexedCompanyKeys.clear();
    this.indexedOfferKeys.clear();
    this.indexedConsentKeys.clear();
    this.indexedReportKeys.clear();
  }

  listRefreshSessionsForUser(userId: string): RefreshSession[] {
    return this.collectSortedByDate(this.refreshByUserId, userId, this.refreshSessions);
  }

  listOffersForOwner(ownerId: string): Offer[] {
    return this.collectSortedByDate(this.offersByOwner, ownerId, this.offers);
  }

  listOffersForCompany(companyId: string): Offer[] {
    return this.collectSortedByDate(this.offersByCompany, companyId, this.offers);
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

  listConsentsForOwner(ownerId: string): Consent[] {
    return this.collectSortedByDate(this.consentsByOwner, ownerId, this.consents);
  }

  listReportsForReporter(reporterId: string): FraudReport[] {
    return this.collectSortedByDate(this.reportsByReporter, reporterId, this.fraudReports);
  }

  findReportsByIdentifierHash(identifierHash: string): FraudReport[] {
    return this.collectByIds(this.reportsByIdentifierHash, identifierHash, this.fraudReports);
  }

  findReportsByDomainHash(domainHash: string): FraudReport[] {
    return this.collectByIds(this.reportsByDomainHash, domainHash, this.fraudReports);
  }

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
}
