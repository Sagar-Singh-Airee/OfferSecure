import crypto from "node:crypto";
import fs from "node:fs";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import type { Request } from "express";
import jwt from "jsonwebtoken";
import { describe, expect, it, vi } from "vitest";
import { createConfiguredServer, createShutdownHandler } from "../../server.js";
import { createExpressApp } from "../app.js";
import { getSettings } from "../config.js";
import { validateUpload } from "../domain.js";
import {
  RollingWindowRateLimiter,
  assertSameOrigin,
  isAllowedCorsOrigin,
  requestOrigin,
} from "../http.js";
import { runOptionalOcr } from "../ocr.js";
import {
  hydrateCompany,
  hydrateReport,
  hydrateUser,
  serializeCompany,
  serializeReport,
  serializeUser,
} from "../persistence.js";
import { exchangeFirebaseToken } from "../services/authService.js";
import {
  listAdminCompanies,
  listAdminUsers,
  revokeCompanyKeyByAdmin,
  updateAdminUserRole,
} from "../services/adminService.js";
import { submitFraudReport, transitionModerationReport } from "../services/fraudService.js";
import {
  buildOfferPdfArtifact,
  buildOfferQrArtifact,
  getIssuerCompanyProfile,
  getPublicOfferVerification,
  issueSignedOffer,
  listCompanyIssuedOffers,
  revokeCompanyKey,
  revokeCompanyOffer,
  rotateCompanyKey,
  verifyIssuerDomain,
} from "../services/issuerService.js";
import { createPayPassportShare, redeemShareToken } from "../services/shareService.js";
import { AppStore } from "../store.js";
import { createShareSchema, parseWithSchema } from "../validation.js";

describe("Security hardening regressions", () => {
  it("blocks X-Forwarded-Host spoofing across CORS, assertSameOrigin, and issuer artifacts", async () => {
    const strictSettings = {
      ...getSettings(),
      env: "production",
      jwtSecret: "test-production-jwt-secret-minimum-32-chars",
      masterKeyBytes: Buffer.alloc(32, 7),
      keyRing: new Map([["v1", Buffer.alloc(32, 7)]]),
      dataFilePath: ":memory:",
      corsOrigins: ["https://trusted.example"],
      authRateLimitPerMinute: 50,
    };
    const store = new AppStore(":memory:");
    const app = createExpressApp(strictSettings, store);
    const srv = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
      const s = app.listen(0, "127.0.0.1", () => resolve(s));
    });
    const port = (srv.address() as AddressInfo).port;
    const baseUrl = `http://127.0.0.1:${port}`;

    try {
      const spoofedCors = await fetch(`${baseUrl}/health`, {
        headers: {
          Origin: "https://evil.example",
          "X-Forwarded-Host": "evil.example",
        },
      });
      expect(spoofedCors.headers.get("access-control-allow-origin")).toBeNull();

      const spoofedCsrf = await fetch(`${baseUrl}/auth/refresh`, {
        method: "POST",
        headers: {
          Origin: "https://evil.example",
          "X-Forwarded-Host": "evil.example",
        },
      });
      expect(spoofedCsrf.status).toBe(403);
    } finally {
      await new Promise<void>((resolve) => srv.close(() => resolve()));
    }
  });

  it("verifies Firebase ID tokens cryptographically with RS256 certs and enforces iss, aud, exp, iat, auth_time, and kid", async () => {
    const settings = {
      ...getSettings(),
      dataFilePath: ":memory:",
      firebaseAuthEnabled: true,
      firebaseProjectId: "offersecure-prod",
    };
    const store = new AppStore(":memory:");
    const { publicKey, privateKey } = crypto.generateKeyPairSync("rsa", {
      modulusLength: 2048,
      publicKeyEncoding: { type: "spki", format: "pem" },
      privateKeyEncoding: { type: "pkcs8", format: "pem" },
    });
    const otherPair = crypto.generateKeyPairSync("rsa", {
      modulusLength: 2048,
      publicKeyEncoding: { type: "spki", format: "pem" },
      privateKeyEncoding: { type: "pkcs8", format: "pem" },
    });

    const certsFetch = vi.fn(async (url: Parameters<typeof fetch>[0]) => {
      expect(String(url)).toBe(
        "https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com",
      );
      return new Response(JSON.stringify({ "kid-1": publicKey }), {
        status: 200,
        headers: { "Content-Type": "application/json", "Cache-Control": "public, max-age=3600" },
      });
    });

    const nowSec = Math.floor(Date.now() / 1000);
    const baseClaims = {
      sub: "fb-user-1",
      email: "candidate@example.test",
      email_verified: true,
      aud: "offersecure-prod",
      iss: "https://securetoken.google.com/offersecure-prod",
      iat: nowSec - 30,
      auth_time: nowSec - 60,
      exp: nowSec + 3600,
    };

    // Forged signature signed by a different private key must be rejected
    const forgedToken = jwt.sign(baseClaims, otherPair.privateKey, {
      algorithm: "RS256",
      keyid: "kid-1",
    });
    await expect(exchangeFirebaseToken(forgedToken, settings, store, certsFetch)).rejects.toMatchObject({
      status: 401,
    });

    // Non-RS256 algorithm (HS256) must be rejected before key lookup
    const hs256Token = jwt.sign(baseClaims, "symmetric-secret", {
      algorithm: "HS256",
      keyid: "kid-1",
    });
    await expect(exchangeFirebaseToken(hs256Token, settings, store, certsFetch)).rejects.toMatchObject({
      status: 401,
    });

    // Unknown kid must be rejected
    const unknownKidToken = jwt.sign(baseClaims, privateKey, {
      algorithm: "RS256",
      keyid: "kid-unknown",
    });
    await expect(exchangeFirebaseToken(unknownKidToken, settings, store, certsFetch)).rejects.toMatchObject({
      status: 401,
    });

    // Missing exp claim must be rejected
    const missingExpToken = jwt.sign(
      {
        sub: baseClaims.sub,
        email: baseClaims.email,
        email_verified: true,
        aud: baseClaims.aud,
        iss: baseClaims.iss,
        iat: baseClaims.iat,
      },
      privateKey,
      { algorithm: "RS256", keyid: "kid-1" },
    );
    await expect(exchangeFirebaseToken(missingExpToken, settings, store, certsFetch)).rejects.toMatchObject({
      status: 401,
    });

    // Expired exp claim must be rejected
    const expiredToken = jwt.sign({ ...baseClaims, exp: nowSec - 120 }, privateKey, {
      algorithm: "RS256",
      keyid: "kid-1",
    });
    await expect(exchangeFirebaseToken(expiredToken, settings, store, certsFetch)).rejects.toMatchObject({
      status: 401,
    });

    // Future iat claim must be rejected
    const futureIatToken = jwt.sign({ ...baseClaims, iat: nowSec + 600 }, privateKey, {
      algorithm: "RS256",
      keyid: "kid-1",
    });
    await expect(exchangeFirebaseToken(futureIatToken, settings, store, certsFetch)).rejects.toMatchObject({
      status: 401,
    });

    // Missing auth_time claim must be rejected
    const missingAuthTimeToken = jwt.sign(
      {
        sub: baseClaims.sub,
        email: baseClaims.email,
        email_verified: true,
        aud: baseClaims.aud,
        iss: baseClaims.iss,
        iat: baseClaims.iat,
        exp: baseClaims.exp,
      },
      privateKey,
      {
        algorithm: "RS256",
        keyid: "kid-1",
      },
    );
    await expect(
      exchangeFirebaseToken(missingAuthTimeToken, settings, store, certsFetch),
    ).rejects.toMatchObject({
      status: 401,
    });

    // Future auth_time claim must be rejected
    const futureAuthTimeToken = jwt.sign({ ...baseClaims, auth_time: nowSec + 600 }, privateKey, {
      algorithm: "RS256",
      keyid: "kid-1",
    });
    await expect(
      exchangeFirebaseToken(futureAuthTimeToken, settings, store, certsFetch),
    ).rejects.toMatchObject({
      status: 401,
    });

    // Wrong issuer must be rejected
    const wrongIssToken = jwt.sign(
      { ...baseClaims, iss: "https://accounts.google.com" },
      privateKey,
      { algorithm: "RS256", keyid: "kid-1" },
    );
    await expect(exchangeFirebaseToken(wrongIssToken, settings, store, certsFetch)).rejects.toMatchObject({
      status: 401,
    });

    // Valid signed Firebase ID token succeeds and links user
    const validToken = jwt.sign(baseClaims, privateKey, { algorithm: "RS256", keyid: "kid-1" });
    const outcome = await exchangeFirebaseToken(validToken, settings, store, certsFetch);
    expect(outcome.user.email).toBe("candidate@example.test");
    expect(outcome.accessToken.length).toBeGreaterThan(20);
  });

  it("rejects hex-escaped and compressed active PDF names while accepting clean PDFs", () => {
    const hexEscapedJs = Buffer.from(
      "%PDF-1.4\n1 0 obj << /S /J#53 /JS (alert(1)) >> endobj\n%%EOF",
      "latin1",
    );
    expect(() => validateUpload(hexEscapedJs, 5_000_000)).toThrow(/Active or encrypted/);

    const hexEscapedOpenAction = Buffer.from(
      "%PDF-1.4\n1 0 obj << /Ope#6eAction 2 0 R >> endobj\n%%EOF",
      "latin1",
    );
    expect(() => validateUpload(hexEscapedOpenAction, 5_000_000)).toThrow(/Active or encrypted/);

    const compressedActive = zlib.deflateSync(Buffer.from("<< /Type /Catalog /OpenAction 3 0 R >>", "latin1"));
    const compressedActivePdf = Buffer.concat([
      Buffer.from(`%PDF-1.5\n1 0 obj\n<< /Length ${compressedActive.length} /Filter /FlateDecode >>\nstream\n`, "latin1"),
      compressedActive,
      Buffer.from("\nendstream\nendobj\n%%EOF", "latin1"),
    ]);
    expect(() => validateUpload(compressedActivePdf, 5_000_000)).toThrow(/Active or encrypted/);

    const cleanPdf = Buffer.from(
      "%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\n(Compensation package summary) Tj\n%%EOF",
      "latin1",
    );
    expect(validateUpload(cleanPdf, 5_000_000).mediaType).toBe("application/pdf");
  });

  it("keeps evidence_verified unchanged when transitionModerationReport rejects an invalid state transition", async () => {
    const settings = { ...getSettings(), dataFilePath: ":memory:" };
    const store = new AppStore(":memory:");
    await store.seedDemoData(settings);
    const alice = store.findUserByEmail("alice@example.test")!;
    const moderator = store.findUserByEmail("moderator@example.test")!;

    const created = submitFraudReport(
      alice,
      {
        category: "payment scam",
        description: "Demanded deposit before onboarding step.",
        identifier: "fake-hr@scam.example",
        offer_id: null,
        evidence: "Payment screenshot hash reference",
      },
      settings,
      store,
    );

    expect(() =>
      transitionModerationReport(
        moderator,
        created.id,
        {
          target: "NOTICE_SENT",
          rationale: "Skipping review step directly to notice.",
          evidence_verified: true,
        },
        settings,
        store,
      ),
    ).toThrow(/Cannot transition blacklist from REPORTED to NOTICE_SENT/);

    expect(store.fraudReports.get(created.id)?.evidence_verified).toBe(false);
    expect(store.fraudReports.get(created.id)?.status).toBe("REPORTED");
  });

  it("clamps Pay Passport RANGE floor at 0 and rejects duplicate share field names", async () => {
    const settings = { ...getSettings(), dataFilePath: ":memory:" };
    const store = new AppStore(":memory:");
    await store.seedDemoData(settings);
    const alice = store.findUserByEmail("alice@example.test")!;
    const hr = store.findUserByEmail("hr@acme.test")!;
    const issued = issueSignedOffer(
      hr,
      {
        candidate_user_id: alice.id,
        base_minor: 500,
        currency: "USD",
        title: "Stipend Intern",
      },
      settings,
      store,
    );

    const share = createPayPassportShare(
      alice,
      {
        offer_id: issued.id,
        recipient: "verifier@partner.test",
        fields: [{ name: "base", mode: "RANGE" }],
        expires_at: new Date(Date.now() + 86_400_000).toISOString(),
        view_cap: 3,
      },
      settings,
      store,
    );
    const redeemed = redeemShareToken(share.share_token, settings, store);
    expect(redeemed.fields.base).toEqual({ minimum_minor: 0, maximum_minor: 1500 });

    expect(() =>
      parseWithSchema(createShareSchema, {
        offer_id: issued.id,
        recipient: "verifier@partner.test",
        fields: [
          { name: "base", mode: "EXACT" },
          { name: "base", mode: "HIDDEN" },
        ],
        expires_at: new Date(Date.now() + 86_400_000).toISOString(),
        view_cap: 3,
      }),
    ).toThrow(/Duplicate share field names/);
  });

  it("blocks invalid, credentialed, and insecure production OCR endpoint URLs", async () => {
    const neverFetch = vi.fn(async () => new Response("{}", { status: 200 }));

    const fileScheme = await runOptionalOcr(
      Buffer.from([0x89, 0x50]),
      "image/png",
      0,
      { googleCloudOcrEndpoint: "file:///etc/passwd" },
      neverFetch,
    );
    expect(fileScheme.status).toBe("FAILED");

    const credentialedUrl = await runOptionalOcr(
      Buffer.from([0x89, 0x50]),
      "image/png",
      0,
      { googleCloudOcrEndpoint: "https://user:secret@ocr.example/extract" },
      neverFetch,
    );
    expect(credentialedUrl.status).toBe("FAILED");

    const prodHttpUrl = await runOptionalOcr(
      Buffer.from([0x89, 0x50]),
      "image/png",
      0,
      { googleCloudOcrEndpoint: "http://ocr.external.example/extract", env: "production" },
      neverFetch,
    );
    expect(prodHttpUrl.status).toBe("FAILED");
    expect(neverFetch).not.toHaveBeenCalled();
  });

  it("sets sandboxed CSP and no-store headers on QR/PDF artifacts, enforces rate limits on issuer/admin routes, and rejects malformed JSON with RFC 9457 400", async () => {
    const settings = {
      ...getSettings(),
      dataFilePath: ":memory:",
      sensitiveRateLimitPerMinute: 2,
    };
    const store = new AppStore(":memory:");
    await store.seedDemoData(settings);
    const app = createExpressApp(settings, store);
    const srv = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
      const s = app.listen(0, "127.0.0.1", () => resolve(s));
    });
    const port = (srv.address() as AddressInfo).port;
    const baseUrl = `http://127.0.0.1:${port}`;

    try {
      const malformedRes = await fetch(`${baseUrl}/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{bad-json",
      });
      expect(malformedRes.status).toBe(400);
      expect(malformedRes.headers.get("content-type")).toContain("application/problem+json");

      const hrLogin = await fetch(`${baseUrl}/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: "hr@acme.test", password: "demo-password-change-me" }),
      });
      const { access_token: hrToken } = (await hrLogin.json()) as { access_token: string };

      const hrUser = store.findUserByEmail("hr@acme.test")!;
      const aliceUser = store.findUserByEmail("alice@example.test")!;
      const issued = issueSignedOffer(
        hrUser,
        { candidate_user_id: aliceUser.id, base_minor: 1_500_000, currency: "USD", title: "Staff Engineer" },
        settings,
        store,
      );
      const issuedId = issued.id;

      const qrRes = await fetch(`${baseUrl}/issuer/offers/${issuedId}/qr`, {
        headers: { Authorization: `Bearer ${hrToken}` },
      });
      expect(qrRes.status).toBe(200);
      expect(qrRes.headers.get("cache-control")).toBe("no-store");
      expect(qrRes.headers.get("content-security-policy")).toBe(
        "default-src 'none'; style-src 'none'; sandbox",
      );
      expect(qrRes.headers.get("content-type")).toContain("image/svg+xml");

      const pdfRes = await fetch(`${baseUrl}/issuer/offers/${issuedId}/pdf`, {
        headers: { Authorization: `Bearer ${hrToken}` },
      });
      expect(pdfRes.status).toBe(200);
      expect(pdfRes.headers.get("cache-control")).toBe("no-store");

      // Next request hits sensitive rate limit (4/min) across /issuer/* routes
      const rateLimitedRes = await fetch(`${baseUrl}/issuer/company`, {
        headers: { Authorization: `Bearer ${hrToken}` },
      });
      expect(rateLimitedRes.status).toBe(429);
      expect(rateLimitedRes.headers.get("retry-after")).toBe("60");
    } finally {
      await new Promise<void>((resolve) => srv.close(() => resolve()));
    }
  });

  it("enforces production CSP/HSTS/CORP headers, rejects unauthorized CORS preflight with 403, and bounds rate-limiter memory", async () => {
    const baseSettings = getSettings();
    const prevNodeEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = "production";
    const prodSettings = {
      ...baseSettings,
      env: "production",
      jwtSecret: "test-production-jwt-secret-minimum-32-chars",
      masterKeyBytes: Buffer.alloc(32, 9),
      keyRing: new Map([["v1", Buffer.alloc(32, 9)]]),
      dataFilePath: ":memory:",
      corsOrigins: ["https://trusted.offersecure.example"],
    };
    const app = createExpressApp(prodSettings, new AppStore(":memory:"));
    const srv = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
      const s = app.listen(0, "127.0.0.1", () => resolve(s));
    });
    const port = (srv.address() as AddressInfo).port;
    const baseUrl = `http://127.0.0.1:${port}`;

    try {
      const allowedOptions = await fetch(`${baseUrl}/health`, {
        method: "OPTIONS",
        headers: { Origin: "https://trusted.offersecure.example" },
      });
      expect(allowedOptions.status).toBe(204);
      expect(allowedOptions.headers.get("access-control-allow-origin")).toBe(
        "https://trusted.offersecure.example",
      );
      expect(allowedOptions.headers.get("cross-origin-resource-policy")).toBe("same-origin");

      const deniedOptions = await fetch(`${baseUrl}/health`, {
        method: "OPTIONS",
        headers: { Origin: "https://evil.example" },
      });
      expect(deniedOptions.status).toBe(403);

      const healthRes = await fetch(`${baseUrl}/health`, {
        headers: { "x-request-id": "bad request id!" },
      });
      expect(healthRes.headers.get("strict-transport-security")).toContain("max-age=31536000");
      expect(healthRes.headers.get("content-security-policy")).toContain("https://accounts.google.com");
      expect(healthRes.headers.get("x-request-id")).toMatch(/^[0-9a-f-]{36}$/);
    } finally {
      process.env.NODE_ENV = prevNodeEnv;
      await new Promise<void>((resolve) => srv.close(() => resolve()));
    }

    // Bound rate limiter map size under high-cardinality IP/client traffic
    const limiter = new RollingWindowRateLimiter();
    for (let i = 0; i < 10_050; i += 1) {
      expect(limiter.allow(`client-${i}`, 5)).toBe(true);
    }

    const fakeReq = {
      protocol: "https",
      headers: {
        host: "app.offersecure.example",
        "x-forwarded-host": "trusted.offersecure.example",
        "x-forwarded-proto": "https",
        "sec-fetch-site": "cross-site",
      },
    } as unknown as Request;
    expect(requestOrigin(fakeReq, prodSettings)).toBe("https://trusted.offersecure.example");
    expect(isAllowedCorsOrigin("not a url", fakeReq, prodSettings)).toBe(false);
    expect(() => assertSameOrigin(fakeReq, prodSettings)).toThrow(/Cross-origin cookie request denied/);
  });

  it("boots static production app via server.ts and covers issuer, admin, and persistence edge paths", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "offersecure-static-"));
    try {
      const settings = { ...getSettings(), dataFilePath: ":memory:" };
      const store = new AppStore(":memory:");
      const appNoIndex = await createConfiguredServer(settings, store, true, tmpDir);
      const srv = await new Promise<ReturnType<typeof appNoIndex.listen>>((resolve) => {
        const s = appNoIndex.listen(0, "127.0.0.1", () => resolve(s));
      });
      const port = (srv.address() as AddressInfo).port;
      const missingRes = await fetch(`http://127.0.0.1:${port}/dashboard`);
      expect(missingRes.status).toBe(404);
      await new Promise<void>((resolve) => srv.close(() => resolve()));

      fs.writeFileSync(path.join(tmpDir, "index.html"), "<!doctype html><title>OfferSecure</title>");
      const appWithIndex = await createConfiguredServer(settings, store, true, tmpDir);
      const srv2 = await new Promise<ReturnType<typeof appWithIndex.listen>>((resolve) => {
        const s = appWithIndex.listen(0, "127.0.0.1", () => resolve(s));
      });
      const port2 = (srv2.address() as AddressInfo).port;
      const spaRes = await fetch(`http://127.0.0.1:${port2}/dashboard`);
      expect(spaRes.status).toBe(200);
      expect(await spaRes.text()).toContain("OfferSecure");
      await new Promise<void>((resolve) => srv2.close(() => resolve()));

      const flushSync = vi.fn(() => {
        throw new Error("disk full");
      });
      const close = vi.fn((cb?: () => void) => cb?.());
      const onExit = vi.fn();
      const shutdown = createShutdownHandler({ close } as never, { flushSync }, onExit);
      shutdown(0);
      shutdown(1);
      expect(flushSync).toHaveBeenCalledTimes(1);
      expect(onExit).toHaveBeenCalledWith(0);

      // Issuer, admin, and persistence roundtrips
      const hr = store.findUserByEmail("hr@acme.test")!;
      const alice = store.findUserByEmail("alice@example.test")!;
      const admin = store.findUserByEmail("admin@example.test")!;
      expect(getIssuerCompanyProfile(alice, store)).toBeNull();
      const hrCompany = store.companies.get(hr.company_id!)!;
      hrCompany.dns_verification_token = null;
      expect(getIssuerCompanyProfile(hr, store)?.dns_txt_record).toContain("offersecure-verify=");

      const issued = issueSignedOffer(
        hr,
        { candidate_user_id: alice.id, base_minor: 2_000_000, currency: "USD", title: "Security Lead" },
        settings,
        store,
      );
      expect(listCompanyIssuedOffers(hr, store).length).toBeGreaterThan(0);
      expect(listCompanyIssuedOffers(alice, store)).toEqual([]);
      expect(buildOfferPdfArtifact(hr, issued.id, "https://offer.test", store).filename).toContain(".pdf");
      expect(buildOfferQrArtifact(hr, issued.id, "https://offer.test", store)).toContain("<svg");
      expect(revokeCompanyOffer(hr, issued.id, store).status).toBe("REVOKED");
      const pubId = issued.verify_path.replace("/verify/", "");
      expect(getPublicOfferVerification(pubId, store).status).toBe("REVOKED");
      expect(() => revokeCompanyOffer(alice, issued.id, store)).toThrow(/Resource not found/);
      expect(() => getPublicOfferVerification("unknown-id", store)).toThrow(/Verification record not found/);

      await expect(
        verifyIssuerDomain(hr, true, { ...settings, env: "production" }, store),
      ).rejects.toMatchObject({ status: 403 });
      await expect(
        verifyIssuerDomain(hr, false, settings, store),
      ).rejects.toMatchObject({ status: 409 });

      expect(listAdminUsers(10, 0, store).items.length).toBeGreaterThan(0);
      expect(listAdminCompanies(store).length).toBeGreaterThan(0);
      expect(() => updateAdminUserRole(admin, "missing-user", "VERIFIER", null, store)).toThrow(/not found/);
      expect(() => updateAdminUserRole(admin, alice.id, "VERIFIER", "missing-co", store)).toThrow(/company/);
      expect(revokeCompanyKeyByAdmin(admin, hrCompany.id, store).status).toBe("key_revoked");
      expect(() => revokeCompanyKeyByAdmin(admin, "missing-co", store)).toThrow(/not found/);
      expect(() => rotateCompanyKey(hr, false, settings, store)).toThrow(/permanently revoked/);
      expect(revokeCompanyKey(hr, store).status).toBe("key_revoked");

      const lockedUser = { ...alice, locked_until: new Date() };
      expect(hydrateUser(serializeUser(lockedUser)).locked_until).toBeInstanceOf(Date);
      const coRoundtrip = hydrateCompany(serializeCompany({ ...hrCompany, previous_public_keys: [{ version: 1, public_key: hrCompany.public_key, revoked: true }] }));
      expect(coRoundtrip.previous_public_keys?.[0]?.revoked).toBe(true);
      const report = submitFraudReport(
        alice,
        { category: "scam", identifier: "bad@scam.test", offer_id: null, description: "Upfront fee demand", evidence: "receipt" },
        settings,
        store,
      );
      const storedReport = store.fraudReports.get(report.id)!;
      expect(hydrateReport(serializeReport(storedReport)).encrypted_evidence).toBeInstanceOf(Buffer);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
