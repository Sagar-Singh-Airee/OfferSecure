"""Deterministic canonical document fingerprints and LSH keys.

Exact hashing is O(n) in text size. SimHash construction is O(n) in shingles;
candidate retrieval via the four stored 16-bit bands is O(1) expected before a
small Hamming-distance comparison set.
"""

from __future__ import annotations

import hashlib
import re
import unicodedata
from collections import Counter


def canonicalize_text(text: str, strip_numbers: bool = False) -> str:
    """Normalize text consistently, optionally removing identifying numbers."""
    normalized = unicodedata.normalize("NFKC", text).lower()
    if strip_numbers:
        normalized = re.sub(r"\d", "", normalized)
    return " ".join(normalized.split())


def sha256_fingerprint(text: str) -> str:
    """Return an exact canonical document hash."""
    return hashlib.sha256(canonicalize_text(text).encode("utf-8")).hexdigest()


def _shingles(text: str) -> list[str]:
    words = canonicalize_text(text).split()
    return [" ".join(words[index : index + 3]) for index in range(max(1, len(words) - 2))]


def simhash64(text: str) -> int:
    """Return a stable, unsigned 64-bit SimHash over word 3-shingles."""
    totals = [0] * 64
    for shingle, count in Counter(_shingles(text)).items():
        value = int.from_bytes(hashlib.blake2b(shingle.encode(), digest_size=8).digest(), "big")
        for bit in range(64):
            totals[bit] += count if value & (1 << bit) else -count
    return sum(1 << bit for bit, total in enumerate(totals) if total >= 0)


def lsh_bands(value: int) -> tuple[str, str, str, str]:
    """Split a SimHash into four 16-bit keys for indexed candidate lookup."""
    return tuple(f"{index}:{(value >> (index * 16)) & 0xffff:04x}" for index in range(4))  # type: ignore[return-value]


def hamming_distance(left: int, right: int) -> int:
    """Return the number of changed bits between two unsigned fingerprints."""
    return (left ^ right).bit_count()
