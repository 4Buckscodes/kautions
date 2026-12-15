import { log } from "../util/log";
import { NotificationPermanentError, type INotificationProvider } from "./notification";

type FetchFn = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

/** Network / timeout / 5xx / 429: the outcome is unknown or transient, so the outbox should retry. */
export class TermiiUnavailableError extends Error {}

export type TermiiChannel = "dnd" | "generic";

/** Termii wants international format without "+" (234803...). Accepts +234..., 234..., 0803.... */
export function normalizeNgPhone(raw: string): string {
  const s = raw.replace(/[\s().-]/g, "");
  let d: string;
  if (/^\+234\d{10}$/.test(s)) d = s.slice(1);
  else if (/^234\d{10}$/.test(s)) d = s;
  else if (/^0\d{10}$/.test(s)) d = `234${s.slice(1)}`;
  else throw new NotificationPermanentError("invalid Nigerian phone number");
  if (!/^234[789]\d{9}$/.test(d)) throw new NotificationPermanentError("invalid Nigerian phone number");
  return d;
}

/** Keeps only the last 3 digits for logs. */
export const maskPhone = (p: string) => `${"*".repeat(Math.max(0, p.length - 3))}${p.slice(-3)}`;

export class TermiiAdapter implements INotificationProvider {
  readonly name = "termii";
  private readonly apiKey: string;
  private readonly senderId: string;
  private readonly channel: TermiiChannel;
  private readonly baseUrl: string;
  private readonly fetchImpl: FetchFn;
  private readonly timeoutMs: number;

  constructor(opts: { apiKey: string; senderId: string; channel?: string; baseUrl?: string; fetchImpl?: FetchFn; timeoutMs?: number }) {
    if (!opts.apiKey) throw new Error("TermiiAdapter requires an api key");
    if (!opts.senderId) throw new Error("TermiiAdapter requires a sender id");
    const channel = opts.channel || "dnd";
    if (channel !== "dnd" && channel !== "generic") throw new Error(`TERMII_CHANNEL must be "dnd" or "generic" (got "${channel}")`);
    this.apiKey = opts.apiKey;
    this.senderId = opts.senderId;
    this.channel = channel;
    this.baseUrl = (opts.baseUrl || "https://api.ng.termii.com").replace(/\/+$/, "");
    this.fetchImpl = opts.fetchImpl ?? fetch;
    this.timeoutMs = opts.timeoutMs ?? 10_000;
  }

  async sendSms(to: string, text: string): Promise<{ messageId: string }> {
    const phone = normalizeNgPhone(to);
    const masked = maskPhone(phone);
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), this.timeoutMs);
    let res: Response;
    try {
      res = await this.fetchImpl(`${this.baseUrl}/api/sms/send`, {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify({ to: phone, from: this.senderId, sms: text, type: "plain", channel: this.channel, api_key: this.apiKey }),
        signal: ctrl.signal,
      });
    } catch (e) {
      const why = (e as Error).name === "AbortError" ? "timed out" : "network error";
      log.warn("termii.sms_failed", { channel: this.channel, to: masked, status: why });
      throw new TermiiUnavailableError(`termii request ${why}`);
    } finally {
      clearTimeout(timer);
    }
    let body: any = null;
    try {
      body = await res.json();
    } catch {
      /* non-JSON body */
    }
    const apiMsg = typeof body?.message === "string" ? body.message.replace(this.apiKey, "[redacted]").slice(0, 120) : "";
    if (res.ok) {
      const id = body?.message_id ?? body?.message_id_str;
      if (!id) {
        log.warn("termii.sms_failed", { channel: this.channel, to: masked, status: res.status });
        throw new TermiiUnavailableError("termii returned success without a message id");
      }
      log.info("termii.sms_sent", { messageId: String(id), channel: this.channel, to: masked, status: res.status });
      return { messageId: String(id) };
    }
    log.warn("termii.sms_failed", { channel: this.channel, to: masked, status: res.status });
    const detail = apiMsg ? `: ${apiMsg}` : "";
    if (res.status >= 500 || res.status === 429 || res.status === 408) throw new TermiiUnavailableError(`termii HTTP ${res.status}${detail}`);
    throw new NotificationPermanentError(`termii rejected the message (HTTP ${res.status})${detail}`);
  }

  async sendWhatsApp(): Promise<{ messageId: string }> {
    throw new Error("sendWhatsApp is not implemented for termii");
  }
}
