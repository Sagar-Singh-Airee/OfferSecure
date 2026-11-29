# ADR 001: Ed25519 issuer signatures, not blockchain

We use Ed25519 signatures over canonical offer JSON. The verifier needs a direct, revocable assurance that a registered company key signed a specific offer; a replicated ledger neither establishes employer identity nor improves consent. Ed25519 is compact, fast, well-supported by `cryptography`, and supports ordinary key rotation/revocation. Audit chaining supplies tamper-evidence for our database events.
