"use server";
import { and, eq, gte, sql } from "drizzle-orm";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { getDb } from "@/core/db/client";
import { claims, disputes, escrows } from "@/core/db/schema";
import { createEscrow } from "@/core/escrow/service";
import { adjudicateDispute } from "@/core/disputes/service";
import { flushOutbox } from "@/core/outbox/outbox";
import { demoToken, verifyDemoToken } from "@/core/access";
import { demoMode } from "@/core/util/config";
import { AppError } from "@/core/errors";
import { DEMO } from "@/seed";
import type { ActionResult } from "@/app/ops/actions";
import type { AdjudicationInput } from "@/app/ops/escrows/[id]/adjudication-form";

const DAILY_LIMIT = () => Number(process.env.DEMO_DAILY_LIMIT ?? 100);

/** Creates a fresh demo escrow for one visitor and sends them to its hub. */
export async function startDemoAction(): Promise<void> {
  if (!demoMode()) throw new Error("Demo mode is off");
  const since = new Date(Date.now() - 24 * 3_600_000);
  const [count] = await getDb()
    .select({ n: sql<number>`count(*)::int` })
    .from(escrows)
    .where(and(eq(escrows.tenantId, DEMO.tenantId), gte(escrows.createdAt, since)));
  if ((count?.n ?? 0) >= DAILY_LIMIT()) redirect("/?demo=full");
  const { escrow } = await createEscrow(
    { kind: "tenant", tenantId: DEMO.tenantId },
    { subject_id: DEMO.subjectId, payer_id: DEMO.payerId, holder_id: DEMO.holderId, amount_kobo: 10_000_000 },
  );
  redirect(`/demo/${escrow.id}?k=${demoToken(escrow.id)}`);
}

/** Settles the visitor's own demo dispute as the seeded Kautions mediator. */
export async function demoAdjudicateAction(escrowId: string, token: string, disputeId: string, input: AdjudicationInput): Promise<ActionResult> {
  if (!demoMode() || !verifyDemoToken(escrowId, token)) return { ok: false, message: "This demo link is not valid." };
  const [row] = await getDb()
    .select({ tenantId: escrows.tenantId, requiresSenior: disputes.requiresSenior })
    .from(disputes)
    .innerJoin(claims, eq(claims.id, disputes.claimId))
    .innerJoin(escrows, eq(escrows.id, claims.escrowId))
    .where(and(eq(disputes.id, disputeId), eq(escrows.id, escrowId)));
  if (!row || row.tenantId !== DEMO.tenantId) return { ok: false, message: "Dispute not found for this demo." };
  try {
    await adjudicateDispute(disputeId, { ...input, mediator_id: row.requiresSenior ? DEMO.seniorOperatorId : DEMO.operatorId });
    await flushOutbox();
    revalidatePath(`/demo/${escrowId}`);
    revalidatePath(`/demo/${escrowId}/mediate`);
    return { ok: true, message: "Settlement confirmed and payouts released." };
  } catch (err) {
    if (err instanceof AppError && err.status < 500) return { ok: false, message: err.message };
    throw err;
  }
}
