import { z } from "zod";
import { eq } from "drizzle-orm";
import { escrows, type Escrow } from "../db/schema";
import { withTx } from "../db/client";
import { InvalidStateTransitionError } from "../errors";
import { recordAuditLog } from "../audit/audit";
import { parse } from "../escrow/service";
import { lockEscrow } from "../escrow/state-machine";
import { sha256Hex } from "../util/crypto";

export const holdInput = z
  .object({ hold: z.boolean(), reason: z.string().trim().max(1000).optional() })
  .refine((v) => !v.hold || (v.reason?.length ?? 0) >= 5, { message: "a reason of at least 5 characters is required to place a hold", path: ["reason"] });

/**
 * Places or releases a legal hold that blocks all retention removal for one escrow.
 * `actorId` is the signed-in operator (null for the machine API key, which has no personal identity).
 */
export async function setRetentionHold(escrowId: string, body: unknown, actorId: string | null = null): Promise<Escrow> {
  const input = parse(holdInput, body);
  return withTx(async (tx) => {
    const e = await lockEscrow(tx, escrowId, { kind: "ops" });
    if (input.hold && e.piiPurgedAt) {
      throw new InvalidStateTransitionError("Personal data was already removed under the retention policy; a hold can no longer protect it");
    }
    const [row] = await tx
      .update(escrows)
      .set({ retentionHold: input.hold, retentionHoldReason: input.hold ? input.reason! : null, retentionHoldAt: input.hold ? new Date() : null })
      .where(eq(escrows.id, escrowId))
      .returning();
    await recordAuditLog(tx, {
      escrowId,
      actorId,
      action: input.hold ? "RETENTION_HOLD_PLACED" : "RETENTION_HOLD_RELEASED",
      prevState: e.state,
      newState: e.state,
      payload: input.hold ? { reason_sha256: sha256Hex(input.reason!) } : {},
    });
    return row!;
  });
}
