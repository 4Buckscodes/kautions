"use server";
import { revalidatePath } from "next/cache";
import { adjudicateDispute } from "@/core/disputes/service";
import { runAllSweeps } from "@/core/timers/sweeps";
import { flushOutbox } from "@/core/outbox/outbox";
import { AppError } from "@/core/errors";
import { redispatchPayout } from "@/core/payments/events";
import { setRetentionHold } from "@/core/retention/hold";
import { getOpsPrincipal } from "./auth";
import type { OpsPrincipal } from "@/core/operators/principal";

export type ActionResult = { ok: true; message: string } | { ok: false; message: string };

const SIGNED_OUT: ActionResult = { ok: false, message: "Your session has ended or your access was changed. Sign in again." };
/** Named operator's id for the audit trail; the transitional shared login has no identity. */
const actorOf = (p: OpsPrincipal): string | null => (p.kind === "operator" ? p.operator.id : null);

export async function adjudicateAction(disputeId: string, escrowId: string, input: {
  mediator_id: string;
  decision: string;
  awarded_holder_kobo: number;
  refunded_payer_kobo: number;
  rationale: string;
}): Promise<ActionResult> {
  // Every action re-checks the operator against the database; the middleware alone is not trusted.
  const principal = await getOpsPrincipal();
  if (!principal) return SIGNED_OUT;
  try {
    // A signed-in operator always decides as themselves: the client-supplied mediator_id is ignored.
    // (The service still enforces the senior-escalation rule from that operator's stored role.)
    const mediator_id = principal.kind === "operator" ? principal.operator.id : input.mediator_id;
    await adjudicateDispute(disputeId, { ...input, mediator_id });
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
  if (!(await getOpsPrincipal())) return SIGNED_OUT;
  const r = await runAllSweeps();
  revalidatePath("/ops");
  return { ok: true, message: `Timers run: ${r.refunded} auto-refunded, ${r.escalated} escalated for silence, ${r.outbox.delivered} messages delivered.` };
}

export async function redispatchAction(transactionId: string, escrowId: string): Promise<ActionResult> {
  const principal = await getOpsPrincipal();
  if (!principal) return SIGNED_OUT;
  try {
    await redispatchPayout(transactionId, actorOf(principal));
    await flushOutbox();
    revalidatePath(`/ops/escrows/${escrowId}`);
    return { ok: true, message: "Payout sent again." };
  } catch (err) {
    if (err instanceof AppError && err.status < 500) return { ok: false, message: err.message };
    throw err;
  }
}

export async function retentionHoldAction(escrowId: string, hold: boolean, reason: string): Promise<ActionResult> {
  const principal = await getOpsPrincipal();
  if (!principal) return SIGNED_OUT;
  try {
    await setRetentionHold(escrowId, { hold, reason }, actorOf(principal));
    revalidatePath(`/ops/escrows/${escrowId}`);
    return { ok: true, message: hold ? "Legal hold placed: nothing will be removed." : "Hold released." };
  } catch (err) {
    if (err instanceof AppError && err.status < 500) return { ok: false, message: err.message };
    throw err;
  }
}
