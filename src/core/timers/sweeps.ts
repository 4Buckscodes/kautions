// Scheduled workers. Each due item is processed in its own transaction under the escrow row lock,
// re-checking its state, so sweeps are safe to run concurrently and repeatedly.
import { and, eq, lte } from "drizzle-orm";
import { claims, disputes, escrows } from "../db/schema";
import { getDb, withTx } from "../db/client";
import { ProfileRegistry } from "../profiles/registry";
import { Postings, recordTransaction } from "../ledger/ledger";
import { recordAuditLog } from "../audit/audit";
import { Outbox, flushOutbox } from "../outbox/outbox";
import { lockEscrow, transition } from "../escrow/state-machine";
import { Messages } from "../escrow/messages";
import { requiresSeniorMediator } from "../claims/service";
import { revokeSmsClaimTokenInTx } from "../claims/sms-tokens";
import { log } from "../util/log";
import { reconcilePendingPayments } from "../payments/events";

/** Claim window elapsed with no claim filed: refund the full deposit (REFUNDED_FULL). */
export async function sweepExpiredClaimWindows(now = new Date()): Promise<number> {
  const due = await getDb()
    .select({ id: escrows.id })
    .from(escrows)
    .where(and(eq(escrows.state, "CLAIM_WINDOW_OPEN"), lte(escrows.claimDeadlineAt, now)))
    .limit(500);
  let n = 0;
  for (const { id } of due) {
    const done = await withTx(async (tx) => {
      const escrow = await lockEscrow(tx, id, { kind: "system" });
      if (escrow.state !== "CLAIM_WINDOW_OPEN" || !escrow.claimDeadlineAt || escrow.claimDeadlineAt > now) return false;
      const profile = await ProfileRegistry.load(escrow.profileId, escrow.profileVersion, tx);
      const amount = escrow.heldBalanceKobo;
      const t = await recordTransaction(
        tx,
        { escrowId: escrow.id, txType: "FULL_REFUND", amountKobo: amount, recipientId: escrow.payerId, idempotencyKey: `FULL_REFUND_${escrow.id}`, status: "PENDING", currency: escrow.currency },
        Postings.releaseToPayer(amount),
      );
      await Outbox.payout(tx, escrow, t.id);
      const updated = await transition(tx, escrow, "REFUNDED_FULL", { heldBalanceKobo: 0 });
      await recordAuditLog(tx, {
        escrowId: escrow.id,
        actorId: null,
        action: "CLAIM_WINDOW_EXPIRED_FULL_REFUND",
        prevState: escrow.state,
        newState: updated.state,
        payload: { refundKobo: amount, transactionId: t.id, deadline: escrow.claimDeadlineAt.toISOString() },
      });
      await Outbox.sms(tx, updated, escrow.payerId, "escrow.refunded", Messages.windowExpiredRefund(profile, amount));
      return true;
    });
    if (done) n++;
  }
  if (n) log.info("sweep.claim_windows_expired", { count: n });
  return n;
}

/**
 * The Inviolable Silence Rule: an unanswered claim NEVER resolves in the holder's favour. It moves
 * to IN_MEDIATION with a dispute awaiting an operator, and no money moves.
 */
export async function sweepSilentClaims(now = new Date()): Promise<number> {
  const due = await getDb()
    .select({ id: claims.id, escrowId: claims.escrowId })
    .from(claims)
    .where(and(eq(claims.state, "FILED"), lte(claims.responseDeadlineAt, now)))
    .limit(500);
  let n = 0;
  for (const { id, escrowId } of due) {
    const done = await withTx(async (tx) => {
      const escrow = await lockEscrow(tx, escrowId, { kind: "system" });
      const [claim] = await tx.select().from(claims).where(eq(claims.id, id)).for("update");
      if (!claim || claim.state !== "FILED" || claim.responseDeadlineAt > now || escrow.state !== "CLAIM_PENDING_RESPONSE") return false;
      const profile = await ProfileRegistry.load(escrow.profileId, escrow.profileVersion, tx);
      await tx.update(claims).set({ state: "ESCALATED_SILENCE" }).where(eq(claims.id, claim.id));
      await revokeSmsClaimTokenInTx(tx, claim.id, now);
      const [dispute] = await tx
        .insert(disputes)
        .values({ claimId: claim.id, openedReason: "PAYER_SILENCE", requiresSenior: requiresSeniorMediator(profile, claim.claimedAmountKobo, escrow.amountKobo) })
        .returning();
      const updated = await transition(tx, escrow, "IN_MEDIATION");
      await recordAuditLog(tx, {
        escrowId: escrow.id,
        actorId: null,
        action: "CLAIM_ESCALATED_SILENCE",
        prevState: escrow.state,
        newState: updated.state,
        payload: { claimId: claim.id, disputeId: dispute!.id, responseDeadline: claim.responseDeadlineAt.toISOString() },
      });
      await Outbox.webhook(
        tx,
        updated,
        "dispute.opened",
        { escrow_id: escrow.id, claim_id: claim.id, dispute_id: dispute!.id, reason: "payer_silence", requires_senior_mediator: dispute!.requiresSenior, funds_moved: false },
        { priority: "high" },
      );
      await Outbox.opsAlert(
        tx,
        updated,
        "dispute.payer_silence",
        `Payer did not respond to claim ${claim.id}. An operator must evaluate the evidence before any funds move.`,
        "high",
      );
      await Outbox.sms(tx, updated, escrow.payerId, "dispute.payer_silence", Messages.silenceEscalated(profile));
      return true;
    });
    if (done) n++;
  }
  if (n) log.warn("sweep.claims_escalated_silence", { count: n });
  return n;
}

export async function runAllSweeps(now = new Date()) {
  const refunded = await sweepExpiredClaimWindows(now);
  const escalated = await sweepSilentClaims(now);
  const outbox = await flushOutbox();
  const payments = await reconcilePendingPayments(now);
  return { refunded, escalated, outbox, payments };
}
