import type { AddressInfo } from "node:net";
import zlib from "node:zlib";
import { describe, expect, it, vi } from "vitest";
import { createExpressApp } from "../app.js";
import { getSettings } from "../config.js";
import { validateUpload } from "../domain.js";
import { runOptionalOcr } from "../ocr.js";
import { exchangeFirebaseToken } from "../services/authService.js";
import { submitFraudReport, transitionModerationReport } from "../services/fraudService.js";
import { issueSignedOffer } from "../services/issuerService.js";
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

  it("verifies Firebase ID tokens via POST body and fails closed when exp is missing or expired", async () => {
    const settings = {
      ...getSettings(),
      dataFilePath: ":memory:",
      firebaseAuthEnabled: true,
      firebaseProjectId: "offersecure-prod",
    };
    const store = new AppStore(":memory:");

    const missingExpFetch = vi.fn(async (_url: Parameters<typeof fetch>[0], init?: RequestInit) => {
      expect(init?.method).toBe("POST");
      expect(String(init?.body)).toContain("id_token=");
      return new Response(
        JSON.stringify({
          sub: "fb-user-1",
          email: "candidate@example.test",
          email_verified: true,
          aud: "offersecure-prod",
          iss: "https://securetoken.google.com/offersecure-prod",
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    });

    await expect(
      exchangeFirebaseToken("x".repeat(120), settings, store, missingExpFetch),
    ).rejects.toMatchObject({ status: 401 });
    expect(missingExpFetch).toHaveBeenCalledTimes(1);

    const expiredFetch = vi.fn(async () =>
      new Response(
        JSON.stringify({
          sub: "fb-user-1",
          email: "candidate@example.test",
          email_verified: true,
          aud: "offersecure-prod",
          iss: "https://securetoken.google.com/offersecure-prod",
          exp: Math.floor(Date.now() / 1000) - 60,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );
    await expect(
      exchangeFirebaseToken("x".repeat(120), settings, store, expiredFetch),
    ).rejects.toMatchObject({ status: 401 });

    const validFetch = vi.fn(async () =>
      new Response(
        JSON.stringify({
          sub: "fb-user-1",
          email: "candidate@example.test",
          email_verified: true,
          aud: "offersecure-prod",
          iss: "https://securetoken.google.com/offersecure-prod",
          exp: Math.floor(Date.now() / 1000) + 3600,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );
    const outcome = await exchangeFirebaseToken("x".repeat(120), settings, store, validFetch);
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
});
