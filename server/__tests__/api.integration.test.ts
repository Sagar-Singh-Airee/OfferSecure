import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createExpressApp } from "../app.js";
import { getSettings } from "../config.js";
import { AppStore } from "../store.js";

describe("OfferSecure API end-to-end integration", () => {
  let baseUrl = "";
  let closeServer: () => Promise<void>;
  let appStore: AppStore;

  beforeAll(async () => {
    const settings = { ...getSettings(), dataFilePath: ":memory:", blacklistNoticeDays: 0 };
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

  async function loginAs(email: string, password = "demo-password-change-me"): Promise<{ token: string; cookie: string }> {
    const res = await fetch(`${baseUrl}/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password }),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { access_token: string };
    const cookie = res.headers.get("set-cookie") || "";
    return { token: body.access_token, cookie: cookie.split(";")[0] };
  }

  it("handles registration, login, security headers, refresh rotation, and session revocation", async () => {
    const reg = await fetch(`${baseUrl}/auth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "candidate.new@example.test",
        password: "strong-passphrase-2026!",
        role: "CANDIDATE",
      }),
    });
    expect(reg.status).toBe(201);
    expect(reg.headers.get("x-content-type-options")).toBe("nosniff");

    const blockedRole = await fetch(`${baseUrl}/auth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email: "escalation@example.test",
        password: "strong-passphrase-2026!",
        role: "SYSTEM_ADMIN",
      }),
    });
    expect(blockedRole.status).toBe(403);

    const { token, cookie } = await loginAs("candidate.new@example.test", "strong-passphrase-2026!");
    const me = await fetch(`${baseUrl}/me`, { headers: { Authorization: `Bearer ${token}` } });
    expect(me.status).toBe(200);
    expect((await me.json()) as { email: string }).toMatchObject({ email: "candidate.new@example.test" });

    const refresh = await fetch(`${baseUrl}/auth/refresh`, {
      method: "POST",
      headers: { Cookie: cookie },
    });
    expect(refresh.status).toBe(200);
    const rotatedCookie = (refresh.headers.get("set-cookie") || "").split(";")[0];

    // Reusing rotated refresh token must fail AND revoke the entire active session family
    const replay = await fetch(`${baseUrl}/auth/refresh`, {
      method: "POST",
      headers: { Cookie: cookie },
    });
    expect(replay.status).toBe(401);
    expect(appStore.auditEvents.some((e) => e.event_type === "auth.refresh_replay_detected")).toBe(true);

    const revokedDescendant = await fetch(`${baseUrl}/auth/refresh`, {
      method: "POST",
      headers: { Cookie: rotatedCookie },
    });
    expect(revokedDescendant.status).toBe(401);

    // Unauthenticated POST /offers is rejected with 401 before buffering
    const unauthUpload = await fetch(`${baseUrl}/offers`, { method: "POST" });
    expect(unauthUpload.status).toBe(401);
  });

  it("uploads, detects cross-account duplicates, and shares range-masked Pay Passports with instant revocation", async () => {
    const alice = await loginAs("alice@example.test");
    const other = await loginAs("candidate.new@example.test", "strong-passphrase-2026!");

    const pdfBody = Buffer.from(
      "%PDF-1.4\nEmployer: Acme Corp\nCandidate: Alice\nDesignation: Engineer\nBase Salary: INR 2400000\nBonus: INR 200000\nContact: hr@acme.com\n",
      "utf8",
    );
    const uploadOffer = async (token: string) => {
      const form = new FormData();
      form.append("file", new Blob([pdfBody], { type: "application/pdf" }), "offer.pdf");
      const up = await fetch(`${baseUrl}/offers`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
        body: form,
      });
      expect(up.status).toBe(201);
      return (await up.json()) as { id: string };
    };

    const o1 = await uploadOffer(alice.token);
    const v1 = await fetch(`${baseUrl}/offers/${o1.id}/verify`, {
      method: "POST",
      headers: { Authorization: `Bearer ${alice.token}` },
    });
    expect(v1.status).toBe(200);

    // IDOR guard: second user cannot access Alice's offer
    const idor = await fetch(`${baseUrl}/offers/${o1.id}`, {
      headers: { Authorization: `Bearer ${other.token}` },
    });
    expect(idor.status).toBe(404);

    // Second user uploading exact same PDF triggers duplicate signal
    const o2 = await uploadOffer(other.token);
    const v2 = await fetch(`${baseUrl}/offers/${o2.id}/verify`, {
      method: "POST",
      headers: { Authorization: `Bearer ${other.token}` },
    });
    const v2Body = (await v2.json()) as { reasons: string[] };
    expect(v2Body.reasons.some((r) => r.toLowerCase().includes("exact text"))).toBe(true);

    // Create consent share with RANGE + HIDDEN modes
    const shareCreate = await fetch(`${baseUrl}/shares`, {
      method: "POST",
      headers: { Authorization: `Bearer ${alice.token}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        offer_id: o1.id,
        recipient: "verifier@lender.example",
        fields: [
          { name: "base", mode: "RANGE" },
          { name: "bonus", mode: "HIDDEN" },
          { name: "currency", mode: "EXACT" },
        ],
        expires_at: new Date(Date.now() + 86_400_000).toISOString(),
        view_cap: 5,
      }),
    });
    expect(shareCreate.status).toBe(201);
    const createdShare = (await shareCreate.json()) as { id: string; share_token: string };

    const view = await fetch(`${baseUrl}/shares/${createdShare.share_token}`);
    expect(view.status).toBe(200);
    expect(view.headers.get("cache-control")).toBe("no-store");
    const viewed = (await view.json()) as { fields: Record<string, unknown> };
    expect(viewed.fields.bonus).toBe("Hidden by candidate");
    expect(viewed.fields.base).toHaveProperty("minimum_minor");

    // Revoke immediately -> 410 Gone
    const rev = await fetch(`${baseUrl}/shares/${createdShare.id}`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${alice.token}` },
    });
    expect(rev.status).toBe(204);
    const afterRevoke = await fetch(`${baseUrl}/shares/${createdShare.share_token}`);
    expect(afterRevoke.status).toBe(410);
  });

  it("issues Ed25519 offers, serves public status/PDF/QR, and enforces fraud moderation gates + audit verification", async () => {
    const hr = await loginAs("hr@acme.test");
    const alice = await loginAs("alice@example.test");
    const mod = await loginAs("moderator@example.test");
    const admin = await loginAs("admin@example.test");

    const aliceMe = (await (
      await fetch(`${baseUrl}/me`, { headers: { Authorization: `Bearer ${alice.token}` } })
    ).json()) as { id: string };

    const issuedRes = await fetch(`${baseUrl}/issuer/offers`, {
      method: "POST",
      headers: { Authorization: `Bearer ${hr.token}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        candidate_user_id: aliceMe.id,
        title: "Principal Engineer",
        base_minor: 350_000_000,
        currency: "INR",
      }),
    });
    expect(issuedRes.status).toBe(201);
    const issued = (await issuedRes.json()) as { id: string; verify_path: string };

    const pub = await fetch(`${baseUrl}${issued.verify_path}`, {
      headers: { Accept: "application/json" },
    });
    expect(pub.status).toBe(200);
    expect((await pub.json()) as { status: string }).toMatchObject({
      status: "ACTIVE",
      company: "Acme Corp",
      identity: "Candidate identity hidden",
    });

    const pdf = await fetch(`${baseUrl}/issuer/offers/${issued.id}/pdf`, {
      headers: { Authorization: `Bearer ${alice.token}` },
    });
    expect(pdf.status).toBe(200);
    expect(pdf.headers.get("content-type")).toContain("application/pdf");

    // Two distinct reporters enable corroborated blacklist lifecycle
    const r1 = (await (
      await fetch(`${baseUrl}/reports`, {
        method: "POST",
        headers: { Authorization: `Bearer ${alice.token}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          category: "payment scam",
          identifier: "scam@fraudco.example",
          description: "Demanded upfront training deposit of INR 10000.",
          evidence: "UPI request ref #991822",
        }),
      })
    ).json()) as { id: string };

    const other = await loginAs("candidate.new@example.test", "strong-passphrase-2026!");
    await fetch(`${baseUrl}/reports`, {
      method: "POST",
      headers: { Authorization: `Bearer ${other.token}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        category: "payment scam",
        identifier: "scam@fraudco.example",
        description: "Same upfront fee scam demand received via email.",
        evidence: "Header Message-ID <abc@fraudco.example>",
      }),
    });

    for (const step of [
      { target: "UNDER_REVIEW", rationale: "Triage initiated by trust moderator.", evidence_verified: false },
      { target: "NOTICE_SENT", rationale: "Evidence hash validated; sending 7-day notice.", evidence_verified: true },
      { target: "CONFIRMED", rationale: "Confirmed after no valid rebuttal.", evidence_verified: true },
      { target: "BLACKLISTED", rationale: "Corroborated by two independent candidate reports.", evidence_verified: true },
    ]) {
      const tr = await fetch(`${baseUrl}/moderation/reports/${r1.id}/transition`, {
        method: "POST",
        headers: { Authorization: `Bearer ${mod.token}`, "Content-Type": "application/json" },
        body: JSON.stringify(step),
      });
      expect(tr.status).toBe(200);
    }

    const candBlacklist = await fetch(`${baseUrl}/blacklist?identifier=scam@fraudco.example`, {
      headers: { Authorization: `Bearer ${alice.token}` },
    });
    expect((await candBlacklist.json()) as { caution: boolean }).toMatchObject({ caution: true });

    const audit = await fetch(`${baseUrl}/audit/verify`, {
      headers: { Authorization: `Bearer ${admin.token}` },
    });
    expect(audit.status).toBe(200);
    expect((await audit.json()) as { valid: boolean }).toMatchObject({ valid: true });
  });
});
