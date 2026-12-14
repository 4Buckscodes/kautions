// In-memory stand-in for api.paystack.co, following the request/response shapes in Paystack's
// published OpenAPI spec. Used through PaystackAdapter's injectable fetch.
import { createHmac } from "node:crypto";

type Tx = { reference: string; amount: number; currency: string; status: string; email: string; gateway_response: string; authorization_url?: string };
type Transfer = { reference: string; amount: number; currency: string; status: string; recipient: string; transfer_code: string; reason: string };

export class FakePaystack {
  readonly calls: { method: string; path: string; body: any; auth: string | null }[] = [];
  readonly transactions = new Map<string, Tx>();
  readonly transfers = new Map<string, Transfer>();
  readonly recipients = new Map<string, { recipient_code: string; account_number: string; bank_code: string; name: string }>();
  /** Status returned by /transaction/charge_authorization for new charges. */
  chargeAuthStatus = "success";
  /** Status returned by POST /transfer for new transfers. */
  transferStatus = "pending";
  /** When set, POST /transfer fails before creating anything (e.g. insufficient balance). */
  transferRefusal: string | null = null;
  serverError = false;
  private seq = 0;

  readonly webhookSecret = "whsec_fakesigningsecret456";
  constructor(readonly secretKey = "sk_test_fakekey123") {}

  fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = new URL(String(input));
    const method = (init?.method ?? "GET").toUpperCase();
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    const auth = new Headers(init?.headers).get("authorization");
    this.calls.push({ method, path: url.pathname, body, auth });
    if (this.serverError) return this.json(502, { status: false, message: "Bad gateway" });
    if (auth !== `Bearer ${this.secretKey}`) return this.json(401, { status: false, message: "Invalid key" });
    const p = url.pathname;

    if (method === "POST" && p === "/transaction/initialize") {
      if (this.transactions.has(body.reference)) return this.json(400, { status: false, message: "Duplicate Transaction Reference" });
      const tx = { reference: body.reference, amount: body.amount, currency: body.currency, status: "abandoned", email: body.email, gateway_response: "", authorization_url: `https://checkout.paystack.com/${body.reference}` };
      this.transactions.set(body.reference, tx);
      return this.json(200, { status: true, message: "Authorization URL created", data: { authorization_url: tx.authorization_url, access_code: `ac_${++this.seq}`, reference: body.reference } });
    }
    if (method === "POST" && p === "/transaction/charge_authorization") {
      if (this.transactions.has(body.reference)) return this.json(400, { status: false, message: "Duplicate Transaction Reference" });
      const tx = { reference: body.reference, amount: body.amount, currency: body.currency, status: this.chargeAuthStatus, email: body.email, gateway_response: this.chargeAuthStatus === "failed" ? "Declined" : "Approved" };
      this.transactions.set(body.reference, tx);
      return this.json(200, { status: true, message: "Charge attempted", data: tx });
    }
    let m = /^\/transaction\/verify\/(.+)$/.exec(p);
    if (method === "GET" && m) {
      const tx = this.transactions.get(decodeURIComponent(m[1]!));
      return tx ? this.json(200, { status: true, message: "Verification successful", data: tx }) : this.json(400, { status: false, message: "Transaction reference not found" });
    }
    if (method === "POST" && p === "/transferrecipient") {
      const key = `${body.bank_code}:${body.account_number}`;
      let r = this.recipients.get(key);
      if (!r) {
        r = { recipient_code: `RCP_${++this.seq}`, account_number: body.account_number, bank_code: body.bank_code, name: body.name };
        this.recipients.set(key, r);
      }
      return this.json(201, { status: true, message: "Transfer recipient created successfully", data: { active: true, ...r } });
    }
    if (method === "POST" && p === "/transfer") {
      if (!/^[a-z0-9_-]{16,}$/.test(body.reference)) return this.json(400, { status: false, message: "Invalid transfer reference" });
      if (this.transfers.has(body.reference)) return this.json(400, { status: false, message: "Duplicate transfer reference" });
      if (this.transferRefusal) return this.json(400, { status: false, message: this.transferRefusal });
      const t = { reference: body.reference, amount: body.amount, currency: body.currency, status: this.transferStatus, recipient: body.recipient, transfer_code: `TRF_${++this.seq}`, reason: body.reason };
      this.transfers.set(body.reference, t);
      return this.json(200, { status: true, message: "Transfer has been queued", data: t });
    }
    m = /^\/transfer\/verify\/(.+)$/.exec(p);
    if (method === "GET" && m) {
      const t = this.transfers.get(decodeURIComponent(m[1]!));
      return t ? this.json(200, { status: true, message: "Transfer retrieved", data: t }) : this.json(404, { status: false, message: "Transfer not found" });
    }
    return this.json(404, { status: false, message: `no fake for ${method} ${p}` });
  };

  private json(status: number, body: unknown) {
    return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  }

  sign(body: string) {
    return createHmac("sha512", this.secretKey).update(body).digest("hex");
  }

  /** Paystack-Signature: HMAC-SHA512 of `${t}.${body}` keyed with the whsec_ signing secret. */
  signModern(body: string, t = Math.floor(Date.now() / 1000), secret = this.webhookSecret) {
    return `t=${t},v1=whk_test01:${createHmac("sha512", secret).update(`${t}.${body}`).digest("hex")}`;
  }

  webhook(event: string, data: Record<string, unknown>) {
    const body = JSON.stringify({ event, data });
    return {
      body,
      headers: { "content-type": "application/json", "paystack-signature": this.signModern(body), "x-paystack-signature": this.sign(body) } as Record<string, string>,
    };
  }

  /** The customer completes the hosted checkout (or the bank confirms a pending charge). */
  pay(reference: string, overrides: Partial<Tx> = {}) {
    const tx = this.transactions.get(reference);
    if (!tx) throw new Error(`no fake transaction ${reference}`);
    Object.assign(tx, { status: "success", gateway_response: "Successful" }, overrides);
    return this.webhook("charge.success", { ...tx });
  }

  settleTransfer(reference: string, status: "success" | "failed" | "reversed") {
    const t = this.transfers.get(reference);
    if (!t) throw new Error(`no fake transfer ${reference}`);
    t.status = status;
    return this.webhook(`transfer.${status}`, { ...t, gateway_response: status === "success" ? "Approved" : "Beneficiary bank unavailable" });
  }
}
