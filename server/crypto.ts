import crypto from "node:crypto";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import type { AppSettings } from "./config.js";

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
