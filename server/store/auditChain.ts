import { sha256Hex } from "../crypto.js";
import type { AuditEvent } from "../models.js";

const GENESIS_HASH = "0".repeat(64);

/**
 * Produces deterministic canonical JSON with lexicographically ordered payload keys.
 */
export function canonicalAuditPayload(
  eventType: string,
  actorId: string | null,
  payload: Record<string, string>,
): string {
  const sortedPayload: Record<string, string> = {};
  for (const key of Object.keys(payload).sort()) {
    sortedPayload[key] = payload[key];
  }
  return JSON.stringify({
    actor_id: actorId,
    event_type: eventType,
    payload: sortedPayload,
  });
}

/**
 * Computes the chained SHA-256 digest linking the previous row hash and canonical event body.
 */
export function computeAuditHash(previousHash: string, canonicalPayload: string): string {
  return sha256Hex(previousHash + canonicalPayload);
}

/**
 * Builds the next tamper-evident audit entry linked to the current chain tail.
 */
export function createAuditEvent(
  existingEvents: readonly AuditEvent[],
  actorId: string | null,
  eventType: string,
  payload: Record<string, string>,
): AuditEvent {
  const previousHash =
    existingEvents.length > 0 ? existingEvents[existingEvents.length - 1].row_hash : GENESIS_HASH;
  const canonical = canonicalAuditPayload(eventType, actorId, payload);
  return {
    id: existingEvents.length + 1,
    actor_id: actorId,
    event_type: eventType,
    payload_json: canonical,
    prev_hash: previousHash,
    row_hash: computeAuditHash(previousHash, canonical),
    created_at: new Date(),
  };
}

/**
 * Verifies contiguous IDs, prev_hash pointers, and SHA-256 links across the full audit log.
 */
export function verifyAuditChainEvents(auditEvents: readonly AuditEvent[]): {
  valid: boolean;
  first_broken_id: number | null;
  checked: number;
} {
  let previous = GENESIS_HASH;
  let expectedId = 1;
  for (const event of auditEvents) {
    if (
      event.id !== expectedId ||
      event.prev_hash !== previous ||
      event.row_hash !== computeAuditHash(previous, event.payload_json)
    ) {
      return { valid: false, first_broken_id: event.id, checked: expectedId };
    }
    previous = event.row_hash;
    expectedId += 1;
  }
  return { valid: true, first_broken_id: null, checked: auditEvents.length };
}
