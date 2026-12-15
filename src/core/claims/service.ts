import { eq } from "drizzle-orm";
import { z } from "zod";
import { claims, disputes, smsClaimTokens, type Claim, type Escrow } from "../db/schema";
import { withTx, type Tx } from "../db/client";
import { ForbiddenError, InvalidStateTransitionError, NotFoundError, UnauthorizedError, ValidationError } from "../errors";
import { ProfileRegistry } from "../profiles/registry";
import type { ProfileConfig } from "../profiles/schema";
import { Postings, recordTransaction } from "../ledger/ledger";
import { recordAuditLog } from "../audit/audit";
import { Outbox } from "../outbox/outbox";
import { attachToClaim } from "../evidence/service";
import { linkCode, smsClaimLink } from "../access";
import { newSmsClaimToken, revokeSmsClaimTokenInTx, verifySmsClaimToken } from "./sms-tokens";
import { parse } from "../escrow/service";
import { assertActingUser, assertState, lockEscrow, transition, type Actor } from "../escrow/state-machine";
import { Messages } from "../escrow/messages";

const uuid = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i, "must be a UUID");
const HOUR = 3_600_000;

export const fileClaimInput = z.object({
  filer_id: uuid,
  reason_code: z.string().min(1).max(64),
  amount_kobo: z.number().int().positive(),
  description: z.string().trim().min(1).max(4000),
  evidence_ids: z.array(uuid).max(50).default([]),
});

/** Whether a claim must be decided by a senior mediator, per the pinned profile's escalation rules. */
export function requiresSeniorMediator(profile: ProfileConfig, claimedKobo: number, depositKobo: number): boolean {
  const r = profile.escalation_rules;
  return claimedKobo >= r.senior_mediator_amount_kobo || claimedKobo * 100 >= r.senior_mediator_percent_of_deposit * depositKobo;
}

/**
 * Files a claim and, in the same serializable transaction, releases every unit of the deposit that
 * is not being claimed back to the payer (spec section 6 "Atomic Partial Release").
 */
export async function fileClaim(actor: Actor, escrowId: string, body: unknown) {
  const input = parse(fileClaimInput, body);
  assertActingUser(actor, input.filer_id);
  return withTx(async (tx) => {
    // 1. Row lock
    const escrow = await lockEscrow(tx, escrowId, actor);
    assertState(escrow, "CLAIM_WINDOW_OPEN");
    if (escrow.claimDeadlineAt && escrow.claimDeadlineAt.getTime() <= Date.now()) {
      throw new InvalidStateTransitionError("The claim window has closed");
    }
    if (input.filer_id !== escrow.holderId) throw new ForbiddenError("Only the deposit holder can file a claim");
    const profile = await ProfileRegistry.load(escrow.profileId, escrow.profileVersion, tx);
    const reason = profile.claim_reason_taxonomy.find((r) => r.code === input.reason_code);
    if (!reason) {
      throw new ValidationError("reason_code is not in this profile's claim taxonomy", {
        allowed: profile.claim_reason_taxonomy.map((r) => r.code),
      });
    }
    const existing = await tx.select({ id: claims.id }).from(claims).where(eq(claims.escrowId, escrow.id)).limit(1);
    if (existing.length && !profile.feature_flags.allow_multiple_claims) {
      throw new InvalidStateTransitionError("A claim has already been filed for this escrow");
    }
    const claimedKobo = input.amount_kobo;
    if (claimedKobo > escrow.heldBalanceKobo) throw new ValidationError("Claimed amount exceeds available held balance");
    const uncontestedKobo = escrow.heldBalanceKobo - claimedKobo;

    // 2. Claim record (response window from the pinned profile)
    const responseDeadline = new Date(Date.now() + profile.time_windows.payer_response_window_hours * HOUR);
    const [claim] = await tx
      .insert(claims)
      .values({
        escrowId: escrow.id,
        filerId: input.filer_id,
        reasonCode: reason.code,
        claimedAmountKobo: claimedKobo,
        description: input.description,
        state: "FILED",
        responseDeadlineAt: responseDeadline,
      })
      .returning();
    const smsToken = newSmsClaimToken(claim!.id);
    await tx.insert(smsClaimTokens).values({ claimId: claim!.id, tokenHash: smsToken.hash, expiresAt: responseDeadline });
    const evidence = await attachToClaim(tx, { escrowId: escrow.id, claimId: claim!.id, evidenceIds: input.evidence_ids, uploaderId: input.filer_id });

    // 3. Immediate partial release of the uncontested balance
    let partialRelease: { transaction_id: string; amount_kobo: number } | null = null;
    if (uncontestedKobo > 0) {
      const t = await recordTransaction(
        tx,
        {
          escrowId: escrow.id,
          txType: "PARTIAL_RELEASE",
          amountKobo: uncontestedKobo,
          recipientId: escrow.payerId,
          idempotencyKey: `PARTIAL_RELEASE_${escrow.id}_${claim!.id}`,
          status: "PENDING",
          currency: escrow.currency,
        },
        Postings.releaseToPayer(uncontestedKobo),
      );
      await Outbox.payout(tx, escrow, t.id);
      partialRelease = { transaction_id: t.id, amount_kobo: uncontestedKobo };
    }

    // 4. Balance + state
    const updated = await transition(tx, escrow, "CLAIM_PENDING_RESPONSE", { heldBalanceKobo: claimedKobo });

    // 5. Audit + notifications
    await recordAuditLog(tx, {
      escrowId: escrow.id,
      actorId: input.filer_id,
      action: "CLAIM_FILED_PARTIAL_RELEASE",
      prevState: escrow.state,
      newState: updated.state,
      payload: { claimId: claim!.id, claimedAmountKobo: claimedKobo, uncontestedKobo, reasonCode: reason.code, evidence: evidence.map((e) => e.id) },
    });
    await Outbox.webhook(tx, updated, "claim.filed", {
      escrow_id: escrow.id,
      claim_id: claim!.id,
      reason_code: reason.code,
      claimed_amount_kobo: claimedKobo,
      partial_release_kobo: uncontestedKobo,
      held_balance_kobo: claimedKobo,
      response_deadline_at: responseDeadline.toISOString(),
    });
    const link = smsClaimLink(smsToken.token);
    await Outbox.sms(tx, updated, escrow.payerId, "claim.filed", Messages.claimFiled(profile, uncontestedKobo, claimedKobo, responseDeadline, link, linkCode(escrow.id, escrow.payerId)));
    await Outbox.sms(tx, updated, escrow.holderId, "claim.filed.holder", Messages.claimFiledHolder(profile, claimedKobo));

    return {
      claim: claim!,
      escrow: updated,
      partial_release: partialRelease,
      quote_outstanding: reason.requires_quote && !evidence.some((e) => e.slotKey === "quote"),
      sms_link: link,
    };
  });
}

export const respondInput = z
  .object({
    action: z.enum(["ACCEPT", "CONTEST"]),
    rebuttal_text: z.string().trim().max(4000).optional(),
    counter_evidence_ids: z.array(uuid).max(50).default([]),
  })
  .refine((v) => v.action !== "CONTEST" || (v.rebuttal_text?.length ?? 0) > 0, {
    message: "rebuttal_text is required when contesting",
    path: ["rebuttal_text"],
  });

async function lockClaim(tx: Tx, claimId: string, actor: Actor): Promise<{ claim: Claim; escrow: Escrow }> {
  if (!/^[0-9a-f-]{36}$/i.test(claimId)) throw new NotFoundError("Claim");
  const [c] = await tx.select().from(claims).where(eq(claims.id, claimId));
  if (!c) throw new NotFoundError("Claim");
  const escrow = await lockEscrow(tx, c.escrowId, actor); // escrow lock first, always
  const [claim] = await tx.select().from(claims).where(eq(claims.id, claimId)).for("update");
  return { claim: claim!, escrow };
}

/** Payer accepts (holder is paid the claimed amount) or contests (dispute opens, IN_MEDIATION). */
export async function respondToClaim(actor: Actor, claimId: string, body: unknown) {
  const input = parse(respondInput, body);
  return withTx(async (tx) => {
    const { claim, escrow } = await lockClaim(tx, claimId, actor);
    if (actor.kind === "party" && actor.claimToken && !await verifySmsClaimToken(actor.claimToken, { escrowId: escrow.id, claimId: claim.id }, tx)) throw new UnauthorizedError("Invalid or expired claim link token");
    if (actor.kind === "party" && actor.userId !== escrow.payerId) throw new ForbiddenError("Only the deposit payer can respond to a claim");
    if (claim.state !== "FILED") throw new InvalidStateTransitionError(`Claim is ${claim.state}`);
    assertState(escrow, "CLAIM_PENDING_RESPONSE");
    if (claim.responseDeadlineAt.getTime() <= Date.now()) {
      throw new InvalidStateTransitionError("The response window has closed; the claim is being escalated to mediation");
    }
    const profile = await ProfileRegistry.load(escrow.profileId, escrow.profileVersion, tx);
    const counter = await attachToClaim(tx, { escrowId: escrow.id, claimId: claim.id, evidenceIds: input.counter_evidence_ids, uploaderId: escrow.payerId });
    const now = new Date();
    await revokeSmsClaimTokenInTx(tx, claim.id, now);

    if (input.action === "ACCEPT") {
      const [c] = await tx
        .update(claims)
        .set({ state: "ACCEPTED_BY_PAYER", payerResponseText: input.rebuttal_text ?? null, respondedAt: now })
        .where(eq(claims.id, claim.id))
        .returning();
      const t = await recordTransaction(
        tx,
        {
          escrowId: escrow.id,
          txType: "PAYOUT_HOLDER",
          amountKobo: claim.claimedAmountKobo,
          recipientId: escrow.holderId,
          idempotencyKey: `PAYOUT_HOLDER_${escrow.id}_${claim.id}`,
          status: "PENDING",
          currency: escrow.currency,
        },
        Postings.releaseToHolder(claim.claimedAmountKobo),
      );
      await Outbox.payout(tx, escrow, t.id);
      const updated = await transition(tx, escrow, "ADJUDICATED_AND_SETTLED", { heldBalanceKobo: 0 });
      await recordAuditLog(tx, {
        escrowId: escrow.id,
        actorId: escrow.payerId,
        action: "CLAIM_ACCEPTED_BY_PAYER",
        prevState: escrow.state,
        newState: updated.state,
        payload: { claimId: claim.id, payoutHolderKobo: claim.claimedAmountKobo, transactionId: t.id },
      });
      await Outbox.webhook(tx, updated, "claim.responded", { escrow_id: escrow.id, claim_id: claim.id, action: "ACCEPT" });
      await Outbox.sms(tx, updated, escrow.holderId, "claim.accepted", Messages.claimAccepted(profile, claim.claimedAmountKobo));
      return { claim: c!, escrow: updated, dispute: null };
    }

    const [c] = await tx
      .update(claims)
      .set({ state: "CONTESTED_BY_PAYER", payerResponseText: input.rebuttal_text!, respondedAt: now })
      .where(eq(claims.id, claim.id))
      .returning();
    const [dispute] = await tx
      .insert(disputes)
      .values({
        claimId: claim.id,
        openedReason: "CONTESTED",
        requiresSenior: requiresSeniorMediator(profile, claim.claimedAmountKobo, escrow.amountKobo),
      })
      .returning();
    const updated = await transition(tx, escrow, "IN_MEDIATION");
    await recordAuditLog(tx, {
      escrowId: escrow.id,
      actorId: escrow.payerId,
      action: "CLAIM_CONTESTED_BY_PAYER",
      prevState: escrow.state,
      newState: updated.state,
      payload: { claimId: claim.id, disputeId: dispute!.id, counterEvidence: counter.map((e) => e.id) },
    });
    await Outbox.webhook(tx, updated, "claim.responded", { escrow_id: escrow.id, claim_id: claim.id, action: "CONTEST" });
    await Outbox.webhook(tx, updated, "dispute.opened", {
      escrow_id: escrow.id,
      claim_id: claim.id,
      dispute_id: dispute!.id,
      reason: "contested",
      requires_senior_mediator: dispute!.requiresSenior,
    });
    await Outbox.opsAlert(tx, updated, "dispute.opened", `Dispute ${dispute!.id} opened: claim contested by payer.`);
    await Outbox.sms(tx, updated, escrow.holderId, "claim.contested", Messages.claimContested(profile));
    return { claim: c!, escrow: updated, dispute: dispute! };
  });
}
