import { describe, expect, it } from "vitest";
import { getSettings } from "../config.js";
import { hashPassword, randomToken } from "../crypto.js";
import { DomainError } from "../domain.js";
import { updateAdminUserRole } from "../services/adminService.js";
import { authenticateWithPassword, rotateRefreshToken } from "../services/authService.js";
import {
  appealFraudReport,
  inspectModerationReport,
  submitFraudReport,
  transitionModerationReport,
} from "../services/fraudService.js";
import {
  getPublicOfferVerification,
  issueSignedOffer,
  onboardIssuerCompany,
  revokeCompanyKey,
  rotateCompanyKey,
  verifyIssuerDomain,
} from "../services/issuerService.js";
import { assessOwnedOffer, ingestUploadedOffer } from "../services/offerService.js";
import {
  createPayPassportShare,
  redeemShareToken,
  revokeOwnerShare,
} from "../services/shareService.js";
import { AppStore } from "../store.js";

async function createIsolatedFixture(blacklistNoticeDays = 0) {
  const settings = { ...getSettings(), dataFilePath: ":memory:", blacklistNoticeDays };
  const store = new AppStore(":memory:");
  await store.seedDemoData(settings);
  const alice = store.findUserByEmail("alice@example.test");
  const hr = store.findUserByEmail("hr@acme.test");
  const mod = store.findUserByEmail("moderator@example.test");
  const admin = store.findUserByEmail("admin@example.test");
  if (!alice || !hr || !mod || !admin) {
    throw new Error("Expected demo accounts were not seeded.");
  }
  return { settings, store, alice, hr, mod, admin };
}

describe("service layer unit & boundary coverage", () => {
  it("enforces account lockout after repeated invalid logins and blocks refresh token replay", async () => {
    const { settings, store } = await createIsolatedFixture();
    const dummyHash = hashPassword(randomToken(16));

    for (let attempt = 0; attempt < 5; attempt += 1) {
      await expect(
        authenticateWithPassword("alice@example.test", "wrong-password-attempt", dummyHash, settings, store),
      ).rejects.toMatchObject({ status: 401 });
    }

    // Even the valid password is rejected with anti-enumeration 401 while account is locked
    await expect(
      authenticateWithPassword("alice@example.test", "demo-password-change-me", dummyHash, settings, store),
    ).rejects.toMatchObject({ status: 401 });
    expect(store.auditEvents.some((entry) => entry.event_type === "auth.locked")).toBe(true);

    const { refreshToken } = await authenticateWithPassword(
      "hr@acme.test",
      "demo-password-change-me",
      dummyHash,
      settings,
      store,
    );
    const rotated = rotateRefreshToken(refreshToken, settings, store);
    expect(rotated).not.toBeNull();

    // Replaying the already-rotated token revokes all active family sessions
    expect(rotateRefreshToken(refreshToken, settings, store)).toBeNull();
    expect(rotateRefreshToken(rotated?.refreshToken, settings, store)).toBeNull();
  });

  it("assesses uploaded offers, blocks RED offers from Pay Passport shares, and enforces view caps & revocation", async () => {
    const { settings, store, alice } = await createIsolatedFixture();

    const safeFile = {
      buffer: Buffer.from(
        "%PDF-1.4\nEmployer: Acme Corp\nContact: hr@acme.com\nBase Salary: INR 24,00,000\nAnnual Bonus: INR 2,00,000\n",
        "utf8",
      ),
      originalname: "acme-offer.pdf",
      size: 145,
    } as Express.Multer.File;

    const uploaded = await ingestUploadedOffer(safeFile, alice, settings, store);
    const assessment = assessOwnedOffer(uploaded.id, alice, settings, store);
    expect(assessment.trust_level).toBe("YELLOW");

    const share = createPayPassportShare(
      alice,
      {
        offer_id: uploaded.id,
        recipient: "lender@bank.test",
        fields: [
          { name: "base", mode: "RANGE" },
          { name: "currency", mode: "EXACT" },
          { name: "bonus", mode: "HIDDEN" },
        ],
        expires_at: new Date(Date.now() + 86_400_000).toISOString(),
        view_cap: 1,
      },
      settings,
      store,
    );

    const viewed = redeemShareToken(share.share_token, settings, store);
    expect(viewed.fields.currency).toBe("INR");
    expect(viewed.fields.base).toMatchObject({ minimum_minor: expect.any(Number), maximum_minor: expect.any(Number) });
    expect(viewed.fields.bonus).toBe("Hidden by candidate");
    expect(() => redeemShareToken(share.share_token, settings, store)).toThrow(DomainError);

    const revocable = createPayPassportShare(
      alice,
      {
        offer_id: uploaded.id,
        recipient: "verifier@org.test",
        fields: [{ name: "base", mode: "EXACT" }],
        expires_at: new Date(Date.now() + 86_400_000).toISOString(),
        view_cap: 5,
      },
      settings,
      store,
    );
    revokeOwnerShare(alice.id, revocable.id, store);
    expect(() => redeemShareToken(revocable.share_token, settings, store)).toThrow(DomainError);

    const scamFile = {
      buffer: Buffer.from("%PDF-1.4\nPay registration fee Rs 5000 upfront via gmail.com\n", "utf8"),
      originalname: "scam.pdf",
      size: 90,
    } as Express.Multer.File;
    const scamOffer = await ingestUploadedOffer(scamFile, alice, settings, store);
    const scamAssess = assessOwnedOffer(scamOffer.id, alice, settings, store);
    expect(scamAssess.trust_level).toBe("RED");
    expect(() =>
      createPayPassportShare(
        alice,
        {
          offer_id: scamOffer.id,
          recipient: "bank@test.com",
          fields: [{ name: "base", mode: "EXACT" }],
          expires_at: new Date(Date.now() + 86_400_000).toISOString(),
          view_cap: 5,
        },
        settings,
        store,
      ),
    ).toThrow(DomainError);
  });

  it("enforces self-moderation block, corroboration, notice window, and appeals on fraud reports", async () => {
    const { settings, store, alice, hr, mod } = await createIsolatedFixture();

    const r1 = submitFraudReport(
      alice,
      {
        category: "advance fee scam",
        identifier: "scammer@bad.example",
        offer_id: null,
        description: "Demanded security deposit before sending onboarding kit.",
        evidence: "Payment screenshot hash abc123",
      },
      settings,
      store,
    );

    // Independent moderation prevents the reporter from moderating their own filing
    expect(() => inspectModerationReport(alice, r1.id, settings, store)).toThrow(DomainError);

    transitionModerationReport(
      mod,
      r1.id,
      { target: "UNDER_REVIEW", rationale: "Investigating uploaded payment claim.", evidence_verified: true },
      settings,
      store,
    );
    transitionModerationReport(
      mod,
      r1.id,
      { target: "NOTICE_SENT", rationale: "Sending response notice to reported party.", evidence_verified: true },
      settings,
      store,
    );
    transitionModerationReport(
      mod,
      r1.id,
      { target: "CONFIRMED", rationale: "Evidence confirmed against sender domain.", evidence_verified: true },
      settings,
      store,
    );

    // Cannot escalate to BLACKLISTED until corroborated by a second independent reporter
    expect(() =>
      transitionModerationReport(
        mod,
        r1.id,
        { target: "BLACKLISTED", rationale: "Attempting uncorroborated blacklist.", evidence_verified: true },
        settings,
        store,
      ),
    ).toThrow(DomainError);

    submitFraudReport(
      hr,
      {
        category: "impersonation",
        identifier: "scammer@bad.example",
        offer_id: null,
        description: "Second reporter confirming phishing activity from the same sender.",
        evidence: "Header mismatch trace def456",
      },
      settings,
      store,
    );

    const blacklisted = transitionModerationReport(
      mod,
      r1.id,
      { target: "BLACKLISTED", rationale: "Two independent corroborated reports verified.", evidence_verified: true },
      settings,
      store,
    );
    expect(blacklisted.status).toBe("BLACKLISTED");

    const appealed = appealFraudReport(alice, r1.id, "Additional evidence submitted for appellate review.", store);
    expect(appealed.status).toBe("APPEALED");
  });

  it("handles issuer onboarding, emergency key rotation, permanent revocation, and prevents admin self-demotion", async () => {
    const { settings, store, alice, admin } = await createIsolatedFixture();

    // Prevent SYSTEM_ADMIN self-demotion
    expect(() => updateAdminUserRole(admin, admin.id, "CANDIDATE", null, store)).toThrow(DomainError);

    // Promote an unused candidate user into a fresh HR_ADMIN and verify issuer lifecycle
    const updatedHr = updateAdminUserRole(admin, alice.id, "HR_ADMIN", null, store);
    expect(updatedHr.role).toBe("HR_ADMIN");
    const freshHr = store.users.get(alice.id);
    if (!freshHr) throw new Error("Missing promoted HR user");

    const onboarded = onboardIssuerCompany(
      freshHr,
      { name: "Nimbus Labs", domain: "nimbus.example" },
      settings,
      store,
    );
    expect(onboarded.domain).toBe("nimbus.example");

    await verifyIssuerDomain(freshHr, true, settings, store);
    const issued = issueSignedOffer(
      freshHr,
      {
        candidate_user_id: admin.id,
        title: "Principal Engineer",
        base_minor: 320_000_000,
        currency: "INR",
      },
      settings,
      store,
    );
    const publicId = issued.verify_path.replace("/verify/", "");
    expect(getPublicOfferVerification(publicId, store).status).toBe("ACTIVE");

    // Emergency key rotation with revoke_previous invalidates prior keys' signatures
    rotateCompanyKey(freshHr, true, settings, store);
    expect(getPublicOfferVerification(publicId, store).status).toBe("INVALID");

    // Permanent key revocation blocks new issuance and flags public verification as REVOKED
    revokeCompanyKey(freshHr, store);
    expect(getPublicOfferVerification(publicId, store).status).toBe("REVOKED");
  });

  it("trusts only verified active company records in production while confining demo domains to demo mode", async () => {
    const prodSettings = {
      ...getSettings(),
      env: "production",
      dataFilePath: ":memory:",
    };
    const prodStore = new AppStore(":memory:");
    await prodStore.seedDemoData(prodSettings);
    expect(prodStore.companies.size).toBe(0);

    const candidate = {
      id: "cand-prod-1",
      email: "candidate@example.test",
      firebase_uid: null,
      password_hash: "hash",
      role: "CANDIDATE" as const,
      company_id: null,
      failed_logins: 0,
      locked_until: null,
      created_at: new Date(),
    };
    prodStore.addUser(candidate);

    for (const demoDomain of ["acme.com", "globex.com", "megabank.com", "acme.test"]) {
      const file = {
        buffer: Buffer.from(
          `%PDF-1.4\nEmployer: Demo Corp\nContact: hr@${demoDomain}\nBase Salary: INR 24,00,000\n`,
          "utf8",
        ),
        originalname: `${demoDomain}.pdf`,
        size: 96,
      } as Express.Multer.File;
      const uploaded = await ingestUploadedOffer(file, candidate, prodSettings, prodStore);
      const assessed = assessOwnedOffer(uploaded.id, candidate, prodSettings, prodStore);
      expect(assessed.reasons.some((r) => r.includes("not registered in the verified company directory"))).toBe(true);
    }

    // Unverified or revoked company records in production must still receive an unregistered/untrusted signal
    prodStore.addCompany({
      id: "co-unverified",
      name: "Globex",
      domain: "globex.com",
      public_key: Buffer.from("pub"),
      encrypted_private_key: Buffer.from("priv"),
      key_revoked: false,
      domain_verified: false,
      dns_verification_token: "tok",
      created_at: new Date(),
    });
    const unverifiedUpload = await ingestUploadedOffer(
      {
        buffer: Buffer.from("%PDF-1.4\nContact: hr@globex.com\nBase Salary: INR 18,00,000\n", "utf8"),
        originalname: "globex-unverified.pdf",
        size: 80,
      } as Express.Multer.File,
      candidate,
      prodSettings,
      prodStore,
    );
    const unverifiedAssessed = assessOwnedOffer(unverifiedUpload.id, candidate, prodSettings, prodStore);
    expect(unverifiedAssessed.reasons.some((r) => r.includes("not registered"))).toBe(true);

    // Verified + non-revoked company in production receives a POSITIVE domain signal
    prodStore.addCompany({
      id: "co-verified",
      name: "Verified Nimbus",
      domain: "nimbus-verified.example",
      public_key: Buffer.from("pub"),
      encrypted_private_key: Buffer.from("priv"),
      key_revoked: false,
      domain_verified: true,
      dns_verification_token: null,
      created_at: new Date(),
    });
    const verifiedUpload = await ingestUploadedOffer(
      {
        buffer: Buffer.from(
          "%PDF-1.4\nContact: talent@nimbus-verified.example\nBase Salary: INR 30,00,000\n",
          "utf8",
        ),
        originalname: "nimbus.pdf",
        size: 80,
      } as Express.Multer.File,
      candidate,
      prodSettings,
      prodStore,
    );
    const verifiedAssessed = assessOwnedOffer(verifiedUpload.id, candidate, prodSettings, prodStore);
    expect(verifiedAssessed.reasons.some((r) => r.includes("registered and verified company"))).toBe(true);

    // Demo mode still allows unregistered demonstration domains
    const demoSettings = { ...prodSettings, env: "demo" };
    const demoStore = new AppStore(":memory:");
    demoStore.addUser(candidate);
    const demoUpload = await ingestUploadedOffer(
      {
        buffer: Buffer.from("%PDF-1.4\nContact: hr@megabank.com\nBase Salary: INR 22,00,000\n", "utf8"),
        originalname: "megabank-demo.pdf",
        size: 80,
      } as Express.Multer.File,
      candidate,
      demoSettings,
      demoStore,
    );
    const demoAssessed = assessOwnedOffer(demoUpload.id, candidate, demoSettings, demoStore);
    expect(demoAssessed.reasons.some((r) => r.includes("registered and verified company"))).toBe(true);
  });
});
