# Security engineering notes

This is engineering documentation, not a compliance certification.

| Area | Implemented control | Current boundary |
| --- | --- | --- |
| Passwords | Argon2id via `argon2-cffi`; generic login errors and progressive lockout | MFA remains a production requirement |
| Authentication | Short-lived HS256 JWT, algorithms pinned to HS256; rotating, revocable HTTP-only refresh sessions | Key rotation and organization SSO are not yet present |
| Authorization | Role allowlists at service/route dependencies; owner-scoped offer reads | Full endpoint-role matrix is still required |
| Uploads | Size and magic-byte validation; active/encrypted PDF rejection; encrypted bytes at rest | Page counting, metadata stripping, sandbox parser and ClamAV port are incomplete |
| Data confidentiality | AES-256-GCM for offer blobs, consent values, and new report narratives/evidence; share token hashes only | Per-user wrapped keys/KMS integration is incomplete |
| Sharing | Exact allowlist serializer, expiry/revocation, view cap, `no-store` | Recipient OTP is incomplete |
| Headers | CSP, HSTS, nosniff, referrer and permissions policy | Production TLS termination must enforce HTTPS |
| Abuse controls | Auth, share, offer, report, moderation, blacklist, and public verification endpoints have bounded rolling limits; dynamic URL IDs cannot create a new bucket | A multi-instance deployment must replace the in-memory limiter with Cloud Armor/shared Memorystore policy |
| Audit | Hash-chained event log, with IDs/digests instead of compensation/PII | DB trigger protection and retention purge job are incomplete |
| Moderation review | Report material decrypts only for an independent moderator through an authenticated `no-store` response; each read is audit logged | A production case-management UI needs access logging review and retention policy |

## ASVS/OWASP priorities

Input schemas reject unknown properties; the ORM parameterizes database operations; React must never use raw HTML insertion; browser cookies are Secure/HTTP-only/SameSite strict. Production startup rejects demo secrets, SQLite, insecure cookies, wildcard CORS, and non-HTTPS CORS origins. DNS and URL fetches must remain behind an SSRF-safe resolver adapter.
