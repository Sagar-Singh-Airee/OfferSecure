import crypto from "node:crypto";
import jwt from "jsonwebtoken";
import { describe, expect, it } from "vitest";
import { getSettings } from "../config.js";
import {
  decodeAccessToken,
  decrypt,
  decryptEnvelope,
  encrypt,
  encryptEnvelope,
  generateEd25519KeyPair,
  hashPassword,
  issueAccessToken,
  randomToken,
  signEd25519,
  tokenHash,
  verifyEd25519,
  verifyPassword,
} from "../crypto.js";

describe("server cryptographic primitives", () => {
  it("hashes and verifies passwords asynchronously with bcrypt and rejects malformed hashes", async () => {
    const hash = await hashPassword("correct-horse-battery-staple");
    expect(hash).not.toContain("correct-horse-battery-staple");
    expect(await verifyPassword(hash, "correct-horse-battery-staple")).toBe(true);
    expect(await verifyPassword(hash, "wrong-password")).toBe(false);
    expect(await verifyPassword(null as unknown as string, "wrong-password")).toBe(false);
  });

  it("issues and verifies HS256 JWT access tokens and rejects tampered or malformed payloads", () => {
    const settings = getSettings();
    const token = issueAccessToken("user-123", "CANDIDATE", settings);
    const claims = decodeAccessToken(token, settings);
    expect(claims).toEqual({ sub: "user-123", role: "CANDIDATE" });

    const parts = token.split(".");
    const tampered = `${parts[0]}.${parts[1]}.${parts[2].slice(0, -2)}AA`;
    expect(() => decodeAccessToken(tampered, settings)).toThrow();

    const stringToken = jwt.sign("plain-string-payload", settings.jwtSecret, { algorithm: "HS256" });
    expect(() => decodeAccessToken(stringToken, settings)).toThrow(/Invalid token payload/);

    const missingClaimsToken = jwt.sign({ sub: "user-123" }, settings.jwtSecret, { algorithm: "HS256" });
    expect(() => decodeAccessToken(missingClaimsToken, settings)).toThrow(/Invalid token payload/);
  });

  it("encrypts and decrypts AES-256-GCM with and without explicit AAD", () => {
    const key = crypto.randomBytes(32);
    const aad = Buffer.from("owner-uuid-1");
    const ciphertext = encrypt(Buffer.from("sensitive salary payload", "utf8"), key, aad);

    expect(decrypt(ciphertext, key, aad).toString("utf8")).toBe("sensitive salary payload");
    expect(() => decrypt(ciphertext, key, Buffer.from("wrong-owner"))).toThrow();

    const defaultAadCipher = encrypt(Buffer.from("no-aad-payload", "utf8"), key);
    expect(decrypt(defaultAadCipher, key).toString("utf8")).toBe("no-aad-payload");
  });

  it("seals and decrypts OS2 key-ring envelopes, supports legacy v1 fallback, and validates key IDs", () => {
    const keyV1 = crypto.randomBytes(32);
    const keyV2 = crypto.randomBytes(32);
    const keyRing = new Map<string, Buffer>([
      ["v1", keyV1],
      ["v2", keyV2],
    ]);

    const sealedV2 = encryptEnvelope(
      Buffer.from("envelope-secret", "utf8"),
      { activeKeyId: "v2", keyRing, masterKeyBytes: keyV2 },
      Buffer.from("offer-aad"),
    );
    expect(
      decryptEnvelope(sealedV2, { keyRing, masterKeyBytes: keyV2 }, Buffer.from("offer-aad")).toString("utf8"),
    ).toBe("envelope-secret");

    // Empty activeKeyId falls back to "v1"; missing key in keyRing falls back to masterKeyBytes
    const fallbackSealed = encryptEnvelope(Buffer.from("fallback-v1", "utf8"), {
      activeKeyId: "",
      keyRing: new Map(),
      masterKeyBytes: keyV1,
    });
    expect(
      decryptEnvelope(fallbackSealed, { keyRing: new Map([["v1", keyV1]]), masterKeyBytes: keyV1 }).toString("utf8"),
    ).toBe("fallback-v1");

    // Oversized key ID fails closed
    expect(() =>
      encryptEnvelope(Buffer.from("x"), {
        activeKeyId: "k".repeat(65),
        keyRing,
        masterKeyBytes: keyV2,
      }),
    ).toThrow(/1\.\.64 bytes/);

    // Unknown key ID fails closed on decrypt
    expect(() =>
      decryptEnvelope(sealedV2, { keyRing: new Map([["v1", keyV1]]), masterKeyBytes: keyV1 }, Buffer.from("offer-aad")),
    ).toThrow(/Unknown master encryption key ID 'v2'/);

    // Legacy non-OS2 ciphertext decrypts using v1 key or masterKeyBytes fallback
    const legacyCipher = encrypt(Buffer.from("legacy-secret", "utf8"), keyV1, Buffer.from("legacy-aad"));
    expect(
      decryptEnvelope(legacyCipher, { keyRing, masterKeyBytes: keyV2 }, Buffer.from("legacy-aad")).toString("utf8"),
    ).toBe("legacy-secret");
    expect(
      decryptEnvelope(legacyCipher, { keyRing: new Map(), masterKeyBytes: keyV1 }, Buffer.from("legacy-aad")).toString(
        "utf8",
      ),
    ).toBe("legacy-secret");
  });

  it("signs and verifies Ed25519 payloads and fails closed on malformed keys", () => {
    const { publicKey, privateKey } = generateEd25519KeyPair();
    const payload = Buffer.from("canonical-offer-json", "utf8");
    const sig = signEd25519(privateKey, payload);

    expect(verifyEd25519(publicKey, payload, sig)).toBe(true);
    expect(verifyEd25519(publicKey, Buffer.from("tampered"), sig)).toBe(false);
    expect(verifyEd25519(Buffer.from("corrupted-der-key"), payload, sig)).toBe(false);
  });

  it("produces deterministic SHA-256 token hashes and high-entropy random tokens", () => {
    const tok = randomToken(32);
    expect(tok.length).toBeGreaterThanOrEqual(40);
    expect(tokenHash(tok)).toHaveLength(64);
    expect(tokenHash(tok)).toBe(tokenHash(tok));
  });
});
