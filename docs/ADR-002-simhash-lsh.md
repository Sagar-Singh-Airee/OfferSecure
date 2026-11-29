# ADR 002: SimHash plus LSH for duplicate candidates

Exact hashes provide O(n) canonicalization and constant-time equality. A 64-bit SimHash of three-word shingles identifies likely near-duplicates; each new offer persists four indexed 16-bit band rows, keeping expected candidate lookup O(1) before exact Hamming comparison. The query retains a one-band fallback for offers created by an older demo schema. The candidate result remains a risk signal, never a fraud verdict.
