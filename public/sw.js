/* Kautions service worker: public offline shell + Background Sync replay of queued evidence.
 * Private HTML, RSC, API and media responses are never cached (including URLs with party tokens).
 * Queue records live in IndexedDB under "kautions:ev:<uuid>" and are written by src/client/evidence-queue.ts. */
const CACHE = "kautions-shell-v10";
const OFFLINE = "/offline.html";
const SYNC_TAG = "kautions-evidence-sync";
const PREFIX = "kautions:ev:";
const FONTS = ["/fonts/geist-latin-wght-normal.woff2", "/fonts/geist-mono-latin-wght-normal.woff2"];
const sameOrigin = (u) => { try { const url = new URL(u, self.location.origin); return url.origin === self.location.origin ? url : null; } catch { return null; } };
const asset = (u) => !u.searchParams.has("t") && !u.searchParams.has("k") && !u.searchParams.has("_rsc") && (u.pathname === OFFLINE || u.pathname.startsWith("/_next/static/") || /^\/fonts\/geist-(?:mono-)?latin(?:-ext)?-wght-normal\.woff2$/.test(u.pathname) || u.pathname === "/icon.svg" || u.pathname === "/manifest.webmanifest" || /^\/brand\/kautions-(?:app-icon|logo-horizontal|logo-reversed|mark-reversed|mark)\.svg$/.test(u.pathname) || ["/demo/subject-photo.jpg", "/demo/subject-photo-480.webp", "/demo/subject-photo-960.webp"].includes(u.pathname));
const offlineNavigation = (u) => u.pathname === "/" || u.pathname === "/e" || u.pathname.startsWith("/e/") || u.pathname === "/ops" || u.pathname.startsWith("/ops/") || u.pathname === "/demo" || u.pathname.startsWith("/demo/") || u.pathname === "/s" || u.pathname.startsWith("/s/");
// Prime only shell dependencies; dev JS/CSS may be no-store and must not be fetched twice per navigation.
const primeAsset = (u) => asset(u) && (u.pathname === OFFLINE || u.pathname === "/icon.svg" || /^\/fonts\/geist-(?:mono-)?latin(?:-ext)?-wght-normal\.woff2$/.test(u.pathname) || (u.pathname.startsWith("/_next/static/media/") && /\.woff2$/.test(u.pathname)));
const rsc = (req, u) => req.headers.has("rsc") || u.searchParams.has("_rsc");
const cacheable = (res) => res.ok && !/(?:^|[,\s])(?:private|no-store)(?:[=,\s]|$)/i.test(res.headers.get("cache-control") ?? "");
const inflight = new Map();
async function cacheUrl(cache, u) {
  const key = typeof u === "string" ? u : u.url;
  if (inflight.has(key)) return inflight.get(key);
  const work = (async () => { if (await cache.match(u)) return; const res = await fetch(u); if (cacheable(res)) await cache.put(u, res); })();
  inflight.set(key, work);
  try { await work; } finally { inflight.delete(key); }
}
async function offlineShell() {
  const cache = await caches.open(CACHE);
  const shell = await cache.match(OFFLINE);
  if (!shell) return new Response("Offline", { status: 503, headers: { "cache-control": "no-store", "x-kautions-offline": "1" } });
  const headers = new Headers(shell.headers);
  headers.set("cache-control", "no-store");
  headers.set("referrer-policy", "no-referrer");
  headers.set("x-kautions-offline", "1");
  return new Response(shell.body, { status: 200, headers });
}

self.addEventListener("install", (e) => { e.waitUntil(Promise.allSettled([OFFLINE, "/icon.svg", ...FONTS].map((u) => caches.open(CACHE).then((c) => cacheUrl(c, u))))); self.skipWaiting(); });
self.addEventListener("activate", (e) => e.waitUntil((async () => {
  // Purge older caches that could contain party HTML or token-bearing URLs.
  for (const key of await caches.keys()) if (key.startsWith("kautions-shell-") && key !== CACHE) await caches.delete(key);
  await self.clients.claim();
})()));

self.addEventListener("fetch", (event) => {
  const req = event.request;
  const url = sameOrigin(req.url);
  if (!url || req.method !== "GET" || rsc(req, url)) return;
  if (asset(url)) {
    if (url.pathname.startsWith("/_next/static/media/") && /\.woff2$/.test(url.pathname)) {
      event.respondWith(caches.open(CACHE).then(async (cache) => {
        const hit = await cache.match(req);
        if (hit) return hit;
        const res = await fetch(req);
        if (cacheable(res)) event.waitUntil(cache.put(req, res.clone()));
        return res;
      }));
      return;
    }
    event.respondWith(fetch(req).then((res) => {
      if (cacheable(res)) event.waitUntil(caches.open(CACHE).then((c) => c.put(req, res.clone())));
      return res;
    }).catch(async () => (await caches.open(CACHE)).match(req) || new Response("Offline", { status: 503, headers: { "cache-control": "no-store", "x-kautions-offline": "1" } })));
    return;
  }
  // Only navigation can receive the generic shell. Private/API/RSC responses are network-only.
  if (req.mode === "navigate" && offlineNavigation(url)) event.respondWith(fetch(req).catch(offlineShell));
});

self.addEventListener("sync", (event) => {
  if (event.tag === SYNC_TAG) event.waitUntil(syncQueue());
});
self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "kautions-sync") event.waitUntil(syncQueue());
  if (event.data?.type === "kautions-prime-fonts" && Array.isArray(event.data.urls)) {
    event.waitUntil((async () => {
      const cache = await caches.open(CACHE);
      await Promise.allSettled(event.data.urls.filter((u) => { const url = sameOrigin(u); return url && primeAsset(url) && !rsc({ headers: new Headers() }, url); }).map((u) => cacheUrl(cache, u)));
      event.ports[0]?.postMessage({ type: "kautions-prime-done" });
    })());
  }
});

function idb() {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open("keyval-store");
    r.onupgradeneeded = () => r.result.createObjectStore("keyval");
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}
function tx(db, mode, fn) {
  return new Promise((resolve, reject) => {
    const t = db.transaction("keyval", mode);
    const out = fn(t.objectStore("keyval"));
    t.oncomplete = () => resolve(out && "result" in out ? out.result : undefined);
    t.onerror = () => reject(t.error);
  });
}

let syncing = null;
function syncQueue() {
  if (!syncing) syncing = doSync().finally(() => (syncing = null));
  return syncing;
}

async function doSync() {
  const db = await idb();
  const keys = (await tx(db, "readonly", (s) => s.getAllKeys())).filter((k) => typeof k === "string" && k.startsWith(PREFIX));
  let changed = false;
  for (const key of keys) {
    const item = await tx(db, "readonly", (s) => s.get(key));
    if (!item || item.status === "synced" || item.status === "rejected") continue;
    const form = new FormData();
    form.set("file", item.blob, `${item.slotKey}`);
    form.set("slot_key", item.slotKey);
    form.set("sha256", item.sha256);
    form.set("evidence_id", item.id);
    form.set("captured_at", item.capturedAt);
    let res;
    try {
      res = await fetch(`/v1/party/escrows/${item.escrowId}/evidence`, {
        method: "POST",
        headers: { "x-party-token": item.token, "idempotency-key": `ev-${item.id}` },
        body: form,
      });
    } catch (e) {
      throw e; // still offline: let Background Sync retry later
    }
    if (res.status === 201) {
      const body = await res.json();
      item.status = "synced";
      item.serverSha256 = body.evidence.sha256;
      item.error = undefined;
      console.log(`[kautions] synced ${item.slotKey} sha256=${item.sha256} server-verified=${body.evidence.sha256 === item.sha256}`);
    } else if (res.status === 409 || res.status >= 500) {
      continue; // in progress elsewhere or transient
    } else {
      const body = await res.json().catch(() => ({}));
      item.status = "rejected";
      item.error = (body.error && body.error.message) || `HTTP ${res.status}`;
    }
    await tx(db, "readwrite", (s) => s.put(item, key));
    changed = true;
  }
  if (changed) {
    for (const c of await self.clients.matchAll({ type: "window" })) c.postMessage({ type: "kautions-evidence-updated" });
  }
}
