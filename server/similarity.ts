import crypto from "node:crypto";

/**
 * Normalizes document text using Unicode NFKC folding and whitespace collapsing
 * so formatting differences do not defeat exact or near-duplicate checks.
 */
export function canonicalizeText(text: string, stripNumbers = false): string {
  let normalized = text.normalize("NFKC").toLowerCase();
  if (stripNumbers) {
    normalized = normalized.replace(/\d/g, "");
  }
  return normalized.trim().split(/\s+/).filter(Boolean).join(" ");
}

/**
 * Computes a deterministic SHA-256 content fingerprint over canonicalized offer text.
 */
export function sha256Fingerprint(text: string): string {
  return crypto.createHash("sha256").update(canonicalizeText(text), "utf8").digest("hex");
}

function wordShingles(text: string): string[] {
  const words = canonicalizeText(text).split(" ").filter(Boolean);
  if (words.length === 0) return [""];
  const count = Math.max(1, words.length - 2);
  const out: string[] = [];
  for (let i = 0; i < count; i += 1) {
    out.push(words.slice(i, i + 3).join(" "));
  }
  return out;
}

/**
 * Computes a 64-bit Charikar SimHash over 3-word overlapping shingles.
 * Two offer letters differing in only a few candidate details retain small Hamming distance.
 */
export function simhash64(text: string): bigint {
  const totals = new Array<number>(64).fill(0);
  const counts = new Map<string, number>();
  for (const shingle of wordShingles(text)) {
    counts.set(shingle, (counts.get(shingle) ?? 0) + 1);
  }
  for (const [shingle, count] of counts.entries()) {
    const digest = crypto.createHash("blake2b512").update(shingle, "utf8").digest();
    const value = digest.readBigUInt64BE(0);
    for (let bit = 0; bit < 64; bit += 1) {
      if ((value & (1n << BigInt(bit))) !== 0n) {
        totals[bit] += count;
      } else {
        totals[bit] -= count;
      }
    }
  }
  let result = 0n;
  for (let bit = 0; bit < 64; bit += 1) {
    if (totals[bit] >= 0) {
      result |= 1n << BigInt(bit);
    }
  }
  return result;
}

/**
 * Partitions a 64-bit SimHash into four 16-bit locality-sensitive hashing (LSH) bands.
 * By the pigeonhole principle, any two fingerprints within Hamming distance <= 3 share at least one band.
 */
export function lshBands(value: bigint): [string, string, string, string] {
  return [0, 1, 2, 3].map((idx) => {
    const part = Number((value >> BigInt(idx * 16)) & 0xffffn);
    return `${idx}:${part.toString(16).padStart(4, "0")}`;
  }) as [string, string, string, string];
}

/**
 * Counts differing bit positions between two 64-bit SimHash fingerprints using Kernighan's bit-clear loop.
 */
export function hammingDistance(left: bigint, right: bigint): number {
  let diff = left ^ right;
  let count = 0;
  while (diff !== 0n) {
    diff &= diff - 1n;
    count += 1;
  }
  return count;
}
