import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { getSettings } from "../config.js";
import { lshBands, simhash64 } from "../domain.js";
import { AppStore } from "../store.js";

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
});
