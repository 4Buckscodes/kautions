import { randomBytes } from "node:crypto";
import { sha256Hex } from "../util/crypto";
import { getObjectStore } from "./object-store";

/**
 * Write-once round trip against the configured object store: put, put again (the retry path must
 * accept identical content), read back, compare SHA-256. Used by the deploy build to prove the
 * store's credentials and checksum handling work before traffic arrives.
 */
export async function objectStoreSelfTest(): Promise<{ store: string; key: string; ms: number }> {
  const started = Date.now();
  const store = getObjectStore();
  const bytes = new Uint8Array(randomBytes(256));
  const sha = sha256Hex(bytes);
  const key = `_healthchecks/${new Date().toISOString().slice(0, 10)}/${sha.slice(0, 16)}`;
  const url = await store.put(key, bytes, { sha256Hex: sha, contentType: "application/octet-stream" });
  const again = await store.put(key, bytes, { sha256Hex: sha, contentType: "application/octet-stream" });
  if (again !== url) throw new Error(`retry returned a different URL (${again} vs ${url})`);
  const read = await store.get(url);
  if (!read) throw new Error("object not found after upload");
  if (sha256Hex(read.bytes) !== sha) throw new Error("read-back SHA-256 does not match what was written");
  return { store: store.name, key, ms: Date.now() - started };
}
