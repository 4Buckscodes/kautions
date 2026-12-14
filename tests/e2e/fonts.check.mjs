// Playwright check (not part of `npm test`; needs a running dev/prod server). Usage:
//   BASE=http://localhost:3500 node tests/e2e/fonts.check.mjs
// Asserts: zero requests to Google Fonts hosts, Geist / Geist Mono loaded, naira sign drawn by a deliberate fallback.
import { createRequire } from "node:module";
import { execSync } from "node:child_process";
const { chromium } = createRequire(import.meta.url)(execSync("npm root -g").toString().trim() + "/playwright");
const BASE = process.env.BASE ?? "http://localhost:3500";
const auth = { Authorization: "Bearer kt_test_demo_tenant_key" };
const res = await fetch(`${BASE}/v1/escrows`, { method: "POST", headers: { ...auth, "Idempotency-Key": `fonts-${Date.now()}`, "Content-Type": "application/json" },
  body: JSON.stringify({ payer_id: "9a3d4f40-3b8a-4c22-b91b-640a4cf02511", holder_id: "7b2e3c10-2a7f-4e11-a80a-530b3ce01400", subject_id: "1e5c2b00-1d6e-4c00-9a2f-410a2bd00399", amount_kobo: 10000000 }) });
const created = await res.json(); const id = created.id ?? created.escrow?.id;
const g = await (await fetch(`${BASE}/v1/escrows/${id}`, { headers: auth })).json();
const lk = new URL(g.links.payer, BASE); const payer = BASE + lk.pathname + lk.search; // link may carry another origin
const b = await chromium.launch(); let failed = 0;
const ok = (c, m) => { console.log(c ? "PASS" : "FAIL", m); if (!c) failed++; };
for (const [name, url] of [["/", BASE + "/"], ["/e/<id>", payer], ["/ops", BASE + "/ops"]]) {
  const p = await (await b.newContext()).newPage(); const reqs = []; const fontFiles = [];
  p.on("request", (r) => reqs.push(r.url())); p.on("response", (r) => { if (/\.woff2/.test(r.url())) fontFiles.push(r.url().split("/").pop() + ":" + r.status()); });
  await p.goto(url, { waitUntil: "networkidle" }); await p.evaluate(() => document.fonts.ready);
  const bad = reqs.filter((u) => /fonts\.(googleapis|gstatic)\.com/.test(u));
  ok(bad.length === 0, `${name}: zero Google Fonts requests (${reqs.length} total requests)`);
  const r = await p.evaluate(async () => {
    await document.fonts.load('600 16px "Geist"', "Ag"); await document.fonts.load('500 12px "Geist Mono"', "0a");
    const w = (font, t) => { const c = document.createElement("canvas").getContext("2d"); c.font = font; return c.measureText(t).width; };
    return { sans: document.fonts.check('16px "Geist"'), mono: document.fonts.check('16px "Geist Mono"'),
      // Geist has no U+20A6: the stack must render it from the system fallback (same width as fallback alone, > 0), not tofu.
      naira: w('16px Geist, system-ui, sans-serif', "₦"), fallback: w("16px system-ui, sans-serif", "₦"), tofu: w('16px Geist, system-ui, sans-serif', "￿") };
  });
  ok(r.sans && r.mono, `${name}: document.fonts.check Geist=${r.sans} Geist Mono=${r.mono}`);
  ok(r.naira > 0 && Math.abs(r.naira - r.fallback) < 0.01, `${name}: naira sign drawn by system fallback (${r.naira.toFixed(2)}px == ${r.fallback.toFixed(2)}px)`);
  console.log("   woff2 fetched:", fontFiles.join(", "));
  await p.close();
}
await b.close(); process.exit(failed ? 1 : 0);
