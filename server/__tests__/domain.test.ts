import { describe, expect, it } from "vitest";
import {
  assess,
  DomainError,
  hammingDistance,
  lshBands,
  parseAmount,
  parsedFields,
  renderOfferPdf,
  renderVerificationQrSvg,
  safeExtension,
  sha256Fingerprint,
  simhash64,
  transitionBlacklist,
  transitionConsent,
  validateUpload,
} from "../domain.js";

describe("server domain logic", () => {
  it("parses compensation in INR lakhs/crores and USD/EUR/GBP", () => {
    expect(parseAmount("CTC: ₹ 18.5 Lakhs per annum")).toMatchObject({
      minor_units: 185_000_000,
      currency: "INR",
    });
    expect(parseAmount("Base Salary: $145,000")).toMatchObject({
      minor_units: 14_500_000,
      currency: "USD",
    });
    expect(parseAmount("Salary: 120000").currency).toBeNull();
  });

  it("extracts structured fields, missing fields, and payment scam flags", () => {
    const text = [
      "Employer: Acme Robotics",
      "Candidate: Alice Rao",
      "Designation: Staff Engineer",
      "Base Salary: INR 24,00,000",
      "Annual Bonus: INR 2,00,000",
      "Issue Date: 2026-10-01",
      "Joining Date: 2026-11-01",
      "Contact: hr@acmerobotics.com",
    ].join("\n");
    const parsed = parsedFields(text);
    expect(parsed.employer).toBe("Acme Robotics");
    expect(parsed.candidate_name).toBe("Alice Rao");
    expect(parsed.designation).toBe("Staff Engineer");
    expect(parsed.email_domain).toBe("acmerobotics.com");
    expect(parsed.payment_language).toBe(false);
    expect(parsed.missing_fields).toEqual([]);

    const scam = parsedFields("Please pay a refundable deposit of Rs 5000 registration fee.");
    expect(scam.payment_language).toBe(true);
    expect((scam.missing_fields as string[]).length).toBeGreaterThan(0);

    const dualEmailOffer = parsedFields(
      "Candidate Email: alice.dev@gmail.com\nContact: recruiting@acme.com\nBase Salary: INR 2400000",
    );
    expect(dualEmailOffer.email_domain).toBe("acme.com");
  });

  it("computes stable SimHash-64 and LSH bands for near-duplicate offers", () => {
    const base = "Offer letter from Acme Corp for Senior Engineer role at INR 2400000 per year signed by HR team.";
    const slightEdit = "Offer letter from Acme Corp for Senior Engineer role at INR 2500000 per year signed by HR team.";
    const different = "Invoice for office catering services delivered in September.";

    const h1 = simhash64(base);
    const h2 = simhash64(slightEdit);
    const h3 = simhash64(different);

    expect(sha256Fingerprint(base)).toBe(sha256Fingerprint(`  ${base.toUpperCase()}  `));
    expect(lshBands(h1)).toHaveLength(4);
    expect(hammingDistance(h1, h2)).toBeLessThan(hammingDistance(h1, h3));
  });

  it("enforces deterministic risk scoring and non-bypassable state machines", () => {
    expect(
      assess([
        { name: "issuer_signature", weight: 30, level: "POSITIVE", evidence: "valid", explanation: "Signed" },
      ]).trust_level,
    ).toBe("GREEN");

    expect(
      assess([
        { name: "payment_request", weight: 70, level: "HARD_RED_FLAG", evidence: "matched", explanation: "Fee" },
      ]).trust_level,
    ).toBe("RED");

    expect(transitionConsent("ACTIVE", "REVOKED")).toBe("REVOKED");
    expect(() => transitionConsent("REVOKED", "ACTIVE")).toThrow(DomainError);

    expect(() =>
      transitionBlacklist("CONFIRMED", "BLACKLISTED", {
        evidence_verified: true,
        corroborated: false,
        moderator_is_independent: true,
        notice_window_elapsed: true,
        rationale: "Single report only",
      }),
    ).toThrow(DomainError);

    expect(
      transitionBlacklist("CONFIRMED", "BLACKLISTED", {
        evidence_verified: true,
        corroborated: true,
        moderator_is_independent: true,
        notice_window_elapsed: true,
        rationale: "Two independent verified reports after 7-day notice window.",
      }),
    ).toBe("BLACKLISTED");
  });

  it("validates upload magic bytes and rejects active/encrypted PDFs", () => {
    const cleanPdf = Buffer.from("%PDF-1.4\n1 0 obj\n<<>>\nendobj\n", "utf8");
    expect(validateUpload(cleanPdf, 1024 * 1024).mediaType).toBe("application/pdf");

    const jsPdf = Buffer.from("%PDF-1.4\n/JavaScript (app.alert(1))", "utf8");
    expect(() => validateUpload(jsPdf, 1024 * 1024)).toThrow(DomainError);

    const launchPdf = Buffer.from("%PDF-1.4\n/Launch /Win << /F (cmd.exe) >>", "utf8");
    expect(() => validateUpload(launchPdf, 1024 * 1024)).toThrow(DomainError);

    expect(() => validateUpload(Buffer.from("plain text"), 1024)).toThrow(DomainError);
    expect(safeExtension("../../evil/offer.PDF?x=1")).toBe(".pdf");
    expect(safeExtension("script.exe")).toBe("");
  });

  it("renders valid PDF bytes and SVG QR matrix", () => {
    const pdf = renderOfferPdf({
      companyName: "Acme Corp",
      title: "Staff Engineer",
      currency: "INR",
      baseMinor: 240_000_000,
      publicId: "off_demo123",
      issuedAt: "2026-10-15",
      verifyUrl: "https://example.test/verify/off_demo123",
      status: "ACTIVE",
    });
    expect(pdf.subarray(0, 5).toString("ascii")).toBe("%PDF-");

    const svg = renderVerificationQrSvg("https://example.test/verify/off_demo123", "off_demo123");
    expect(svg).toContain("<svg");
    expect(svg).toContain("off_demo123");
    expect(svg).toContain('viewBox="0 0 ');
    expect(svg).toContain("<rect x=\"32\" y=\"32\""); // top-left finder outer corner after 4-module (32px) quiet zone

    const longSvg = renderVerificationQrSvg(
      "https://offersecure.example.com/verify/off_0123456789abcdef0123456789abcdef_long_token",
      "off_long",
    );
    expect(longSvg).toContain("<svg");
    expect(longSvg.length).toBeGreaterThan(svg.length);

    // Long hosted URLs (>106 bytes) upgrade cleanly to QR Versions 7-9 without truncation
    const cloudRunSvg = renderVerificationQrSvg(
      "https://ais-dev-mtnmqjqecm6q6c6rrnqit2-1014945885844.asia-southeast1.run.app/verify/off_1234567890abcdef1234567890abcdef_token",
      "off_cloud",
    );
    expect(cloudRunSvg).toContain('viewBox="0 0 ');
    expect(cloudRunSvg.length).toBeGreaterThan(longSvg.length);

    expect(() =>
      renderVerificationQrSvg(`https://example.test/verify/${"a".repeat(200)}`, "too_long"),
    ).toThrow(DomainError);
  });
});
