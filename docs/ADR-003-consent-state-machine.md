# ADR 003: One-way consent state

Consent is `ACTIVE` then only `REVOKED` or `EXPIRED`. It cannot be reactivated; a new disclosure needs a new consent record. The server serializes from an explicit approved field list and never sends then deletes unwanted fields. Tokens are random capabilities and only SHA-256 token hashes are persisted.
