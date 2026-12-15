// Collecting deposit + custody fee from the payer. Three steps so no provider call ever happens
// inside a DB transaction: (1) reserve a PENDING COLLECTION row, (2) call the provider,
// (3) settle the ledger and state atomically. Step 3 also runs later from webhooks / reconciliation
// when the provider answers asynchronously.
import { and, eq, ne } from "drizzle-orm";
import { z } from "zod";
import { transactions, users, type Escrow, type Transaction } from "../db/schema";
import { withTx, type Tx } from "../db/client";
import { InvalidStateTransitionError, NotFoundError, PaymentFailedError } from "../errors";
import { ProfileRegistry } from "../profiles/registry";
import { Postings, postEntries } from "../ledger/ledger";
import { recordAuditLog } from "../audit/audit";
import { Outbox } from "../outbox/outbox";
import { getAdapters } from "../adapters";
import type { ProviderResult } from "../adapters/payment";
import { assertState, lockEscrow, transition, type Actor } from "../escrow/state-machine";
import { Messages } from "../escrow/messages";
import { parse } from "../escrow/service";
import { partyUrl } from "../access";
import { getPartyInvitationToken } from "../escrow/invitations";
import { appBaseUrl } from "../util/config";

/** Prefix of failure_reason on a collection whose payment arrived with the wrong amount (needs a human). */
export const AMOUNT_MISMATCH = "AMOUNT MISMATCH";

/** A reservation left PENDING this long (no answer yet) may be superseded by a new payment attempt. */
export const SUPERSEDE_AFTER_MS = 2 * 60_000;

export const fundEscrowInput = z.object({
  payment_method: z.string().max(32).optional(),
  pssp_token: z.string().min(1).max(256),
});

async function payerEmail(tx: Tx, escrow: Escrow): Promise<string> {
  const [u] = await tx.select({ email: users.email }).from(users).where(eq(users.id, escrow.payerId));
  if (!u) throw new NotFoundError("Payer");
  return u.email;
}

/** Step 1: lock the escrow and reserve (or reuse) the PENDING collection row for this attempt. */
async function reserveCollection(actor: Actor, escrowId: string, attemptKey: string, invitationOrigin?: { origin?: string }) {
  return withTx(async (tx) => {
    const escrow = await lockEscrow(tx, escrowId, actor);
    assertState(escrow, "CREATED");
    let invitationUrl: string | null = null;
    if (invitationOrigin) {
      const token = await getPartyInvitationToken(escrow.id, escrow.payerId, tx);
      if (!token) throw new InvalidStateTransitionError("Payer invitation is expired or revoked; rotate it before starting checkout");
      invitationUrl = partyUrl(escrow.id, token, "", invitationOrigin.origin);
    }
    const key = `COLLECTION:${escrow.id}:${attemptKey}`.slice(0, 128);
    const inflight = await tx
      .select()
      .from(transactions)
      .where(and(eq(transactions.escrowId, escrow.id), eq(transactions.txType, "COLLECTION"), eq(transactions.status, "PENDING")));
    const mine = inflight.find((t) => t.idempotencyKey === key);
    for (const other of inflight.filter((t) => t !== mine)) {
      if (Date.now() - other.updatedAt.getTime() < SUPERSEDE_AFTER_MS) {
        throw new InvalidStateTransitionError("A payment for this escrow is already in progress; try again in a few minutes");
      }
      // Abandoned attempt. If the payer completes it after all, the late success is still recognised
      // (see applyChargeOutcome), so superseding never loses money.
      await tx.update(transactions).set({ status: "FAILED", failureReason: "superseded by a newer payment attempt", updatedAt: new Date() }).where(eq(transactions.id, other.id));
    }
    const t =
      mine ??
      (
        await tx
          .insert(transactions)
          .values({ escrowId: escrow.id, txType: "COLLECTION", amountKobo: escrow.amountKobo + escrow.feeKobo, recipientId: null, idempotencyKey: key, status: "PENDING" })
          .returning()
      )[0]!;
    if (!t.psspTxRef) {
      // Record the provider reference before calling the provider: if its answer is lost (timeout),
      // the webhook and reconciliation can still find this row.
      const providerRef = getAdapters().payment.providerReference(key);
      await claimProviderRef(tx, t.id, providerRef);
      t.psspTxRef = providerRef;
    }
    return { escrow, t, email: await payerEmail(tx, escrow), invitationUrl };
  });
}

/** POST /fund: charge a reusable token (card authorization) or claim a completed provider payment. */
export async function fundEscrow(actor: Actor, escrowId: string, body: unknown, attemptKey: string) {
  const input = parse(fundEscrowInput, body);
  const { escrow, t, email } = await reserveCollection(actor, escrowId, attemptKey);
  const result = await getAdapters().payment.charge({
    amountKobo: t.amountKobo,
    currency: escrow.currency,
    token: input.pssp_token,
    reference: t.idempotencyKey,
    payerId: escrow.payerId,
    payerEmail: email,
  });
  const outcome = await withTx(async (tx) => {
    const locked = await lockEscrow(tx, escrowId, actor);
    const [row] = await tx.select().from(transactions).where(eq(transactions.id, t.id)).for("update");
    return applyChargeOutcome(tx, locked, row!, result, "api");
  });
  if (outcome.kind === "failed") throw new PaymentFailedError(`Payment declined: ${outcome.reason}`);
  return outcome;
}

export const checkoutInput = z.object({ callback_url: z.string().url().max(2000).optional() });

/** Starts a hosted checkout for the payer; the escrow is funded when the provider reports success. */
export async function startCheckout(actor: Actor, escrowId: string, body: unknown, attemptKey: string, origin?: string) {
  const input = parse(checkoutInput, body);
  const { escrow, t, email, invitationUrl } = await reserveCollection(actor, escrowId, attemptKey, input.callback_url ? undefined : { origin });
  const baseUrl = appBaseUrl(origin);
  const callbackUrl = input.callback_url ?? invitationUrl!;
  const { authorizationUrl, providerRef } = await getAdapters().payment.initializeCheckout({
    amountKobo: t.amountKobo,
    currency: escrow.currency,
    reference: t.idempotencyKey,
    payerEmail: email,
    callbackUrl,
    baseUrl,
  });
  await withTx(async (tx) => {
    const locked = await lockEscrow(tx, escrowId, actor);
    await claimProviderRef(tx, t.id, providerRef);
    await recordAuditLog(tx, { escrowId: locked.id, actorId: null, action: "CHECKOUT_STARTED", prevState: locked.state, newState: locked.state, payload: { transaction_id: t.id, provider_ref: providerRef } });
  });
  return { authorization_url: authorizationUrl, transaction_id: t.id, provider_ref: providerRef, amount_kobo: t.amountKobo };
}

/** Records the provider reference on our row, refusing a reference already used by another row. */
async function claimProviderRef(tx: Tx, transactionId: string, providerRef: string): Promise<boolean> {
  const clash = await tx
    .select({ id: transactions.id })
    .from(transactions)
    .where(and(eq(transactions.psspTxRef, providerRef), ne(transactions.id, transactionId)))
    .limit(1);
  if (clash.length) return false;
  await tx.update(transactions).set({ psspTxRef: providerRef, updatedAt: new Date() }).where(eq(transactions.id, transactionId));
  return true;
}

export type ChargeOutcome =
  | { kind: "funded"; escrow: Escrow; transaction_id: string }
  | { kind: "pending"; escrow: Escrow; transaction_id: string }
  | { kind: "failed"; escrow: Escrow; transaction_id: string; reason: string }
  | { kind: "ignored"; escrow: Escrow; transaction_id: string; reason: string };

/**
 * Step 3, shared by the synchronous API path, webhooks and reconciliation. Caller holds the escrow
 * lock and the transaction row lock.
 */
export async function applyChargeOutcome(tx: Tx, escrow: Escrow, t: Transaction, r: ProviderResult, source: string): Promise<ChargeOutcome> {
  const base = { escrow, transaction_id: t.id };
  if (t.status === "SUCCESS") return { ...base, kind: "ignored", reason: "already settled" };

  if (!(await claimProviderRef(tx, t.id, r.providerRef))) {
    await markCollectionFailed(tx, escrow, t, "payment reference was already used for another payment");
    return { ...base, kind: "failed", reason: "payment reference was already used for another payment" };
  }

  if (r.status === "PENDING") {
    if (t.status === "PENDING") {
      await recordAuditLog(tx, { escrowId: escrow.id, actorId: null, action: "FUNDING_PENDING", prevState: escrow.state, newState: escrow.state, payload: { transaction_id: t.id, provider_ref: r.providerRef, source } });
    }
    return { ...base, kind: "pending" };
  }

  if (r.status === "FAILED") {
    if (t.status === "PENDING") await markCollectionFailed(tx, escrow, t, r.failureReason ?? "declined");
    return { ...base, kind: "failed", reason: r.failureReason ?? "declined" };
  }

  // SUCCESS: money is in. Check it is exactly what we asked for before touching the ledger.
  if (r.amountKobo !== undefined && (r.amountKobo !== t.amountKobo || (r.currency ?? escrow.currency) !== escrow.currency)) {
    const reason = `provider reported ${r.amountKobo} ${r.currency}, expected ${t.amountKobo} ${escrow.currency}`;
    // Already flagged (webhook retry or reconciliation): alert once, not on every replay.
    if (t.failureReason?.startsWith(AMOUNT_MISMATCH)) return { ...base, kind: "ignored", reason };
    await tx.update(transactions).set({ failureReason: `${AMOUNT_MISMATCH}: ${reason}`, updatedAt: new Date() }).where(eq(transactions.id, t.id));
    await recordAuditLog(tx, { escrowId: escrow.id, actorId: null, action: "PAYMENT_AMOUNT_MISMATCH", prevState: escrow.state, newState: escrow.state, payload: { transaction_id: t.id, provider_ref: r.providerRef, reason } });
    await Outbox.opsAlert(tx, escrow, "payment.amount_mismatch", `Payment ${r.providerRef} for escrow ${escrow.id}: ${reason}. Not applied; reconcile manually.`, "high");
    return { ...base, kind: "ignored", reason };
  }

  if (escrow.state !== "CREATED") {
    // The payer paid twice (e.g. a superseded checkout completed late). Keep the books right and
    // flag the surplus for refund; never fund the escrow twice.
    await tx.update(transactions).set({ status: "SUCCESS", failureReason: "duplicate payment: refund to payer required", updatedAt: new Date() }).where(eq(transactions.id, t.id));
    await postEntries(tx, t.id, "COLLECTION", [
      { account: "CASH_PSSP_CLEARING", direction: "DEBIT", amountKobo: t.amountKobo },
      { account: "SETTLEMENT_CLEARING_PAYER", direction: "CREDIT", amountKobo: t.amountKobo },
    ], escrow.currency);
    await recordAuditLog(tx, { escrowId: escrow.id, actorId: null, action: "DUPLICATE_PAYMENT_RECEIVED", prevState: escrow.state, newState: escrow.state, payload: { transaction_id: t.id, provider_ref: r.providerRef, amount_kobo: t.amountKobo } });
    await Outbox.opsAlert(tx, escrow, "payment.duplicate", `Duplicate payment ${r.providerRef} (${t.amountKobo}) on escrow ${escrow.id}; refund it to the payer.`, "high");
    return { ...base, kind: "ignored", reason: "duplicate payment" };
  }

  const profile = await ProfileRegistry.load(escrow.profileId, escrow.profileVersion, tx);
  await tx.update(transactions).set({ status: "SUCCESS", failureReason: null, updatedAt: new Date() }).where(eq(transactions.id, t.id));
  await postEntries(tx, t.id, "COLLECTION", Postings.collection(escrow.amountKobo, escrow.feeKobo), escrow.currency);
  const updated = await transition(tx, escrow, "FUNDED", { heldBalanceKobo: escrow.amountKobo, psspRef: r.providerRef });
  await recordAuditLog(tx, {
    escrowId: escrow.id,
    actorId: escrow.payerId,
    action: "ESCROW_FUNDED",
    prevState: escrow.state,
    newState: "FUNDED",
    payload: { transaction_id: t.id, collected_kobo: t.amountKobo, pssp_ref: r.providerRef, source },
  });
  await Outbox.webhook(tx, updated, "escrow.funded", { escrow_id: updated.id, amount_kobo: updated.amountKobo, fee_kobo: updated.feeKobo, collected_kobo: t.amountKobo, pssp_ref: r.providerRef });
  await Outbox.sms(tx, updated, updated.payerId, "escrow.funded", Messages.funded(profile, updated.amountKobo, updated.feeKobo));
  return { escrow: updated, transaction_id: t.id, kind: "funded" };
}

async function markCollectionFailed(tx: Tx, escrow: Escrow, t: Transaction, reason: string) {
  await tx.update(transactions).set({ status: "FAILED", failureReason: reason, updatedAt: new Date() }).where(eq(transactions.id, t.id));
  await recordAuditLog(tx, { escrowId: escrow.id, actorId: null, action: "FUNDING_FAILED", prevState: escrow.state, newState: escrow.state, payload: { transaction_id: t.id, reason } });
}
