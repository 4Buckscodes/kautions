import { beforeEach, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { escrows, outboxEvents, transactions } from "@/core/db/schema";
import { PaystackAdapter, PaystackUnavailableError } from "@/core/adapters/paystack";
import { WebhookSignatureError } from "@/core/adapters/payment";
import { setAdapters } from "@/core/adapters";
import { handleApiRequest } from "@/core/http/router";
import { flushOutbox } from "@/core/outbox/outbox";
import { reconcilePendingPayments } from "@/core/payments/events";
import { escrowLedgerTotals } from "@/core/ledger/ledger";
import { FakePaystack } from "./fake-paystack";
import { api, checkIn, checkOut, createEscrowRecord, db, DEMO, OPS_KEY, payerToken, resetDatabase } from "./helpers";

const ref = PaystackAdapter.reference;

describe("PaystackAdapter (against a fake Paystack API)", () => {
  let fake: FakePaystack;
  let ps: PaystackAdapter;
  beforeEach(() => {
    fake = new FakePaystack();
    ps = new PaystackAdapter({ secretKey: fake.secretKey, webhookSecret: fake.webhookSecret, fetchImpl: fake.fetch });
  });

  it("derives references valid for both transactions and transfers, deterministically", () => {
    const r = ref("PAYOUT_HOLDER_6bcbde4e-d377-4c03-8c1f-2e253e250301_caf7d993-b137-4d37-9887-2ab396c7e5dc");
    expect(r).toMatch(/^[a-z0-9_-]{16,50}$/); // transfer rule
    expect(r).toMatch(/^[A-Za-z0-9.=-]+$/); // transaction rule
    expect(ref("x")).toBe(ref("x"));
    expect(ref("x")).not.toBe(ref("y"));
  });

  it("refuses a malformed secret key", () => {
    expect(() => new PaystackAdapter({ secretKey: "pk_test_abc" })).toThrow(/sk_test_/);
  });

  it("charges a saved card authorization with the documented body", async () => {
    const r = await ps.charge({ amountKobo: 10_500_000, currency: "NGN", token: "AUTH_abc123", reference: "COLLECTION:e:k", payerId: "p", payerEmail: "payer@example.com" });
    expect(r).toMatchObject({ status: "SUCCESS", providerRef: ref("COLLECTION:e:k"), amountKobo: 10_500_000, currency: "NGN" });
    const call = fake.calls.find((c) => c.path === "/transaction/charge_authorization")!;
    expect(call.auth).toBe(`Bearer ${fake.secretKey}`);
    expect(call.body).toEqual({ email: "payer@example.com", amount: 10_500_000, authorization_code: "AUTH_abc123", reference: ref("COLLECTION:e:k"), currency: "NGN" });
  });

  it("maps declined and in-flight charges, and resolves a repeated reference by verifying it", async () => {
    fake.chargeAuthStatus = "failed";
    expect(await ps.charge({ amountKobo: 100, currency: "NGN", token: "AUTH_x", reference: "a", payerId: "p", payerEmail: "e@x.co" })).toMatchObject({ status: "FAILED", failureReason: "Declined" });
    fake.chargeAuthStatus = "ongoing";
    expect((await ps.charge({ amountKobo: 100, currency: "NGN", token: "AUTH_x", reference: "b", payerId: "p", payerEmail: "e@x.co" })).status).toBe("PENDING");
    fake.pay(ref("b"));
    expect((await ps.charge({ amountKobo: 100, currency: "NGN", token: "AUTH_x", reference: "b", payerId: "p", payerEmail: "e@x.co" })).status).toBe("SUCCESS");
  });

  it("accepts a completed Paystack payment reference only for the exact amount", async () => {
    await ps.initializeCheckout({ amountKobo: 5000, currency: "NGN", reference: "popup", payerEmail: "e@x.co", callbackUrl: "https://x" });
    fake.pay(ref("popup"));
    expect((await ps.charge({ amountKobo: 5000, currency: "NGN", token: ref("popup"), reference: "r1", payerId: "p", payerEmail: "e@x.co" })).status).toBe("SUCCESS");
    const wrong = await ps.charge({ amountKobo: 9999, currency: "NGN", token: ref("popup"), reference: "r2", payerId: "p", payerEmail: "e@x.co" });
    expect(wrong.status).toBe("FAILED");
    expect(wrong.failureReason).toMatch(/amount mismatch/);
    expect((await ps.charge({ amountKobo: 5000, currency: "NGN", token: "nope-123", reference: "r3", payerId: "p", payerEmail: "e@x.co" })).failureReason).toMatch(/not found/);
  });

  it("starts a hosted checkout with the callback url", async () => {
    const c = await ps.initializeCheckout({ amountKobo: 10_500_000, currency: "NGN", reference: "COLLECTION:e:k2", payerEmail: "e@x.co", callbackUrl: "https://app/e/1?t=x" });
    expect(c.authorizationUrl).toBe(`https://checkout.paystack.com/${ref("COLLECTION:e:k2")}`);
    expect(fake.calls.at(-1)!.body).toMatchObject({ email: "e@x.co", amount: 10_500_000, currency: "NGN", callback_url: "https://app/e/1?t=x", reference: ref("COLLECTION:e:k2") });
  });

  it("creates a transfer recipient once and maps transfer statuses", async () => {
    const recipient = { userId: "u", name: "Adaeze Okafor", bankCode: "058", accountNumber: "0123456789" };
    const a = await ps.transfer({ amountKobo: 6_000_000, currency: "NGN", recipient, reference: "PARTIAL_RELEASE_x", narration: "refund" });
    expect(a).toMatchObject({ status: "PENDING", providerRef: ref("PARTIAL_RELEASE_x") });
    fake.transferStatus = "success";
    expect((await ps.transfer({ amountKobo: 1, currency: "NGN", recipient, reference: "two", narration: "n" })).status).toBe("SUCCESS");
    fake.transferStatus = "otp";
    expect((await ps.transfer({ amountKobo: 1, currency: "NGN", recipient, reference: "three", narration: "n" })).failureReason).toMatch(/OTP/);
    expect(fake.calls.filter((c) => c.path === "/transferrecipient")).toHaveLength(1);
    expect(fake.calls.find((c) => c.path === "/transfer")!.body).toMatchObject({ source: "balance", amount: 6_000_000, recipient: "RCP_1", currency: "NGN" });
  });

  it("a retried transfer reuses its reference and reports the existing outcome; refusals are retryable", async () => {
    const recipient = { userId: "u", name: "N", bankCode: "058", accountNumber: "0123456789" };
    await ps.transfer({ amountKobo: 1, currency: "NGN", recipient, reference: "same", narration: "n" });
    fake.settleTransfer(ref("same"), "success");
    expect((await ps.transfer({ amountKobo: 1, currency: "NGN", recipient, reference: "same", narration: "n" })).status).toBe("SUCCESS");
    expect([...fake.transfers.keys()].filter((k) => k === ref("same"))).toHaveLength(1);
    fake.transferRefusal = "Your balance is not enough to fulfil this request";
    expect(await ps.transfer({ amountKobo: 1, currency: "NGN", recipient, reference: "broke", narration: "n" })).toMatchObject({ status: "FAILED", failureReason: /balance/ });
    fake.serverError = true;
    await expect(ps.transfer({ amountKobo: 1, currency: "NGN", recipient: { ...recipient, accountNumber: "1111111111" }, reference: "down", narration: "n" })).rejects.toThrow(PaystackUnavailableError);
  });

  it("verifies webhook signatures (HMAC-SHA512) and normalises events", () => {
    const ok = fake.webhook("transfer.reversed", { reference: "kt-abc", amount: 100, currency: "NGN", gateway_response: "Reversed" });
    const evt = ps.parseWebhook(new Headers(ok.headers), new TextEncoder().encode(ok.body));
    expect(evt).toMatchObject({ kind: "transfer", status: "FAILED", providerRef: "kt-abc", amountKobo: 100 });
    expect(() => ps.parseWebhook(new Headers({ "x-paystack-signature": "0".repeat(128) }), new TextEncoder().encode(ok.body))).toThrow(WebhookSignatureError);
    const tampered = ok.body.replace('"amount":100', '"amount":999');
    expect(() => ps.parseWebhook(new Headers(ok.headers), new TextEncoder().encode(tampered))).toThrow(WebhookSignatureError);
    const other = fake.webhook("subscription.create", {});
    expect(ps.parseWebhook(new Headers(other.headers), new TextEncoder().encode(other.body))).toBeNull();
  });

  it("verifies the Paystack-Signature header (timestamp, whsec_ secret, rotation) and the legacy header on its own", () => {
    const enc = (b: string) => new TextEncoder().encode(b);
    const body = JSON.stringify({ event: "charge.success", data: { reference: "kt-x", amount: 500, currency: "NGN" } });
    const now = Math.floor(Date.now() / 1000);
    const modernOnly = (sig: string) => new Headers({ "paystack-signature": sig });

    expect(ps.parseWebhook(modernOnly(fake.signModern(body, now)), enc(body))).toMatchObject({ kind: "charge", status: "SUCCESS", providerRef: "kt-x" });
    // Rotation: an old-secret v1 next to a current one still verifies.
    const rotated = `t=${now},v1=whk_old:${"a".repeat(128)},` + fake.signModern(body, now).split(",")[1];
    expect(ps.parseWebhook(modernOnly(rotated), enc(body))).not.toBeNull();
    // Outside the 300 s window, wrong secret, or tampered body: rejected.
    expect(() => ps.parseWebhook(modernOnly(fake.signModern(body, now - 301)), enc(body))).toThrow(WebhookSignatureError);
    expect(() => ps.parseWebhook(modernOnly(fake.signModern(body, now, "whsec_other")), enc(body))).toThrow(WebhookSignatureError);
    expect(() => ps.parseWebhook(modernOnly(fake.signModern(body, now)), enc(body.replace("500", "501")))).toThrow(WebhookSignatureError);
    // Legacy header alone (integration still has a secret key, no whsec_ configured yet).
    const legacyOnly = new PaystackAdapter({ secretKey: fake.secretKey, fetchImpl: fake.fetch });
    expect(legacyOnly.parseWebhook(new Headers({ "x-paystack-signature": fake.sign(body) }), enc(body))).not.toBeNull();
    expect(() => legacyOnly.parseWebhook(modernOnly(fake.signModern(body, now)), enc(body))).toThrow(WebhookSignatureError);
    expect(() => new PaystackAdapter({ secretKey: fake.secretKey, webhookSecret: "sk_test_wrong" })).toThrow(/whsec_/);
  });
});

describe("escrow lifecycle on Paystack (async charges, transfers and webhooks)", () => {
  let fake: FakePaystack;
  beforeEach(async () => {
    await resetDatabase();
    fake = new FakePaystack();
    setAdapters({ payment: new PaystackAdapter({ secretKey: fake.secretKey, webhookSecret: fake.webhookSecret, fetchImpl: fake.fetch }) });
  });

  const webhook = async (w: { body: string; headers: Record<string, string> }) => {
    const res = await handleApiRequest(new Request("http://localhost:3000/v1/webhooks/psp", { method: "POST", headers: w.headers, body: w.body }));
    return { status: res.status, body: await res.json() };
  };
  const escrowRow = async (id: string) => (await db().select().from(escrows).where(eq(escrows.id, id)))[0]!;
  const txOf = async (id: string, type: string) => db().select().from(transactions).where(and(eq(transactions.escrowId, id), eq(transactions.txType, type as any)));

  it("hosted checkout → charge.success webhook funds the escrow exactly once", async () => {
    const e = await createEscrowRecord();
    const co = await api("POST", `/v1/party/escrows/${e.id}/checkout`, {}, { key: null, party: await payerToken(e.id) });
    expect(co.status).toBe(201);
    expect(co.body.authorization_url).toMatch(/^https:\/\/checkout\.paystack\.com\//);
    expect(co.body.amount_kobo).toBe(10_500_000);
    expect((await escrowRow(e.id)).state).toBe("CREATED");

    const bad = await webhook({ ...fake.pay(co.body.provider_ref), headers: { "x-paystack-signature": "f".repeat(128) } });
    expect(bad.status).toBe(401);
    expect((await escrowRow(e.id)).state).toBe("CREATED");

    const paid = fake.pay(co.body.provider_ref);
    expect((await webhook(paid)).status).toBe(200);
    expect((await webhook(paid)).body.applied).toBe(false); // Paystack retries are harmless
    const row = await escrowRow(e.id);
    expect(row.state).toBe("FUNDED");
    expect(row.heldBalanceKobo).toBe(10_000_000);
    expect((await escrowLedgerTotals(db(), e.id)).debit).toBe(10_500_000);
    const funded = await db().select().from(outboxEvents).where(and(eq(outboxEvents.escrowId, e.id), eq(outboxEvents.kind, "WEBHOOK"), eq(outboxEvents.eventType, "escrow.funded")));
    expect(funded).toHaveLength(1);
  });

  it("only the payer's link can start a checkout", async () => {
    const e = await createEscrowRecord();
    const { holderToken } = await import("./helpers");
    expect((await api("POST", `/v1/party/escrows/${e.id}/checkout`, {}, { key: null, party: await holderToken(e.id) })).status).toBe(403);
  });

  it("a charge.success for the wrong amount is not applied", async () => {
    const e = await createEscrowRecord();
    const co = await api("POST", `/v1/escrows/${e.id}/checkout`, {});
    await webhook(fake.pay(co.body.provider_ref, { amount: 100 }));
    expect((await escrowRow(e.id)).state).toBe("CREATED");
    const [t] = await txOf(e.id, "COLLECTION");
    expect(t!.failureReason).toMatch(/AMOUNT MISMATCH/);
  });

  it("a pending card charge returns 202 and reconciliation funds it if the webhook never arrives", async () => {
    fake.chargeAuthStatus = "ongoing";
    const e = await createEscrowRecord();
    const r = await api("POST", `/v1/escrows/${e.id}/fund`, { pssp_token: "AUTH_saved_card" });
    expect(r.status).toBe(202);
    expect(r.body.payment_status).toBe("PENDING");
    const [t] = await txOf(e.id, "COLLECTION");
    fake.pay(t!.psspTxRef!); // bank confirms, but we never get the webhook
    expect((await reconcilePendingPayments(new Date(Date.now() + 6 * 60_000))).settled).toBe(1);
    expect((await escrowRow(e.id)).state).toBe("FUNDED");
  });

  it("an abandoned checkout expires; paying it late after a newer payment is booked as a duplicate, never a double fund", async () => {
    const e = await createEscrowRecord();
    const first = await api("POST", `/v1/escrows/${e.id}/checkout`, {});
    await db().update(transactions).set({ updatedAt: new Date(Date.now() - 10 * 60_000) }).where(eq(transactions.escrowId, e.id));
    const second = await api("POST", `/v1/escrows/${e.id}/checkout`, {});
    expect(second.status).toBe(201);
    await webhook(fake.pay(second.body.provider_ref));
    expect((await escrowRow(e.id)).state).toBe("FUNDED");

    await webhook(fake.pay(first.body.provider_ref)); // the superseded checkout gets paid too
    const row = await escrowRow(e.id);
    expect(row.heldBalanceKobo).toBe(10_000_000);
    const totals = await escrowLedgerTotals(db(), e.id);
    expect(totals.debit).toBe(totals.credit);
    expect(totals.debit).toBe(21_000_000);
    const alerts = await db().select().from(outboxEvents).where(and(eq(outboxEvents.escrowId, e.id), eq(outboxEvents.eventType, "payment.duplicate")));
    expect(alerts).toHaveLength(1);
  });

  it("one completed Paystack payment cannot fund two escrows", async () => {
    const a = await createEscrowRecord();
    const b = await createEscrowRecord();
    const co = await api("POST", `/v1/escrows/${a.id}/checkout`, {});
    await webhook(fake.pay(co.body.provider_ref));
    const reuse = await api("POST", `/v1/escrows/${b.id}/fund`, { pssp_token: co.body.provider_ref });
    expect(reuse.status).toBe(402);
    expect((await escrowRow(b.id)).state).toBe("CREATED");
  });

  it("payouts: queued → transfer.success settles; transfer.failed blocks release until an operator re-dispatches", async () => {
    // fund synchronously with a saved card
    const e = await createEscrowRecord();
    expect((await api("POST", `/v1/escrows/${e.id}/fund`, { pssp_token: "AUTH_card" })).status).toBe(200);
    await checkIn(e.id);
    await checkOut(e.id);
    const claim = await api("POST", `/v1/escrows/${e.id}/claims`, { filer_id: DEMO.holderId, reason_code: "appliance_damage", amount_kobo: 4_000_000, description: "TV" });
    await flushOutbox();

    const [partial] = await txOf(e.id, "PARTIAL_RELEASE");
    expect(partial!.status).toBe("PENDING");
    expect(partial!.psspTxRef).toBe(ref(partial!.idempotencyKey));
    const sent = fake.transfers.get(partial!.psspTxRef!)!;
    expect(sent.amount).toBe(6_000_000);
    expect([...fake.recipients.values()].some((r) => r.account_number === "0987654321")).toBe(true); // payer's account
    await webhook(fake.settleTransfer(partial!.psspTxRef!, "success"));
    expect((await txOf(e.id, "PARTIAL_RELEASE"))[0]!.status).toBe("SUCCESS");

    await api("POST", `/v1/claims/${claim.body.claim.id}/respond`, { action: "ACCEPT" });
    await flushOutbox();
    const [payout] = await txOf(e.id, "PAYOUT_HOLDER");
    await webhook(fake.settleTransfer(payout!.psspTxRef!, "failed"));
    const [failed] = await txOf(e.id, "PAYOUT_HOLDER");
    expect(failed!.status).toBe("FAILED");
    const released = () => db().select().from(outboxEvents).where(and(eq(outboxEvents.escrowId, e.id), eq(outboxEvents.eventType, "escrow.released")));
    expect(await released()).toHaveLength(0);

    const q = await api("GET", "/v1/ops/escrows", undefined, { key: OPS_KEY });
    expect(q.body.items.find((i: any) => i.escrow.id === e.id).aging.payout_sla_breached).toBe(true);

    const re = await api("POST", `/v1/ops/transactions/${payout!.id}/redispatch`, { operator_id: DEMO.operatorId }, { key: OPS_KEY });
    expect(re.status).toBe(200);
    expect(re.body.transaction.payout_attempt).toBe(1);
    fake.transferStatus = "success";
    await flushOutbox();
    const [done] = await txOf(e.id, "PAYOUT_HOLDER");
    expect(done!.status).toBe("SUCCESS");
    expect(done!.psspTxRef).toBe(ref(`${payout!.idempotencyKey}#1`)); // fresh Paystack reference
    await flushOutbox();
    expect(await released()).toHaveLength(1);
    expect((await api("POST", `/v1/ops/transactions/${payout!.id}/redispatch`, {}, { key: OPS_KEY })).status).toBe(409);
  });

  const released = (id: string) => db().select().from(outboxEvents).where(and(eq(outboxEvents.escrowId, id), eq(outboxEvents.eventType, "escrow.released")));

  it("a declined first payment attempt does not block escrow.released", async () => {
    fake.chargeAuthStatus = "failed";
    const e = await createEscrowRecord();
    expect((await api("POST", `/v1/escrows/${e.id}/fund`, { pssp_token: "AUTH_bad" })).status).toBe(402);
    fake.chargeAuthStatus = "success";
    expect((await api("POST", `/v1/escrows/${e.id}/fund`, { pssp_token: "AUTH_good" })).status).toBe(200);
    fake.transferStatus = "success";
    await checkIn(e.id);
    await checkOut(e.id);
    const claim = await api("POST", `/v1/escrows/${e.id}/claims`, { filer_id: DEMO.holderId, reason_code: "appliance_damage", amount_kobo: 4_000_000, description: "TV" });
    await flushOutbox();
    await api("POST", `/v1/claims/${claim.body.claim.id}/respond`, { action: "ACCEPT" });
    await flushOutbox();
    await flushOutbox();
    expect((await escrowRow(e.id)).state).toBe("ADJUDICATED_AND_SETTLED");
    expect(await released(e.id)).toHaveLength(1);
  });

  it("a card charge whose response is lost is still booked from the webhook", async () => {
    const e = await createEscrowRecord();
    let lose = true;
    setAdapters({
      payment: new PaystackAdapter({
        secretKey: fake.secretKey,
        fetchImpl: async (i, init) => {
          const res = await fake.fetch(i, init); // Paystack processes the charge...
          if (lose && String(i).endsWith("/transaction/charge_authorization")) throw new Error("socket hang up"); // ...but we never hear back
          return res;
        },
      }),
    });
    expect((await api("POST", `/v1/escrows/${e.id}/fund`, { pssp_token: "AUTH_card" })).status).toBe(503);
    lose = false;
    const [t] = await txOf(e.id, "COLLECTION");
    expect(t!.psspTxRef).toBe(ref(t!.idempotencyKey)); // recorded before the call
    const w = await webhook(fake.webhook("charge.success", fake.transactions.get(t!.psspTxRef!)!));
    expect(w.body.applied).toBe(true);
    expect((await escrowRow(e.id)).state).toBe("FUNDED");
  });

  it("a card charge whose response is lost is found by reconciliation when the webhook is missed too", async () => {
    const e = await createEscrowRecord();
    setAdapters({
      payment: new PaystackAdapter({
        secretKey: fake.secretKey,
        fetchImpl: async (i, init) => {
          const res = await fake.fetch(i, init);
          if (String(i).endsWith("/transaction/charge_authorization")) throw new Error("socket hang up");
          return res;
        },
      }),
    });
    await api("POST", `/v1/escrows/${e.id}/fund`, { pssp_token: "AUTH_card" });
    await reconcilePendingPayments(new Date(Date.now() + 30 * 60_000));
    expect((await escrowRow(e.id)).state).toBe("FUNDED");
  });

  it("a payment reference checked before Paystack knows it can be claimed again later", async () => {
    const e = await createEscrowRecord();
    expect((await api("POST", `/v1/escrows/${e.id}/fund`, { pssp_token: "popup-ref-123" })).status).toBe(402);
    fake.transactions.set("popup-ref-123", { reference: "popup-ref-123", amount: 10_500_000, currency: "NGN", status: "success", email: "e@x.co", gateway_response: "Approved" });
    expect((await api("POST", `/v1/escrows/${e.id}/fund`, { pssp_token: "popup-ref-123" })).status).toBe(200);
    expect((await escrowRow(e.id)).state).toBe("FUNDED");
  });

  it("an amount mismatch alerts once and is left to an operator, not re-checked forever", async () => {
    const e = await createEscrowRecord();
    const co = await api("POST", `/v1/escrows/${e.id}/checkout`, {});
    const wrong = fake.pay(co.body.provider_ref, { amount: 100 });
    await webhook(wrong);
    await webhook(wrong); // Paystack retry
    let checked = 0;
    for (let i = 1; i <= 3; i++) checked += (await reconcilePendingPayments(new Date(Date.now() + i * 6 * 60_000))).checked;
    expect(checked).toBe(0);
    const alerts = await db().select().from(outboxEvents).where(and(eq(outboxEvents.escrowId, e.id), eq(outboxEvents.eventType, "payment.amount_mismatch")));
    expect(alerts).toHaveLength(1);
  });

  it("re-dispatch after the outbox gave up checks the previous attempt and never pays twice", async () => {
    const e = await createEscrowRecord();
    await api("POST", `/v1/escrows/${e.id}/fund`, { pssp_token: "AUTH_card" });
    await checkIn(e.id);
    await checkOut(e.id);
    let outage = true;
    setAdapters({
      payment: new PaystackAdapter({
        secretKey: fake.secretKey,
        fetchImpl: async (i, init) => {
          const url = String(i);
          if (outage && url.endsWith("/transfer")) {
            await fake.fetch(i, init); // Paystack accepts the transfer, the response is lost
            throw new Error("timeout");
          }
          if (outage && url.includes("/verify/")) throw new Error("timeout");
          return fake.fetch(i, init);
        },
      }),
    });
    await api("POST", `/v1/escrows/${e.id}/claims`, { filer_id: DEMO.holderId, reason_code: "missing_items", amount_kobo: 1_000_000, description: "x" });
    for (let i = 0; i < 10; i++) {
      await db().update(outboxEvents).set({ nextAttemptAt: new Date(0) }).where(eq(outboxEvents.status, "PENDING"));
      await flushOutbox();
    }
    const [t] = await txOf(e.id, "PARTIAL_RELEASE");
    expect(t!.status).toBe("FAILED"); // dead-lettered

    // Still down: refuse rather than guess.
    expect((await api("POST", `/v1/ops/transactions/${t!.id}/redispatch`, {}, { key: OPS_KEY })).status).toBe(503);

    outage = false;
    const re = await api("POST", `/v1/ops/transactions/${t!.id}/redispatch`, {}, { key: OPS_KEY });
    expect(re.status).toBe(200);
    expect(re.body.transaction).toMatchObject({ status: "PENDING", payout_attempt: 0, pssp_tx_ref: ref(t!.idempotencyKey) });
    await flushOutbox();
    expect([...fake.transfers.values()].filter((x) => x.amount === t!.amountKobo)).toHaveLength(1);
  });

  it("a Paystack outage leaves payouts queued for retry instead of failing them", async () => {
    const e = await createEscrowRecord();
    await api("POST", `/v1/escrows/${e.id}/fund`, { pssp_token: "AUTH_card" });
    await checkIn(e.id);
    await checkOut(e.id);
    fake.serverError = true;
    await api("POST", `/v1/escrows/${e.id}/claims`, { filer_id: DEMO.holderId, reason_code: "missing_items", amount_kobo: 1_000_000, description: "x" });
    const r = await flushOutbox();
    expect(r.failed).toBeGreaterThan(0);
    const [t] = await txOf(e.id, "PARTIAL_RELEASE");
    expect(t!.status).toBe("PENDING");
    expect(t!.psspTxRef).toBeNull();
    fake.serverError = false;
    await db().update(outboxEvents).set({ nextAttemptAt: new Date(0) }).where(eq(outboxEvents.status, "PENDING"));
    await flushOutbox();
    expect((await txOf(e.id, "PARTIAL_RELEASE"))[0]!.psspTxRef).not.toBeNull();
  });
});
