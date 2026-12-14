"use server";
import { revalidatePath } from "next/cache";
import { adjudicateDispute } from "@/core/disputes/service";
import { runAllSweeps } from "@/core/timers/sweeps";
import { flushOutbox } from "@/core/outbox/outbox";
import { AppError } from "@/core/errors";
import { redispatchPayout } from "@/core/payments/events";
import { setRetentionHold } from "@/core/retention/hold";

export type ActionResult = { ok: true; message: string } | { ok: false; message: string };

export async function adjudicateAction(disputeId: string, escrowId: string, input: {
  mediator_id: string;
  decision: string;
  awarded_holder_kobo: number;
  refunded_payer_kobo: number;
  rationale: string;
}): Promise<ActionResult> {
  try {
    await adjudicateDispute(disputeId, input);
    await flushOutbox();
    revalidatePath(`/ops/escrows/${escrowId}`);
    revalidatePath("/ops");
    return { ok: true, message: "Settlement confirmed and payouts released." };
  } catch (err) {
    if (err instanceof AppError && err.status < 500) return { ok: false, message: err.message };
    throw err;
  }
}

export async function runSweepsAction(): Promise<ActionResult> {
  const r = await runAllSweeps();
  revalidatePath("/ops");
  return { ok: true, message: `Timers run: ${r.refunded} auto-refunded, ${r.escalated} escalated for silence, ${r.outbox.delivered} messages delivered.` };
}

export async function redispatchAction(transactionId: string, escrowId: string): Promise<ActionResult> {
  try {
    await redispatchPayout(transactionId, null);
    await flushOutbox();
    revalidatePath(`/ops/escrows/${escrowId}`);
    return { ok: true, message: "Payout sent again." };
  } catch (err) {
    if (err instanceof AppError && err.status < 500) return { ok: false, message: err.message };
    throw err;
  }
}

export async function retentionHoldAction(escrowId: string, hold: boolean, reason: string): Promise<ActionResult> {
  try {
    await setRetentionHold(escrowId, { hold, reason });
    revalidatePath(`/ops/escrows/${escrowId}`);
    return { ok: true, message: hold ? "Legal hold placed: nothing will be removed." : "Hold released." };
  } catch (err) {
    if (err instanceof AppError && err.status < 500) return { ok: false, message: err.message };
    throw err;
  }
}
