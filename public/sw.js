/* Kautions service worker: offline app shell + Background Sync replay of queued evidence.
 * Queue records live in IndexedDB (idb-keyval's default "keyval-store"/"keyval" store) under keys
 * "kautions:ev:<uuid>" and are written by src/client/evidence-queue.ts. */
const CACHE = "kautions-shell-v4";
const SYNC_TAG = "kautions-evidence-sync";
const PREFIX = "kautions:ev:";

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));

// Network-first for same-origin GET pages/assets, falling back to cache when offline.
self.addEventListener("fetch", (event) => {
  const req = event.request;
  const url = new URL(req.url);
  if (req.method !== "GET" || url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/v1/") || url.pathname.startsWith("/media/") || url.pathname.startsWith("/ops")) return;
  event.respondWith(
    fetch(req)
      .then((res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(req, copy));
        }
        return res;
      })
      .catch(() => caches.match(req).then((hit) => hit || new Response("Offline", { status: 503 }))),
  );
});

self.addEventListener("sync", (event) => {
  if (event.tag === SYNC_TAG) event.waitUntil(syncQueue());
});
self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "kautions-sync") event.waitUntil(syncQueue());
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
