import crypto from "node:crypto";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import type { AppSettings } from "./config.js";

const OS2_MAGIC = Buffer.from("OS2\0", "ascii");

/**
 * Hashes a user password asynchronously with bcrypt (cost 10) to avoid blocking the Node event loop.
 */
export async function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, 10);
}

/**
 * Verifies a plaintext candidate password against a stored bcrypt hash cleanly.
 */
export async function verifyPassword(passwordHash: string, password: string): Promise<boolean> {
  try {
    return await bcrypt.compare(password, passwordHash);
  } catch {
    // Reject malformed bcrypt hashes cleanly instead of throwing during auth checks
    return false;
  }
}

/**
 * Issues a short-lived HS256 access JWT bound to subject ID, role, and a unique token ID.
 */
export function issueAccessToken(subject: string, role: string, settings: AppSettings): string {
  return jwt.sign(
    {
      sub: subject,
      role,
      jti: crypto.randomBytes(16).toString("hex"),
    },
    settings.jwtSecret,
    {
      algorithm: "HS256",
      expiresIn: settings.accessTokenMinutes * 60,
    },
  );
}

/**
 * Verifies an HS256 access token and returns its validated subject and role claims.
 */
export function decodeAccessToken(token: string, settings: AppSettings): { sub: string; role: string } {
  const payload = jwt.verify(token, settings.jwtSecret, { algorithms: ["HS256"] });
  if (typeof payload === "string" || !payload.sub || !payload.role) {
    throw new Error("Invalid token payload");
  }
  return { sub: String(payload.sub), role: String(payload.role) };
}

/**
 * Generates a URL-safe cryptographically random token from Node's CSPRNG.
 */
export function randomToken(bytesCount = 32): string {
  return crypto.randomBytes(bytesCount).toString("base64url");
}

/**
 * Computes a deterministic lowercase SHA-256 hex digest for UTF-8 strings such as
 * sender identifiers, domains, and bearer/refresh tokens stored at rest.
 */
export function sha256Hex(value: string): string {
  return crypto.createHash("sha256").update(value, "utf8").digest("hex");
}

/**
 * Computes a deterministic SHA-256 hex digest for storing refresh/consent tokens at rest without raw secrets.
 */
export function tokenHash(token: string): string {
  return sha256Hex(token);
}

/**
 * Encrypts plaintext using AES-256-GCM with a fresh 96-bit IV and optional AAD binding.
 */
export function encrypt(plaintext: Buffer, key: Buffer, associatedData: Buffer = Buffer.alloc(0)): Buffer {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  if (associatedData.length > 0) {
    cipher.setAAD(associatedData);
  }
  const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, tag, encrypted]);
}

/**
 * Decrypts AES-256-GCM payloads and rejects any AAD or authentication tag mismatch.
 */
export function decrypt(ciphertext: Buffer, key: Buffer, associatedData: Buffer = Buffer.alloc(0)): Buffer {
  const iv = ciphertext.subarray(0, 12);
  const tag = ciphertext.subarray(12, 28);
  const encrypted = ciphertext.subarray(28);
  const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
  if (associatedData.length > 0) {
    decipher.setAAD(associatedData);
  }
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(encrypted), decipher.final()]);
}

/**
 * Seals data using the active key ID in an OS2 versioned envelope:
 * `[OS2\0 (4B)][keyIdLen (1B)][keyId UTF-8][iv (12B)][tag (16B)][ciphertext]`,
 * binding both the key ID and caller AAD into AES-GCM authenticated data to block key-ID substitution.
 */
export function encryptEnvelope(
  plaintext: Buffer,
  settings: Pick<AppSettings, "activeKeyId" | "keyRing" | "masterKeyBytes">,
  associatedData: Buffer = Buffer.alloc(0),
): Buffer {
  const keyId = settings.activeKeyId || "v1";
  const keyIdBuf = Buffer.from(keyId, "utf8");
  if (keyIdBuf.length === 0 || keyIdBuf.length > 64) {
    throw new Error("Active master key ID must be 1..64 bytes.");
  }
  const key = settings.keyRing.get(keyId) ?? settings.masterKeyBytes;
  const aad = Buffer.concat([OS2_MAGIC, keyIdBuf, associatedData]);
  const sealed = encrypt(plaintext, key, aad);
  return Buffer.concat([OS2_MAGIC, Buffer.from([keyIdBuf.length]), keyIdBuf, sealed]);
}

/**
 * Decrypts OS2 key-ring envelopes using the recorded key ID, or falls back cleanly to legacy v1 ciphertexts.
 */
export function decryptEnvelope(
  payload: Buffer,
  settings: Pick<AppSettings, "keyRing" | "masterKeyBytes">,
  associatedData: Buffer = Buffer.alloc(0),
): Buffer {
  if (payload.length >= 34 && payload.subarray(0, 4).equals(OS2_MAGIC)) {
    const keyIdLen = payload[4];
    if (keyIdLen > 0 && payload.length >= 5 + keyIdLen + 28) {
      const keyIdBuf = payload.subarray(5, 5 + keyIdLen);
      const keyId = keyIdBuf.toString("utf8");
      const key = settings.keyRing.get(keyId);
      if (!key) {
        throw new Error(`Unknown master encryption key ID '${keyId}'.`);
      }
      const sealed = payload.subarray(5 + keyIdLen);
      const aad = Buffer.concat([OS2_MAGIC, keyIdBuf, associatedData]);
      return decrypt(sealed, key, aad);
    }
  }
  const fallbackKey = settings.keyRing.get("v1") ?? settings.masterKeyBytes;
  return decrypt(payload, fallbackKey, associatedData);
}

/**
 * Generates an Ed25519 keypair encoded in DER SPKI (public) and PKCS#8 (private) formats.
 */
export function generateEd25519KeyPair(): { publicKey: Buffer; privateKey: Buffer } {
  const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519", {
    publicKeyEncoding: { type: "spki", format: "der" },
    privateKeyEncoding: { type: "pkcs8", format: "der" },
  });
  return { publicKey, privateKey };
}

/**
 * Signs a canonical offer payload using the company's Ed25519 private key.
 */
export function signEd25519(privateKeyDer: Buffer, payload: Buffer): Buffer {
  const keyObj = crypto.createPrivateKey({ key: privateKeyDer, format: "der", type: "pkcs8" });
  return crypto.sign(null, payload, keyObj);
}

/**
 * Verifies an Ed25519 signature against a DER SPKI public key, returning false cleanly on malformed keys.
 */
export function verifyEd25519(publicKeyDer: Buffer, payload: Buffer, signature: Buffer): boolean {
  try {
    const keyObj = crypto.createPublicKey({ key: publicKeyDer, format: "der", type: "spki" });
    return crypto.verify(null, payload, keyObj, signature);
  } catch {
    // Malformed DER keys or signature buffers must fail closed as unverified
    return false;
  }
}
