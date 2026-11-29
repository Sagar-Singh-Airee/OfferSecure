# STRIDE threat model

| Asset | Threat | Mitigation | Residual risk |
| --- | --- | --- | --- |
| Offer document | Malicious file/parser exploit | Magic validation and encrypted storage before parsing | Full isolated parsing worker still required |
| Account | Credential stuffing | Argon2id, generic failures, backoff lockout | MFA remains incomplete outside demo |
| Compensation | Unauthorized disclosure | Field allowlist, AES-GCM, expiry/revocation, no-store | Server compromise can access master key without KMS |
| Verification | Forged issuer status | Ed25519 canonical JSON signing; revoked key/offer status | Signature proves issuance, not employer intent |
| Blacklist | Defamation / abuse | Evidence hash, independent moderator gates, restricted visibility | IP/device independence collection is incomplete |
| Audit | Repudiation / alteration | Prev-hash plus row-hash verification | Trigger-level immutable storage remains incomplete |
| Public verify | Identifier enumeration | Unguessable token policy and a bounded public-verification rate limit | Multi-instance deployments need a shared edge limiter |
