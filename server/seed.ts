import crypto from "node:crypto";
import type { Role } from "../shared/constants.js";
import type { AppSettings } from "./config.js";
import { encryptEnvelope, generateEd25519KeyPair, hashPassword, randomToken } from "./crypto.js";
import type { Company } from "./models.js";
import type { AppStore } from "./store.js";

function ensureDemoCompany(appStore: AppStore, settings: AppSettings): Company {
  const existing = appStore.findCompanyByDomain("acme.com");
  if (existing) return existing;

  const { publicKey, privateKey } = generateEd25519KeyPair();
  const company: Company = {
    id: crypto.randomUUID(),
    name: "Acme Corp",
    domain: "acme.com",
    public_key: publicKey,
    encrypted_private_key: encryptEnvelope(privateKey, settings, Buffer.from("acme.com")),
    key_revoked: false,
    key_version: 1,
    previous_public_keys: [],
    domain_verified: settings.env === "demo",
    dns_verification_token: randomToken(16),
    created_at: new Date(),
  };
  appStore.addCompany(company);
  return company;
}

async function ensureDemoUsers(appStore: AppStore, companyId: string): Promise<void> {
  const demoAccounts: Array<[string, Role, string | null]> = [
    ["alice@example.test", "CANDIDATE", null],
    ["hr@acme.test", "HR_ADMIN", companyId],
    ["verifier@example.test", "VERIFIER", null],
    ["moderator@example.test", "MODERATOR", null],
    ["admin@example.test", "SYSTEM_ADMIN", null],
  ];

  const missingAccounts = demoAccounts.filter(([email]) => !appStore.findUserByEmail(email));
  if (missingAccounts.length === 0) return;

  const demoHash = await hashPassword("demo-password-change-me");
  for (const [email, role, linkedCompanyId] of missingAccounts) {
    appStore.addUser({
      id: crypto.randomUUID(),
      email,
      firebase_uid: null,
      password_hash: demoHash,
      role,
      company_id: linkedCompanyId,
      failed_logins: 0,
      locked_until: null,
      created_at: new Date(),
    });
  }
}

/**
 * Seeds default Acme Corp issuer keys and demonstration role accounts outside production.
 */
export async function seedDemoAccountsAndCompany(appStore: AppStore, settings: AppSettings): Promise<void> {
  if (settings.env === "production") {
    return;
  }
  const company = ensureDemoCompany(appStore, settings);
  await ensureDemoUsers(appStore, company.id);
}
