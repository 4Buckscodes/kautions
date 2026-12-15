import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { handleApiRequest } from "@/core/http/router";
import { appBaseUrl, requestOrigin } from "@/core/util/config";
import { MockPaymentAdapter } from "@/core/adapters/payment";
import { createEscrowRecord, payerToken, resetDatabase, TENANT_KEY } from "./helpers";

const PREVIEW = "https://kautions-git-feature-x-team.vercel.app";

function post(url: string, headers: Record<string, string>, body: unknown = {}) {
  return handleApiRequest(new Request(url, { method: "POST", headers: { "content-type": "application/json", "idempotency-key": crypto.randomUUID(), ...headers }, body: JSON.stringify(body) }));
}

describe("checkout address follows the deployment", () => {
  const saved = process.env.APP_BASE_URL;
  beforeEach(async () => {
    delete process.env.APP_BASE_URL;
    await resetDatabase();
  });
  afterEach(() => {
    if (saved === undefined) delete process.env.APP_BASE_URL;
    else process.env.APP_BASE_URL = saved;
  });

  it("the payer's Pay button gets a checkout on the domain it was served from, never localhost", async () => {
    const e = await createEscrowRecord();
    const res = await post(`${PREVIEW}/v1/party/escrows/${e.id}/checkout`, { "x-party-token": await payerToken(e.id) });
    expect(res.status).toBe(201);
    const { authorization_url, provider_ref } = await res.json();
    const url = new URL(authorization_url);
    expect(url.origin).toBe(PREVIEW);
    expect(url.pathname).toBe(`/mock-checkout/${provider_ref}`);
    expect(authorization_url).not.toContain("localhost");
    // the callback (where the payer returns) keeps the escrow and stays on the same domain
    const callback = new URL(url.searchParams.get("callback")!);
    expect(callback.origin).toBe(PREVIEW);
    expect(callback.pathname).toBe(`/e/${e.id}`);
    expect(callback.searchParams.get("t")).toBe(await payerToken(e.id));
  });

  it("uses the proxy headers Vercel sets (forwarded host and protocol)", async () => {
    const e = await createEscrowRecord();
    const res = await post("http://internal-lambda:3000/v1/escrows/" + e.id + "/checkout", { authorization: `Bearer ${TENANT_KEY}`, "x-forwarded-host": "demo.kautions.example", "x-forwarded-proto": "https" });
    const { authorization_url } = await res.json();
    expect(new URL(authorization_url).origin).toBe("https://demo.kautions.example");
  });

  it("an explicitly configured APP_BASE_URL always wins", async () => {
    process.env.APP_BASE_URL = "https://app.kautions.example/";
    const e = await createEscrowRecord();
    const res = await post(`${PREVIEW}/v1/escrows/${e.id}/checkout`, { authorization: `Bearer ${TENANT_KEY}` });
    const { authorization_url } = await res.json();
    expect(new URL(authorization_url).origin).toBe("https://app.kautions.example");
  });

  it("base URL resolution order and request origin parsing", () => {
    expect(appBaseUrl("https://x.example/")).toBe("https://x.example");
    expect(appBaseUrl()).toBe("http://localhost:3000"); // local development only
    expect(requestOrigin(new Request("https://a.example/p", { headers: { "x-forwarded-host": "b.example, c.example", "x-forwarded-proto": "https,http" } }))).toBe("https://b.example");
  });

  it("the mock adapter builds its checkout address from the base URL it is given, not from the environment", async () => {
    const psp = new MockPaymentAdapter();
    const r = await psp.initializeCheckout({ amountKobo: 100, currency: "NGN", reference: "r1", callbackUrl: "https://cb.example/x", baseUrl: "https://given.example/" });
    expect(r.authorizationUrl.startsWith("https://given.example/mock-checkout/")).toBe(true);
  });

  it("no hard-coded localhost anywhere in the app except the local-development fallback", () => {
    const hits: string[] = [];
    const walk = (dir: string) => {
      for (const d of fs.readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, d.name);
        if (d.isDirectory()) walk(p);
        else if (/\.(ts|tsx)$/.test(d.name)) fs.readFileSync(p, "utf8").split("\n").forEach((l, i) => /localhost|127\.0\.0\.1/.test(l) && hits.push(`${p}:${i + 1}`));
      }
    };
    walk("src");
    expect(hits.filter((h) => !h.startsWith(path.join("src", "core", "util", "config.ts")))).toEqual([]);
  });
});
