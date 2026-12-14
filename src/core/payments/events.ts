// Turning provider outcomes (webhooks, verification lookups) into ledger and state changes.
import { and, eq, isNotNull, isNull, lt, notLike, or } from "drizzle-orm";
import { transactions, type Transaction } from "../db/schema";
import { getDb, withTx } from "../db/client";
import { getAdapters } from "../adapters";
import type { PaymentEvent, ProviderResult } from "../adapters/payment";
import { AppError, ForbiddenError, InvalidStateTransitionError, NotFoundError, PaymentProviderUnavailableError } from "../errors";
import { recordAuditLog } from "../audit/audit";
import { Outbox, PAYOUT_TYPES, maybeEmitReleased, payoutReference } from "../outbox/outbox";
import { lockEscrow } from "../escrow/state-machine";
import { AMOUNT_MISMATCH, applyChargeOutcome, SUPERSEDE_AFTER_MS } from "./collections";
import { log } from "../util/log";

const isPayout = (t: Transaction) => (PAYOUT_TYPES as readonly string[]).includes(t.txType);

export type EventResult = { applied: boolean; detail: string };

/** Applies one provider outcome to the transaction it references. Idempotent: replays are no-ops. */
export async function applyProviderOutcome(kind: "charge" | "transfer", r: ProviderResult, source: string): Promise<EventResult> {
  const db = getDb();
  const [found] = await db.select().from(transactions).where(eq(transactions.psspTxRef, r.providerRef));
  if (!found) {
    log.warn("payment.event_unmatched", { kind, providerRef: r.providerRef, source });
    return { applied: false, detail: "unknown provider reference" };
  }
  return withTx(async (tx) => {
    const escrow = await lockEscrow(tx, found.escrowId, { kind: "system" });
    const [t] = await tx.select().from(transactions).where(eq(transactions.id, found.id)).for("update");
    if (!t) return { applied: false, detail: "transaction vanished" };
    if (t.psspTxRef !== r.providerRef) return { applied: false, detail: "stale event: transaction has a newer provider reference" };

    if (kind === "charge") {
      if (t.txType !== "COLLECTION") return { applied: false, detail: `charge event for ${t.txType}` };
      const out = await applyChargeOutcome(tx, escrow, t, r, source);
      return { applied: out.kind === "funded" || out.kind === "failed", detail: out.kind === "funded" || out.kind === "pending" ? out.kind : out.reason };
    }

    if (!isPayout(t)) return { applied: false, detail: `transfer event for ${t.txType}` };
    if (r.status === "PENDING") return { applied: false, detail: "still pending" };
    if (r.status === "SUCCESS") {
      if (t.status === "SUCCESS") return { applied: false, detail: "already settled" };
      if (r.amountKobo !== undefined && r.amountKobo !== t.amountKobo) {
        await Outbox.opsAlert(tx, escrow, "payout.amount_mismatch", `Payout ${r.providerRef} reported ${r.amountKobo}, expected ${t.amountKobo}`, "high");
        return { applied: false, detail: "amount mismatch" };
      }
      await tx.update(transactions).set({ status: "SUCCESS", failureReason: null, updatedAt: new Date() }).where(eq(transactions.id, t.id));
      await maybeEmitReleased(tx, t.escrowId);
      return { applied: true, detail: "payout settled" };
    }

    // FAILED, including a reversal of a payout that had looked successful.
    if (t.status === "FAILED") return { applied: false, detail: "already failed" };
    const reason = r.failureReason ?? "transfer failed";
    await tx.update(transactions).set({ status: "FAILED", failureReason: reason, updatedAt: new Date() }).where(eq(transactions.id, t.id));
    await recordAuditLog(tx, {
      escrowId: escrow.id,
      actorId: null,
      action: "PAYOUT_FAILED",
      prevState: escrow.state,
      newState: escrow.state,
      payload: { transaction_id: t.id, tx_type: t.txType, amount_kobo: t.amountKobo, provider_ref: r.providerRef, reason, was_successful: t.status === "SUCCESS" },
    });
    await Outbox.opsAlert(tx, escrow, "payout.failed", `Payout ${t.txType} of ${t.amountKobo} on escrow ${escrow.id} failed at the provider: ${reason}. Re-dispatch from the console.`, "high");
    return { applied: true, detail: "payout failed" };
  });
}

/** Webhook entry point: authenticate with the provider adapter, then apply. */
export async function handleProviderWebhook(headers: Headers, rawBody: Uint8Array): Promise<EventResult> {
  const evt: PaymentEvent | null = getAdapters().payment.parseWebhook(headers, rawBody);
  if (!evt) return { applied: false, detail: "event ignored" };
  log.info("payment.webhook", { kind: evt.kind, status: evt.status, providerRef: evt.providerRef, event: evt.providerEvent });
  return applyProviderOutcome(
    evt.kind,
    { status: evt.status, providerRef: evt.providerRef, amountKobo: evt.amountKobo, currency: evt.currency, failureReason: evt.failureReason },
    `webhook:${evt.providerEvent}`,
  );
}

const CHECKOUT_EXPIRY_MS = 60 * 60_000;
const RECHECK_EVERY_MS = 5 * 60_000;

/**
 * Safety net for missed webhooks: asks the provider about PENDING operations it accepted a while
 * ago, expires abandoned checkouts, and fails reservations that never reached the provider.
 */
export async function reconcilePendingPayments(now = new Date()): Promise<{ checked: number; settled: number; expired: number }> {
  const db = getDb();
  const stale = new Date(now.getTime() - RECHECK_EVERY_MS);
  const rows = await db
    .select()
    .from(transactions)
    .where(
      and(
        eq(transactions.status, "PENDING"),
        isNotNull(transactions.psspTxRef),
        lt(transactions.updatedAt, stale),
        or(isNull(transactions.failureReason), notLike(transactions.failureReason, `${AMOUNT_MISMATCH}%`)),
      ),
    )
    .limit(100);
  let settled = 0;
  let expired = 0;
  for (const t of rows) {
    const kind = t.txType === "COLLECTION" ? "charge" : "transfer";
    let r: ProviderResult | null = null;
    try {
      r = await getAdapters().payment.verify(kind, t.psspTxRef!);
    } catch (err) {
      log.warn("payment.reconcile_verify_failed", { transactionId: t.id, error: (err as Error).message });
      continue;
    }
    if (r && r.status !== "PENDING") {
      if ((await applyProviderOutcome(kind, r, "reconciliation")).applied) settled++;
      continue;
    }
    if (kind === "charge" && now.getTime() - t.createdAt.getTime() > CHECKOUT_EXPIRY_MS) {
      const res = await applyProviderOutcome("charge", { status: "FAILED", providerRef: t.psspTxRef!, failureReason: "checkout expired unpaid" }, "reconciliation");
      if (res.applied) expired++;
      continue;
    }
    await db.update(transactions).set({ updatedAt: now }).where(eq(transactions.id, t.id)); // check again later
  }

  // Collection reservations that never reached the provider (crash between steps 1 and 2).
  const orphaned = await db
    .update(transactions)
    .set({ status: "FAILED", failureReason: "payment attempt never reached the provider", updatedAt: now })
    .where(and(eq(transactions.status, "PENDING"), eq(transactions.txType, "COLLECTION"), isNull(transactions.psspTxRef), lt(transactions.updatedAt, new Date(now.getTime() - 5 * SUPERSEDE_AFTER_MS))))
    .returning({ id: transactions.id });
  if (rows.length || orphaned.length) log.info("payment.reconciled", { checked: rows.length, settled, expired, orphaned: orphaned.length });
  return { checked: rows.length, settled, expired: expired + orphaned.length };
}

/**
 * Operator action: send a FAILED payout again, under a fresh provider reference. First asks the
 * provider about the previous attempt: a payout can be marked FAILED locally (outbox gave up during
 * an outage) although the provider accepted it, and sending it again would pay the recipient twice.
 */
export async function redispatchPayout(transactionId: string, operatorId: string | null) {
  if (!/^[0-9a-f-]{36}$/i.test(transactionId)) throw new NotFoundError("Transaction");
  const [before] = await getDb().select().from(transactions).where(eq(transactions.id, transactionId));
  if (!before) throw new NotFoundError("Transaction");
  if (!isPayout(before)) throw new ForbiddenError("Only payouts can be re-dispatched");
  if (before.status !== "FAILED") throw new InvalidStateTransitionError(`Payout is ${before.status}; only FAILED payouts can be re-dispatched`);

  const payment = getAdapters().payment;
  const previousRef = before.psspTxRef ?? payment.providerReference(payoutReference(before));
  let previous: ProviderResult | null;
  try {
    previous = await payment.verify("transfer", previousRef);
  } catch (err) {
    if (err instanceof AppError) throw err;
    throw new PaymentProviderUnavailableError(`Could not confirm the previous payout attempt with the provider; try again shortly (${(err as Error).message})`);
  }

  return withTx(async (tx) => {
    const escrow = await lockEscrow(tx, before.escrowId, { kind: "ops" });
    const [t] = await tx.select().from(transactions).where(eq(transactions.id, transactionId)).for("update");
    if (t!.status !== "FAILED" || t!.payoutAttempt !== before.payoutAttempt) {
      throw new InvalidStateTransitionError(`Payout changed while re-dispatching (now ${t!.status}); reload and try again`);
    }

    if (previous && previous.status !== "FAILED") {
      // The provider has the previous attempt after all: track it instead of paying again.
      const [found] = await tx
        .update(transactions)
        .set({ status: previous.status, psspTxRef: previousRef, failureReason: null, updatedAt: new Date() })
        .where(eq(transactions.id, transactionId))
        .returning();
      await recordAuditLog(tx, {
        escrowId: escrow.id,
        actorId: operatorId,
        action: "PAYOUT_FOUND_AT_PROVIDER",
        prevState: escrow.state,
        newState: escrow.state,
        payload: { transaction_id: transactionId, provider_ref: previousRef, provider_status: previous.status, previous_failure: t!.failureReason },
      });
      if (previous.status === "SUCCESS") await maybeEmitReleased(tx, escrow.id);
      return found!;
    }

    const [updated] = await tx
      .update(transactions)
      .set({ status: "PENDING", psspTxRef: null, failureReason: null, payoutAttempt: t!.payoutAttempt + 1, updatedAt: new Date() })
      .where(eq(transactions.id, transactionId))
      .returning();
    await Outbox.payout(tx, escrow, transactionId);
    await recordAuditLog(tx, {
      escrowId: escrow.id,
      actorId: operatorId,
      action: "PAYOUT_REDISPATCHED",
      prevState: escrow.state,
      newState: escrow.state,
      payload: { transaction_id: transactionId, attempt: updated!.payoutAttempt, previous_failure: t!.failureReason },
    });
    return updated!;
  });
}
