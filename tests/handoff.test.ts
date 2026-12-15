import fs from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { linkCode, LINK_CODE_ALPHABET, partyToken, smsClaimLink, verifySmsClaimToken } from "@/core/access";
import { normalizeConnectionString } from "@/core/db/client";
import { subjectsOfDeposit } from "@/core/db/schema";
import { allowedPhotoUrl, subjectAttributes } from "@/core/escrow/subject";
import { Messages } from "@/core/escrow/messages";
import { parseProfile } from "@/core/profiles/registry";
import { DEMO_PHOTO_URL } from "@/seed";
import { api, checkIn, checkOut, createEscrowRecord, createFundedEscrow, db, DEMO, holderToken, OPS_KEY, payerToken, resetDatabase, uploadEvidence } from "./helpers";

const profile = parseProfile(JSON.parse(fs.readFileSync("profiles/short_stay_ng/1.0.0.json", "utf8")));

beforeEach(async () => { await resetDatabase(); });

describe("SMS link-check codes", () => {
  it("is stable, party- and escrow-specific, and uses six unambiguous characters", () => {
    const a = linkCode("e1", "u1");
    expect(linkCode("e1", "u1")).toBe(a);
    expect(linkCode("e1", "u2")).not.toBe(a);
    expect(linkCode("e2", "u1")).not.toBe(a);
    expect(a).toMatch(/^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{3}·[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{3}$/);
    expect(a.replace("·", "")).toHaveLength(6);
    expect([...a.replace("·", "")].every((c) => LINK_CODE_ALPHABET.includes(c))).toBe(true);
    expect(LINK_CODE_ALPHABET).not.toMatch(/[01OIL]/);
  });

  it("returns both codes beside the unchanged tenant/ops URLs and never exposes them as another party's link", async () => {
    const e = await createEscrowRecord();
    for (const key of [undefined, OPS_KEY]) {
      const r = await api("GET", `/v1/escrows/${e.id}`, undefined, { key });
      expect(r.status).toBe(200);
      expect(r.body.links).toMatchObject({ payer_link_code: linkCode(e.id, DEMO.payerId), holder_link_code: linkCode(e.id, DEMO.holderId) });
      expect(r.body.links.payer_link).toEqual({ url: r.body.links.payer, link_code: linkCode(e.id, DEMO.payerId) });
      expect(r.body.links.holder_link).toEqual({ url: r.body.links.holder, link_code: linkCode(e.id, DEMO.holderId) });
      expect(r.body.payer.link_code).toBe(linkCode(e.id, DEMO.payerId));
      expect(r.body.holder.link_code).toBe(linkCode(e.id, DEMO.holderId));
      expect(r.body.links.payer).toContain(`/e/${e.id}?t=`);
      expect(r.body.links.holder).toContain(`/e/${e.id}?t=`);
    }
    const party = await api("GET", `/v1/party/escrows/${e.id}`, undefined, { key: null, party: payerToken(e.id) });
    expect(party.body.links).toBeUndefined();
    expect(party.body.payer.link_code).toBeUndefined();
    expect(party.body.holder.link_code).toBeUndefined();
    expect(party.body.holder.phone).toBeUndefined();
    expect(party.body.payer.phone).toBeUndefined();
  });

  it("redirects a linked claim SMS only for a valid payer capability and never caches it", async () => {
    const e = await createEscrowRecord();
    const { GET } = await import("@/app/s/[token]/route");
    const token = new URL(smsClaimLink(e.id)).pathname.slice(3);
    const req = new Request("https://preview.example/s/" + token);
    const valid = await GET(req as any, { params: Promise.resolve({ token }) });
    expect(valid.status).toBe(302);
    expect(valid.headers.get("location")).toBe(`/e/${e.id}/respond?t=${encodeURIComponent(payerToken(e.id))}`);
    expect(valid.headers.get("cache-control")).toBe("no-store");
    expect(valid.headers.get("referrer-policy")).toBe("no-referrer");
    const invalid = await GET(req as any, { params: Promise.resolve({ token: token.slice(0, -1) + "!" }) });
    expect(invalid.status).toBe(404);
  });

  it("includes the payer's code in the claim SMS and keeps short-link messages under 160 characters", async () => {
    const e = await createFundedEscrow();
    await checkIn(e.id);
    await checkOut(e.id);
    const claim = await api("POST", `/v1/escrows/${e.id}/claims`, { filer_id: DEMO.holderId, reason_code: "appliance_damage", amount_kobo: 4_000_000, description: "Cracked screen" });
    expect(claim.status).toBe(201);
    const { outboxEvents } = await import("@/core/db/schema");
    const messages = await db().select().from(outboxEvents).where(eq(outboxEvents.escrowId, e.id));
    const sms = messages.find((m) => m.eventType === "claim.filed" && m.kind === "NOTIFICATION")?.payloadJson as { text: string };
    expect(sms.text).toContain(linkCode(e.id, DEMO.payerId));
    const compact = sms.text.match(/https?:\/\/\S+/)?.[0];
    expect(compact).toBe(smsClaimLink(e.id));
    expect(verifySmsClaimToken(new URL(compact!).pathname.slice(3))).toBe(e.id);
    const short = Messages.claimFiled(profile, 6_000_000, 4_000_000, new Date("2026-12-17T14:42:00Z"), "https://k.test/r", linkCode(e.id, DEMO.payerId));
    expect(short.length).toBeLessThanOrEqual(160);
    const production = Messages.claimFiled(profile, 6_000_000, 4_000_000, new Date(Date.now() + 48 * 3_600_000), smsClaimLink(e.id, "https://kautions.vercel.app"), linkCode(e.id, DEMO.payerId));
    expect(production.length).toBeLessThanOrEqual(160);
    const preview = Messages.claimFiled(profile, 6_000_000, 4_000_000, new Date(Date.now() + 48 * 3_600_000), smsClaimLink(e.id, "https://kautions-preview-123.vercel.app"), linkCode(e.id, DEMO.payerId));
    expect(preview.length).toBeLessThanOrEqual(160);
  });
});

describe("subject photo allowlist", () => {
  it("refuses by default and only accepts exact HTTPS hosts without credentials or non-default ports", () => {
    expect(allowedPhotoUrl("https://images.example.com/a.jpg", "")).toBeUndefined();
    expect(allowedPhotoUrl("http://images.example.com/a.jpg", "images.example.com")).toBeUndefined();
    expect(allowedPhotoUrl("https://evil.example.com/a.jpg", "images.example.com")).toBeUndefined();
    expect(allowedPhotoUrl("https://sub.images.example.com/a.jpg", "images.example.com")).toBeUndefined();
    expect(allowedPhotoUrl("https://images.example.com.evil.test/a.jpg", "images.example.com")).toBeUndefined();
    expect(allowedPhotoUrl("https://user:pass@images.example.com/a.jpg", "images.example.com")).toBeUndefined();
    expect(allowedPhotoUrl("https://images.example.com:444/a.jpg", "images.example.com")).toBeUndefined();
    expect(allowedPhotoUrl("https://IMAGES.EXAMPLE.COM/a.jpg", " images.example.com, cdn.example.com ")).toBe("https://images.example.com/a.jpg");
    expect(allowedPhotoUrl("https://cdn.example.com/a.jpg", "images.example.com,cdn.example.com")).toBe("https://cdn.example.com/a.jpg");
  });

  it("ignores a disallowed stored photo, preserves public fields and hides arbitrary party attributes", async () => {
    vi.stubEnv("ALLOWED_PHOTO_HOSTS", "images.unsplash.com");
    try {
      const e = await createEscrowRecord();
      await db().update(subjectsOfDeposit).set({ attributesJson: { photo_url: "https://evil.test/photo.jpg", private_note: "private", bedrooms: 2 } }).where(eq(subjectsOfDeposit.id, DEMO.subjectId));
      const party = await api("GET", `/v1/party/escrows/${e.id}`, undefined, { key: null, party: payerToken(e.id) });
      expect(party.body.subject.attributes).toEqual({ bedrooms: 2 });
      const tenant = await api("GET", `/v1/escrows/${e.id}`);
      expect(tenant.body.subject.attributes).toEqual({ private_note: "private", bedrooms: 2 });
      await db().update(subjectsOfDeposit).set({ attributesJson: { photo_url: DEMO_PHOTO_URL } }).where(eq(subjectsOfDeposit.id, DEMO.subjectId));
      const photo = await api("GET", `/v1/party/escrows/${e.id}`, undefined, { key: null, party: payerToken(e.id) });
      expect(photo.body.subject.attributes.photo_url).toBe(DEMO_PHOTO_URL);
      expect(subjectAttributes({ photo_url: DEMO_PHOTO_URL }, true)).toEqual({ photo_url: DEMO_PHOTO_URL });
    } finally { vi.unstubAllEnvs(); }
  });

  it("lets a tenant set a photo through the subject API and ignores invalid hosts", async () => {
    vi.stubEnv("ALLOWED_PHOTO_HOSTS", "images.unsplash.com");
    try {
      const created = await api("POST", "/v1/subjects", { holder_id: DEMO.holderId, external_ref: "PHOTO-TEST", title: "Test", city: "Lagos", attributes_json: { photo_url: DEMO_PHOTO_URL } });
      expect(created.status).toBe(201);
      expect(created.body.subject.attributes_json.photo_url).toBe(DEMO_PHOTO_URL);
      const bad = await api("PATCH", `/v1/subjects/${created.body.subject.id}`, { attributes_json: { photo_url: "https://evil.test/a.jpg" } });
      expect(bad.status).toBe(200);
      expect(bad.body.subject.attributes_json.photo_url).toBeUndefined();
    } finally { vi.unstubAllEnvs(); }
  });
});

describe("payer check-in evidence boundary", () => {
  it("shows sealed check-in evidence only after inspection and hides drafts, checkout and another escrow", async () => {
    const e = await createFundedEscrow();
    const other = await createFundedEscrow();
    const draft = await uploadEvidence(e.id, "living_room", DEMO.holderId);
    const before = await api("GET", `/v1/party/escrows/${e.id}`, undefined, { key: null, party: payerToken(e.id) });
    expect(before.body.evidence).toEqual([]);
    expect(before.body.inspections).toEqual([]);
    await checkIn(e.id);
    await checkIn(other.id);
    const payer = await api("GET", `/v1/party/escrows/${e.id}`, undefined, { key: null, party: payerToken(e.id) });
    expect(payer.body.evidence).toHaveLength(5);
    expect(payer.body.evidence.every((x: any) => x.phase === "CHECK_IN" && x.url && x.sha256)).toBe(true);
    expect(payer.body.evidence.some((x: any) => x.id === draft)).toBe(false);
    expect(payer.body.inspections[0].payload.custom_fields).toEqual({ keycard_count: 2, pre_existing_defects: ["Minor scratch on TV bezel (bottom-left)"] });
    expect(payer.body.holder.phone).toBeUndefined();
    const foreign = await api("GET", `/v1/party/escrows/${other.id}`, undefined, { key: null, party: partyToken(e.id, DEMO.payerId) });
    expect(foreign.status).toBe(401);
    const holder = await api("GET", `/v1/party/escrows/${e.id}`, undefined, { key: null, party: holderToken(e.id) });
    expect(holder.body.evidence).toHaveLength(5);
    await checkOut(e.id);
    const afterCheckout = await api("GET", `/v1/party/escrows/${e.id}`, undefined, { key: null, party: payerToken(e.id) });
    expect(afterCheckout.body.evidence).toHaveLength(5);
    expect(afterCheckout.body.inspections).toHaveLength(1);
    const claim = await api("POST", `/v1/escrows/${e.id}/claims`, { filer_id: DEMO.holderId, reason_code: "appliance_damage", amount_kobo: 1_000_000, description: "Cracked screen" });
    expect(claim.status).toBe(201);
    const afterClaim = await api("GET", `/v1/party/escrows/${e.id}`, undefined, { key: null, party: payerToken(e.id) });
    expect(afterClaim.body.evidence).toHaveLength(10);
    expect(afterClaim.body.inspections).toHaveLength(2);
  });
});

describe("Postgres sslmode normalisation", () => {
  it.each(["prefer", "require", "verify-ca"])("normalises %s without changing unrelated parameters", (mode) => {
    const input = `postgres://u:p%40ss@db:5432/name?sslmode=${mode}&application_name=a%20b#part`;
    expect(normalizeConnectionString(input)).toBe("postgres://u:p%40ss@db:5432/name?sslmode=verify-full&application_name=a%20b#part");
  });
  it("preserves explicit compatibility, verify-full, disable and absent sslmode", () => {
    for (const mode of ["prefer", "require", "verify-ca"]) {
      expect(normalizeConnectionString(`postgres://db/name?sslmode=${mode}&uselibpqcompat=true`)).toContain(`sslmode=${mode}`);
      expect(normalizeConnectionString(`postgres://db/name?uselibpqcompat=&sslmode=${mode}`)).toContain(`sslmode=${mode}`);
    }
    expect(normalizeConnectionString("postgres://db/name?sslmode=verify-full")).toContain("sslmode=verify-full");
    expect(normalizeConnectionString("postgres://db/name?sslmode=disable")).toContain("sslmode=disable");
    expect(normalizeConnectionString("postgres://db/name?application_name=x")).toBe("postgres://db/name?application_name=x");
  });
});

describe("design parity", () => {
  it("keeps app, system and canvas styles/tokens identical and mirrors Select", () => {
    expect(fs.readFileSync("design/system/components/bundle.css", "utf8")).toBe(fs.readFileSync("src/app/kautions-components.css", "utf8"));
    expect(fs.readFileSync("design/system/tokens.css", "utf8")).toBe(fs.readFileSync("src/app/kautions-tokens.css", "utf8"));
    expect(JSON.parse(fs.readFileSync("design/system/tokens.json", "utf8"))).toEqual(JSON.parse(fs.readFileSync("design/canvas/ds/kautions/tokens.json", "utf8")));
    expect(fs.readFileSync("design/system/components/bundle.css", "utf8")).toBe(fs.readFileSync("design/canvas/ds/kautions/components/bundle.css", "utf8"));
    expect(fs.readFileSync("design/system/components/bundle.js", "utf8")).toBe(fs.readFileSync("design/canvas/ds/kautions/components/bundle.js", "utf8"));
    expect(fs.readFileSync("design/system/components/bundle.js", "utf8")).toContain("function Select(p)");
    expect(fs.readFileSync("src/components/kautions.tsx", "utf8")).toContain("export function Select(");
  });
});
