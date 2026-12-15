import fs from "node:fs";
import vm from "node:vm";
import { describe, expect, it } from "vitest";

const source = fs.readFileSync("public/sw.js", "utf8");
const offlineHtml = fs.readFileSync("public/offline.html", "utf8");
const origin = "https://kautions.test";
const key = (value: string | { url: string }) => typeof value === "string" ? new URL(value, origin).href : value.url;

function harness() {
  const stores = new Map<string, Map<string, Response>>();
  const listeners = new Map<string, (event: any) => void>();
  const calls: string[] = [];
  let online = true;
  const cache = (name: string) => {
    if (!stores.has(name)) stores.set(name, new Map());
    const values = stores.get(name)!;
    return {
      match: async (request: string | { url: string }) => values.get(key(request))?.clone(),
      put: async (request: string | { url: string }, response: Response) => { values.set(key(request), response.clone()); },
      keys: async () => [...values.keys()].map((url) => ({ url })),
      delete: async (request: string | { url: string }) => values.delete(key(request)),
    };
  };
  const caches = { open: async (name: string) => cache(name), keys: async () => [...stores.keys()], delete: async (name: string) => stores.delete(name) };
  const fetch = async (request: string | { url: string }) => {
    const url = key(request); calls.push(url);
    if (!online) throw new Error("offline");
    const path = new URL(url).pathname;
    if (path === "/offline.html") return new Response(offlineHtml, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "public, max-age=0" } });
    if (path.endsWith(".woff2")) return new Response("font", { headers: { "content-type": "font/woff2", "cache-control": "public, max-age=31536000" } });
    if (path === "/icon.svg") return new Response("icon", { headers: { "content-type": "image/svg+xml", "cache-control": "public, max-age=0" } });
    return new Response("PRIVATE PAYER DATA: Tunde Bakare / Adaeze Okafor", { headers: { "content-type": "text/html", "cache-control": "private, no-store" } });
  };
  const self = { location: { origin }, addEventListener: (name: string, handler: (event: any) => void) => listeners.set(name, handler), skipWaiting: () => undefined, clients: { claim: async () => undefined } };
  vm.runInNewContext(source, { self, caches, fetch, URL, Response, Headers, Request, Map, Promise, console, FormData });
  const lifecycle = async (name: string) => {
    const pending: Promise<unknown>[] = [];
    listeners.get(name)!({ waitUntil: (p: Promise<unknown>) => pending.push(p) });
    await Promise.all(pending);
  };
  const request = async (path: string, opts: { mode?: string; headers?: Record<string, string>; method?: string } = {}) => {
    const pending: Promise<unknown>[] = [];
    let response: Promise<Response> | undefined;
    const req = { url: new URL(path, origin).href, method: opts.method ?? "GET", mode: opts.mode ?? "navigate", headers: new Headers(opts.headers) };
    listeners.get("fetch")!({ request: req, respondWith: (p: Promise<Response>) => { response = p; }, waitUntil: (p: Promise<unknown>) => pending.push(p) });
    const res = response ? await response : undefined;
    await Promise.all(pending);
    return res;
  };
  const message = async (urls: string[]) => {
    const pending: Promise<unknown>[] = [];
    const replies: unknown[] = [];
    listeners.get("message")!({ data: { type: "kautions-prime-fonts", urls }, ports: [{ postMessage: (v: unknown) => replies.push(v) }], waitUntil: (p: Promise<unknown>) => pending.push(p) });
    await Promise.all(pending);
    return replies;
  };
  return { cache, stores, calls, lifecycle, request, message, offline: () => { online = false; } };
}

describe("offline privacy", () => {
  it("never stores private HTML, tokens, RSC, API or media; offline navigations get only the generic shell", async () => {
    const h = harness();
    const old = h.cache("kautions-shell-v9");
    await old.put("/e/old?t=stale", new Response("OLD PRIVATE DATA"));
    await h.lifecycle("install");
    await h.lifecycle("activate");
    expect(h.stores.has("kautions-shell-v9")).toBe(false);
    const privateUrls = ["/e/escrow?t=party-secret", "/e/escrow/respond?t=claim-secret", "/ops/escrows/escrow", "/demo/escrow?k=demo-secret", "/s/claim-secret", "/"];
    for (const url of privateUrls) {
      const res = await h.request(url);
      expect(res?.status).toBe(200);
      expect(await res?.text()).toContain("PRIVATE PAYER DATA");
    }
    expect(await h.request("/v1/party/escrows/escrow", { mode: "cors" })).toBeUndefined();
    expect(await h.request("/media/evidence?exp=1&sig=secret", { mode: "no-cors" })).toBeUndefined();
    expect(await h.request("/e/escrow?_rsc=private", { mode: "cors", headers: { rsc: "1" } })).toBeUndefined();
    const primeUrls = [...privateUrls, "/e/escrow?_rsc=private", "/v1/party/escrows/escrow", "/media/evidence?sig=private", "/_next/static/chunks/app.js?t=private", "/_next/static/chunks/app.js", "https://external.test/fonts/x.woff2", "/_next/static/media/geist.woff2", "/icon.svg"];
    const acks = await Promise.all([h.message(primeUrls), h.message(primeUrls)]);
    expect(acks).toEqual([[{ type: "kautions-prime-done" }], [{ type: "kautions-prime-done" }]]);
    expect(h.calls.filter((u) => new URL(u).pathname === "/_next/static/media/geist.woff2")).toHaveLength(1);
    expect(h.calls.some((u) => new URL(u).pathname === "/_next/static/chunks/app.js")).toBe(false);
    const cache = h.cache("kautions-shell-v10");
    const keys = (await cache.keys()).map((k) => k.url);
    expect(keys.some((k) => { const u = new URL(k); return u.pathname.startsWith("/e/") || u.pathname.startsWith("/ops") || u.pathname.startsWith("/demo/") || u.pathname.startsWith("/s/") || u.pathname.startsWith("/v1/") || u.pathname.startsWith("/media/") || u.searchParams.has("_rsc") || u.searchParams.has("t") || u.searchParams.has("k"); })).toBe(false);
    expect(keys.filter((k) => k.endsWith(".woff2"))).toHaveLength(3);
    expect(keys).toContain(`${origin}/offline.html`);
    expect(keys).toContain(`${origin}/icon.svg`);
    h.offline();
    for (const url of privateUrls) {
      const res = await h.request(url);
      expect(res?.status).toBe(200);
      expect(res?.headers.get("x-kautions-offline")).toBe("1");
      expect(res?.headers.get("cache-control")).toBe("no-store");
      const text = await res?.text();
      expect(text).toContain("You’re offline");
      expect(text).not.toContain("Tunde Bakare");
      expect(text).not.toContain("Adaeze Okafor");
      expect(text).not.toContain("secret");
    }
    expect(await h.request("/e/escrow?_rsc=private", { mode: "cors", headers: { rsc: "1" } })).toBeUndefined();
    expect(await h.request("/v1/party/escrows/escrow", { mode: "cors" })).toBeUndefined();
    const callsBeforeFont = h.calls.length;
    expect((await h.request("/_next/static/media/geist.woff2", { mode: "cors" }))?.status).toBe(200);
    expect(h.calls).toHaveLength(callsBeforeFont);
  });

  it("does not cache a response marked private or no-store even on an asset-looking path", async () => {
    const h = harness();
    await h.lifecycle("install");
    const cache = h.cache("kautions-shell-v10");
    const res = await h.request("/_next/static/private.js", { mode: "cors" });
    expect(res?.status).toBe(200);
    expect(await cache.match("/_next/static/private.js")).toBeUndefined();
    expect(h.calls.some((u) => u.includes("private.js"))).toBe(true);
  });
});
