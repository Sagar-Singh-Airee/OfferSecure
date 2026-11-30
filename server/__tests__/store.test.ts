import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { getSettings } from "../config.js";
import { sha256Hex } from "../crypto.js";
import { lshBands, simhash64 } from "../domain.js";
import { AppStore, type FraudReport } from "../store.js";

describe("AppStore indexing, audit chain, and atomic persistence", () => {
  it("indexes users, LSH candidates, and consents in O(1) and verifies audit chain tampering", async () => {
    const settings = getSettings();
    const store = new AppStore(":memory:");
    await store.seedDemoData(settings);

    const alice = store.findUserByEmail("ALICE@EXAMPLE.TEST");
    expect(alice?.role).toBe("CANDIDATE");

    const text = "Acme Corp official job offer letter for Software Engineer at INR 2000000.";
    const sim = simhash64(text);
    const bands = lshBands(sim);
    store.addOffer({
      id: "offer-1",
      owner_id: alice!.id,
      company_id: null,
      public_id: "pub-123",
      filename: ".pdf",
      encrypted_blob: Buffer.from("pdf"),
      fingerprint: "fp-1",
      simhash: sim,
      simhash_bands: bands,
      state: "VERIFIED",
      trust_level: "GREEN",
      risk_score: 0,
      parsed_json: "{}",
      assessment_json: "{}",
      issuer_signature: null,
      issued_at: null,
      revoked_at: null,
      created_at: new Date(),
    });

    expect(store.findOfferByPublicId("pub-123")?.id).toBe("offer-1");
    expect(store.findCrossAccountLshCandidates("other-user", bands)).toHaveLength(1);
    expect(store.findCrossAccountLshCandidates(alice!.id, bands)).toHaveLength(0);

    store.appendAudit(alice!.id, "offer.uploaded", { offer_id: "offer-1" });
    store.appendAudit(alice!.id, "offer.verified", { offer_id: "offer-1" });
    expect(store.verifyAuditChain()).toEqual({ valid: true, first_broken_id: null, checked: 2 });

    // Tamper with audit event sequence ID (simulated row deletion)
    store.auditEvents[1].id = 3;
    expect(store.verifyAuditChain()).toEqual({ valid: false, first_broken_id: 3, checked: 2 });
    store.auditEvents[1].id = 2;

    // Tamper with first audit event payload
    store.auditEvents[0].payload_json = '{"tampered":true}';
    expect(store.verifyAuditChain().valid).toBe(false);
    expect(store.verifyAuditChain().first_broken_id).toBe(1);
  });

  it("evicts stale secondary-index keys when entities are mutated in place and re-saved", () => {
    const store = new AppStore(":memory:");

    const user = {
      id: "user-1",
      email: "old@example.test",
      firebase_uid: "fb-old",
      password_hash: "hash",
      role: "CANDIDATE" as const,
      company_id: null,
      failed_logins: 0,
      locked_until: null,
      created_at: new Date(),
    };
    store.addUser(user);
    expect(store.findUserByEmail("old@example.test")?.id).toBe("user-1");
    expect(store.findUserByFirebaseUid("fb-old")?.id).toBe("user-1");

    user.email = "new@example.test";
    store.linkFirebaseUid(user, "fb-new");
    expect(store.findUserByEmail("old@example.test")).toBeUndefined();
    expect(store.findUserByFirebaseUid("fb-old")).toBeUndefined();
    expect(store.findUserByEmail("new@example.test")?.id).toBe("user-1");
    expect(store.findUserByFirebaseUid("fb-new")?.id).toBe("user-1");

    const company = {
      id: "co-1",
      name: "Old Name",
      domain: "old-domain.test",
      public_key: Buffer.from("pub"),
      encrypted_private_key: Buffer.from("priv"),
      key_revoked: false,
      domain_verified: true,
      dns_verification_token: null,
      created_at: new Date(),
    };
    store.addCompany(company);
    expect(store.listVerifiedCompanies().map((c) => c.domain)).toEqual(["old-domain.test"]);

    // Mutate in place and re-save: old domain/name must be evicted and verified cache invalidated
    company.name = "New Name";
    company.domain = "new-domain.test";
    store.saveCompany(company);
    expect(store.findCompanyByDomain("old-domain.test")).toBeUndefined();
    expect(store.findCompanyByDomainOrName("missing.test", "Old Name")).toBeUndefined();
    expect(store.findCompanyByDomainOrName("missing.test", "New Name")?.id).toBe("co-1");
    expect(store.listVerifiedCompanies().map((c) => c.domain)).toEqual(["new-domain.test"]);

    // Shallow-copy protection prevents caller mutations on cached arrays
    const snapshotList = store.listVerifiedCompanies();
    snapshotList.pop();
    expect(store.listVerifiedCompanies()).toHaveLength(1);

    const oldBands = ["b0:1111", "b1:2222"];
    const newBands = ["b0:3333", "b1:4444"];
    const offer = {
      id: "offer-mut",
      owner_id: "user-1",
      company_id: "co-1",
      public_id: "pub-old",
      filename: "letter.pdf",
      encrypted_blob: Buffer.from("pdf"),
      fingerprint: "fp-mut",
      simhash: 1n,
      simhash_bands: oldBands,
      state: "VERIFIED" as const,
      trust_level: "GREEN" as const,
      risk_score: 0,
      parsed_json: "{}",
      assessment_json: "{}",
      issuer_signature: null,
      issued_at: null,
      revoked_at: null,
      created_at: new Date(),
    };
    store.addOffer(offer);
    expect(store.findOfferByPublicId("pub-old")?.id).toBe("offer-mut");
    expect(store.listOffersForCompany("co-1")).toHaveLength(1);

    offer.company_id = "co-2";
    offer.public_id = "pub-new";
    offer.simhash_bands = newBands;
    store.saveOffer(offer);
    expect(store.findOfferByPublicId("pub-old")).toBeUndefined();
    expect(store.findOfferByPublicId("pub-new")?.id).toBe("offer-mut");
    expect(store.listOffersForCompany("co-1")).toHaveLength(0);
    expect(store.listOffersForCompany("co-2")).toHaveLength(1);
    expect(store.findCrossAccountLshCandidates("other", oldBands)).toHaveLength(0);
    expect(store.findCrossAccountLshCandidates("other", newBands)).toHaveLength(1);

    const consent = {
      id: "consent-1",
      owner_id: "user-1",
      offer_id: "offer-mut",
      recipient: "hr@lender.test",
      fields_json: "{}",
      encrypted_values: Buffer.from("enc"),
      token_hash: "tok-old",
      state: "ACTIVE" as const,
      expires_at: new Date(Date.now() + 60_000),
      view_count: 0,
      view_cap: 5,
      created_at: new Date(),
      revoked_at: null,
    };
    store.addConsent(consent);
    consent.token_hash = "tok-new";
    store.saveConsent(consent);
    expect(store.findConsentByTokenHash("tok-old")).toBeUndefined();
    expect(store.findConsentByTokenHash("tok-new")?.id).toBe("consent-1");

    const oldDomainHash = sha256Hex("scam-old.test");
    const newDomainHash = sha256Hex("scam-new.test");
    const report: FraudReport = {
      id: "rep-1",
      reporter_id: "user-1",
      offer_id: null,
      category: "payment scam",
      description: "Advance deposit demand.",
      encrypted_description: null,
      encrypted_evidence: null,
      evidence_hash: "ev-1",
      status: "BLACKLISTED",
      identifier_hash: "id-hash-1",
      identifier_domain_hash: oldDomainHash,
      evidence_verified: true,
      notice_sent_at: new Date(),
      moderator_id: "mod-1",
      moderator_rationale: "Confirmed deposit demand.",
      created_at: new Date(),
    };
    store.addFraudReport(report);
    expect(store.hasBlacklistedDomain("scam-old.test")).toBe(true);
    expect(store.listBlacklistAdvisories()).toHaveLength(1);

    report.identifier_hash = "id-hash-2";
    report.identifier_domain_hash = newDomainHash;
    report.status = "REMOVED";
    store.saveReport(report);
    expect(store.findReportsByIdentifierHash("id-hash-1")).toHaveLength(0);
    expect(store.findReportsByDomainHash(oldDomainHash)).toHaveLength(0);
    expect(store.hasBlacklistedDomain("scam-old.test")).toBe(false);
    expect(store.hasBlacklistedDomain("scam-new.test")).toBe(false);
    expect(store.listBlacklistAdvisories()).toHaveLength(0);
  });

  it("persists and reloads full store snapshot atomically on disk", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "offersecure-store-"));
    const dbFile = path.join(tmpDir, "store.json");
    try {
      const settings = getSettings();
      const s1 = new AppStore(dbFile);
      await s1.seedDemoData(settings);
      s1.appendAudit(null, "boot.check", { env: "test" });
      await s1.flushAsync();

      const s2 = new AppStore(dbFile);
      expect(s2.loadFromDisk()).toBe(true);
      expect(s2.findUserByEmail("alice@example.test")?.role).toBe("CANDIDATE");
      expect(s2.findCompanyByDomain("acme.com")?.name).toBe("Acme Corp");
      expect(s2.verifyAuditChain()).toEqual({ valid: true, first_broken_id: null, checked: 1 });
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("prevents stale pre-compaction async WAL writes after compactSnapshotSync truncates the log", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "offersecure-wal-race-"));
    const dbFile = path.join(tmpDir, "store.json");
    try {
      const settings = getSettings();
      const s1 = new AppStore(dbFile);
      await s1.seedDemoData(settings);
      s1.appendAudit(null, "pre.compact.event", { step: "1" });
      // Immediately compact synchronously while the async WAL drain is still queued
      s1.compactSnapshotSync();
      await s1.flushAsync();

      expect(fs.readFileSync(s1.walFilePath, "utf8")).toBe("");
      const s2 = new AppStore(dbFile);
      expect(s2.loadFromDisk()).toBe(true);
      expect(s2.auditEvents).toHaveLength(1);
      expect(s2.auditEvents[0].event_type).toBe("pre.compact.event");
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("retries transient WAL I/O failures safely without losing entries or ordering", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "offersecure-wal-transient-"));
    const dbFile = path.join(tmpDir, "store.json");
    const realOpen = fs.promises.open.bind(fs.promises);
    let remainingFailures = 2;

    const openSpy = vi.spyOn(fs.promises, "open").mockImplementation(async (targetPath, flags, mode) => {
      if (String(targetPath).endsWith(".wal.ndjson") && remainingFailures > 0) {
        remainingFailures -= 1;
        const transientErr = Object.assign(new Error("Resource temporarily unavailable"), {
          code: remainingFailures === 1 ? "EAGAIN" : "EBUSY",
        });
        throw transientErr;
      }
      return realOpen(targetPath, flags, mode);
    });

    try {
      const store = new AppStore(dbFile, { maxTransientRetries: 3, retryDelayMs: 1 });
      store.appendAudit(null, "transient.event.one", { step: "1" });
      store.appendAudit(null, "transient.event.two", { step: "2" });

      const result = await store.flushAsync();
      expect(result).toEqual({ persisted: true, pendingCount: 0, error: null });
      expect(store.pendingWalCount).toBe(0);
      expect(remainingFailures).toBe(0);

      const reloaded = new AppStore(dbFile);
      expect(reloaded.loadFromDisk()).toBe(true);
      expect(reloaded.auditEvents.map((e) => e.event_type)).toEqual([
        "transient.event.one",
        "transient.event.two",
      ]);
      expect(reloaded.verifyAuditChain().valid).toBe(true);
    } finally {
      openSpy.mockRestore();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("preserves pending batches on permanent WAL write errors, propagates failures, and recovers when disk becomes writable", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "offersecure-wal-perm-"));
    const dbFile = path.join(tmpDir, "store.json");
    const realOpen = fs.promises.open.bind(fs.promises);
    let failWrites = true;

    const openSpy = vi.spyOn(fs.promises, "open").mockImplementation(async (targetPath, flags, mode) => {
      if (String(targetPath).endsWith(".wal.ndjson") && failWrites) {
        throw Object.assign(new Error("Permission denied opening WAL"), { code: "EACCES" });
      }
      return realOpen(targetPath, flags, mode);
    });

    try {
      const store = new AppStore(dbFile, { maxTransientRetries: 2, retryDelayMs: 1 });
      store.appendAudit(null, "perm.fail.one", { step: "1" });
      store.appendAudit(null, "perm.fail.two", { step: "2" });

      // Propagates permanent failure by default while preserving failed entries
      await expect(store.flushAsync()).rejects.toThrow("Permission denied opening WAL");
      expect(store.pendingWalCount).toBe(2);

      // Non-throwing mode explicitly reports persisted=false and remaining pendingCount
      const status = await store.flushAsync({ throwOnError: false });
      expect(status.persisted).toBe(false);
      expect(status.pendingCount).toBe(2);
      expect(status.error?.message).toContain("Permission denied opening WAL");

      // Additional mutation appends cleanly behind preserved entries
      store.appendAudit(null, "perm.fail.three", { step: "3" });
      expect(store.pendingWalCount).toBe(3);

      // Simulate disk recovery: subsequent flush persists all 3 preserved records in order
      failWrites = false;
      const recovered = await store.flushAsync();
      expect(recovered).toEqual({ persisted: true, pendingCount: 0, error: null });
      expect(store.pendingWalCount).toBe(0);

      const reloaded = new AppStore(dbFile);
      expect(reloaded.loadFromDisk()).toBe(true);
      expect(reloaded.auditEvents.map((e) => e.event_type)).toEqual([
        "perm.fail.one",
        "perm.fail.two",
        "perm.fail.three",
      ]);
      expect(reloaded.verifyAuditChain().valid).toBe(true);
    } finally {
      openSpy.mockRestore();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
