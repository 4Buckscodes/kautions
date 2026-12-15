"use client";
// Offline-first evidence queue: capture -> Web Crypto SHA-256 -> IndexedDB -> sync with hash check.
import { del, entries, set } from "idb-keyval";

export type QueuedEvidence = {
  id: string;
  escrowId: string;
  token: string;
  phase: string;
  slotKey: string;
  blob: Blob;
  contentType: string;
  sha256: string;
  capturedAt: string;
  status: "queued" | "synced" | "rejected";
  serverSha256?: string;
  error?: string;
};

const PREFIX = "kautions:ev:";
const SYNC_TAG = "kautions-evidence-sync";

export async function sha256Hex(blob: Blob): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", await blob.arrayBuffer());
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

export async function enqueueEvidence(a: { escrowId: string; token: string; phase: string; slotKey: string; file: Blob }): Promise<QueuedEvidence> {
  const item: QueuedEvidence = {
    id: crypto.randomUUID(),
    escrowId: a.escrowId,
    token: a.token,
    phase: a.phase,
    slotKey: a.slotKey,
    blob: a.file,
    contentType: a.file.type || "image/jpeg",
    sha256: await sha256Hex(a.file),
    capturedAt: new Date().toISOString(),
    status: "queued",
  };
  await set(PREFIX + item.id, item);
  console.log(`[kautions] captured ${item.slotKey}: Web Crypto SHA-256 ${item.sha256} stored in IndexedDB (${item.blob.size} bytes)`);
  return item;
}

export async function listEvidence(escrowId: string, phase: string): Promise<QueuedEvidence[]> {
  const all = await entries<string, QueuedEvidence>();
  return all
    .filter(([k, v]) => typeof k === "string" && k.startsWith(PREFIX) && v.escrowId === escrowId && v.phase === phase)
    .map(([, v]) => v)
    .sort((a, b) => a.capturedAt.localeCompare(b.capturedAt));
}

export async function removeEvidence(id: string) {
  await del(PREFIX + id);
}

/**
 * Asks the service worker to upload everything queued: through Background Sync when the browser
 * supports it, otherwise by direct message. Falls back to uploading from the page when no
 * service worker is active.
 */
export async function requestSync(): Promise<void> {
  if (!navigator.onLine) return;
  const reg = "serviceWorker" in navigator ? await navigator.serviceWorker.getRegistration() : undefined;
  if (reg?.active) {
    const syncMgr = (reg as unknown as { sync?: { register(tag: string): Promise<void> } }).sync;
    if (syncMgr) await syncMgr.register(SYNC_TAG).catch(() => undefined);
    reg.active.postMessage({ type: "kautions-sync" });
    return;
  }
  await syncFromPage();
}

async function syncFromPage() {
  const all = await entries<string, QueuedEvidence>();
  for (const [key, item] of all) {
    if (typeof key !== "string" || !key.startsWith(PREFIX) || item.status !== "queued") continue;
    const form = new FormData();
    form.set("file", item.blob, item.slotKey);
    form.set("slot_key", item.slotKey);
    form.set("sha256", item.sha256);
    form.set("evidence_id", item.id);
    form.set("captured_at", item.capturedAt);
    const res = await fetch(`/v1/party/escrows/${item.escrowId}/evidence`, {
      method: "POST",
      headers: { "x-party-token": item.token, "idempotency-key": `ev-${item.id}` },
      body: form,
    }).catch(() => null);
    if (!res || res.status === 409 || res.status >= 500) continue;
    const body = await res.json().catch(() => ({}));
    if (res.status === 201) await set(key, { ...item, status: "synced", serverSha256: body.evidence.sha256 });
    else await set(key, { ...item, status: "rejected", error: body.error?.message ?? `HTTP ${res.status}` });
  }
  window.dispatchEvent(new Event("kautions-evidence-updated"));
}

/** Online-only immediate upload (claim photos, quotes, counter-evidence). Returns the evidence id. */
export async function uploadNow(escrowId: string, token: string, slotKey: string, file: Blob, claimId?: string): Promise<string> {
  const id = crypto.randomUUID();
  const form = new FormData();
  form.set("file", file, slotKey);
  form.set("slot_key", slotKey);
  form.set("sha256", await sha256Hex(file));
  form.set("evidence_id", id);
  form.set("captured_at", new Date().toISOString());
  const path = claimId ? `/v1/party/escrows/${escrowId}/claims/${claimId}/evidence` : `/v1/party/escrows/${escrowId}/evidence`;
  const res = await fetch(path, {
    method: "POST",
    headers: { "x-party-token": token, "idempotency-key": `ev-${id}` },
    body: form,
  });
  const body = await res.json().catch(() => ({}));
  if (res.status !== 201) throw new Error(body.error?.message ?? `Upload failed (${res.status})`);
  return body.evidence.id as string;
}
