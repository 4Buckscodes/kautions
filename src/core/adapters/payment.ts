import { hmacSha256Hex, sha256Hex } from "../util/crypto";

/** PENDING: the provider accepted the request and will report the outcome later (webhook / verify). */
export type PaymentStatus = "SUCCESS" | "FAILED" | "PENDING";

export type ProviderResult = {
  status: PaymentStatus;
  /** The provider's reference for this operation; stored in transactions.pssp_tx_ref and used for verify/webhooks. */
  providerRef: string;
  failureReason?: string;
  /** Amount/currency as reported by the provider, when known (always checked against our ledger). */
  amountKobo?: number;
  currency?: string;
};

export type PayoutRecipient = { userId: string; name: string; bankCode: string; accountNumber: string };

/** A provider webhook normalised into the only two facts the core cares about. */
export type PaymentEvent = {
  kind: "charge" | "transfer";
  providerRef: string;
  status: "SUCCESS" | "FAILED";
  amountKobo: number;
  currency: string;
  failureReason?: string;
  providerEvent: string;
};

export class WebhookSignatureError extends Error {
  constructor() {
    super("Invalid webhook signature");
    this.name = "WebhookSignatureError";
  }
}

/** Payment service provider boundary (Paystack / Monnify / Providus in production). */
export interface IPaymentProvider {
  readonly name: string;
  /**
   * The provider reference that a charge, checkout or transfer started with our `reference` will
   * carry. Recorded before the provider is called, so a webhook can be matched even when the
   * provider's response to our request is lost.
   */
  providerReference(reference: string): string;
  /** Collects funds from the payer with a reusable token or a completed provider payment. Idempotent on `reference`. */
  charge(input: { amountKobo: number; currency: string; token: string; reference: string; payerId: string; payerEmail: string }): Promise<ProviderResult>;
  /** Starts a hosted checkout; the outcome arrives later as a `charge` event. Idempotent on `reference`. */
  initializeCheckout(input: { amountKobo: number; currency: string; reference: string; payerEmail: string; callbackUrl: string; baseUrl: string }): Promise<{ authorizationUrl: string; providerRef: string }>;
  /** Sends funds to a beneficiary's bank account. Idempotent on `reference`. */
  transfer(input: { amountKobo: number; currency: string; recipient: PayoutRecipient; reference: string; narration: string }): Promise<ProviderResult>;
  /** Looks up the current outcome of an earlier charge or transfer by provider reference. */
  verify(kind: "charge" | "transfer", providerRef: string): Promise<ProviderResult | null>;
  /** Authenticates and parses a webhook. Returns null for events the core does not act on. */
  parseWebhook(headers: Headers, rawBody: Uint8Array): PaymentEvent | null;
}

/**
 * In-memory PSP for development and tests. Tokens starting with `tok_fail` are declined.
 * `asyncMode` makes charges and transfers come back PENDING, to exercise the webhook path.
 */
export class MockPaymentAdapter implements IPaymentProvider {
  readonly name = "mock";
  static readonly WEBHOOK_SECRET = "mock_webhook_secret";
  private readonly byRef = new Map<string, ProviderResult & { kind: "charge" | "transfer" }>();
  clearingBalanceKobo = 0;
  failTransfers = false;
  asyncMode = false;

  private ref = (reference: string) => `mock_${sha256Hex(reference).slice(0, 40)}`;
  providerReference = (reference: string) => this.ref(reference);

  async charge(input: { amountKobo: number; currency: string; token: string; reference: string }): Promise<ProviderResult> {
    const providerRef = this.ref(input.reference);
    const prior = this.byRef.get(providerRef);
    if (prior) return prior;
    const ok = !input.token.startsWith("tok_fail");
    const res = {
      kind: "charge" as const,
      status: ok ? (this.asyncMode ? ("PENDING" as const) : ("SUCCESS" as const)) : ("FAILED" as const),
      providerRef,
      failureReason: ok ? undefined : "card_declined",
      amountKobo: input.amountKobo,
      currency: input.currency,
    };
    this.byRef.set(providerRef, res);
    if (res.status === "SUCCESS") this.clearingBalanceKobo += input.amountKobo;
    return res;
  }

  async initializeCheckout(input: { amountKobo: number; currency: string; reference: string; callbackUrl: string; baseUrl: string }) {
    const providerRef = this.ref(input.reference);
    if (!this.byRef.has(providerRef)) {
      this.byRef.set(providerRef, { kind: "charge", status: "PENDING", providerRef, amountKobo: input.amountKobo, currency: input.currency });
    }
    // The checkout page lives in this app, so its address is the base URL the caller resolved.
    const base = input.baseUrl.replace(/\/$/, "");
    return { authorizationUrl: `${base}/mock-checkout/${providerRef}?callback=${encodeURIComponent(input.callbackUrl)}`, providerRef };
  }

  async transfer(input: { amountKobo: number; currency: string; reference: string }): Promise<ProviderResult> {
    const providerRef = this.ref(input.reference);
    const prior = this.byRef.get(providerRef);
    if (prior && prior.status !== "FAILED") return prior;
    const ok = !this.failTransfers;
    const res = {
      kind: "transfer" as const,
      status: ok ? (this.asyncMode ? ("PENDING" as const) : ("SUCCESS" as const)) : ("FAILED" as const),
      providerRef,
      failureReason: ok ? undefined : "beneficiary_bank_unavailable",
      amountKobo: input.amountKobo,
      currency: input.currency,
    };
    this.byRef.set(providerRef, res);
    if (res.status === "SUCCESS") this.clearingBalanceKobo -= input.amountKobo;
    return res;
  }

  async verify(kind: "charge" | "transfer", providerRef: string) {
    const r = this.byRef.get(providerRef);
    return r && r.kind === kind ? r : null;
  }

  pending(providerRef: string) {
    const r = this.byRef.get(providerRef);
    return r && r.status === "PENDING" ? { amountKobo: r.amountKobo ?? 0, currency: r.currency ?? "NGN" } : null;
  }

  /** Test/demo hook: settle a PENDING operation and build the matching signed webhook request. */
  settle(providerRef: string, status: "SUCCESS" | "FAILED"): { headers: Headers; body: string } {
    const r = this.byRef.get(providerRef);
    if (!r) throw new Error(`unknown mock reference ${providerRef}`);
    if (r.status !== "SUCCESS" && status === "SUCCESS") this.clearingBalanceKobo += (r.kind === "charge" ? 1 : -1) * (r.amountKobo ?? 0);
    r.status = status;
    r.failureReason = status === "FAILED" ? "mock_failure" : undefined;
    const body = JSON.stringify({ kind: r.kind, provider_ref: providerRef, status, amount_kobo: r.amountKobo, currency: r.currency });
    return { headers: new Headers({ "x-mock-signature": hmacSha256Hex(MockPaymentAdapter.WEBHOOK_SECRET, body) }), body };
  }

  parseWebhook(headers: Headers, rawBody: Uint8Array): PaymentEvent | null {
    const sig = headers.get("x-mock-signature") ?? "";
    if (sig !== hmacSha256Hex(MockPaymentAdapter.WEBHOOK_SECRET, rawBody)) throw new WebhookSignatureError();
    const b = JSON.parse(new TextDecoder().decode(rawBody)) as { kind: "charge" | "transfer"; provider_ref: string; status: "SUCCESS" | "FAILED"; amount_kobo: number; currency: string };
    return { kind: b.kind, providerRef: b.provider_ref, status: b.status, amountKobo: b.amount_kobo, currency: b.currency, providerEvent: `mock.${b.kind}.${b.status.toLowerCase()}` };
  }
}
