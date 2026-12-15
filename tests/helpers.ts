import { createHash, randomUUID } from "node:crypto";
import { getPool, getDb } from "@/core/db/client";
import { migrate } from "@/core/db/migrate";
import { handleApiRequest } from "@/core/http/router";
import { seedDemo, seedProfiles, DEMO } from "@/seed";
import { ProfileRegistry } from "@/core/profiles/registry";
import { partyAccessTokens } from "@/core/db/schema";
import { sha256Hex } from "@/core/util/crypto";
import { setAdapters } from "@/core/adapters";
import { MockPaymentAdapter } from "@/core/adapters/payment";
import { ConsoleNotificationAdapter } from "@/core/adapters/notification";

export { DEMO };
export const TENANT_KEY = process.env.DEMO_TENANT_API_KEY!;
export const OPS_KEY = process.env.KAUTIONS_OPS_API_KEY!;
export const db = () => getDb();

export async function resetDatabase() {
  await migrate(getPool(), { reset: true });
  ProfileRegistry.clearCache();
  await seedProfiles();
  await seedDemo({ tenantApiKey: TENANT_KEY });
  const payment = new MockPaymentAdapter();
  const notification = new ConsoleNotificationAdapter();
  setAdapters({ payment, notification });
  return { payment, notification };
}

type CallOpts = { key?: string | null; idem?: string | null; party?: string; form?: FormData };
export async function api(method: "GET" | "POST" | "PATCH", path: string, body?: unknown, opts: CallOpts = {}) {
  const headers: Record<string, string> = {};
  const key = opts.key === undefined ? TENANT_KEY : opts.key;
  if (key) headers.authorization = `Bearer ${key}`;
  if (opts.party) headers["x-party-token"] = opts.party;
  if ((method === "POST" || method === "PATCH") && opts.idem !== null) headers["idempotency-key"] = opts.idem ?? randomUUID();
  let reqBody: BodyInit | undefined;
  if (opts.form) reqBody = opts.form;
  else if (body !== undefined) {
    headers["content-type"] = "application/json";
    reqBody = JSON.stringify(body);
  }
  const res = await handleApiRequest(new Request(`http://localhost:3000${path}`, { method, headers, body: reqBody }));
  const text = await res.text();
  return { status: res.status, body: (text ? JSON.parse(text) : null) as any, headers: res.headers };
}

export const sha256 = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");
export const fakeImage = (label: string) => new Uint8Array(Buffer.from(`\x89PNG fake evidence ${label} ${randomUUID()}`));

export async function uploadEvidence(escrowId: string, slot: string, uploaderId: string, bytes = fakeImage(slot)) {
  const form = new FormData();
  form.set("file", new Blob([bytes], { type: "image/png" }), `${slot}.png`);
  form.set("slot_key", slot);
  form.set("sha256", sha256(bytes));
  form.set("uploader_id", uploaderId);
  form.set("captured_at", new Date().toISOString());
  const r = await api("POST", `/v1/escrows/${escrowId}/evidence`, undefined, { form });
  if (r.status !== 201) throw new Error(`evidence upload failed: ${JSON.stringify(r.body)}`);
  return r.body.evidence.id as string;
}

const SLOTS = ["living_room", "bedrooms", "bathrooms", "kitchen_appliances", "ac_tv_electronics"];

const issuedTestTokens = new Map<string, { payer: string; holder: string }>();
export async function createEscrowRecord(amountKobo = 10_000_000) {
  const r = await api("POST", "/v1/escrows", {
    profile_id: "short_stay_ng",
    payer_id: DEMO.payerId,
    holder_id: DEMO.holderId,
    subject_id: DEMO.subjectId,
    amount_kobo: amountKobo,
  });
  if (r.status !== 201) throw new Error(`create failed: ${JSON.stringify(r.body)}`);
  const e = r.body.escrow as { id: string; payer_id: string; holder_id: string; fee_kobo: number; amount_kobo: number };
  const payer = randomUUID(), holder = randomUUID();
  await db().insert(partyAccessTokens).values([
    { escrowId: e.id, userId: DEMO.payerId, tokenHash: sha256Hex(payer), expiresAt: new Date(Date.now() + 30 * 86400_000) },
    { escrowId: e.id, userId: DEMO.holderId, tokenHash: sha256Hex(holder), expiresAt: new Date(Date.now() + 30 * 86400_000) },
  ]);
  issuedTestTokens.set(e.id, { payer, holder });
  return e;
}

export async function createFundedEscrow({ amountKobo = 10_000_000 } = {}) {
  const e = await createEscrowRecord(amountKobo);
  const r = await api("POST", `/v1/escrows/${e.id}/fund`, { pssp_token: "tok_mock" });
  if (r.status !== 200) throw new Error(`fund failed: ${JSON.stringify(r.body)}`);
  return e;
}

export async function checkIn(escrowId: string) {
  const ids = [];
  for (const s of SLOTS) ids.push(await uploadEvidence(escrowId, s, DEMO.holderId));
  const r = await api("POST", `/v1/escrows/${escrowId}/check-in`, {
    recorded_by: DEMO.holderId,
    client_ts: new Date().toISOString(),
    evidence_ids: ids,
    custom_fields: { keycard_count: 2, pre_existing_defects: ["Minor scratch on TV bezel (bottom-left)"] },
  });
  if (r.status !== 200) throw new Error(`check-in failed: ${JSON.stringify(r.body)}`);
  return r;
}

export async function checkOut(escrowId: string) {
  const ids = [];
  for (const s of SLOTS) ids.push(await uploadEvidence(escrowId, s, DEMO.holderId));
  const r = await api("POST", `/v1/escrows/${escrowId}/check-out`, { recorded_by: DEMO.holderId, client_ts: new Date().toISOString(), evidence_ids: ids });
  if (r.status !== 200) throw new Error(`check-out failed: ${JSON.stringify(r.body)}`);
  return r;
}

export async function setupEscrowInClaimWindow({ depositKobo = 10_000_000 } = {}) {
  const e = await createFundedEscrow({ amountKobo: depositKobo });
  await checkIn(e.id);
  await checkOut(e.id);
  return e;
}

export async function setupPendingClaim({ amountKobo = 4_000_000, depositKobo = 10_000_000 } = {}) {
  const e = await setupEscrowInClaimWindow({ depositKobo });
  const r = await api("POST", `/v1/escrows/${e.id}/claims`, {
    filer_id: DEMO.holderId,
    reason_code: "appliance_damage",
    amount_kobo: amountKobo,
    description: "55-inch OLED panel cracked",
  });
  if (r.status !== 201) throw new Error(`claim failed: ${JSON.stringify(r.body)}`);
  return { escrow: e, claim: r.body.claim as { id: string; escrow_id: string }, smsLink: r.body.claim_sms_link as string };
}

export const payerToken = (escrowId: string) => issuedTestTokens.get(escrowId)?.payer ?? "";
export const holderToken = (escrowId: string) => issuedTestTokens.get(escrowId)?.holder ?? "";
