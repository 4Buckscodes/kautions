// Tamper-evident audit log: each row's payload_hash chains the previous row's hash for the same
// escrow, so editing or deleting any historical row breaks verification of every later row.
import { asc, desc, eq } from "drizzle-orm";
import { auditLogs } from "../db/schema";
import type { Executor, Tx } from "../db/client";
import { canonicalJson, sha256Hex } from "../util/crypto";

export type AuditInput = {
  escrowId: string;
  actorId: string | null;
  action: string;
  prevState: string | null;
  newState: string | null;
  payload: Record<string, unknown>;
};

function entryHash(prevHash: string | null, e: AuditInput): string {
  return sha256Hex(
    canonicalJson({
      prev_hash: prevHash,
      escrow_id: e.escrowId,
      actor_id: e.actorId,
      action: e.action,
      prev_state: e.prevState,
      new_state: e.newState,
      payload: e.payload,
    }),
  );
}

/** Caller must hold the escrow row lock so the chain is extended serially. */
export async function recordAuditLog(tx: Tx, e: AuditInput): Promise<void> {
  const [last] = await tx
    .select({ hash: auditLogs.payloadHash })
    .from(auditLogs)
    .where(eq(auditLogs.escrowId, e.escrowId))
    .orderBy(desc(auditLogs.id))
    .limit(1);
  const prevHash = last?.hash ?? null;
  const payload = JSON.parse(canonicalJson(e.payload)) as Record<string, unknown>;
  await tx.insert(auditLogs).values({
    escrowId: e.escrowId,
    actorId: e.actorId,
    action: e.action,
    prevState: e.prevState,
    newState: e.newState,
    prevHash,
    payloadJson: payload,
    payloadHash: entryHash(prevHash, { ...e, payload }),
  });
}

export async function verifyAuditChain(db: Executor, escrowId: string): Promise<{ valid: boolean; entries: number; brokenAtId?: number }> {
  const rows = await db.select().from(auditLogs).where(eq(auditLogs.escrowId, escrowId)).orderBy(asc(auditLogs.id));
  let prev: string | null = null;
  for (const r of rows) {
    const expected = entryHash(prev, {
      escrowId: r.escrowId,
      actorId: r.actorId,
      action: r.action,
      prevState: r.prevState,
      newState: r.newState,
      payload: r.payloadJson as Record<string, unknown>,
    });
    if (r.prevHash !== prev || r.payloadHash !== expected) return { valid: false, entries: rows.length, brokenAtId: r.id };
    prev = r.payloadHash;
  }
  return { valid: true, entries: rows.length };
}
