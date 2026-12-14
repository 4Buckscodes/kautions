import { eq } from "drizzle-orm";
import { z } from "zod";
import { claims, disputes, users } from "../db/schema";
import { withTx } from "../db/client";
import { ForbiddenError, InvalidStateTransitionError, NotFoundError, ValidationError } from "../errors";
import { ProfileRegistry } from "../profiles/registry";
import { Postings, recordTransaction } from "../ledger/ledger";
import { recordAuditLog } from "../audit/audit";
import { sha256Hex } from "../util/crypto";
import { Outbox } from "../outbox/outbox";
import { parse } from "../escrow/service";
import { assertState, lockEscrow, transition } from "../escrow/state-machine";
import { Messages } from "../escrow/messages";

const uuid = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i, "must be a UUID");

export const adjudicateInput = z.object({
  mediator_id: uuid,
  decision: z.enum(["SPLIT_CUSTOM", "UPHELD_CLAIMANT", "DISMISSED_CLAIMANT"]),
  awarded_holder_kobo: z.number().int().nonnegative(),
  refunded_payer_kobo: z.number().int().nonnegative(),
  rationale: z.string().trim().min(10, "rationale must explain the decision").max(8000),
});

/** Mediator settlement. Amounts must exactly exhaust the contested (held) balance. */
export async function adjudicateDispute(disputeId: string, body: unknown) {
  const input = parse(adjudicateInput, body);
  if (!/^[0-9a-f-]{36}$/i.test(disputeId)) throw new NotFoundError("Dispute");
  return withTx(async (tx) => {
    const [d0] = await tx.select().from(disputes).where(eq(disputes.id, disputeId));
    if (!d0) throw new NotFoundError("Dispute");
    const [c0] = await tx.select().from(claims).where(eq(claims.id, d0.claimId));
    const escrow = await lockEscrow(tx, c0!.escrowId, { kind: "ops" });
    const [dispute] = await tx.select().from(disputes).where(eq(disputes.id, disputeId)).for("update");
    const [claim] = await tx.select().from(claims).where(eq(claims.id, dispute!.claimId)).for("update");
    if (dispute!.resolvedAt) throw new InvalidStateTransitionError("Dispute already adjudicated");
    assertState(escrow, "IN_MEDIATION");

    const [mediator] = await tx.select().from(users).where(eq(users.id, input.mediator_id));
    if (!mediator || !["OPERATOR", "SENIOR_OPERATOR", "ADMIN"].includes(mediator.role)) {
      throw new ForbiddenError("mediator_id must be a Kautions operator");
    }
    if (dispute!.requiresSenior && !["SENIOR_OPERATOR", "ADMIN"].includes(mediator.role)) {
      throw new ForbiddenError("This dispute exceeds the escalation threshold and needs a senior mediator");
    }

    const holderKobo = input.awarded_holder_kobo;
    const payerKobo = input.refunded_payer_kobo;
    if (holderKobo + payerKobo !== escrow.heldBalanceKobo) {
      throw new ValidationError(
        `awarded_holder_kobo + refunded_payer_kobo must equal the held balance (${escrow.heldBalanceKobo})`,
      );
    }
    if (input.decision === "UPHELD_CLAIMANT" && payerKobo !== 0) throw new ValidationError("UPHELD_CLAIMANT awards the full held balance to the holder");
    if (input.decision === "DISMISSED_CLAIMANT" && holderKobo !== 0) throw new ValidationError("DISMISSED_CLAIMANT refunds the full held balance to the payer");
    if (input.decision === "SPLIT_CUSTOM" && (holderKobo === 0 || payerKobo === 0)) {
      throw new ValidationError("SPLIT_CUSTOM needs a non-zero amount for both parties; use UPHELD_CLAIMANT or DISMISSED_CLAIMANT");
    }

    const profile = await ProfileRegistry.load(escrow.profileId, escrow.profileVersion, tx);
    const txIds: string[] = [];
    if (holderKobo > 0) {
      const t = await recordTransaction(
        tx,
        { escrowId: escrow.id, txType: "PAYOUT_HOLDER", amountKobo: holderKobo, recipientId: escrow.holderId, idempotencyKey: `PAYOUT_HOLDER_${escrow.id}_${disputeId}`, status: "PENDING", currency: escrow.currency },
        Postings.releaseToHolder(holderKobo),
      );
      await Outbox.payout(tx, escrow, t.id);
      txIds.push(t.id);
    }
    if (payerKobo > 0) {
      const t = await recordTransaction(
        tx,
        { escrowId: escrow.id, txType: "PAYOUT_PAYER", amountKobo: payerKobo, recipientId: escrow.payerId, idempotencyKey: `PAYOUT_PAYER_${escrow.id}_${disputeId}`, status: "PENDING", currency: escrow.currency },
        Postings.releaseToPayer(payerKobo),
      );
      await Outbox.payout(tx, escrow, t.id);
      txIds.push(t.id);
    }

    const now = new Date();
    const [resolved] = await tx
      .update(disputes)
      .set({ mediatorId: mediator.id, decision: input.decision, awardedHolderKobo: holderKobo, refundedPayerKobo: payerKobo, rationale: input.rationale, resolvedAt: now })
      .where(eq(disputes.id, disputeId))
      .returning();
    await tx.update(claims).set({ state: "RESOLVED" }).where(eq(claims.id, claim!.id));
    const updated = await transition(tx, escrow, "ADJUDICATED_AND_SETTLED", { heldBalanceKobo: 0 });
    await recordAuditLog(tx, {
      escrowId: escrow.id,
      actorId: mediator.id,
      action: "DISPUTE_ADJUDICATED",
      prevState: escrow.state,
      newState: updated.state,
      payload: { disputeId, decision: input.decision, awardedHolderKobo: holderKobo, refundedPayerKobo: payerKobo, rationale_sha256: sha256Hex(input.rationale), transactions: txIds },
    });
    const text = Messages.adjudicated(profile, holderKobo, payerKobo);
    await Outbox.sms(tx, updated, escrow.payerId, "dispute.adjudicated", text);
    await Outbox.sms(tx, updated, escrow.holderId, "dispute.adjudicated", text);
    return { dispute: resolved!, escrow: updated, transaction_ids: txIds };
  });
}
