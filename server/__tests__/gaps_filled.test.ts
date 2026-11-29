import crypto from "node:crypto";
import fs from "node:fs";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createExpressApp } from "../app.js";
import { buildKeyRing, getSettings } from "../config.js";
import { decryptEnvelope, encrypt, encryptEnvelope } from "../crypto.js";
import { extractOfferText, parsedFields, safeParseJsonObject } from "../domain.js";
import { runOptionalOcr } from "../ocr.js";
import { AppStore } from "../store.js";

function buildCompressedPdf(contentStream: string): Buffer {
  const compressed = zlib.deflateSync(Buffer.from(contentStream, "latin1"));
  return Buffer.concat([
    Buffer.from("%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n", "latin1"),
    Buffer.from(`5 0 obj\n<< /Length ${compressed.length} /Filter /FlateDecode >>\nstream\n`, "latin1"),
    compressed,
    Buffer.from("\nendstream\nendobj\n%%EOF\n", "latin1"),
  ]);
}

function crc32(buf: Buffer): number {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    crc ^= buf[i];
    for (let j = 0; j < 8; j += 1) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, "ascii");
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

describe("Upgraded OfferSecure capabilities (PDF extraction, WAL, key rotation, blacklist cross-check, Zod)", () => {
  it("extracts compressed FlateDecode PDF streams, TJ arrays, UTF-16BE hex strings, and PNG tEXt chunks", () => {
    const stream = [
      "BT /F1 12 Tf 50 700 Td [(Employer: ) -10 (Nimbus Labs)] TJ ET",
      "BT /F1 12 Tf 50 680 Td (Base Salary: USD 145,000) Tj ET",
      "BT /F1 12 Tf 50 660 Td (Contact: talent@nimbuslabs.example) Tj ET",
      "BT /F1 12 Tf 50 640 Td <FEFF00440065007300690067006E006100740069006F006E003A002000530074006100660066> Tj ET",
    ].join("\n");
    const pdf = buildCompressedPdf(stream);
    const extracted = extractOfferText(pdf, "application/pdf");
    expect(extracted.method).toBe("pdf-flate-operators");
    expect(extracted.text).toContain("Employer: Nimbus Labs");
    expect(extracted.text).toContain("Base Salary: USD 145,000");
    expect(extracted.text).toContain("Designation: Staff");
    const parsed = parsedFields(extracted.text);
    expect(parsed.employer).toBe("Nimbus Labs");
    expect(parsed.base_minor).toBe(14_500_000);
    expect(parsed.currency).toBe("USD");
    expect(parsed.email_domain).toBe("nimbuslabs.example");

    const pngSig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const textChunk = pngChunk("tEXt", Buffer.from("Employer\0Acme Corp\nBase Salary: INR 1800000", "utf8"));
    const png = Buffer.concat([pngSig, textChunk, pngChunk("IEND", Buffer.alloc(0))]);
    const pngExtracted = extractOfferText(png, "image/png");
    expect(pngExtracted.method).toBe("png-text-chunks");
    expect(pngExtracted.text).toContain("Acme Corp");
  });

  it("recovers incremental WAL appends after uncompacted writes and compacts atomically", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "offersecure-wal-"));
    const dbFile = path.join(tmpDir, "store.json");
    try {
      const settings = getSettings();
      const s1 = new AppStore(dbFile);
      await s1.seedDemoData(settings);
      // Force initial snapshot compaction
      s1.compactSnapshotSync();
      // Append more WAL entries WITHOUT compacting snapshot and await async queue drain
      s1.appendAudit(null, "wal.delta.one", { step: "1" });
      s1.appendAudit(null, "wal.delta.two", { step: "2" });
      await s1.flushAsync();

      // Simulate cold restart replaying snapshot + trailing WAL
      const s2 = new AppStore(dbFile);
      expect(s2.loadFromDisk()).toBe(true);
      expect(s2.auditEvents).toHaveLength(2);
      expect(s2.verifyAuditChain()).toEqual({ valid: true, first_broken_id: null, checked: 2 });

      // Compact snapshot and verify WAL is truncated while records stay intact
      s2.compactSnapshotSync();
      expect(fs.readFileSync(s2.walFilePath, "utf8")).toBe("");

      // Simulate crash-truncated trailing WAL line alongside a valid append
      s2.appendAudit(null, "wal.delta.three", { step: "3" });
      await s2.flushAsync();
      fs.appendFileSync(s2.walFilePath, '{"corrupt":\n', "utf8");

      const s3 = new AppStore(dbFile);
      expect(s3.loadFromDisk()).toBe(true);
      expect(s3.auditEvents).toHaveLength(3);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  describe("API blacklist cross-check, key rotation, and Zod validation", () => {
    let baseUrl = "";
    let closeServer: () => Promise<void>;
    let appStore: AppStore;

    beforeAll(async () => {
      const settings = {
        ...getSettings(),
        dataFilePath: ":memory:",
        blacklistNoticeDays: 0,
        authRateLimitPerMinute: 100,
      };
      appStore = new AppStore(":memory:");
      await appStore.seedDemoData(settings);
      const app = createExpressApp(settings, appStore);
      const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
        const s = app.listen(0, "127.0.0.1", () => resolve(s));
      });
      const addr = server.address() as AddressInfo;
      baseUrl = `http://127.0.0.1:${addr.port}`;
      closeServer = () => new Promise((resolve) => server.close(() => resolve()));
    });

    afterAll(async () => {
      await closeServer();
    });

    async function loginAs(email: string): Promise<string> {
      const res = await fetch(`${baseUrl}/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password: "demo-password-change-me" }),
      });
      const body = (await res.json()) as { access_token: string };
      return body.access_token;
    }

    it("rejects malformed UUID params and Zod-invalid payloads with 422", async () => {
      const aliceToken = await loginAs("alice@example.test");
      const badUuid = await fetch(`${baseUrl}/offers/not-a-uuid`, {
        headers: { Authorization: `Bearer ${aliceToken}` },
      });
      expect(badUuid.status).toBe(422);

      const badShare = await fetch(`${baseUrl}/shares`, {
        method: "POST",
        headers: { Authorization: `Bearer ${aliceToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({ offer_id: "bad", recipient: "x", fields: [] }),
      });
      expect(badShare.status).toBe(422);
    });

    it("rotates company Ed25519 keys cleanly while supporting scheduled vs compromise revocation", async () => {
      const hrToken = await loginAs("hr@acme.test");
      const aliceToken = await loginAs("alice@example.test");
      const aliceMe = (await (
        await fetch(`${baseUrl}/me`, { headers: { Authorization: `Bearer ${aliceToken}` } })
      ).json()) as { id: string };

      const issue1 = (await (
        await fetch(`${baseUrl}/issuer/offers`, {
          method: "POST",
          headers: { Authorization: `Bearer ${hrToken}`, "Content-Type": "application/json" },
          body: JSON.stringify({
            candidate_user_id: aliceMe.id,
            title: "Staff Security Engineer",
            base_minor: 280_000_000,
            currency: "INR",
          }),
        })
      ).json()) as { id: string; verify_path: string };

      // Scheduled rotation keeps prior valid offers active
      const rot1 = await fetch(`${baseUrl}/issuer/company/rotate-key`, {
        method: "POST",
        headers: { Authorization: `Bearer ${hrToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({ revoke_previous: false }),
      });
      expect(rot1.status).toBe(200);
      expect((await rot1.json()) as { key_version: number }).toMatchObject({ key_version: 2 });

      const checkActive = await fetch(`${baseUrl}${issue1.verify_path}`, {
        headers: { Accept: "application/json" },
      });
      expect((await checkActive.json()) as { status: string }).toMatchObject({ status: "ACTIVE" });

      // Compromise rotation revokes prior keys
      const rot2 = await fetch(`${baseUrl}/issuer/company/rotate-key`, {
        method: "POST",
        headers: { Authorization: `Bearer ${hrToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({ revoke_previous: true }),
      });
      expect(rot2.status).toBe(200);
      const checkInvalid = await fetch(`${baseUrl}${issue1.verify_path}`, {
        headers: { Accept: "application/json" },
      });
      expect((await checkInvalid.json()) as { status: string }).toMatchObject({ status: "INVALID" });
    });

    it("flags uploaded offers from blacklisted fraud domains via compressed PDF extraction", async () => {
      const aliceToken = await loginAs("alice@example.test");
      const modToken = await loginAs("moderator@example.test");
      const verifierToken = await loginAs("verifier@example.test");

      // Report & blacklist scamdomain.example across 2 distinct accounts
      const rep = (await (
        await fetch(`${baseUrl}/reports`, {
          method: "POST",
          headers: { Authorization: `Bearer ${aliceToken}`, "Content-Type": "application/json" },
          body: JSON.stringify({
            category: "fake recruiter",
            identifier: "hr@scamdomain.example",
            description: "Sent fraudulent offer requesting registration deposit.",
            evidence: "Email headers + receipt",
          }),
        })
      ).json()) as { id: string };

      await fetch(`${baseUrl}/reports`, {
        method: "POST",
        headers: { Authorization: `Bearer ${verifierToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          category: "fake recruiter",
          identifier: "hr@scamdomain.example",
          description: "Corroborating scam offer received from same domain.",
          evidence: "Domain SPF failure log",
        }),
      });

      for (const step of [
        { target: "UNDER_REVIEW", rationale: "Investigating corroborated domain report.", evidence_verified: false },
        { target: "NOTICE_SENT", rationale: "Verified evidence and issued notice.", evidence_verified: true },
        { target: "CONFIRMED", rationale: "Confirmed malicious recruitment activity.", evidence_verified: true },
        { target: "BLACKLISTED", rationale: "Corroborated across two reporters.", evidence_verified: true },
      ]) {
        const res = await fetch(`${baseUrl}/moderation/reports/${rep.id}/transition`, {
          method: "POST",
          headers: { Authorization: `Bearer ${modToken}`, "Content-Type": "application/json" },
          body: JSON.stringify(step),
        });
        expect(res.status).toBe(200);
      }

      // Now upload a FlateDecode compressed PDF mentioning hr@scamdomain.example
      const pdf = buildCompressedPdf(
        "BT /F1 12 Tf 50 700 Td (Employer: ScamDomain Corp) Tj 50 680 Td (Base Salary: INR 1500000) Tj 50 660 Td (Contact: hr@scamdomain.example) Tj ET",
      );
      const form = new FormData();
      form.append("file", new Blob([pdf], { type: "application/pdf" }), "compressed-offer.pdf");
      const up = (await (
        await fetch(`${baseUrl}/offers`, {
          method: "POST",
          headers: { Authorization: `Bearer ${aliceToken}` },
          body: form,
        })
      ).json()) as { id: string };

      const verifyRes = (await (
        await fetch(`${baseUrl}/offers/${up.id}/verify`, {
          method: "POST",
          headers: { Authorization: `Bearer ${aliceToken}` },
        })
      ).json()) as { trust_level: string; reasons: string[] };

      expect(verifyRes.trust_level).toBe("RED");
      expect(verifyRes.reasons.some((r) => r.toLowerCase().includes("blacklisted"))).toBe(true);
    });

    it("returns 200 on GET /auth/session and enforces same-origin CSRF checks on cookie endpoints", async () => {
      // Unauthenticated browser check never throws 401/404
      const anonSession = await fetch(`${baseUrl}/auth/session`);
      expect(anonSession.status).toBe(200);
      expect((await anonSession.json()) as { authenticated: boolean }).toEqual({ authenticated: false });

      // Cross-origin request is rejected with 403
      const csrfRefresh = await fetch(`${baseUrl}/auth/session`, {
        headers: { Origin: "https://evil.example" },
      });
      expect(csrfRefresh.status).toBe(403);

      const csrfPost = await fetch(`${baseUrl}/auth/refresh`, {
        method: "POST",
        headers: { Origin: "https://evil.example" },
      });
      expect(csrfPost.status).toBe(403);

      // Valid login -> cookie -> GET /auth/session rotates refresh token & restores user
      const loginRes = await fetch(`${baseUrl}/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: "alice@example.test", password: "demo-password-change-me" }),
      });
      const cookie = (loginRes.headers.get("set-cookie") || "").split(";")[0];
      const restored = await fetch(`${baseUrl}/auth/session`, {
        headers: { Cookie: cookie, Origin: baseUrl },
      });
      expect(restored.status).toBe(200);
      const restoredJson = (await restored.json()) as {
        authenticated: boolean;
        access_token?: string;
        user?: { email: string };
      };
      expect(restoredJson.authenticated).toBe(true);
      expect(restoredJson.access_token).toBeTruthy();
      expect(restoredJson.user?.email).toBe("alice@example.test");
    });

    it("enforces brute-force login lockout, emits auth.locked audit, and keeps audit chain intact", async () => {
      const reg = await fetch(`${baseUrl}/auth/register`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: "locktest@example.test",
          password: "LockoutStrongPassphrase2026!",
          role: "CANDIDATE",
        }),
      });
      expect(reg.status).toBe(201);

      for (let i = 0; i < 5; i += 1) {
        const fail = await fetch(`${baseUrl}/auth/login`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email: "locktest@example.test", password: "wrong-password-1234" }),
        });
        expect(fail.status).toBe(401);
      }

      // Even the valid password is rejected while locked out
      const lockedLogin = await fetch(`${baseUrl}/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: "locktest@example.test",
          password: "LockoutStrongPassphrase2026!",
        }),
      });
      expect(lockedLogin.status).toBe(401);
      expect(appStore.auditEvents.some((e) => e.event_type === "auth.locked")).toBe(true);
      expect(appStore.verifyAuditChain().valid).toBe(true);
    });

    it("enforces SYSTEM_ADMIN RBAC across /admin/* endpoints and blocks non-admins with 403", async () => {
      const aliceToken = await loginAs("alice@example.test");
      const adminToken = await loginAs("admin@example.test");

      const forbidden = await fetch(`${baseUrl}/admin/users`, {
        headers: { Authorization: `Bearer ${aliceToken}` },
      });
      expect(forbidden.status).toBe(403);

      const usersRes = await fetch(`${baseUrl}/admin/users`, {
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      expect(usersRes.status).toBe(200);
      const usersJson = (await usersRes.json()) as { items: Array<{ id: string; email: string }> };
      expect(usersJson.items.length).toBeGreaterThanOrEqual(5);

      const targetReg = (await (
        await fetch(`${baseUrl}/auth/register`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            email: "promote-me@example.test",
            password: "PromoteStrongPassphrase2026!",
            role: "CANDIDATE",
          }),
        })
      ).json()) as { id: string };

      const promoteRes = await fetch(`${baseUrl}/admin/users/${targetReg.id}/role`, {
        method: "POST",
        headers: { Authorization: `Bearer ${adminToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({ role: "VERIFIER" }),
      });
      expect(promoteRes.status).toBe(200);
      expect((await promoteRes.json()) as { role: string }).toMatchObject({ role: "VERIFIER" });

      const companiesRes = await fetch(`${baseUrl}/admin/companies`, {
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      expect(companiesRes.status).toBe(200);
      const companiesJson = (await companiesRes.json()) as { items: Array<{ id: string }> };
      expect(companiesJson.items.length).toBeGreaterThanOrEqual(1);
    });

    it("enforces consent view-cap & revocation 410 responses plus fraud appeal UPHELD/REMOVED lifecycle and /directory/summary", async () => {
      const aliceToken = await loginAs("alice@example.test");
      const modToken = await loginAs("moderator@example.test");
      const verifierToken = await loginAs("verifier@example.test");

      // Upload offer for share testing
      const form = new FormData();
      form.append(
        "file",
        new Blob(
          [
            buildCompressedPdf(
              "BT /F1 12 Tf 50 700 Td (Employer: Acme Corp) Tj 50 680 Td (Base Salary: INR 2400000) Tj 50 660 Td (Contact: hr@acme.com) Tj ET",
            ),
          ],
          { type: "application/pdf" },
        ),
        "share-source.pdf",
      );
      const uploaded = (await (
        await fetch(`${baseUrl}/offers`, {
          method: "POST",
          headers: { Authorization: `Bearer ${aliceToken}` },
          body: form,
        })
      ).json()) as { id: string };

      const expiresAt = new Date(Date.now() + 86_400 * 1000).toISOString();
      const share1 = (await (
        await fetch(`${baseUrl}/shares`, {
          method: "POST",
          headers: { Authorization: `Bearer ${aliceToken}`, "Content-Type": "application/json" },
          body: JSON.stringify({
            offer_id: uploaded.id,
            recipient: "recruiter@partner.test",
            fields: [{ name: "base", mode: "RANGE" }],
            expires_at: expiresAt,
            view_cap: 1,
          }),
        })
      ).json()) as { id: string; share_token: string };

      const firstView = await fetch(`${baseUrl}/shares/${share1.share_token}`);
      expect(firstView.status).toBe(200);
      expect(firstView.headers.get("cache-control")).toBe("no-store");

      const secondView = await fetch(`${baseUrl}/shares/${share1.share_token}`);
      expect(secondView.status).toBe(410);

      // Revoked consent also returns 410 immediately
      const share2 = (await (
        await fetch(`${baseUrl}/shares`, {
          method: "POST",
          headers: { Authorization: `Bearer ${aliceToken}`, "Content-Type": "application/json" },
          body: JSON.stringify({
            offer_id: uploaded.id,
            recipient: "lender@bank.test",
            fields: [{ name: "base", mode: "EXACT" }],
            expires_at: expiresAt,
            view_cap: 5,
          }),
        })
      ).json()) as { id: string; share_token: string };

      const revokeRes = await fetch(`${baseUrl}/shares/${share2.id}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${aliceToken}` },
      });
      expect(revokeRes.status).toBe(204);
      const afterRevoke = await fetch(`${baseUrl}/shares/${share2.share_token}`);
      expect(afterRevoke.status).toBe(410);

      // Check GET /directory/summary exposes verified companies & non-PII confirmed advisories
      const dirRes = await fetch(`${baseUrl}/directory/summary`, {
        headers: { Authorization: `Bearer ${verifierToken}` },
      });
      expect(dirRes.status).toBe(200);
      const dirJson = (await dirRes.json()) as {
        verified_companies: Array<{ name: string; domain: string }>;
        blacklist_advisories: Array<{ reference_id: string; category: string; status: string }>;
      };
      expect(dirJson.verified_companies.some((c) => c.domain === "acme.com")).toBe(true);
      expect(dirJson.blacklist_advisories.length).toBeGreaterThanOrEqual(1);
      expect(JSON.stringify(dirJson.blacklist_advisories)).not.toContain("scamdomain.example");

      // Appeal an existing BLACKLISTED report and transition APPEALED -> REMOVED
      const repList = Array.from(appStore.fraudReports.values()).find((r) => r.status === "BLACKLISTED");
      expect(repList).toBeTruthy();

      const unauthAppeal = await fetch(`${baseUrl}/reports/${repList!.id}/appeal`, {
        method: "POST",
        headers: { Authorization: `Bearer ${verifierToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({ rationale: "Third party unrelated to this report trying to appeal." }),
      });
      // Verifier who is not the reporter gets 403 unless they filed this report
      if (repList!.reporter_id !== appStore.findUserByEmail("verifier@example.test")!.id) {
        expect(unauthAppeal.status).toBe(403);
      }

      // Domain-level /blacklist query matches email-based blacklisted report (scamdomain.example -> hr@scamdomain.example)
      const domainBlacklistRes = await fetch(`${baseUrl}/blacklist?identifier=scamdomain.example`, {
        headers: { Authorization: `Bearer ${verifierToken}` },
      });
      expect(domainBlacklistRes.status).toBe(200);
      const domainBlacklistJson = (await domainBlacklistRes.json()) as { matches: Array<{ status: string }> };
      expect(domainBlacklistJson.matches.length).toBeGreaterThanOrEqual(1);

      // Unrelated HR_ADMIN (acme.com) cannot appeal a report against scamdomain.example (403)
      const hrToken = await loginAs("hr@acme.test");
      const crossTenantHrAppeal = await fetch(`${baseUrl}/reports/${repList!.id}/appeal`, {
        method: "POST",
        headers: { Authorization: `Bearer ${hrToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({ rationale: "Unrelated HR admin attempting to appeal another domain." }),
      });
      expect(crossTenantHrAppeal.status).toBe(403);

      // Browser HTML refresh on /offers and /offers/:id passes through without returning JSON 401
      const offersHtmlPass = await fetch(`${baseUrl}/offers`, {
        headers: { Accept: "text/html,application/xhtml+xml" },
      });
      expect(offersHtmlPass.status).toBe(404); // Express API router called next() cleanly to SPA middleware
      const offersJsonReject = await fetch(`${baseUrl}/offers`, {
        headers: { Accept: "application/json" },
      });
      expect(offersJsonReject.status).toBe(401);

      const appealRes = await fetch(`${baseUrl}/reports/${repList!.id}/appeal`, {
        method: "POST",
        headers: { Authorization: `Bearer ${aliceToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({ rationale: "Domain ownership was legitimately transferred after dispute." }),
      });
      expect(appealRes.status).toBe(200);
      expect((await appealRes.json()) as { status: string }).toMatchObject({ status: "APPEALED" });

      const removedRes = await fetch(`${baseUrl}/moderation/reports/${repList!.id}/transition`, {
        method: "POST",
        headers: { Authorization: `Bearer ${modToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          target: "REMOVED",
          rationale: "Verified remediation and domain ownership transfer evidence.",
          evidence_verified: true,
        }),
      });
      expect(removedRes.status).toBe(200);
      expect((await removedRes.json()) as { status: string }).toMatchObject({ status: "REMOVED" });

      // Directory cache invalidates cleanly after REMOVED transition
      const dirAfterRemove = await fetch(`${baseUrl}/directory/summary`, {
        headers: { Authorization: `Bearer ${verifierToken}` },
      });
      const dirAfterJson = (await dirAfterRemove.json()) as {
        blacklist_advisories: Array<{ reference_id: string }>;
      };
      expect(
        dirAfterJson.blacklist_advisories.some(
          (entry) => entry.reference_id === repList!.identifier_hash.slice(0, 12),
        ),
      ).toBe(false);
    });
  });

  it("enforces strict CORS allowlist, no-store on sensitive endpoints, and 429 rate limiting with Retry-After", async () => {
    const strictSettings = {
      ...getSettings(),
      dataFilePath: ":memory:",
      corsOrigins: ["https://trusted.example"],
      authRateLimitPerMinute: 2,
    };
    const strictStore = new AppStore(":memory:");
    await strictStore.seedDemoData(strictSettings);
    const strictApp = createExpressApp(strictSettings, strictStore);
    const srv = await new Promise<ReturnType<typeof strictApp.listen>>((resolve) => {
      const s = strictApp.listen(0, "127.0.0.1", () => resolve(s));
    });
    const port = (srv.address() as AddressInfo).port;
    const url = `http://127.0.0.1:${port}`;
    try {
      const trustedPreflight = await fetch(`${url}/health`, {
        headers: { Origin: "https://trusted.example" },
      });
      expect(trustedPreflight.headers.get("access-control-allow-origin")).toBe("https://trusted.example");
      expect(trustedPreflight.headers.get("access-control-allow-credentials")).toBe("true");
      expect(trustedPreflight.headers.get("vary")).toContain("Origin");

      const untrustedReq = await fetch(`${url}/health`, {
        headers: { Origin: "https://evil.example" },
      });
      expect(untrustedReq.headers.get("access-control-allow-origin")).toBeNull();

      // Trigger 429 after 2 auth calls per minute
      await fetch(`${url}/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: "alice@example.test", password: "wrong" }),
      });
      await fetch(`${url}/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: "alice@example.test", password: "wrong" }),
      });
      const limited = await fetch(`${url}/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: "alice@example.test", password: "wrong" }),
      });
      expect(limited.status).toBe(429);
      expect(limited.headers.get("retry-after")).toBe("60");
    } finally {
      await new Promise<void>((resolve) => srv.close(() => resolve()));
    }
  });

  it("strips prototype-polluting keys cleanly in safeParseJsonObject", () => {
    const parsed = safeParseJsonObject(
      '{"title":"Principal Engineer","__proto__":{"polluted":true},"constructor":{"bad":1},"prototype":{"x":1}}',
    );
    expect(parsed.title).toBe("Principal Engineer");
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(Object.prototype.hasOwnProperty.call(parsed, "__proto__")).toBe(false);
    expect(Object.prototype.hasOwnProperty.call(parsed, "constructor")).toBe(false);
    expect(Object.prototype.hasOwnProperty.call(parsed, "prototype")).toBe(false);
  });

  it("supports OS2 master key-ring rotation while decrypting legacy v1 and rotated historical keys", () => {
    const k1 = crypto.randomBytes(32);
    const k2 = crypto.randomBytes(32);
    const aad = Buffer.from("user-aad-1", "utf8");

    // Legacy v1 ciphertext (no OS2 header)
    const legacyCipher = encrypt(Buffer.from("legacy-secret", "utf8"), k1, aad);

    // Key ring v1 active
    const ringV1 = buildKeyRing(k1, `k1:${k1.toString("base64url")}`, "k1");
    const cipherK1 = encryptEnvelope(
      Buffer.from("k1-secret", "utf8"),
      { activeKeyId: ringV1.activeKeyId, keyRing: ringV1.keyRing, masterKeyBytes: k1 },
      aad,
    );

    // Rotate active key to k2 while retaining k1 in ring
    const ringRotated = buildKeyRing(
      k1,
      `k2:${k2.toString("base64url")},k1:${k1.toString("base64url")}`,
      "k2",
    );
    expect(ringRotated.activeKeyId).toBe("k2");
    const settingsRotated = { activeKeyId: ringRotated.activeKeyId, keyRing: ringRotated.keyRing, masterKeyBytes: k2 };
    const cipherK2 = encryptEnvelope(Buffer.from("k2-secret", "utf8"), settingsRotated, aad);

    expect(decryptEnvelope(legacyCipher, settingsRotated, aad).toString("utf8")).toBe("legacy-secret");
    expect(decryptEnvelope(cipherK1, settingsRotated, aad).toString("utf8")).toBe("k1-secret");
    expect(decryptEnvelope(cipherK2, settingsRotated, aad).toString("utf8")).toBe("k2-secret");
    expect(() => decryptEnvelope(cipherK2, settingsRotated, Buffer.from("wrong-aad"))).toThrow();
  });

  it("handles optional OCR extraction gracefully across readable docs, unconfigured scans, and OCR endpoint responses", async () => {
    const readable = await runOptionalOcr(Buffer.from("hello", "utf8"), "text/plain", 40, {
      googleCloudOcrEndpoint: "",
    });
    expect(readable.status).toBe("NOT_NEEDED");

    const blankScan = await runOptionalOcr(Buffer.from("binary-scan"), "image/png", 0, {
      googleCloudOcrEndpoint: "",
    });
    expect(blankScan.status).toBe("UNAVAILABLE");

    const completed = await runOptionalOcr(
      Buffer.from("binary-scan"),
      "image/png",
      0,
      { googleCloudOcrEndpoint: "https://ocr.internal.test/extract" },
      async () =>
        new Response(JSON.stringify({ text: "Employer: Acme Corp Base Salary: INR 2400000" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
    );
    expect(completed.status).toBe("COMPLETED");
    expect(completed.text).toContain("Acme Corp");
  });

  it("enforces request-id sanitization, signed-offer verification clarity, cross-account guards, self-demotion block, and permanent key revocation", async () => {
    const settings = {
      ...getSettings(),
      dataFilePath: ":memory:",
      authRateLimitPerMinute: 100,
    };
    const store = new AppStore(":memory:");
    await store.seedDemoData(settings);
    const app = createExpressApp(settings, store);
    const srv = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
      const s = app.listen(0, "127.0.0.1", () => resolve(s));
    });
    const url = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;

    const signIn = async (email: string): Promise<string> => {
      const res = await fetch(`${url}/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password: "demo-password-change-me" }),
      });
      return ((await res.json()) as { access_token: string }).access_token;
    };

    try {
      // Unsafe x-request-id is never echoed; a clean UUID is issued instead
      const badReqIdRes = await fetch(`${url}/health`, {
        headers: { "x-request-id": "bad id with spaces; <script>" },
      });
      const echoed = badReqIdRes.headers.get("x-request-id") ?? "";
      expect(echoed).toMatch(/^[0-9a-f-]{36}$/i);

      const aliceToken = await signIn("alice@example.test");
      const verifierToken = await signIn("verifier@example.test");
      const hrToken = await signIn("hr@acme.test");
      const adminToken = await signIn("admin@example.test");
      const aliceMe = (await (
        await fetch(`${url}/me`, { headers: { Authorization: `Bearer ${aliceToken}` } })
      ).json()) as { id: string };
      const adminMe = (await (
        await fetch(`${url}/me`, { headers: { Authorization: `Bearer ${adminToken}` } })
      ).json()) as { id: string };

      // Uploaded offer returns 409 on /ai-explanation prior to /verify
      const upForm = new FormData();
      upForm.append(
        "file",
        new Blob(
          [
            buildCompressedPdf(
              "BT /F1 12 Tf 50 700 Td (Employer: Acme Corp) Tj 50 680 Td (Base Salary: INR 1800000) Tj 50 660 Td (Contact: hr@acme.com) Tj ET",
            ),
          ],
          { type: "application/pdf" },
        ),
        "pending.pdf",
      );
      const upRes = await fetch(`${url}/offers`, {
        method: "POST",
        headers: { Authorization: `Bearer ${aliceToken}` },
        body: upForm,
      });
      expect(upRes.status).toBe(201);
      const uploaded = (await upRes.json()) as { id: string };
      const preAi = await fetch(`${url}/offers/${uploaded.id}/ai-explanation`, {
        method: "POST",
        headers: { Authorization: `Bearer ${aliceToken}` },
      });
      expect(preAi.status).toBe(409);

      // Verifier cannot attach Alice's offer_id to a fraud report
      const crossReport = await fetch(`${url}/reports`, {
        method: "POST",
        headers: { Authorization: `Bearer ${verifierToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          offer_id: uploaded.id,
          category: "fake recruiter",
          identifier: "scam@probe.example",
          description: "Attempting to probe another account's offer UUID.",
          evidence: "probe",
        }),
      });
      expect(crossReport.status).toBe(404);

      // Signed HR offer evaluates cleanly as GREEN without false missing-domain warnings
      const signed = (await (
        await fetch(`${url}/issuer/offers`, {
          method: "POST",
          headers: { Authorization: `Bearer ${hrToken}`, "Content-Type": "application/json" },
          body: JSON.stringify({
            candidate_user_id: aliceMe.id,
            title: "Principal Architect",
            base_minor: 300_000_000,
            currency: "INR",
          }),
        })
      ).json()) as { id: string };
      const signedVerify = (await (
        await fetch(`${url}/offers/${signed.id}/verify`, {
          method: "POST",
          headers: { Authorization: `Bearer ${aliceToken}` },
        })
      ).json()) as { trust_level: string; risk_score: number; reasons: string[] };
      expect(signedVerify.trust_level).toBe("GREEN");
      expect(signedVerify.risk_score).toBe(0);
      expect(signedVerify.reasons.some((r) => r.includes("No corporate email domain"))).toBe(false);

      // Admin cannot self-demote and cannot attach a nonexistent company_id
      const selfDemote = await fetch(`${url}/admin/users/${adminMe.id}/role`, {
        method: "POST",
        headers: { Authorization: `Bearer ${adminToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({ role: "CANDIDATE" }),
      });
      expect(selfDemote.status).toBe(409);

      const badCompany = await fetch(`${url}/admin/users/${aliceMe.id}/role`, {
        method: "POST",
        headers: { Authorization: `Bearer ${adminToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          role: "HR_ADMIN",
          company_id: "00000000-0000-4000-8000-000000000999",
        }),
      });
      expect(badCompany.status).toBe(404);

      // Permanently revoked company key cannot be resurrected by rotate-key
      const revokeCompany = await fetch(`${url}/issuer/company/revoke-key`, {
        method: "POST",
        headers: { Authorization: `Bearer ${hrToken}` },
      });
      expect(revokeCompany.status).toBe(200);
      const blockedRotate = await fetch(`${url}/issuer/company/rotate-key`, {
        method: "POST",
        headers: { Authorization: `Bearer ${hrToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({ revoke_previous: false }),
      });
      expect(blockedRotate.status).toBe(409);
    } finally {
      await new Promise<void>((resolve) => srv.close(() => resolve()));
    }
  });
});
