// In-memory stand-in for Termii's POST /api/sms/send, following its documented request/response shape.
type Sent = { to: string; from: string; sms: string; type: string; channel: string; message_id: string };

export class FakeTermii {
  readonly calls: { method: string; path: string; body: any }[] = [];
  readonly sent: Sent[] = [];
  /** Approved sender IDs. */
  senders = new Set(["Kautions"]);
  balance = 100;
  serverError = false;
  rateLimited = false;
  /** Never resolves (until aborted) when true. */
  hang = false;
  private seq = 0;
  constructor(readonly apiKey = "TLfakekey1234567890secret") {}

  fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = new URL(String(input));
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    this.calls.push({ method: (init?.method ?? "GET").toUpperCase(), path: url.pathname, body });
    if (this.hang) {
      await new Promise((_, rej) => init?.signal?.addEventListener("abort", () => rej(Object.assign(new Error("aborted"), { name: "AbortError" }))));
    }
    if (url.pathname !== "/api/sms/send" || init?.method !== "POST") return this.json(404, { message: "not found" });
    if (this.serverError) return this.json(502, { message: "Bad gateway" });
    if (this.rateLimited) return this.json(429, { message: "Too many requests" });
    if (body.api_key !== this.apiKey) return this.json(401, { code: "401", message: "Application not found" });
    if (!/^\d{11,15}$/.test(body.to)) return this.json(400, { code: "400", message: "Invalid phone number" });
    if (!this.senders.has(body.from)) return this.json(400, { code: "400", message: "Sender ID not approved" });
    if (!["dnd", "generic"].includes(body.channel)) return this.json(400, { code: "400", message: "Invalid channel" });
    if (this.balance <= 0) return this.json(400, { code: "400", message: "Insufficient balance" });
    this.balance -= 1;
    const message_id = `fake_msg_${++this.seq}`;
    this.sent.push({ to: body.to, from: body.from, sms: body.sms, type: body.type, channel: body.channel, message_id });
    return this.json(200, { code: "ok", message_id, message: "Successfully Sent", balance: this.balance, user: "fake" });
  };

  private json(status: number, body: unknown) {
    return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  }
}
