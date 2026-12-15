import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TermiiAdapter, TermiiUnavailableError, normalizeNgPhone } from "@/core/adapters/termii";
import { NotificationPermanentError, ConsoleNotificationAdapter } from "@/core/adapters/notification";
import { getAdapters } from "@/core/adapters";
import { FakeTermii } from "./fake-termii";
import { eq } from "drizzle-orm";
import { outboxEvents, users } from "@/core/db/schema";
import { flushOutbox } from "@/core/outbox/outbox";
import { setAdapters } from "@/core/adapters";
import { db, resetDatabase } from "./helpers";

const g = globalThis as unknown as { __kautionsAdapters?: unknown };

describe("TermiiAdapter (against a fake Termii API)", () => {
  let fake: FakeTermii;
  let t: TermiiAdapter;
  let out: string[];
  beforeEach(() => {
    fake = new FakeTermii();
    t = new TermiiAdapter({ apiKey: fake.apiKey, senderId: "Kautions", fetchImpl: fake.fetch });
    out = [];
    vi.stubEnv("LOG_LEVEL", "info");
    vi.spyOn(console, "log").mockImplementation((...a) => void out.push(a.join(" ")));
    vi.spyOn(console, "error").mockImplementation((...a) => void out.push(a.join(" ")));
  });
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });

  it("posts the documented body with the key in the body only", async () => {
    const r = await t.sendSms("08031234567", "Your code");
    expect(r).toEqual({ messageId: "fake_msg_1" });
    const c = fake.calls[0]!;
    expect(c).toMatchObject({ method: "POST", path: "/api/sms/send" });
    expect(c.body).toEqual({ to: "2348031234567", from: "Kautions", sms: "Your code", type: "plain", channel: "dnd", api_key: fake.apiKey });
  });

  it("does not put the key in the URL or headers", async () => {
    const spy = vi.fn(fake.fetch);
    await new TermiiAdapter({ apiKey: fake.apiKey, senderId: "Kautions", fetchImpl: spy }).sendSms("2348031234567", "x");
    const [url, init] = spy.mock.calls[0]!;
    expect(String(url)).toBe("https://api.ng.termii.com/api/sms/send");
    expect(JSON.stringify(init!.headers)).not.toContain(fake.apiKey);
  });

  it("supports the generic channel and a custom base URL", async () => {
    const spy = vi.fn(fake.fetch);
    await new TermiiAdapter({ apiKey: fake.apiKey, senderId: "Kautions", channel: "generic", baseUrl: "https://v3.api.termii.com/", fetchImpl: spy }).sendSms("+2348031234567", "x");
    expect(String(spy.mock.calls[0]![0])).toBe("https://v3.api.termii.com/api/sms/send");
    expect(fake.sent[0]!.channel).toBe("generic");
    expect(() => new TermiiAdapter({ apiKey: "k", senderId: "s", channel: "whatsapp" })).toThrow(/TERMII_CHANNEL/);
  });

  it("normalizes Nigerian numbers and rejects invalid ones", async () => {
    for (const n of ["08031234567", "+2348031234567", "2348031234567", "0803 123 4567", "0803-123-4567"]) expect(normalizeNgPhone(n)).toBe("2348031234567");
    for (const bad of ["", "123", "0803123456", "+14155550123", "02031234567", "abc", "08031234567890"]) expect(() => normalizeNgPhone(bad)).toThrow(NotificationPermanentError);
    await expect(t.sendSms("12345", "x")).rejects.toThrow(/invalid Nigerian phone number/);
    expect(fake.calls).toHaveLength(0);
  });

  it("treats 5xx and 429 as retryable", async () => {
    fake.serverError = true;
    await expect(t.sendSms("08031234567", "x")).rejects.toBeInstanceOf(TermiiUnavailableError);
    fake.serverError = false;
    fake.rateLimited = true;
    await expect(t.sendSms("08031234567", "x")).rejects.toBeInstanceOf(TermiiUnavailableError);
  });

  it("treats network errors as retryable", async () => {
    const bad = new TermiiAdapter({ apiKey: "k", senderId: "s", fetchImpl: async () => { throw new TypeError("fetch failed"); } });
    await expect(bad.sendSms("08031234567", "x")).rejects.toBeInstanceOf(TermiiUnavailableError);
  });

  it("treats bad sender, no balance and bad key as permanent", async () => {
    const other = new TermiiAdapter({ apiKey: fake.apiKey, senderId: "Nope", fetchImpl: fake.fetch });
    await expect(other.sendSms("08031234567", "x")).rejects.toMatchObject({ permanent: true, message: expect.stringMatching(/Sender ID not approved/) });
    fake.balance = 0;
    await expect(t.sendSms("08031234567", "x")).rejects.toThrow(/Insufficient balance/);
    const wrongKey = new TermiiAdapter({ apiKey: "TLwrongkeywrongkey", senderId: "Kautions", fetchImpl: fake.fetch });
    const e = await wrongKey.sendSms("08031234567", "x").catch((x) => x);
    expect(e).toBeInstanceOf(NotificationPermanentError);
    expect(e).not.toBeInstanceOf(TermiiUnavailableError);
  });

  it("times out and aborts a hanging request", async () => {
    fake.hang = true;
    const slow = new TermiiAdapter({ apiKey: fake.apiKey, senderId: "Kautions", fetchImpl: fake.fetch, timeoutMs: 30 });
    await expect(slow.sendSms("08031234567", "x")).rejects.toThrow(/timed out/);
  });

  it("never leaks the API key or the full number in logs or errors", async () => {
    await t.sendSms("08031234567", "hello");
    fake.balance = 0;
    const errs: string[] = [];
    for (const a of [t, new TermiiAdapter({ apiKey: "TLwrongkeywrongkey", senderId: "Kautions", fetchImpl: fake.fetch })]) {
      const e = (await a.sendSms("08031234567", "x").catch((x) => x)) as Error;
      errs.push(e.message, String(e.stack));
    }
    fake.serverError = true;
    errs.push(((await t.sendSms("08031234567", "x").catch((x) => x)) as Error).message);
    const all = [...out, ...errs].join("\n");
    expect(out.some((l) => l.includes("termii.sms_sent") && l.includes("fake_msg_1") && l.includes("*******567"))).toBe(true);
    expect(all).not.toContain(fake.apiKey);
    expect(all).not.toContain("TLwrongkeywrongkey");
    expect(all).not.toContain("2348031234567");
    expect(all).not.toContain("08031234567");
  });

  it("sendWhatsApp is explicitly unimplemented", async () => {
    await expect(t.sendWhatsApp()).rejects.toThrow("not implemented for termii");
  });
});

describe("adapter selection", () => {
  const saved = { ...process.env };
  beforeEach(() => { delete g.__kautionsAdapters; });
  afterEach(() => {
    process.env = { ...saved };
    delete g.__kautionsAdapters;
    vi.restoreAllMocks();
  });

  it("defaults to console", () => {
    delete process.env.NOTIFICATION_PROVIDER;
    expect(getAdapters().notification).toBeInstanceOf(ConsoleNotificationAdapter);
  });

  it("requires the key and sender id for termii", () => {
    process.env.NOTIFICATION_PROVIDER = "termii";
    delete process.env.TERMII_API_KEY;
    delete process.env.TERMII_SENDER_ID;
    expect(() => getAdapters()).toThrow(/TERMII_API_KEY/);
    process.env.TERMII_API_KEY = "k";
    expect(() => getAdapters()).toThrow(/TERMII_SENDER_ID/);
    process.env.TERMII_SENDER_ID = "Kautions";
    expect(getAdapters().notification.name).toBe("termii");
  });

  it("warns loudly for console in production unless DEMO_MODE=true", () => {
    const lines: string[] = [];
    vi.spyOn(console, "error").mockImplementation((...a) => void lines.push(a.join(" ")));
    vi.stubEnv("LOG_LEVEL", "info");
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("ALLOW_MOCK_PAYMENTS", "true");
    vi.stubEnv("NOTIFICATION_PROVIDER", "console");
    vi.stubEnv("DEMO_MODE", "false");
    getAdapters();
    expect(lines.join("")).toContain("notification.console_in_production");
    lines.length = 0;
    delete g.__kautionsAdapters;
    vi.stubEnv("DEMO_MODE", "true");
    getAdapters();
    expect(lines.join("")).not.toContain("console_in_production");
    vi.unstubAllEnvs();
  });
});

describe("outbox delivery through Termii", () => {
  let fake: FakeTermii;
  beforeEach(async () => {
    vi.stubEnv("LOG_LEVEL", "silent");
    await resetDatabase();
    fake = new FakeTermii();
    setAdapters({ notification: new TermiiAdapter({ apiKey: fake.apiKey, senderId: "Kautions", fetchImpl: fake.fetch }) });
    const [u] = await db().select().from(users).orderBy(users.id).limit(1);
    await db().update(users).set({ phone: "08031234567" }).where(eq(users.id, u!.id));
  });
  afterEach(() => vi.unstubAllEnvs());

  const enqueue = async () => {
    const [u] = await db().select().from(users).orderBy(users.id).limit(1);
    const [row] = await db().insert(outboxEvents).values({ kind: "NOTIFICATION", eventType: "t", payloadJson: { channel: "sms", user_id: u!.id, text: "hi" } }).returning();
    return row!;
  };
  const load = async (id: number | string) => (await db().select().from(outboxEvents).where(eq(outboxEvents.id, id as never)))[0]!;

  it("delivers, retries transient failures, and dead-letters permanent ones at once", async () => {
    const ok = await enqueue();
    await flushOutbox();
    expect((await load(ok.id)).status).toBe("DONE");
    expect(fake.sent).toHaveLength(1);

    fake.serverError = true;
    const transient = await enqueue();
    await flushOutbox();
    expect(await load(transient.id)).toMatchObject({ status: "PENDING", attempts: 1 });

    fake.serverError = false;
    fake.senders.clear();
    const permanent = await enqueue();
    await flushOutbox();
    expect(await load(permanent.id)).toMatchObject({ status: "FAILED", attempts: 1 });
    expect((await load(permanent.id)).lastError).toMatch(/Sender ID not approved/);
  });
});
