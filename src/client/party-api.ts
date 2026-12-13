"use client";

/** Calls the party surface of the Kautions API with the link token and a fresh Idempotency-Key. */
export async function partyPost<T = any>(escrowId: string, token: string, path: string, body: unknown, idemKey = crypto.randomUUID()): Promise<T> {
  const res = await fetch(`/v1/party/escrows/${escrowId}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-party-token": token, "idempotency-key": idemKey },
    body: JSON.stringify(body),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    const details = json.error?.details;
    const extra = details?.missing_slots ? ` (missing: ${details.missing_slots.join(", ")})` : Array.isArray(details) ? ` (${details.map((d: any) => `${d.field ?? d.path}: ${d.message}`).join("; ")})` : "";
    throw new Error((json.error?.message ?? `Request failed (${res.status})`) + extra);
  }
  return json as T;
}
