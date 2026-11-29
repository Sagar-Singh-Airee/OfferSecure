import crypto from "node:crypto";
import { describe, expect, it } from "vitest";
import { getSettings } from "../config.js";
import {
  decodeAccessToken,
  decrypt,
  encrypt,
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
  it("hashes and verifies passwords asynchronously with bcrypt", async () => {
    const hash = await hashPassword("correct-horse-battery-staple");
    expect(hash).not.toContain("correct-horse-battery-staple");
    expect(await verifyPassword(hash, "correct-horse-battery-staple")).toBe(true);
    expect(await verifyPassword(hash, "wrong-password")).toBe(false);
  });

  it("issues and verifies HS256 JWT access tokens and rejects tampered tokens", () => {
    const settings = getSettings();
    const token = issueAccessToken("user-123", "CANDIDATE", settings);
    const claims = decodeAccessToken(token, settings);
    expect(claims).toEqual({ sub: "user-123", role: "CANDIDATE" });

    const parts = token.split(".");
    const tampered = `${parts[0]}.${parts[1]}.${parts[2].slice(0, -2)}AA`;
    expect(() => decodeAccessToken(tampered, settings)).toThrow();
  });

  it("encrypts and decrypts AES-256-GCM with strict AAD binding", () => {
    const key = crypto.randomBytes(32);
    const aad = Buffer.from("owner-uuid-1");
    const ciphertext = encrypt(Buffer.from("sensitive salary payload", "utf8"), key, aad);

    expect(decrypt(ciphertext, key, aad).toString("utf8")).toBe("sensitive salary payload");
    expect(() => decrypt(ciphertext, key, Buffer.from("wrong-owner"))).toThrow();
  });

  it("signs and verifies Ed25519 payloads", () => {
    const { publicKey, privateKey } = generateEd25519KeyPair();
    const payload = Buffer.from("canonical-offer-json", "utf8");
    const sig = signEd25519(privateKey, payload);

    expect(verifyEd25519(publicKey, payload, sig)).toBe(true);
    expect(verifyEd25519(publicKey, Buffer.from("tampered"), sig)).toBe(false);
  });

  it("produces deterministic SHA-256 token hashes and high-entropy random tokens", () => {
    const tok = randomToken(32);
    expect(tok.length).toBeGreaterThanOrEqual(40);
    expect(tokenHash(tok)).toHaveLength(64);
    expect(tokenHash(tok)).toBe(tokenHash(tok));
  });
});
