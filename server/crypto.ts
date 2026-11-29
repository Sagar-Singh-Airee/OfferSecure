import crypto from "node:crypto";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import type { AppSettings } from "./config.js";

const OS2_MAGIC = Buffer.from("OS2\0", "ascii");

export async function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, 10);
}

export async function verifyPassword(passwordHash: string, password: string): Promise<boolean> {
  try {
    return await bcrypt.compare(password, passwordHash);
  } catch {
    return false;
  }
}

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

export function decodeAccessToken(token: string, settings: AppSettings): { sub: string; role: string } {
  const payload = jwt.verify(token, settings.jwtSecret, { algorithms: ["HS256"] });
  if (typeof payload === "string" || !payload.sub || !payload.role) {
    throw new Error("Invalid token payload");
  }
  return { sub: String(payload.sub), role: String(payload.role) };
}

export function randomToken(bytesCount = 32): string {
  return crypto.randomBytes(bytesCount).toString("base64url");
}

export function tokenHash(token: string): string {
  return crypto.createHash("sha256").update(token, "utf8").digest("hex");
}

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

export function generateEd25519KeyPair(): { publicKey: Buffer; privateKey: Buffer } {
  const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519", {
    publicKeyEncoding: { type: "spki", format: "der" },
    privateKeyEncoding: { type: "pkcs8", format: "der" },
  });
  return { publicKey, privateKey };
}

export function signEd25519(privateKeyDer: Buffer, payload: Buffer): Buffer {
  const keyObj = crypto.createPrivateKey({ key: privateKeyDer, format: "der", type: "pkcs8" });
  return crypto.sign(null, payload, keyObj);
}

export function verifyEd25519(publicKeyDer: Buffer, payload: Buffer, signature: Buffer): boolean {
  try {
    const keyObj = crypto.createPublicKey({ key: publicKeyDer, format: "der", type: "spki" });
    return crypto.verify(null, payload, keyObj, signature);
  } catch {
    return false;
  }
}
