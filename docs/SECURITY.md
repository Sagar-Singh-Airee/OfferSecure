# Security engineering notes

This is engineering documentation, not a compliance certification.

| Area | Implemented control | Current boundary |
| --- | --- | --- |
| Passwords | Async `bcryptjs` (cost 10); generic login errors and exponential brute-force lockout (`auth.locked` audit) | MFA remains a production requirement |
| Authentication | Short-lived HS256 JWT (15m) in client memory; `HttpOnly` rotating refresh cookies (`/auth`-scoped) with replay detection & origin checks | Organization SAML/OIDC SSO is not yet present |
| Authorization | Server-side role allowlists (`requireRoles`), owner-scoped `404` offer reads (`getOwnedOffer`), and company-domain-scoped HR appeal checks | Full enterprise custom-role policy engine is out of scope |
| Uploads | 5 MB cap, magic-byte validation (PDF/PNG/JPEG), active PDF `/JavaScript` and `/Encrypt` rejection, bounded `zlib` inflate (2 MB cap), encrypted bytes at rest | External AV/sandbox scanning remains an infrastructure boundary |
| Data confidentiality | AES-256-GCM via `OS2` versioned key-ring envelopes (`MASTER_KEYS`) with per-owner AAD; SHA-256 hashes only for refresh/consent tokens | Cloud KMS wrapping is documented as a deployment adapter |
| Sharing | Strict Zod field allowlist, 30-day max expiry, view cap, instant `410` revocation, `Cache-Control: no-store` | Optional recipient OTP verification is out of scope |
| Headers & CORS | Strict origin-allowlist CORS (no wildcard on credentialed routes), CSP, HSTS, `nosniff`, `Referrer-Policy`, `Permissions-Policy` | Production TLS termination must enforce HTTPS |
| Abuse controls | Rolling 60-second rate limiters with periodic memory pruning across auth, verify, and sensitive endpoints (`429` + `Retry-After`) | Multi-instance deployments should back rate limiting with Redis/Cloud Armor |
| Audit | SHA-256 hash-chained append-only audit log with tamper detection (`GET /audit/verify`), storing digests/IDs instead of raw compensation/PII | External immutable log sink is a deployment concern |
| Moderation review | Encrypted report narratives/evidence decrypt only for an independent moderator via authenticated `no-store` responses; every read is audit logged | Long-term retention purge policy depends on deployment storage |

## ASVS/OWASP priorities

All request parameters and JSON bodies are validated with strict Zod schemas; `safeParseJsonObject` strips `__proto__`, `constructor`, and `prototype` keys; React binds untrusted text safely without raw HTML injection; production startup (`ENV=production`) fails closed if default demo `JWT_SECRET` or `MASTER_KEY` values are present.
