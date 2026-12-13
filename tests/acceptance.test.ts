// Spec section 8: "MVP-1 Strict Invariants & Architectural Verification" (T1-T5).
import { beforeEach, describe, expect, it } from "vitest";
import { and, eq, sql } from "drizzle-orm";
import { claims, escrows, transactions } from "@/core/db/schema";
import { evidenceService } from "@/core/evidence/service";
import { sweepExpiredClaimWindows, sweepSilentClaims } from "@/core/timers/sweeps";
import { flushOutbox } from "@/core/outbox/outbox";
import { api, createEscrowRecord, createFundedEscrow, db, resetDatabase, setupEscrowInClaimWindow, setupPendingClaim, checkIn, checkOut } from "./helpers";

beforeEach(async () => {
  await resetDatabase();
});

describe("MVP-1 Strict Invariants & Architectural Verification", () => {
  it("T1: Double-Entry Balance Invariant — SUM(debits) === SUM(credits) across all lifecycle events", async () => {
    const escrow = await createFundedEscrow({ amountKobo: 10_000_000 });
    expect(escrow.fee_kobo).toBe(500_000);
    // triggerFullCheckoutAndRelease: check-in, check-out, claim window lapses, full refund, payout.
    await checkIn(escrow.id);
    await checkOut(escrow.id);
    expect(await sweepExpiredClaimWindows(new Date(Date.now() + 49 * 3_600_000))).toBe(1);
    await flushOutbox();

    // Spec SQL verbatim except columns are qualified with `le.`: both tables have amount_kobo,
    // so the unqualified spec query is rejected by Postgres as ambiguous.
    const balanceCheck = await db().execute(sql`
      SELECT
        SUM(CASE WHEN le.direction = 'DEBIT' THEN le.amount_kobo ELSE 0 END) as total_debit,
        SUM(CASE WHEN le.direction = 'CREDIT' THEN le.amount_kobo ELSE 0 END) as total_credit
      FROM ledger_entries le
      JOIN transactions t ON le.transaction_id = t.id
      WHERE t.escrow_id = ${escrow.id}
    `);
    const row = balanceCheck.rows[0] as { total_debit: string; total_credit: string };
    expect(row.total_debit).toEqual(row.total_credit);
    expect(Number(row.total_debit)).toBe(10_500_000 + 10_000_000); // collection + full refund

    const [e] = await db().select().from(escrows).where(eq(escrows.id, escrow.id));
    expect(e!.state).toBe("REFUNDED_FULL");
    expect(e!.heldBalanceKobo).toBe(0);
    const refund = await db().select().from(transactions).where(and(eq(transactions.escrowId, escrow.id), eq(transactions.txType, "FULL_REFUND")));
    expect(refund[0]!.status).toBe("SUCCESS");
  });

  it("T2: Atomic Partial Release Math — filing ₦40,000 claim on ₦100,000 deposit yields immediate ₦60,000 refund", async () => {
    const escrow = await setupEscrowInClaimWindow({ depositKobo: 10_000_000 });
    const response = await api("POST", `/v1/escrows/${escrow.id}/claims`, {
      filer_id: escrow.holder_id,
      reason_code: "appliance_damage",
      amount_kobo: 4_000_000,
      description: "Cracked OLED Panel",
    });
    expect(response.status).toBe(201);
    expect(response.body.escrow.state).toBe("CLAIM_PENDING_RESPONSE");

    const [updatedEscrow] = await db().select().from(escrows).where(eq(escrows.id, escrow.id));
    expect(updatedEscrow!.heldBalanceKobo).toBe(4_000_000);
    const [partialReleaseTx] = await db()
      .select()
      .from(transactions)
      .where(and(eq(transactions.escrowId, escrow.id), eq(transactions.txType, "PARTIAL_RELEASE")));
    expect(partialReleaseTx!.amountKobo).toBe(6_000_000);
    expect(partialReleaseTx!.recipientId).toBe(escrow.payer_id);
  });

  it("T3: Silence Rule Routing — claim expiration without response routes to IN_MEDIATION, never default approval", async () => {
    const { claim } = await setupPendingClaim();
    await db().update(claims).set({ responseDeadlineAt: new Date(Date.now() - 1000) }).where(eq(claims.id, claim.id));
    await sweepSilentClaims(); // runSilenceSweepWorker

    const [updatedClaim] = await db().select().from(claims).where(eq(claims.id, claim.id));
    const [updatedEscrow] = await db().select().from(escrows).where(eq(escrows.id, claim.escrow_id));
    expect(updatedClaim!.state).toBe("ESCALATED_SILENCE");
    expect(updatedEscrow!.state).toBe("IN_MEDIATION");
    expect(updatedEscrow!.heldBalanceKobo).toBe(4_000_000); // nothing paid to the holder
    const holderPayouts = await db().select().from(transactions).where(and(eq(transactions.escrowId, claim.escrow_id), eq(transactions.txType, "PAYOUT_HOLDER")));
    expect(holderPayouts).toHaveLength(0);
  });

  it("T4: Evidence Tamper Protection — reject uploaded media when binary SHA-256 does not match client declaration", async () => {
    const invalidSha = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";
    const actualBuffer = Buffer.from("corrupted or manipulated image data");
    await expect(
      evidenceService.uploadEvidence({ escrowId: "mock-id", slotKey: "living_room", fileBuffer: actualBuffer, clientDeclaredHash: invalidSha }),
    ).rejects.toThrow("CryptographicHashMismatchError");
  });

  it("T5: Idempotency Protection — identical payments are rejected without duplicate ledger mutations", async () => {
    const escrow = await createEscrowRecord();
    const idempotencyKey = "PAY_KEY_123456789";
    const res1 = await api("POST", `/v1/escrows/${escrow.id}/fund`, { pssp_token: "tok_mock" }, { idem: idempotencyKey });
    const res2 = await api("POST", `/v1/escrows/${escrow.id}/fund`, { pssp_token: "tok_mock" }, { idem: idempotencyKey });
    expect(res1.status).toBe(200);
    expect(res2.status).toBe(200);
    expect(res2.headers.get("idempotent-replayed")).toBe("true");
    expect(res2.body).toEqual(res1.body);

    const txRecords = await db().select().from(transactions).where(eq(transactions.escrowId, escrow.id));
    expect(txRecords).toHaveLength(1);
    expect(txRecords[0]!.idempotencyKey).toContain(idempotencyKey);
    const ledgerRows = await db().execute(sql`SELECT count(*)::int AS n FROM ledger_entries le JOIN transactions t ON t.id = le.transaction_id WHERE t.escrow_id = ${escrow.id}`);
    expect((ledgerRows.rows[0] as { n: number }).n).toBe(3);
  });
});
