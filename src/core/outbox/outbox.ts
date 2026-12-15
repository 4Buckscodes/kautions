// Transactional outbox. State changes enqueue rows here inside their DB transaction; `flushOutbox`
// delivers them afterwards (webhooks, SMS/WhatsApp, PSP payouts). Delivery is at-least-once and
// every consumer is idempotent (webhook delivery id, payout reference = transaction idempotency key).
import { and, eq, inArray, lte, sql } from "drizzle-orm";
import { escrows, outboxEvents, tenants, transactions, users, type OutboxKind } from "../db/schema";
import { getDb, withTx, type Db, type Tx } from "../db/client";
import { getAdapters } from "../adapters";
import { isPermanentNotificationError } from "../adapters/notification";
import { hmacSha256Hex } from "../util/crypto";
import { log } from "../util/log";

export const WEBHOOK_EVENTS = [
  "escrow.funded",
  "checkin.recorded",
  "checkout.recorded",
  "claim.filed",
  "claim.responded",
  "dispute.opened",
  "escrow.released",
] as const;
export type WebhookEvent = (typeof WEBHOOK_EVENTS)[number];

type EscrowRef = { id: string; tenantId: string };

async function enqueue(
  tx: Tx,
  kind: OutboxKind,
  e: { tenantId: string | null; escrowId: string | null; eventType: string; payload: Record<string, unknown> },
) {
  await tx.insert(outboxEvents).values({
    kind,
    tenantId: e.tenantId,
    escrowId: e.escrowId,
    eventType: e.eventType,
    payloadJson: e.payload,
  });
}

export const Outbox = {
  webhook(tx: Tx, escrow: EscrowRef, type: WebhookEvent, data: Record<string, unknown>, opts: { priority?: "high" | "normal" } = {}) {
    return enqueue(tx, "WEBHOOK", {
      tenantId: escrow.tenantId,
      escrowId: escrow.id,
      eventType: type,
      payload: { data, priority: opts.priority ?? "normal" },
    });
  },
  /** SMS to a party. Text is rendered by the caller from the pinned profile's lexicon. */
  sms(tx: Tx, escrow: EscrowRef, userId: string, template: string, text: string) {
    return enqueue(tx, "NOTIFICATION", {
      tenantId: escrow.tenantId,
      escrowId: escrow.id,
      eventType: template,
      payload: { channel: "sms", user_id: userId, text },
    });
  },
  /** Internal alert for the operator console. */
  opsAlert(tx: Tx, escrow: EscrowRef, template: string, text: string, priority: "high" | "normal" = "normal") {
    return enqueue(tx, "NOTIFICATION", {
      tenantId: escrow.tenantId,
      escrowId: escrow.id,
      eventType: template,
      payload: { channel: "ops", text, priority },
    });
  },
  /** Dispatch a PENDING payout transaction to the PSP. */
  payout(tx: Tx, escrow: EscrowRef, transactionId: string) {
    return enqueue(tx, "PAYOUT", { tenantId: escrow.tenantId, escrowId: escrow.id, eventType: "payout.dispatch", payload: { transaction_id: transactionId } });
  },
};

const MAX_ATTEMPTS = 10;
const LEASE_SECONDS = 60;
const backoffMs = (attempts: number) => Math.min(2 ** attempts * 15_000, 3_600_000);

/** Claims and delivers due outbox rows. Safe to run concurrently from many workers. */
export async function flushOutbox(opts: { limit?: number; db?: Db } = {}): Promise<{ delivered: number; failed: number }> {
  const db = opts.db ?? getDb();
  let delivered = 0;
  let failed = 0;
  // Payouts first: escrow.released depends on them.
  for (;;) {
    // Claim a batch with a lease so a crashed worker's rows become due again.
    const batch = await db.transaction(async (tx) => {
      const due = await tx
        .select()
        .from(outboxEvents)
        // Defaults and retries use PostgreSQL time; app clocks can differ or truncate microseconds.
        .where(and(eq(outboxEvents.status, "PENDING"), lte(outboxEvents.nextAttemptAt, sql`clock_timestamp()`)))
        .orderBy(sql`CASE WHEN ${outboxEvents.kind} = 'PAYOUT' THEN 0 ELSE 1 END`, outboxEvents.id)
        .limit(opts.limit ?? 50)
        .for("update", { skipLocked: true });
      if (due.length === 0) return [];
      await tx
        .update(outboxEvents)
        .set({ attempts: sql`${outboxEvents.attempts} + 1`, nextAttemptAt: sql`clock_timestamp() + ${LEASE_SECONDS} * interval '1 second'` })
        .where(inArray(outboxEvents.id, due.map((d) => d.id)));
      return due;
    });
    if (batch.length === 0) break;
    for (const ev of batch) {
      try {
        if (ev.kind === "WEBHOOK") await deliverWebhook(db, ev);
        else if (ev.kind === "NOTIFICATION") await deliverNotification(db, ev);
        else await dispatchPayout(db, ev);
        await db.update(outboxEvents).set({ status: "DONE", processedAt: sql`clock_timestamp()`, lastError: null }).where(eq(outboxEvents.id, ev.id));
        delivered++;
      } catch (err) {
        const attempts = ev.attempts + 1;
        const dead = attempts >= MAX_ATTEMPTS || isPermanentNotificationError(err);
        failed++;
        if (dead && ev.kind === "PAYOUT") await deadLetterPayout(db, ev).catch(() => undefined);
        log.warn("outbox.delivery_failed", { id: ev.id, kind: ev.kind, eventType: ev.eventType, attempts, dead, error: (err as Error).message });
        await db
          .update(outboxEvents)
          .set({
            status: dead ? "FAILED" : "PENDING",
            lastError: (err as Error).message.slice(0, 2000),
            nextAttemptAt: sql`clock_timestamp() + ${backoffMs(attempts)} * interval '1 millisecond'`,
          })
          .where(eq(outboxEvents.id, ev.id));
      }
    }
    if (batch.length < (opts.limit ?? 50)) break;
  }
  return { delivered, failed };
}

type OutboxRow = typeof outboxEvents.$inferSelect;

export function signWebhook(secret: string, body: string): string {
  return `sha256=${hmacSha256Hex(secret, body)}`;
}

async function deliverWebhook(db: Db, ev: OutboxRow) {
  const [tenant] = ev.tenantId ? await db.select().from(tenants).where(eq(tenants.id, ev.tenantId)) : [];
  const p = ev.payloadJson as { data: Record<string, unknown>; priority: string };
  const envelope = {
    id: `evt_${ev.id}`,
    type: ev.eventType,
    created_at: ev.createdAt.toISOString(),
    priority: p.priority,
    data: p.data,
  };
  const body = JSON.stringify(envelope);
  if (!tenant?.webhookUrl) {
    log.info("webhook.no_endpoint", { event: ev.eventType, escrowId: ev.escrowId, priority: p.priority, data: p.data });
    return;
  }
  if (!tenant.webhookSecret) throw new Error("tenant has webhook_url but no webhook_secret");
  const res = await fetch(tenant.webhookUrl, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-signature": signWebhook(tenant.webhookSecret, body),
      "x-kautions-event": ev.eventType,
      "x-kautions-delivery": envelope.id,
    },
    body,
    signal: AbortSignal.timeout(5_000),
  });
  if (!res.ok) throw new Error(`webhook endpoint returned HTTP ${res.status}`);
  log.info("webhook.delivered", { event: ev.eventType, escrowId: ev.escrowId, delivery: envelope.id });
}

async function deliverNotification(db: Db, ev: OutboxRow) {
  const p = ev.payloadJson as { channel: "sms" | "ops"; user_id?: string; text: string; priority?: string };
  if (p.channel === "ops") {
    log.warn("ops.alert", { template: ev.eventType, escrowId: ev.escrowId, priority: p.priority, text: p.text });
    return;
  }
  const [user] = await db.select({ phone: users.phone }).from(users).where(eq(users.id, p.user_id!));
  if (!user) throw new Error(`notification recipient ${p.user_id} not found`);
  await getAdapters().notification.sendSms(user.phone, p.text);
}

export const PAYOUT_TYPES = ["PARTIAL_RELEASE", "FULL_REFUND", "PAYOUT_HOLDER", "PAYOUT_PAYER"] as const;

/** Provider reference for a payout attempt. A re-dispatch after a failure gets a fresh reference. */
export const payoutReference = (t: { idempotencyKey: string; payoutAttempt: number }) =>
  t.payoutAttempt === 0 ? t.idempotencyKey : `${t.idempotencyKey}#${t.payoutAttempt}`;

async function dispatchPayout(db: Db, ev: OutboxRow) {
  const { transaction_id } = ev.payloadJson as { transaction_id: string };
  const [t] = await db.select().from(transactions).where(eq(transactions.id, transaction_id));
  if (!t) throw new Error(`transaction ${transaction_id} not found`);
  if (t.status !== "PENDING") return; // settled, or failed and awaiting an operator re-dispatch
  if (t.psspTxRef) return; // already accepted by the provider; webhook / reconciliation will settle it
  const [escrow] = await db.select().from(escrows).where(eq(escrows.id, t.escrowId));
  const [u] = await db.select().from(users).where(eq(users.id, t.recipientId!));
  if (!u?.bankCode || !u.accountNumber) throw new Error(`payout account missing for user ${t.recipientId}`);
  const res = await getAdapters().payment.transfer({
    amountKobo: t.amountKobo,
    currency: escrow!.currency,
    recipient: { userId: u.id, name: u.fullName, bankCode: u.bankCode, accountNumber: u.accountNumber },
    reference: payoutReference(t),
    narration: `Kautions ${t.txType.toLowerCase().replace(/_/g, " ")} ${t.escrowId.slice(0, 8)}`,
  });
  if (res.status === "FAILED") {
    await db.update(transactions).set({ failureReason: res.failureReason ?? "transfer failed", updatedAt: new Date() }).where(eq(transactions.id, t.id));
    throw new Error(`payout ${t.idempotencyKey} failed: ${res.failureReason}`);
  }
  await withTx(async (tx) => {
    const [row] = await tx.select().from(transactions).where(eq(transactions.id, t.id)).for("update");
    if (row!.status !== "PENDING") return;
    if (res.status === "PENDING") {
      await tx.update(transactions).set({ psspTxRef: res.providerRef, failureReason: null, updatedAt: new Date() }).where(eq(transactions.id, t.id));
      return;
    }
    await tx
      .update(transactions)
      .set({ status: "SUCCESS", psspTxRef: res.providerRef, failureReason: null, updatedAt: new Date() })
      .where(eq(transactions.id, t.id));
    await maybeEmitReleased(tx, t.escrowId);
  }, db);
  log.info(res.status === "PENDING" ? "payout.accepted" : "payout.completed", { escrowId: t.escrowId, txType: t.txType, amountKobo: t.amountKobo, providerRef: res.providerRef });
}

/** The outbox gave up on a payout: surface it as FAILED so an operator can re-dispatch it. */
async function deadLetterPayout(db: Db, ev: OutboxRow) {
  const { transaction_id } = ev.payloadJson as { transaction_id: string };
  await withTx(async (tx) => {
    const [t] = await tx.select().from(transactions).where(eq(transactions.id, transaction_id)).for("update");
    if (!t || t.status !== "PENDING" || t.psspTxRef) return;
    await tx.update(transactions).set({ status: "FAILED", updatedAt: new Date() }).where(eq(transactions.id, t.id));
    const [e] = await tx.select().from(escrows).where(eq(escrows.id, t.escrowId));
    await Outbox.opsAlert(tx, e!, "payout.failed", `Payout ${t.txType} of ${t.amountKobo} on escrow ${t.escrowId} failed after retries: ${t.failureReason}`, "high");
  }, db);
}

const TERMINAL_RELEASED = new Set(["ADJUDICATED_AND_SETTLED", "REFUNDED_FULL"]);

/** escrow.released fires exactly once: held balance is zero and every payout has settled. */
export async function maybeEmitReleased(tx: Tx, escrowId: string) {
  const [e] = await tx.select().from(escrows).where(eq(escrows.id, escrowId)).for("update");
  if (!e || e.heldBalanceKobo !== 0 || !TERMINAL_RELEASED.has(e.state)) return;
  const pending = await tx
    .select({ id: transactions.id })
    .from(transactions)
    // Only payouts gate the release. A declined, expired or superseded collection attempt is not
    // money owed to anyone (a late payment on one is flagged as a duplicate separately).
    .where(and(eq(transactions.escrowId, escrowId), inArray(transactions.txType, [...PAYOUT_TYPES]), inArray(transactions.status, ["PENDING", "FAILED"])))
    .limit(1);
  if (pending.length) return;
  const already = await tx
    .select({ id: outboxEvents.id })
    .from(outboxEvents)
    .where(and(eq(outboxEvents.escrowId, escrowId), eq(outboxEvents.eventType, "escrow.released")))
    .limit(1);
  if (already.length) return;
  const payouts = await tx.select().from(transactions).where(eq(transactions.escrowId, escrowId));
  await Outbox.webhook(tx, e, "escrow.released", {
    escrow_id: e.id,
    final_state: e.state,
    payouts: payouts
      .filter((p) => p.txType !== "COLLECTION")
      .map((p) => ({ tx_type: p.txType, amount_kobo: p.amountKobo, recipient_id: p.recipientId, status: "SUCCESS" })),
  });
}
