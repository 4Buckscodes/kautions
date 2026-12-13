// Spec section 8: the 5-minute live demo, driven against a running server (npm run dev).
//   npm run demo            -> interactive: pauses for the PWA check-in and the payer/mediator UI
//   npm run demo -- --auto  -> fully scripted end to end over the API
import { deflateSync } from "node:zlib";
import { createHash, randomUUID } from "node:crypto";
import readline from "node:readline/promises";

const BASE = (process.env.APP_BASE_URL ?? "http://localhost:3000").replace(/\/$/, "");
const KEY = process.env.DEMO_TENANT_API_KEY ?? "kt_test_demo_tenant_key";
const OPS = process.env.KAUTIONS_OPS_API_KEY ?? "kt_ops_dev_key";
const AUTO = process.argv.includes("--auto");
const IDS = {
  payer: "9a3d4f40-3b8a-4c22-b91b-640a4cf02511",
  holder: "7b2e3c10-2a7f-4e11-a80a-530b3ce01400",
  subject: "1e5c2b00-1d6e-4c00-9a2f-410a2bd00399",
  mediator: "0be70000-0000-4000-8000-000000000001",
};
const SLOTS = ["living_room", "bedrooms", "bathrooms", "kitchen_appliances", "ac_tv_electronics"];
const naira = (k: number) => new Intl.NumberFormat("en-NG", { style: "currency", currency: "NGN" }).format(k / 100);
const bold = (s: string) => `\x1b[1m${s}\x1b[0m`;
const green = (s: string) => `\x1b[32m${s}\x1b[0m`;
const dim = (s: string) => `\x1b[2m${s}\x1b[0m`;

async function call(method: string, path: string, body?: unknown, opts: { key?: string; idem?: string; form?: FormData } = {}) {
  const headers: Record<string, string> = { authorization: `Bearer ${opts.key ?? KEY}` };
  if (method === "POST") headers["idempotency-key"] = opts.idem ?? randomUUID();
  if (body !== undefined) headers["content-type"] = "application/json";
  const res = await fetch(BASE + path, { method, headers, body: opts.form ?? (body !== undefined ? JSON.stringify(body) : undefined) });
  const json = await res.json();
  if (!res.ok) throw new Error(`${method} ${path} -> ${res.status} ${JSON.stringify(json.error ?? json)}`);
  return json;
}

function ledger(rows: { account: string; direction: string; amount_kobo: number }[]) {
  for (const r of rows) console.log(`   ${r.direction.padEnd(6)} ${r.account.padEnd(28)} ${naira(r.amount_kobo).padStart(14)}`);
}

/** Minimal solid-colour PNG so the evidence viewer has something to show. */
function png(w: number, h: number, [r, g, b]: [number, number, number], crack = false): Uint8Array<ArrayBuffer> {
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 3 + 1)] = 0;
    for (let x = 0; x < w; x++) {
      const onCrack = crack && Math.abs(y - (x * 0.6 + 20)) < 2;
      const o = y * (w * 3 + 1) + 1 + x * 3;
      raw[o] = onCrack ? 20 : r;
      raw[o + 1] = onCrack ? 20 : g;
      raw[o + 2] = onCrack ? 20 : b;
    }
  }
  const crc = (buf: Buffer) => {
    let c = ~0;
    for (const byte of buf) {
      c ^= byte;
      for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
    }
    return ~c >>> 0;
  };
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const c = Buffer.alloc(4);
    c.writeUInt32BE(crc(td));
    return Buffer.concat([len, td, c]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  return new Uint8Array(Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]));
}

async function upload(escrowId: string, slot: string, bytes: Uint8Array<ArrayBuffer>) {
  const form = new FormData();
  form.set("file", new Blob([bytes], { type: "image/png" }), `${slot}.png`);
  form.set("slot_key", slot);
  form.set("sha256", createHash("sha256").update(bytes).digest("hex"));
  form.set("uploader_id", IDS.holder);
  form.set("captured_at", new Date().toISOString());
  return (await call("POST", `/v1/escrows/${escrowId}/evidence`, undefined, { form })).evidence.id as string;
}

async function waitForState(id: string, states: string[]) {
  for (;;) {
    const g = await call("GET", `/v1/escrows/${id}`);
    if (states.includes(g.escrow.state)) return g;
    await new Promise((r) => setTimeout(r, 1500));
  }
}

const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
const pause = async (msg: string) => (AUTO ? undefined : rl.question(dim(`\n${msg} [enter] `)));

const run = Date.now().toString(36).toUpperCase();
console.log(bold("\nStep 1 · Initialise Lekki shortlet escrow"));
const created = await call("POST", "/v1/escrows", { profile_id: "short_stay_ng", payer_id: IDS.payer, holder_id: IDS.holder, subject_id: IDS.subject, amount_kobo: 10_000_000 }, { idem: `DEMO-ESCROW-${run}` });
const id = created.escrow.id as string;
console.log(`   escrow ${id}  state ${bold(created.escrow.state)}  profile ${created.escrow.profile_id}@${created.escrow.profile_version}`);
console.log(`   deposit ${naira(created.fee.deposit_kobo)} + 5% fee ${naira(created.fee.fee_kobo)} = ${bold(naira(created.fee.total_payable_kobo))}`);
await pause("Fund it");

console.log(bold("\nStep 2 · Fund via mock payment provider"));
const funded = await call("POST", `/v1/escrows/${id}/fund`, { pssp_token: "tok_demo_success" }, { idem: `DEMO-FUND-${run}` });
ledger(funded.ledger);
console.log(`   state ${bold(funded.escrow.state)}`);
const graph0 = await call("GET", `/v1/escrows/${id}`);

console.log(bold("\nStep 3 · Check-in & check-out evidence"));
if (AUTO) {
  const tones: [number, number, number][] = [[196, 180, 150], [150, 170, 196], [180, 210, 220], [200, 200, 200], [40, 44, 52]];
  const ci = [];
  for (const [i, s] of SLOTS.entries()) ci.push(await upload(id, s, png(320, 240, tones[i]!)));
  await call("POST", `/v1/escrows/${id}/check-in`, { recorded_by: IDS.holder, client_ts: new Date().toISOString(), evidence_ids: ci, custom_fields: { keycard_count: 2, pre_existing_defects: ["Minor edge scratch on TV bezel (bottom-left)"] } });
  console.log(`   check-in recorded with ${ci.length} SHA-256 verified captures`);
  const co = [];
  for (const [i, s] of SLOTS.entries()) co.push(await upload(id, s, png(320, 240, tones[i]!, s === "ac_tv_electronics")));
  const out = await call("POST", `/v1/escrows/${id}/check-out`, { recorded_by: IDS.holder, client_ts: new Date().toISOString(), evidence_ids: co });
  console.log(`   check-out recorded · state ${bold(out.escrow.state)} · claim window closes ${out.escrow.claim_deadline_at}`);
} else {
  console.log(`   Open the holder app (DevTools → iPhone 14, toggle Offline, capture, go Online):\n   ${green(graph0.links.holder)}`);
  console.log(dim("   Waiting for check-in and check-out to be recorded…"));
  await waitForState(id, ["CLAIM_WINDOW_OPEN"]);
  console.log(`   state ${bold("CLAIM_WINDOW_OPEN")} (48-hour countdown started)`);
}
await pause("File the ₦40,000 claim");

console.log(bold("\nStep 4 · Host files ₦40,000 claim → instant ₦60,000 partial release"));
const claim = await call("POST", `/v1/escrows/${id}/claims`, { filer_id: IDS.holder, reason_code: "appliance_damage", amount_kobo: 4_000_000, description: "55-inch Samsung OLED panel cracked" }, { idem: `DEMO-CLAIM-${run}` });
console.log(`   ${green(naira(claim.partial_release.amount_kobo))} released to the guest immediately`);
console.log(`   held balance ${naira(10_000_000)} → ${bold(naira(claim.escrow.held_balance_kobo))}   state ${bold(claim.escrow.state)}`);
console.log(dim("   (see the server log for the guest's SMS)"));

console.log(bold("\nStep 5 · Guest contests → Kautions mediator splits ₦30,000 / ₦10,000"));
if (AUTO) {
  const r = await call("POST", `/v1/claims/${claim.claim.id}/respond`, { action: "CONTEST", rebuttal_text: "TV was defective at check-in" });
  console.log(`   guest contested · state ${bold(r.escrow.state)}`);
  const adj = await call("POST", `/v1/disputes/${r.dispute.id}/adjudicate`, { mediator_id: IDS.mediator, decision: "SPLIT_CUSTOM", awarded_holder_kobo: 3_000_000, refunded_payer_kobo: 1_000_000, rationale: "Comparative evidence indicates TV was damaged during stay, but quote was excessive." }, { key: OPS });
  console.log(`   adjudicated · state ${bold(adj.escrow.state)}`);
} else {
  console.log(`   Guest response link: ${green(graph0.links.payer.replace(`/e/${id}`, `/e/${id}/respond`))}`);
  console.log(`   Operator console:    ${green(`${BASE}/ops/escrows/${id}`)}`);
  console.log(dim("   Waiting for the mediator's decision…"));
  await waitForState(id, ["ADJUDICATED_AND_SETTLED"]);
}
await new Promise((r) => setTimeout(r, 500));
const final = await call("GET", `/v1/escrows/${id}`);
const payoutTx = new Set(final.transactions.filter((t: any) => t.tx_type === "PAYOUT_HOLDER" || t.tx_type === "PAYOUT_PAYER").map((t: any) => t.id));
const legs = final.ledger.entries.filter((e: any) => payoutTx.has(e.transaction_id));
const debit = legs.filter((e: any) => e.direction === "DEBIT").reduce((s: number, e: any) => s + e.amount_kobo, 0);
ledger([{ account: "ESCROW_LIABILITY_DEPOSITS", direction: "DEBIT", amount_kobo: debit }, ...legs.filter((e: any) => e.direction === "CREDIT").map((e: any) => ({ account: e.account_code, direction: "CREDIT", amount_kobo: e.amount_kobo }))]);
console.log(`   state ${bold(final.escrow.state)} · held ${bold(naira(final.escrow.held_balance_kobo))} · ledger balanced: ${final.ledger.balanced} · audit chain valid: ${final.audit.chain.valid}`);
console.log(`\n   Ops view: ${BASE}/ops/escrows/${id}\n`);
rl.close();
