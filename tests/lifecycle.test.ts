import { beforeEach, describe, expect, it } from "vitest";
import { and, eq, sql } from "drizzle-orm";
import { claims, disputes, escrows, outboxEvents, partyAccessTokens, transactions } from "@/core/db/schema";
import { flushOutbox, signWebhook } from "@/core/outbox/outbox";
import { sweepSilentClaims } from "@/core/timers/sweeps";
import { verifyAuditChain } from "@/core/audit/audit";
import { escrowLedgerTotals } from "@/core/ledger/ledger";
import { getPool } from "@/core/db/client";
import type { ConsoleNotificationAdapter } from "@/core/adapters/notification";
import type { MockPaymentAdapter } from "@/core/adapters/payment";
import {
  api, checkIn, checkOut, createEscrowRecord, createFundedEscrow, db, DEMO, fakeImage, holderToken, OPS_KEY,
  payerToken, resetDatabase, setupEscrowInClaimWindow, setupPendingClaim, sha256, uploadEvidence,
} from "./helpers";

let notification: ConsoleNotificationAdapter;
let payment: MockPaymentAdapter;
beforeEach(async () => {
  ({ notification, payment } = await resetDatabase());
});

describe("5-minute demo scenario (spec section 8) end to end", () => {
  it("create → fund → check-in → check-out → ₦40k claim (₦60k released) → contest → ₦30k/₦10k split", async () => {
    // Step 1: create — 5% fee = ₦5,000, total ₦105,000
    const created = await api("POST", "/v1/escrows", { profile_id: "short_stay_ng", payer_id: DEMO.payerId, holder_id: DEMO.holderId, subject_id: DEMO.subjectId, amount_kobo: 10_000_000 }, { idem: "DEMO-ESCROW-001" });
    expect(created.status).toBe(201);
    expect(created.body.escrow.state).toBe("CREATED");
    expect(created.body.escrow.profile_version).toBe("1.0.0");
    expect(created.body.fee).toMatchObject({ fee_kobo: 500_000, total_payable_kobo: 10_500_000 });
    const id = created.body.escrow.id as string;

    // Step 2: fund (no content-type header, exactly like the spec's curl)
    const funded = await api("POST", `/v1/escrows/${id}/fund`, { pssp_token: "tok_demo_success" }, { idem: "DEMO-FUND-001" });
    expect(funded.status).toBe(200);
    expect(funded.body.escrow.state).toBe("FUNDED");
    expect(funded.body.ledger).toEqual(
      expect.arrayContaining([
        { account: "CASH_PSSP_CLEARING", direction: "DEBIT", amount_kobo: 10_500_000 },
        { account: "ESCROW_LIABILITY_DEPOSITS", direction: "CREDIT", amount_kobo: 10_000_000 },
        { account: "REVENUE_CUSTODY_FEES", direction: "CREDIT", amount_kobo: 500_000 },
      ]),
    );

    // Step 3: check-in / check-out through the party (PWA) surface
    const hTok = holderToken(id);
    const ids: string[] = [];
    for (const slot of ["living_room", "bedrooms", "bathrooms", "kitchen_appliances", "ac_tv_electronics"]) {
      const bytes = fakeImage(slot);
      const form = new FormData();
      form.set("file", new Blob([bytes], { type: "image/jpeg" }), "x.jpg");
      form.set("slot_key", slot);
      form.set("sha256", sha256(bytes));
      form.set("evidence_id", crypto.randomUUID());
      form.set("captured_at", new Date().toISOString());
      const up = await api("POST", `/v1/party/escrows/${id}/evidence`, undefined, { key: null, party: hTok, form });
      expect(up.status).toBe(201);
      ids.push(up.body.evidence.id);
    }
    const ci = await api("POST", `/v1/party/escrows/${id}/check-in`, { client_ts: new Date().toISOString(), evidence_ids: ids, custom_fields: { keycard_count: 2 } }, { key: null, party: hTok });
    expect(ci.status).toBe(200);
    expect(ci.body.escrow.state).toBe("ACTIVE_ENGAGEMENT");
    await checkOut(id);
    const [win] = await db().select().from(escrows).where(eq(escrows.id, id));
    expect(win!.state).toBe("CLAIM_WINDOW_OPEN");
    const hours = (win!.claimDeadlineAt!.getTime() - Date.now()) / 3_600_000;
    expect(hours).toBeGreaterThan(47.9);
    expect(hours).toBeLessThanOrEqual(48);

    // Step 4: ₦40,000 claim → ₦60,000 instant partial release
    const claim = await api("POST", `/v1/escrows/${id}/claims`, { filer_id: DEMO.holderId, reason_code: "appliance_damage", amount_kobo: 4_000_000, description: "55-inch Samsung OLED panel cracked" }, { idem: "DEMO-CLAIM-001" });
    expect(claim.status).toBe(201);
    expect(claim.body.partial_release.amount_kobo).toBe(6_000_000);
    expect(claim.body.escrow.held_balance_kobo).toBe(4_000_000);
    expect(claim.body.quote_outstanding).toBe(true);
    await flushOutbox();
    const sms = notification.sent.find((m) => m.text.includes("refunded immediately"));
    expect(sms?.to).toBe("+2348010000002");
    expect(sms?.text).toContain("₦60,000.00 refunded immediately. ₦40,000.00 held under claim.");
    const [partial] = await db().select().from(transactions).where(and(eq(transactions.escrowId, id), eq(transactions.txType, "PARTIAL_RELEASE")));
    expect(partial!.status).toBe("SUCCESS");

    // Step 5: payer contests via their link → IN_MEDIATION → mediator splits ₦30k / ₦10k
    const resp = await api("POST", `/v1/party/escrows/${id}/claims/${claim.body.claim.id}/respond`, { action: "CONTEST", rebuttal_text: "TV was defective at check-in" }, { key: null, party: payerToken(id) });
    expect(resp.status).toBe(200);
    expect(resp.body.escrow.state).toBe("IN_MEDIATION");
    const disputeId = resp.body.dispute.id as string;

    const queue = await api("GET", "/v1/ops/escrows?profile_id=short_stay_ng&state=IN_MEDIATION", undefined, { key: OPS_KEY });
    expect(queue.status).toBe(200);
    expect(queue.body.items).toHaveLength(1);
    expect(queue.body.items[0].aging.sla).toBe("ok");
    expect(queue.body.items[0].dispute.requires_senior).toBe(false);

    const adj = await api("POST", `/v1/disputes/${disputeId}/adjudicate`, {
      mediator_id: DEMO.operatorId,
      decision: "SPLIT_CUSTOM",
      awarded_holder_kobo: 3_000_000,
      refunded_payer_kobo: 1_000_000,
      rationale: "Comparative evidence indicates TV was damaged during stay, but quote was excessive.",
    }, { key: OPS_KEY });
    expect(adj.status).toBe(200);
    expect(adj.body.escrow.state).toBe("ADJUDICATED_AND_SETTLED");
    expect(adj.body.escrow.held_balance_kobo).toBe(0);
    await flushOutbox();

    const graph = await api("GET", `/v1/escrows/${id}`);
    expect(graph.body.ledger.balanced).toBe(true);
    expect(graph.body.ledger.accounts).toEqual({
      CASH_PSSP_CLEARING: 10_500_000,
      ESCROW_LIABILITY_DEPOSITS: 0,
      REVENUE_CUSTODY_FEES: -500_000,
      SETTLEMENT_CLEARING_PAYER: -7_000_000, // 60k partial + 10k award
      SETTLEMENT_CLEARING_HOLDER: -3_000_000,
    });
    expect(graph.body.audit.chain.valid).toBe(true);
    expect(graph.body.transactions.every((t: { status: string }) => t.status === "SUCCESS")).toBe(true);
    expect(payment.clearingBalanceKobo).toBe(500_000); // only Kautions' fee remains with the PSP

    const events = (await db().select().from(outboxEvents).where(and(eq(outboxEvents.escrowId, id), eq(outboxEvents.kind, "WEBHOOK"))).orderBy(outboxEvents.id)).map((e) => e.eventType);
    expect(events).toEqual(["escrow.funded", "checkin.recorded", "checkout.recorded", "claim.filed", "claim.responded", "dispute.opened", "escrow.released"]);
  });
});

describe("claim responses", () => {
  it("ACCEPT pays the holder the claimed amount and settles", async () => {
    const { escrow, claim } = await setupPendingClaim();
    const r = await api("POST", `/v1/claims/${claim.id}/respond`, { action: "ACCEPT" });
    expect(r.status).toBe(200);
    expect(r.body.escrow.state).toBe("ADJUDICATED_AND_SETTLED");
    await flushOutbox();
    const t = await db().select().from(transactions).where(and(eq(transactions.escrowId, escrow.id), eq(transactions.txType, "PAYOUT_HOLDER")));
    expect(t[0]).toMatchObject({ amountKobo: 4_000_000, recipientId: DEMO.holderId, status: "SUCCESS" });
  });

  it("CONTEST requires rebuttal text", async () => {
    const { claim } = await setupPendingClaim();
    const r = await api("POST", `/v1/claims/${claim.id}/respond`, { action: "CONTEST" });
    expect(r.status).toBe(422);
  });

  it("the holder cannot respond to their own claim via the party link", async () => {
    const { escrow, claim } = await setupPendingClaim();
    const r = await api("POST", `/v1/party/escrows/${escrow.id}/claims/${claim.id}/respond`, { action: "ACCEPT" }, { key: null, party: holderToken(escrow.id) });
    expect(r.status).toBe(403);
  });

  it("a response after the deadline is refused and the silence sweep escalates (webhook high priority, no money moved)", async () => {
    const { escrow, claim } = await setupPendingClaim();
    await db().update(claims).set({ responseDeadlineAt: new Date(Date.now() - 1000) }).where(eq(claims.id, claim.id));
    const late = await api("POST", `/v1/claims/${claim.id}/respond`, { action: "ACCEPT" });
    expect(late.status).toBe(409);
    expect(await sweepSilentClaims()).toBe(1);
    expect(await sweepSilentClaims()).toBe(0); // idempotent
    const [d] = await db().select().from(disputes).where(eq(disputes.claimId, claim.id));
    expect(d!.openedReason).toBe("PAYER_SILENCE");
    const [ev] = await db().select().from(outboxEvents).where(and(eq(outboxEvents.escrowId, escrow.id), eq(outboxEvents.eventType, "dispute.opened")));
    expect(ev!.payloadJson).toMatchObject({ priority: "high", data: { reason: "payer_silence", funds_moved: false } });
  });
});

describe("validation and state guards", () => {
  it("rejects a reason code outside the profile taxonomy", async () => {
    const e = await setupEscrowInClaimWindow();
    const r = await api("POST", `/v1/escrows/${e.id}/claims`, { filer_id: DEMO.holderId, reason_code: "bad_vibes", amount_kobo: 100, description: "x" });
    expect(r.status).toBe(422);
    expect(r.body.error.details.allowed).toContain("appliance_damage");
  });

  it("rejects a claim above the held balance, and a claim by the payer", async () => {
    const e = await setupEscrowInClaimWindow();
    const over = await api("POST", `/v1/escrows/${e.id}/claims`, { filer_id: DEMO.holderId, reason_code: "missing_items", amount_kobo: 10_000_001, description: "x" });
    expect(over.status).toBe(422);
    const byPayer = await api("POST", `/v1/escrows/${e.id}/claims`, { filer_id: DEMO.payerId, reason_code: "missing_items", amount_kobo: 100, description: "x" });
    expect(byPayer.status).toBe(403);
  });

  it("a claim for the full balance releases nothing and only one claim is allowed", async () => {
    const e = await setupEscrowInClaimWindow();
    const r = await api("POST", `/v1/escrows/${e.id}/claims`, { filer_id: DEMO.holderId, reason_code: "missing_items", amount_kobo: 10_000_000, description: "everything gone" });
    expect(r.status).toBe(201);
    expect(r.body.partial_release).toBeNull();
    const again = await api("POST", `/v1/escrows/${e.id}/claims`, { filer_id: DEMO.holderId, reason_code: "missing_items", amount_kobo: 1, description: "x" });
    expect(again.status).toBe(409);
  });

  it("check-in requires every profile evidence slot and the required custom field", async () => {
    const e = await createFundedEscrow();
    const one = await uploadEvidence(e.id, "living_room", DEMO.holderId);
    const missingSlots = await api("POST", `/v1/escrows/${e.id}/check-in`, { recorded_by: DEMO.holderId, client_ts: new Date().toISOString(), evidence_ids: [one], custom_fields: { keycard_count: 1 } });
    expect(missingSlots.status).toBe(422);
    expect(missingSlots.body.error.details.missing_slots).toEqual(["bedrooms", "bathrooms", "kitchen_appliances", "ac_tv_electronics"]);
    const noKeycards = await api("POST", `/v1/escrows/${e.id}/check-in`, { recorded_by: DEMO.holderId, client_ts: new Date().toISOString(), evidence_ids: [one] });
    expect(noKeycards.status).toBe(422);
    expect(noKeycards.body.error.details).toEqual([{ field: "keycard_count", message: "required" }]);
  });

  it("enforces the state machine (cannot check out before check-in, cannot fund twice)", async () => {
    const e = await createFundedEscrow();
    const early = await api("POST", `/v1/escrows/${e.id}/check-out`, { recorded_by: DEMO.holderId, client_ts: new Date().toISOString(), evidence_ids: [] });
    expect(early.status).toBe(409);
    const twice = await api("POST", `/v1/escrows/${e.id}/fund`, { pssp_token: "tok_x" });
    expect(twice.status).toBe(409);
    expect(twice.body.error.code).toBe("InvalidStateTransitionError");
  });

  it("a declined card leaves the escrow CREATED with no ledger postings; a retry with a new key succeeds", async () => {
    const e = await createEscrowRecord();
    const declined = await api("POST", `/v1/escrows/${e.id}/fund`, { pssp_token: "tok_fail_insufficient" });
    expect(declined.status).toBe(402);
    expect((await escrowLedgerTotals(db(), e.id)).debit).toBe(0);
    const ok = await api("POST", `/v1/escrows/${e.id}/fund`, { pssp_token: "tok_good" });
    expect(ok.status).toBe(200);
  });

  it("adjudication must exhaust the held balance, match the decision and come from an operator", async () => {
    const { escrow, claim } = await setupPendingClaim();
    const c = await api("POST", `/v1/claims/${claim.id}/respond`, { action: "CONTEST", rebuttal_text: "no" });
    const disputeId = c.body.dispute.id;
    const base = { mediator_id: DEMO.operatorId, rationale: "Evidence reviewed side by side." };
    const bad = [
      { ...base, decision: "SPLIT_CUSTOM", awarded_holder_kobo: 3_000_000, refunded_payer_kobo: 500_000 },
      { ...base, decision: "UPHELD_CLAIMANT", awarded_holder_kobo: 3_000_000, refunded_payer_kobo: 1_000_000 },
      { ...base, mediator_id: DEMO.payerId, decision: "DISMISSED_CLAIMANT", awarded_holder_kobo: 0, refunded_payer_kobo: 4_000_000 },
    ];
    for (const b of bad) expect((await api("POST", `/v1/disputes/${disputeId}/adjudicate`, b, { key: OPS_KEY })).status).toBeGreaterThanOrEqual(403);
    const ok = await api("POST", `/v1/disputes/${disputeId}/adjudicate`, { ...base, decision: "DISMISSED_CLAIMANT", awarded_holder_kobo: 0, refunded_payer_kobo: 4_000_000 }, { key: OPS_KEY });
    expect(ok.status).toBe(200);
    const again = await api("POST", `/v1/disputes/${disputeId}/adjudicate`, { ...base, decision: "DISMISSED_CLAIMANT", awarded_holder_kobo: 0, refunded_payer_kobo: 4_000_000 }, { key: OPS_KEY });
    expect(again.status).toBe(409);
    expect((await escrowLedgerTotals(db(), escrow.id)).debit).toBe(10_500_000 + 6_000_000 + 4_000_000);
  });

  it("claims at or above the escalation threshold need a senior mediator", async () => {
    const { claim } = await setupPendingClaim({ amountKobo: 8_000_000 }); // 80% of deposit >= 75%
    const c = await api("POST", `/v1/claims/${claim.id}/respond`, { action: "CONTEST", rebuttal_text: "no" });
    expect(c.body.dispute.requires_senior).toBe(true);
    const body = { decision: "SPLIT_CUSTOM", awarded_holder_kobo: 4_000_000, refunded_payer_kobo: 4_000_000, rationale: "Half each on the evidence." };
    expect((await api("POST", `/v1/disputes/${c.body.dispute.id}/adjudicate`, { ...body, mediator_id: DEMO.operatorId }, { key: OPS_KEY })).status).toBe(403);
    expect((await api("POST", `/v1/disputes/${c.body.dispute.id}/adjudicate`, { ...body, mediator_id: DEMO.seniorOperatorId }, { key: OPS_KEY })).status).toBe(200);
  });
});

describe("API security", () => {
  it("requires an API key, and keeps tenant and operator surfaces apart", async () => {
    expect((await api("GET", "/v1/ops/escrows", undefined, { key: null })).status).toBe(401);
    expect((await api("GET", "/v1/ops/escrows", undefined, { key: "kt_wrong" })).status).toBe(401);
    expect((await api("GET", "/v1/ops/escrows")).status).toBe(403); // tenant key on ops route
    expect((await api("POST", "/v1/escrows", {}, { key: OPS_KEY })).status).toBe(403);
  });

  it("requires Idempotency-Key on mutations and rejects key reuse with a different body", async () => {
    const e = await createEscrowRecord();
    expect((await api("POST", `/v1/escrows/${e.id}/fund`, { pssp_token: "t" }, { idem: null })).status).toBe(422);
    await api("POST", `/v1/escrows/${e.id}/fund`, { pssp_token: "t" }, { idem: "K1" });
    const reuse = await api("POST", `/v1/escrows/${e.id}/fund`, { pssp_token: "different" }, { idem: "K1" });
    expect(reuse.status).toBe(409);
    expect(reuse.body.error.code).toBe("IdempotencyConflictError");
  });

  it("isolates tenants", async () => {
    const e = await createEscrowRecord();
    const { hashApiKey } = await import("@/core/http/auth");
    await getPool().query(`INSERT INTO tenants(name, api_key_hash, default_profile_id) VALUES ('Other', $1, 'short_stay_ng')`, [hashApiKey("kt_other")]);
    expect((await api("GET", `/v1/escrows/${e.id}`, undefined, { key: "kt_other" })).status).toBe(404);
    expect((await api("POST", `/v1/escrows/${e.id}/fund`, { pssp_token: "t" }, { key: "kt_other" })).status).toBe(404);
  });

  it("party links expire, revoke immediately, and can be safely reissued", async () => {
    const e = await createEscrowRecord();
    const original = payerToken(e.id);
    expect((await api("GET", `/v1/party/escrows/${e.id}`, undefined, { key: null, party: original })).status).toBe(200);
    const [stored] = await db().select().from(partyAccessTokens).where(eq(partyAccessTokens.escrowId, e.id));
    await db().update(partyAccessTokens).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(partyAccessTokens.id, stored!.id));
    expect((await api("GET", `/v1/party/escrows/${e.id}`, undefined, { key: null, party: original })).status).toBe(401);

    const issued = await api("POST", `/v1/escrows/${e.id}/party-links`, { party: "payer" });
    expect(issued.status).toBe(201);
    const fresh = new URL(issued.body.url).searchParams.get("t")!;
    expect(fresh).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect((await api("GET", `/v1/party/escrows/${e.id}`, undefined, { key: null, party: fresh })).status).toBe(200);

    const revoked = await api("POST", `/v1/escrows/${e.id}/party-links/${DEMO.payerId}/revoke`, {});
    expect(revoked.status).toBe(200);
    expect(revoked.body.revoked_count).toBeGreaterThan(0);
    expect((await api("GET", `/v1/party/escrows/${e.id}`, undefined, { key: null, party: fresh })).status).toBe(401);
    expect((await api("GET", `/v1/party/escrows/${e.id}`, undefined, { key: null, party: `${DEMO.payerId}.legacy-signature-token-value` })).status).toBe(401);
  });

  it("party links are bound to one escrow and cannot be forged", async () => {
    const a = await createFundedEscrow();
    const b = await createFundedEscrow();
    expect((await api("GET", `/v1/party/escrows/${a.id}`, undefined, { key: null, party: payerToken(a.id) })).status).toBe(200);
    expect((await api("GET", `/v1/party/escrows/${b.id}`, undefined, { key: null, party: payerToken(a.id) })).status).toBe(401);
    const forged = `${DEMO.holderId}.${payerToken(a.id).split(".")[1]}`;
    expect((await api("GET", `/v1/party/escrows/${a.id}`, undefined, { key: null, party: forged })).status).toBe(401);
  });

  it("hash-mismatched evidence is rejected over HTTP too, and replaying the same evidence id is idempotent", async () => {
    const e = await createFundedEscrow();
    const bytes = fakeImage("x");
    const form = new FormData();
    form.set("file", new Blob([bytes], { type: "image/png" }), "x.png");
    form.set("slot_key", "living_room");
    form.set("sha256", sha256(fakeImage("other")));
    form.set("uploader_id", DEMO.holderId);
    const r = await api("POST", `/v1/escrows/${e.id}/evidence`, undefined, { form });
    expect(r.status).toBe(422);
    expect(r.body.error.code).toBe("CryptographicHashMismatchError");

    const evId = crypto.randomUUID();
    const send = () => {
      const f = new FormData();
      f.set("file", new Blob([bytes], { type: "image/png" }), "x.png");
      f.set("slot_key", "living_room");
      f.set("sha256", sha256(bytes));
      f.set("evidence_id", evId);
      return api("POST", `/v1/party/escrows/${e.id}/evidence`, undefined, { key: null, party: holderToken(e.id), form: f });
    };
    const [first, second] = [await send(), await send()];
    expect(first.status).toBe(201);
    expect(second.status).toBe(201);
    expect(second.body.evidence.id).toBe(evId);
  });
});

describe("tamper evidence", () => {
  it("the ledger and audit log are append-only and unbalanced postings are refused by Postgres", async () => {
    const e = await createFundedEscrow();
    await expect(getPool().query("UPDATE ledger_entries SET amount_kobo = 1")).rejects.toThrow(/append-only/);
    await expect(getPool().query("DELETE FROM audit_logs")).rejects.toThrow(/append-only/);
    const [t] = await db().select().from(transactions).where(eq(transactions.escrowId, e.id));
    await expect(
      getPool().query(`INSERT INTO ledger_entries(transaction_id, account_code, direction, amount_kobo) VALUES ($1, 'CASH_PSSP_CLEARING', 'DEBIT', 1)`, [t!.id]),
    ).rejects.toThrow(/Unbalanced/);
  });

  it("editing a historical audit row breaks chain verification", async () => {
    const e = await setupEscrowInClaimWindow();
    expect((await verifyAuditChain(db(), e.id)).valid).toBe(true);
    const c = await getPool().connect();
    try {
      await c.query("BEGIN");
      await c.query("ALTER TABLE audit_logs DISABLE TRIGGER trg_audit_append_only");
      await c.query(`UPDATE audit_logs SET payload_json = '{"forged":true}' WHERE id = (SELECT min(id) FROM audit_logs WHERE escrow_id = $1)`, [e.id]);
      await c.query("ALTER TABLE audit_logs ENABLE TRIGGER trg_audit_append_only");
      await c.query("COMMIT");
    } finally {
      c.release();
    }
    const v = await verifyAuditChain(db(), e.id);
    expect(v.valid).toBe(false);
  });

  it("webhooks are signed with HMAC SHA-256", () => {
    expect(signWebhook("secret", '{"a":1}')).toBe("sha256=" + require("node:crypto").createHmac("sha256", "secret").update('{"a":1}').digest("hex"));
  });
});

describe("concurrency", () => {
  it("two simultaneous claims on one escrow: exactly one wins, ledger stays balanced", async () => {
    const e = await setupEscrowInClaimWindow();
    const file = () => api("POST", `/v1/escrows/${e.id}/claims`, { filer_id: DEMO.holderId, reason_code: "missing_items", amount_kobo: 1_000_000, description: "x" });
    const results = await Promise.all([file(), file(), file()]);
    expect(results.filter((r) => r.status === 201)).toHaveLength(1);
    const n = await db().execute(sql`SELECT count(*)::int AS n FROM transactions WHERE escrow_id = ${e.id} AND tx_type = 'PARTIAL_RELEASE'`);
    expect((n.rows[0] as { n: number }).n).toBe(1);
    const totals = await escrowLedgerTotals(db(), e.id);
    expect(totals.debit).toBe(totals.credit);
  });

  it("a failed payout is retried by the outbox and the escrow is only released once it succeeds", async () => {
    const { escrow, claim } = await setupPendingClaim();
    payment.failTransfers = true;
    await api("POST", `/v1/claims/${claim.id}/respond`, { action: "ACCEPT" });
    await flushOutbox();
    let released = await db().select().from(outboxEvents).where(and(eq(outboxEvents.escrowId, escrow.id), eq(outboxEvents.eventType, "escrow.released")));
    expect(released).toHaveLength(0);
    payment.failTransfers = false;
    await db().update(outboxEvents).set({ nextAttemptAt: new Date(0) }).where(eq(outboxEvents.status, "PENDING"));
    await flushOutbox();
    await flushOutbox();
    released = await db().select().from(outboxEvents).where(and(eq(outboxEvents.escrowId, escrow.id), eq(outboxEvents.eventType, "escrow.released")));
    expect(released).toHaveLength(1);
  });
});
