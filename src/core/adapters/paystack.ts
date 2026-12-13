// Paystack implementation of IPaymentProvider (https://api.paystack.co).
// Request/response shapes follow Paystack's published OpenAPI spec (PaystackOSS/openapi).
import { createHmac } from "node:crypto";
import { safeEqual, sha256Hex } from "../util/crypto";
import { log } from "../util/log";
import { PaymentProviderUnavailableError } from "../errors";
import {
  WebhookSignatureError,
  type IPaymentProvider,
  type PaymentEvent,
  type PaymentStatus,
  type PayoutRecipient,
  type ProviderResult,
} from "./payment";

type FetchFn = typeof fetch;
type PaystackEnvelope<T> = { status: boolean; message: string; data?: T };
type TxData = { reference: string; status: string; amount: number; currency: string; gateway_response?: string | null; message?: string | null };
type TransferData = { reference: string; status: string; amount: number; currency: string; transfer_code?: string; failures?: unknown; reason?: string; gateway_response?: string | null };

/** Network / 5xx problem: the outcome is unknown, so callers must retry (references keep it idempotent). */
export class PaystackUnavailableError extends PaymentProviderUnavailableError {}

// transaction/verify statuses: success, failed, abandoned, reversed (+ in-flight: ongoing, pending, processing, queued)
function chargeStatus(s: string): PaymentStatus {
  if (s === "success") return "SUCCESS";
  if (s === "failed" || s === "reversed") return "FAILED";
  return "PENDING"; // abandoned = checkout opened but not (yet) paid; reconciliation expires it
}

// transfer statuses: pending, success, failed, otp, abandoned, reversed, blocked, rejected, received
function transferStatus(s: string): PaymentStatus {
  if (s === "success") return "SUCCESS";
  if (["failed", "reversed", "abandoned", "blocked", "rejected", "otp"].includes(s)) return "FAILED";
  return "PENDING"; // pending, received, queued
}

export class PaystackAdapter implements IPaymentProvider {
  readonly name = "paystack";
  private readonly baseUrl: string;
  private readonly fetchImpl: FetchFn;
  private readonly timeoutMs: number;
  private readonly recipients = new Map<string, string>();

  constructor(
    private readonly opts: {
      secretKey: string;
      /** Webhook signing secret (whsec_...) from Developers > API configuration; verifies `Paystack-Signature`. */
      webhookSecret?: string;
      baseUrl?: string;
      fetchImpl?: FetchFn;
      timeoutMs?: number;
      now?: () => number;
    },
  ) {
    if (!/^sk_(test|live)_\w+$/.test(opts.secretKey)) throw new Error("PAYSTACK_SECRET_KEY must look like sk_test_... or sk_live_...");
    if (opts.webhookSecret !== undefined && !opts.webhookSecret.startsWith("whsec_")) throw new Error("PAYSTACK_WEBHOOK_SECRET must start with whsec_");
    this.baseUrl = (opts.baseUrl ?? "https://api.paystack.co").replace(/\/$/, "");
    this.fetchImpl = opts.fetchImpl ?? fetch;
    this.timeoutMs = opts.timeoutMs ?? 15_000;
  }

  /**
   * Paystack references: transactions allow [A-Za-z0-9-.=], transfers need lowercase [a-z0-9-_] and at
   * least 16 chars. Our idempotency keys are longer and contain other characters, so they are mapped
   * deterministically: retries of the same operation always reuse the same Paystack reference.
   */
  static reference(ourReference: string): string {
    return `kt-${sha256Hex(ourReference).slice(0, 40)}`;
  }

  providerReference(ourReference: string): string {
    return PaystackAdapter.reference(ourReference);
  }

  private async call<T>(method: "GET" | "POST", path: string, body?: unknown): Promise<{ http: number; json: PaystackEnvelope<T> }> {
    let res: Response;
    try {
      res = await this.fetchImpl(`${this.baseUrl}${path}`, {
        method,
        headers: { authorization: `Bearer ${this.opts.secretKey}`, "content-type": "application/json", accept: "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (err) {
      throw new PaystackUnavailableError(`Paystack ${method} ${path} failed: ${(err as Error).message}`);
    }
    if (res.status >= 500 || res.status === 429) throw new PaystackUnavailableError(`Paystack ${method} ${path} returned HTTP ${res.status}`);
    let json: PaystackEnvelope<T>;
    try {
      json = (await res.json()) as PaystackEnvelope<T>;
    } catch {
      throw new PaystackUnavailableError(`Paystack ${method} ${path} returned a non-JSON body (HTTP ${res.status})`);
    }
    if (res.status === 401) throw new Error(`Paystack rejected the secret key: ${json.message}`);
    return { http: res.status, json };
  }

  // ------------------------------------------------------------------ collections

  async charge(input: Parameters<IPaymentProvider["charge"]>[0]): Promise<ProviderResult> {
    if (input.token.startsWith("AUTH_")) {
      // Reusable card authorization from an earlier Paystack payment.
      const ref = PaystackAdapter.reference(input.reference);
      const { http, json } = await this.call<TxData>("POST", "/transaction/charge_authorization", {
        email: input.payerEmail,
        amount: input.amountKobo,
        authorization_code: input.token,
        reference: ref,
        currency: input.currency,
      });
      if (!json.status || !json.data) {
        // A repeated reference means an earlier attempt reached Paystack: report what happened to it.
        const prior = await this.verify("charge", ref);
        if (prior) return prior;
        return { status: "FAILED", providerRef: ref, failureReason: json.message || `HTTP ${http}` };
      }
      return this.chargeResult(json.data, input.amountKobo, input.currency);
    }

    // Otherwise the token is the reference of a payment the payer already completed on Paystack
    // (e.g. Paystack Popup on a tenant's site). It must be for exactly this amount and currency.
    // When no Paystack payment is found, report our own reference so the payer's reference is not
    // tied to this failed attempt and can be claimed again once Paystack has it.
    const own = PaystackAdapter.reference(input.reference);
    if (!/^[A-Za-z0-9.=-]{1,100}$/.test(input.token)) return { status: "FAILED", providerRef: own, failureReason: "invalid payment reference" };
    const verified = await this.verify("charge", input.token);
    if (!verified) return { status: "FAILED", providerRef: own, failureReason: "payment reference not found on Paystack" };
    return this.checkAmount(verified, input.amountKobo, input.currency);
  }

  async initializeCheckout(input: { amountKobo: number; currency: string; reference: string; payerEmail: string; callbackUrl: string }) {
    const ref = PaystackAdapter.reference(input.reference);
    const { http, json } = await this.call<{ authorization_url: string; access_code: string; reference: string }>("POST", "/transaction/initialize", {
      email: input.payerEmail,
      amount: input.amountKobo,
      currency: input.currency,
      reference: ref,
      callback_url: input.callbackUrl,
      metadata: { kautions_reference: input.reference },
    });
    if (!json.status || !json.data) throw new Error(`Paystack could not start checkout: ${json.message || `HTTP ${http}`}`);
    return { authorizationUrl: json.data.authorization_url, providerRef: json.data.reference ?? ref };
  }

  private chargeResult(d: TxData, expectedKobo: number, currency: string): ProviderResult {
    const status = chargeStatus(d.status);
    return this.checkAmount(
      { status, providerRef: d.reference, amountKobo: d.amount, currency: d.currency, failureReason: status === "FAILED" ? d.gateway_response || d.message || d.status : undefined },
      expectedKobo,
      currency,
    );
  }

  private checkAmount(r: ProviderResult, expectedKobo: number, currency: string): ProviderResult {
    if (r.status === "SUCCESS" && (r.amountKobo !== expectedKobo || (r.currency ?? currency) !== currency)) {
      return { ...r, status: "FAILED", failureReason: `amount mismatch: paid ${r.amountKobo} ${r.currency}, expected ${expectedKobo} ${currency}` };
    }
    return r;
  }

  // ------------------------------------------------------------------ payouts

  private async recipientCode(r: PayoutRecipient, currency: string): Promise<string> {
    const key = `${r.bankCode}:${r.accountNumber}`;
    const cached = this.recipients.get(key);
    if (cached) return cached;
    const { http, json } = await this.call<{ recipient_code: string }>("POST", "/transferrecipient", {
      type: "nuban",
      name: r.name,
      account_number: r.accountNumber,
      bank_code: r.bankCode,
      currency,
      metadata: { kautions_user_id: r.userId },
    });
    if (!json.status || !json.data?.recipient_code) throw new Error(`Paystack rejected payout account for user ${r.userId}: ${json.message || `HTTP ${http}`}`);
    this.recipients.set(key, json.data.recipient_code);
    return json.data.recipient_code;
  }

  async transfer(input: { amountKobo: number; currency: string; recipient: PayoutRecipient; reference: string; narration: string }): Promise<ProviderResult> {
    const ref = PaystackAdapter.reference(input.reference);
    const recipient = await this.recipientCode(input.recipient, input.currency);
    const { http, json } = await this.call<TransferData>("POST", "/transfer", {
      source: "balance",
      amount: input.amountKobo,
      recipient,
      reference: ref,
      reason: input.narration.slice(0, 100),
      currency: input.currency,
    });
    if (!json.status || !json.data) {
      // Either a retry of a transfer Paystack already has (look it up), or a refusal before any
      // transfer was created (e.g. insufficient balance) which is safe to retry later.
      const prior = await this.verify("transfer", ref);
      if (prior) return prior;
      return { status: "FAILED", providerRef: ref, failureReason: json.message || `HTTP ${http}` };
    }
    return this.transferResult(json.data);
  }

  private transferResult(d: TransferData): ProviderResult {
    const status = transferStatus(d.status);
    let failureReason: string | undefined;
    if (d.status === "otp") failureReason = "Paystack requires an OTP for transfers; disable transfer OTP for API payouts";
    else if (status === "FAILED") failureReason = d.gateway_response || d.status;
    return { status, providerRef: d.reference, amountKobo: d.amount, currency: d.currency, failureReason };
  }

  async verify(kind: "charge" | "transfer", providerRef: string): Promise<ProviderResult | null> {
    const path = kind === "charge" ? `/transaction/verify/${encodeURIComponent(providerRef)}` : `/transfer/verify/${encodeURIComponent(providerRef)}`;
    const { http, json } = await this.call<TxData & TransferData>("GET", path);
    if (http === 404 || !json.status || !json.data) return null;
    if (kind === "transfer") return this.transferResult(json.data);
    const status = chargeStatus(json.data.status);
    return {
      status,
      providerRef: json.data.reference,
      amountKobo: json.data.amount,
      currency: json.data.currency,
      failureReason: status === "FAILED" ? json.data.gateway_response || json.data.status : json.data.status === "abandoned" ? "abandoned" : undefined,
    };
  }

  // ------------------------------------------------------------------ webhooks

  /**
   * Paystack sends two signatures (https://paystack.com/docs/payments/webhooks/):
   * - `Paystack-Signature: t=<unix secs>,v1=<key id>:<hex hmac>[,v1=...]`: HMAC-SHA512 of `${t}.${rawBody}`
   *   keyed with the webhook signing secret (whsec_..., prefix included). Several v1 entries appear
   *   while a secret is being rotated; any match is accepted. `t` must be within 5 minutes of now.
   * - legacy `x-paystack-signature`: HMAC-SHA512 of the raw body keyed with the secret key. Paystack
   *   stops sending it once the secret key is deleted.
   * An event is accepted if either signature verifies.
   */
  private verifySignature(headers: Headers, rawBody: Uint8Array): boolean {
    const modern = headers.get("paystack-signature");
    if (modern && this.opts.webhookSecret) {
      let t: string | undefined;
      const sigs: string[] = [];
      for (const part of modern.split(",")) {
        const i = part.indexOf("=");
        if (i < 0) continue;
        const k = part.slice(0, i).trim();
        const v = part.slice(i + 1).trim();
        if (k === "t") t = v;
        else if (k === "v1") sigs.push(v.slice(v.lastIndexOf(":") + 1));
      }
      const nowSecs = Math.floor((this.opts.now?.() ?? Date.now()) / 1000);
      if (t && /^\d+$/.test(t) && Math.abs(nowSecs - Number(t)) <= 300) {
        const expected = createHmac("sha512", this.opts.webhookSecret).update(`${t}.`).update(rawBody).digest("hex");
        if (sigs.some((s) => safeEqual(s.toLowerCase(), expected))) return true;
      }
    }
    const legacy = headers.get("x-paystack-signature");
    if (legacy) {
      const expected = createHmac("sha512", this.opts.secretKey).update(rawBody).digest("hex");
      if (safeEqual(legacy, expected)) return true;
    }
    return false;
  }

  parseWebhook(headers: Headers, rawBody: Uint8Array): PaymentEvent | null {
    if (!this.verifySignature(headers, rawBody)) throw new WebhookSignatureError();
    const evt = JSON.parse(new TextDecoder().decode(rawBody)) as { event: string; data: TxData & TransferData };
    const d = evt.data ?? ({} as TxData & TransferData);
    const base = { providerRef: d.reference, amountKobo: d.amount, currency: d.currency, providerEvent: evt.event };
    switch (evt.event) {
      case "charge.success":
        return { ...base, kind: "charge", status: "SUCCESS" };
      case "transfer.success":
        return { ...base, kind: "transfer", status: "SUCCESS" };
      case "transfer.failed":
      case "transfer.reversed":
        return { ...base, kind: "transfer", status: "FAILED", failureReason: d.gateway_response || d.reason || evt.event };
      default:
        log.debug("paystack.webhook_ignored", { event: evt.event });
        return null;
    }
  }
}
