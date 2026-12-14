import { beforeEach, describe, expect, it } from "vitest";
import { and, eq, sql } from "drizzle-orm";
import { claims, disputes, escrows, evidenceItems, idempotencyKeys, inspectionRecords, ledgerEntries, outboxEvents, transactions, users } from "@/core/db/schema";
import { runRetention, REMOVED_TEXT } from "@/core/retention/job";
import { addMonthsUtc, assertValidPolicy, dueDates, platformPolicy } from "@/core/retention/policy";
import { getObjectStore } from "@/core/evidence/object-store";
import { verifyAuditChain } from "@/core/audit/audit";
import { escrowLedgerTotals } from "@/core/ledger/ledger";
import { signedMediaPath } from "@/core/access";
import { GET as mediaGet } from "@/app/media/[id]/route";
import { GET as cronRetention } from "@/app/api/cron/retention/route";
import { auditLogs } from "@/core/db/schema";
import { api, checkIn, checkOut, createEscrowRecord, createFundedEscrow, db, DEMO, OPS_KEY, resetDatabase, setupPendingClaim } from "./helpers";

const DAY = 86_400_000;
const at = (d: Date, days: number) => new Date(d.getTime() + days * DAY);

/** A fully settled escrow with a contested ₦40k claim split 30/10. */
async function settledEscrow() {
  const { escrow, claim } = await setupPendingClaim();
  const c = await api("POST", `/v1/claims/${claim.id}/respond`, { action: "CONTEST", rebuttal_text: "TV was already damaged, see my photos" });
  const adj = await api("POST", `/v1/disputes/${c.body.dispute.id}/adjudicate`, {
    mediator_id: DEMO.operatorId, decision: "SPLIT_CUSTOM", awarded_holder_kobo: 3_000_000, refunded_payer_kobo: 1_000_000,
    rationale: "Crack visible only at check-out; bezel scratch was minor.",
  }, { key: OPS_KEY });
  expect(adj.status).toBe(200);
  const { flushOutbox } = await import("@/core/outbox/outbox");
  await flushOutbox();
  const [row] = await db().select().from(escrows).where(eq(escrows.id, escrow.id));
  return { id: escrow.id, closedAt: row!.closedAt!, claimId: claim.id };
}

beforeEach(async () => {
  await resetDatabase();
});

describe("retention policy", () => {
  it("defaults to 12 months and 6 years, validates, and clamps month ends like Postgres", () => {
    expect(platformPolicy()).toEqual({ evidenceMonths: 12, personalDataYears: 6 });
    expect(() => assertValidPolicy({ evidenceMonths: 100, personalDataYears: 6 })).toThrow();
    expect(addMonthsUtc(new Date("2026-01-31T10:00:00Z"), 1).toISOString()).toBe("2026-02-28T10:00:00.000Z");
    expect(dueDates(new Date("2026-12-14T00:00:00Z"), platformPolicy())).toEqual({
      evidenceDueAt: new Date("2027-12-14T00:00:00Z"),
      personalDataDueAt: new Date("2032-12-14T00:00:00Z"),
    });
  });
});

describe("retention job", () => {
  it("stamps closed_at when an escrow reaches a terminal state", async () => {
    const open = await createFundedEscrow();
    const [a] = await db().select().from(escrows).where(eq(escrows.id, open.id));
    expect(a!.closedAt).toBeNull();
    const s = await settledEscrow();
    expect(s.closedAt).toBeInstanceOf(Date);
  });

  it("removes nothing before the dates, evidence at 12 months, everything else at 6 years", async () => {
    const s = await settledEscrow();
    const evidenceBefore = await db().select().from(evidenceItems).where(eq(evidenceItems.escrowId, s.id));
    expect(evidenceBefore.length).toBe(10);

    let r = await runRetention({ now: at(s.closedAt, 360) });
    expect(r.evidence.files).toBe(0);

    r = await runRetention({ now: at(s.closedAt, 400) });
    expect(r.evidence).toMatchObject({ escrows: 1, files: 10 });
    const after = await db().select().from(evidenceItems).where(eq(evidenceItems.escrowId, s.id));
    for (const e of after) {
      expect(e.purgedAt).not.toBeNull();
      expect(e.sha256Hash).toMatch(/^[0-9a-f]{64}$/); // fingerprint kept
      expect(await getObjectStore().get(e.mediaUrl)).toBeNull(); // file gone
    }
    // personal details and free text still there
    const [claim] = await db().select().from(claims).where(eq(claims.id, s.claimId));
    expect(claim!.description).toBe("55-inch OLED panel cracked");
    const [u] = await db().select().from(users).where(eq(users.id, DEMO.payerId));
    expect(u!.anonymizedAt).toBeNull();

    r = await runRetention({ now: at(s.closedAt, 365 * 6 + 10) });
    expect(r.personalData.escrows).toBe(1);
    expect(r.usersAnonymized).toBe(2);
    const [claim2] = await db().select().from(claims).where(eq(claims.id, s.claimId));
    expect(claim2).toMatchObject({ description: REMOVED_TEXT, payerResponseText: null });
    const [d] = await db().select().from(disputes).where(eq(disputes.claimId, s.claimId));
    expect(d!.rationale).toBe(REMOVED_TEXT);
    const insp = await db().select().from(inspectionRecords).where(eq(inspectionRecords.escrowId, s.id));
    expect(insp.every((i) => JSON.stringify(i.payloadJson) === '{"removed":"retention"}')).toBe(true);
    const [payer] = await db().select().from(users).where(eq(users.id, DEMO.payerId));
    expect(payer).toMatchObject({ fullName: "Deleted user", bankCode: null, accountNumber: null });
    expect(payer!.email).toMatch(/@anonymized\.invalid$/);
    const [op] = await db().select().from(users).where(eq(users.id, DEMO.operatorId));
    expect(op!.anonymizedAt).toBeNull(); // staff are never anonymised
  });

  it("never touches money records, and the audit trail stays verifiable", async () => {
    const s = await settledEscrow();
    const totalsBefore = await escrowLedgerTotals(db(), s.id);
    const txBefore = await db().select().from(transactions).where(eq(transactions.escrowId, s.id));
    await runRetention({ now: at(s.closedAt, 365 * 7) });
    expect(await escrowLedgerTotals(db(), s.id)).toEqual(totalsBefore);
    expect(totalsBefore.debit).toBe(totalsBefore.credit);
    const txAfter = await db().select().from(transactions).where(eq(transactions.escrowId, s.id));
    expect(txAfter.map((t) => [t.txType, t.amountKobo, t.status])).toEqual(txBefore.map((t) => [t.txType, t.amountKobo, t.status]));
    expect((await db().select({ n: sql<number>`count(*)::int` }).from(ledgerEntries))[0]!.n).toBeGreaterThan(0);

    expect((await verifyAuditChain(db(), s.id)).valid).toBe(true);
    const actions = (await db().select().from(auditLogs).where(eq(auditLogs.escrowId, s.id))).map((a) => a.action);
    expect(actions).toContain("RETENTION_EVIDENCE_REMOVED");
    expect(actions).toContain("RETENTION_PERSONAL_DATA_REMOVED");
  });

  it("keeps free text out of the audit trail (digests only)", async () => {
    const s = await settledEscrow();
    const rows = await db().select().from(auditLogs).where(eq(auditLogs.escrowId, s.id));
    const text = JSON.stringify(rows.map((r) => r.payloadJson));
    expect(text).not.toContain("Crack visible");
    expect(text).not.toContain("bezel");
    expect(text).toContain("rationale_sha256");
    expect(text).toContain("custom_fields_sha256");
  });

  it("is idempotent: a second run finds nothing to do", async () => {
    const s = await settledEscrow();
    const now = at(s.closedAt, 365 * 7);
    await runRetention({ now });
    const again = await runRetention({ now });
    expect(again).toMatchObject({ escrowsScanned: 0, usersAnonymized: 0 });
  });

  it("a legal hold blocks removal until it is released, and needs a reason", async () => {
    const s = await settledEscrow();
    expect((await api("POST", `/v1/ops/escrows/${s.id}/retention-hold`, { hold: true }, { key: OPS_KEY })).status).toBe(422);
    expect((await api("POST", `/v1/ops/escrows/${s.id}/retention-hold`, { hold: true, reason: "x" }, { key: OPS_KEY })).status).toBe(422);
    expect((await api("POST", `/v1/ops/escrows/${s.id}/retention-hold`, { hold: true, reason: "Regulator enquiry 2026/114" })).status).toBe(403); // tenant key
    const held = await api("POST", `/v1/ops/escrows/${s.id}/retention-hold`, { hold: true, reason: "Regulator enquiry 2026/114" }, { key: OPS_KEY });
    expect(held.status).toBe(200);

    const now = at(s.closedAt, 365 * 7);
    expect((await runRetention({ now })).evidence.files).toBe(0);
    expect((await db().select().from(evidenceItems).where(eq(evidenceItems.escrowId, s.id))).every((e) => e.purgedAt === null)).toBe(true);

    await api("POST", `/v1/ops/escrows/${s.id}/retention-hold`, { hold: false }, { key: OPS_KEY });
    expect((await runRetention({ now })).evidence.files).toBe(10);
    // too late to hold personal data that is already gone
    const late = await api("POST", `/v1/ops/escrows/${s.id}/retention-hold`, { hold: true, reason: "too late now" }, { key: OPS_KEY });
    expect(late.status).toBe(409);
    expect((await verifyAuditChain(db(), s.id)).valid).toBe(true);
  });

  it("never removes anything while a payout is unsettled or the escrow is not closed", async () => {
    const s = await settledEscrow();
    await db().update(transactions).set({ status: "FAILED" }).where(and(eq(transactions.escrowId, s.id), eq(transactions.txType, "PAYOUT_PAYER")));
    expect((await runRetention({ now: at(s.closedAt, 365 * 7) })).escrowsScanned).toBe(0);

    const open = await createFundedEscrow();
    await checkIn(open.id);
    await db().update(escrows).set({ closedAt: new Date("2000-01-01") }).where(eq(escrows.id, open.id)); // even a bogus old date
    expect((await runRetention({ now: at(new Date(), 365 * 9) })).escrowsScanned).toBe(0);
  });

  it("retries files the store could not delete, and only then marks the escrow done", async () => {
    const s = await settledEscrow();
    const store = getObjectStore();
    const real = store.deleteMany.bind(store);
    store.deleteMany = async (urls) => {
      const res = await real(urls.slice(1));
      return { deleted: res.deleted, failed: [{ url: urls[0]!, error: "AccessDenied: object is locked" }] };
    };
    const now = at(s.closedAt, 400);
    const first = await runRetention({ now });
    expect(first.errors.some((e) => e.includes("locked"))).toBe(true);
    let [e] = await db().select().from(escrows).where(eq(escrows.id, s.id));
    expect(e!.evidencePurgedAt).toBeNull();
    store.deleteMany = real;
    const second = await runRetention({ now });
    expect(second.errors).toEqual([]);
    [e] = await db().select().from(escrows).where(eq(escrows.id, s.id));
    expect(e!.evidencePurgedAt).not.toBeNull();
    expect((await db().select().from(evidenceItems).where(eq(evidenceItems.escrowId, s.id))).every((x) => x.purgedAt)).toBe(true);
  });

  it("anonymises a shared user only after all of their escrows are past the period", async () => {
    const old = await settledEscrow();
    const recent = await settledEscrow(); // same guest and host
    await db().update(escrows).set({ closedAt: new Date(old.closedAt.getTime() - 8 * 365 * DAY) }).where(eq(escrows.id, old.id));
    const now = at(new Date(), 1);
    const r = await runRetention({ now });
    expect(r.personalData.escrows).toBe(1);
    expect(r.usersAnonymized).toBe(0); // still active in the recent escrow
    const r2 = await runRetention({ now: at(recent.closedAt, 365 * 7) });
    expect(r2.usersAnonymized).toBe(2);
  });

  it("refuses new escrows for anonymised parties", async () => {
    const s = await settledEscrow();
    await runRetention({ now: at(s.closedAt, 365 * 7) });
    const r = await api("POST", "/v1/escrows", { payer_id: DEMO.payerId, holder_id: DEMO.holderId, subject_id: DEMO.subjectId, amount_kobo: 1_000_000 });
    expect(r.status).toBe(422);
    expect(r.body.error.message).toMatch(/retention policy/);
  });

  it("serves a 410 for removed files and shows the retention dates in the escrow graph", async () => {
    const s = await settledEscrow();
    const [ev] = await db().select().from(evidenceItems).where(eq(evidenceItems.escrowId, s.id));
    await runRetention({ now: at(s.closedAt, 400) });
    const url = new URL(signedMediaPath(ev!.id), "http://localhost");
    const res = await mediaGet(new Request(url), { params: Promise.resolve({ id: ev!.id }) });
    expect(res.status).toBe(410);

    const g = await api("GET", `/v1/escrows/${s.id}`);
    expect(g.body.evidence.every((x: any) => x.purged === true && x.url === null && /^[0-9a-f]{64}$/.test(x.sha256))).toBe(true);
    expect(g.body.retention.evidence_removed_at).not.toBeNull();
    expect(g.body.retention.personal_data_removed_at).toBeNull();
    expect(g.body.retention.personal_data_due_at).not.toBeNull();
  });

  it("trims delivered outbox rows and old idempotency keys, not recent or pending ones", async () => {
    await createEscrowRecord();
    const old = new Date(Date.now() - 100 * DAY);
    await db().insert(outboxEvents).values([
      { kind: "WEBHOOK", eventType: "x.done.old", payloadJson: {}, status: "DONE", processedAt: old },
      { kind: "WEBHOOK", eventType: "x.done.new", payloadJson: {}, status: "DONE", processedAt: new Date() },
      { kind: "WEBHOOK", eventType: "x.pending.old", payloadJson: {}, status: "PENDING", createdAt: old },
    ]);
    await db().update(idempotencyKeys).set({ createdAt: old });
    await api("POST", "/v1/escrows", { payer_id: DEMO.payerId, holder_id: DEMO.holderId, subject_id: DEMO.subjectId, amount_kobo: 1_000_000 }, { idem: "fresh-key" });
    const r = await runRetention();
    expect(r.outboxDeleted).toBe(1);
    expect(r.idempotencyDeleted).toBeGreaterThanOrEqual(1);
    const types = (await db().select().from(outboxEvents)).map((o) => o.eventType);
    expect(types).toContain("x.done.new");
    expect(types).toContain("x.pending.old");
    expect(types).not.toContain("x.done.old");
    expect((await db().select().from(idempotencyKeys)).some((k) => k.key === "fresh-key")).toBe(true);
  });
});

describe("retention cron", () => {
  it("requires the cron secret", async () => {
    expect((await cronRetention(new Request("http://localhost/api/cron/retention"))).status).toBe(401);
    expect((await cronRetention(new Request("http://localhost/api/cron/retention", { headers: { authorization: "Bearer wrong" } }))).status).toBe(401);
    const ok = await cronRetention(new Request("http://localhost/api/cron/retention", { headers: { authorization: "Bearer test-cron-secret-0123456789" } }));
    expect(ok.status).toBe(200);
    expect((await ok.json()).ok).toBe(true);
  });
});
