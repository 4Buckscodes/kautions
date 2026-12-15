/* Kautions service worker: offline app shell + Background Sync replay of queued evidence.
 * Queue records live in IndexedDB (idb-keyval's default "keyval-store"/"keyval" store) under keys
 * "kautions:ev:<uuid>" and are written by src/client/evidence-queue.ts. */
const CACHE = "kautions-shell-v9";
const SYNC_TAG = "kautions-evidence-sync";
const PREFIX = "kautions:ev:";
const FONTS = ["/fonts/geist-latin-wght-normal.woff2", "/fonts/geist-mono-latin-wght-normal.woff2"];
const sameOrigin = (u) => { try { const url = new URL(u, self.location.origin); return url.origin === self.location.origin ? url : null; } catch { return null; } };
const asset = (u) => u.pathname.startsWith("/_next/static/") || u.pathname.startsWith("/fonts/") || u.pathname === "/icon.svg" || u.pathname === "/manifest.webmanifest" || u.pathname.startsWith("/brand/") || ["/demo/subject-photo.jpg", "/demo/subject-photo-480.webp", "/demo/subject-photo-960.webp"].includes(u.pathname);
const page = (u) => u.pathname === "/" || u.pathname.startsWith("/e/");
const inflight = new Map();
async function cacheUrl(cache, u, force = false) {
  if (inflight.has(u)) return inflight.get(u);
  if (!force && await cache.match(u, { ignoreVary: true })) return;
  const work = (async () => { const res = await fetch(u); if (res.ok) await cache.put(u, res); })();
  inflight.set(u, work);
  try { await work; } finally { inflight.delete(u); }
}
async function cachedPage(req) {
  const cache = await caches.open(CACHE);
  const exact = await cache.match(req, { ignoreVary: true });
  if (exact) return exact;
  const url = new URL(req.url);
  if (req.mode !== "navigate" || !page(url)) return undefined;
  const keys = await cache.keys();
  const candidate = keys.find((k) => { const u = new URL(k.url); return u.pathname === url.pathname && u.searchParams.get("t") === url.searchParams.get("t") && !u.searchParams.has("_rsc"); });
  return candidate ? cache.match(candidate, { ignoreVary: true }) : undefined;
}

self.addEventListener("install", (e) => { e.waitUntil(Promise.allSettled(FONTS.map((u) => caches.open(CACHE).then((c) => cacheUrl(c, u))))); self.skipWaiting(); });
self.addEventListener("activate", (e) => e.waitUntil((async () => {
  for (const key of await caches.keys()) if (key.startsWith("kautions-shell-") && key !== CACHE) await caches.delete(key);
  await self.clients.claim();
})()));

// Network-first for same-origin GET pages/assets, falling back to cache when offline.
self.addEventListener("fetch", (event) => {
  const req = event.request;
  const url = new URL(req.url);
  if (req.method !== "GET" || url.origin !== self.location.origin) return;
  if (!asset(url) && !page(url)) return;
  // Next/font emits hashed /_next/static/media/*.woff2 URLs. They are immutable; cache-first also
  // covers subsequent offline visits. The first visit primes them through the registration handshake.
  if (url.pathname.startsWith("/_next/static/media/") && /\.woff2$/.test(url.pathname)) {
    event.respondWith(caches.match(req).then((hit) => hit || fetch(req).then((res) => {
      if (res.ok) { const copy = res.clone(); event.waitUntil(caches.open(CACHE).then((c) => c.put(req, copy))); }
      return res;
    })));
    return;
  }
  event.respondWith(
    fetch(req)
      .then((res) => {
        if (res.ok && !req.headers.has("rsc") && !url.searchParams.has("_rsc")) {
          const copy = res.clone();
          event.waitUntil(caches.open(CACHE).then((c) => c.put(req, copy)));
        }
        return res;
      })
      .catch(() => cachedPage(req).then((hit) => hit || new Response("Offline", { status: 503, headers: { "x-kautions-offline": "1" } }))),
  );
});

self.addEventListener("sync", (event) => {
  if (event.tag === SYNC_TAG) event.waitUntil(syncQueue());
});
self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "kautions-sync") event.waitUntil(syncQueue());
  if (event.data?.type === "kautions-prime-fonts" && Array.isArray(event.data.urls)) {
    event.waitUntil((async () => {
      const cache = await caches.open(CACHE);
      await Promise.allSettled(event.data.urls.filter((u) => { const url = sameOrigin(u); return url && (asset(url) || page(url)); }).map((u) => cacheUrl(cache, u, page(new URL(u, self.location.origin)))));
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
