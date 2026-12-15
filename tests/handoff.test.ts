import fs from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { and, eq } from "drizzle-orm";
import { linkCode, LINK_CODE_ALPHABET, smsClaimLink } from "@/core/access";
import { verifySmsClaimToken } from "@/core/claims/sms-tokens";
import { normalizeConnectionString } from "@/core/db/client";
import { claims, disputes, escrows, smsClaimTokens, subjectsOfDeposit, tenants, transactions, verticalProfiles } from "@/core/db/schema";
import { hmacSha256Hex } from "@/core/util/crypto";
import { allowedPhotoUrl, subjectAttributes } from "@/core/escrow/subject";
import { Messages } from "@/core/escrow/messages";
import { parseProfile } from "@/core/profiles/registry";
import { DEMO_PHOTO_URL } from "@/seed";
import { api, checkIn, checkOut, createEscrowRecord, createFundedEscrow, db, DEMO, holderToken, OPS_KEY, payerToken, resetDatabase, setupPendingClaim, uploadEvidence } from "./helpers";

const profile = parseProfile(JSON.parse(fs.readFileSync("profiles/short_stay_ng/1.0.0.json", "utf8")));
const tokenFrom = (link: string) => new URL(link).pathname.slice(3);
const legacySmsToken = (id: string) => Buffer.from(id.replace(/-/g, ""), "hex").toString("base64url") + Buffer.from(hmacSha256Hex(process.env.APP_SECRET!, `smsclaim:${id}:payer`), "hex").subarray(0, 16).toString("base64url");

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
      expect(r.body.links.payer_link).toEqual({ url: r.body.links.payer, link_code: linkCode(e.id, DEMO.payerId), status: "active", expires_at: expect.any(String), revoked_at: null });
      expect(r.body.links.holder_link).toEqual({ url: r.body.links.holder, link_code: linkCode(e.id, DEMO.holderId), status: "active", expires_at: expect.any(String), revoked_at: null });
      expect(r.body.payer.link_code).toBe(linkCode(e.id, DEMO.payerId));
      expect(r.body.holder.link_code).toBe(linkCode(e.id, DEMO.holderId));
      expect(r.body.links.payer).toContain(`/e/${e.id}?t=`);
      expect(r.body.links.holder).toContain(`/e/${e.id}?t=`);
    }
    const party = await api("GET", `/v1/party/escrows/${e.id}`, undefined, { key: null, party: await payerToken(e.id) });
    expect(party.headers.get("cache-control")).toBe("private, no-store");
    expect(party.body.links).toBeUndefined();
    expect(party.body.payer.link_code).toBeUndefined();
    expect(party.body.holder.link_code).toBeUndefined();
    expect(party.body.holder.phone).toBeUndefined();
    expect(party.body.payer.phone).toBeUndefined();
  });

  it("redirects a linked claim SMS only for a valid payer capability and never issues a permanent token", async () => {
    const { escrow: e, claim, smsLink } = await setupPendingClaim();
    const { GET } = await import("@/app/s/[token]/route");
    const token = tokenFrom(smsLink);
    const req = new Request("https://preview.example/s/" + token);
    const valid = await GET(req as any, { params: Promise.resolve({ token }) });
    expect(valid.status).toBe(302);
    expect(valid.headers.get("location")).toBe(`/e/${e.id}/respond?t=${encodeURIComponent(token)}`);
    expect(valid.headers.get("location")).not.toContain(await payerToken(e.id));
    expect(valid.headers.get("cache-control")).toBe("no-store");
    expect(valid.headers.get("referrer-policy")).toBe("no-referrer");
    expect(await verifySmsClaimToken(token)).toEqual({ claimId: claim.id, escrowId: e.id, payerId: DEMO.payerId });
    const invalid = await GET(req as any, { params: Promise.resolve({ token: token.slice(0, -1) + "!" }) });
    expect(invalid.status).toBe(404);
    expect(invalid.headers.get("cache-control")).toBe("no-store");
    expect(await verifySmsClaimToken(legacySmsToken(e.id))).toBeNull();
    expect(await verifySmsClaimToken(token.slice(0, -1) + (token.endsWith("A") ? "B" : "A"))).toBeNull();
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
    expect(compact).toBe(claim.body.claim_sms_link);
    expect(compact).toBe(smsClaimLink(tokenFrom(compact!)));
    expect((await verifySmsClaimToken(tokenFrom(compact!)))?.escrowId).toBe(e.id);
    const short = Messages.claimFiled(profile, 6_000_000, 4_000_000, new Date("2026-12-17T14:42:00Z"), "https://k.test/r", linkCode(e.id, DEMO.payerId));
    expect(short.length).toBeLessThanOrEqual(160);
    const production = Messages.claimFiled(profile, 6_000_000, 4_000_000, new Date(Date.now() + 48 * 3_600_000), smsClaimLink(tokenFrom(compact!), "https://kautions.vercel.app"), linkCode(e.id, DEMO.payerId));
    expect(production.length).toBeLessThanOrEqual(160);
    const preview = Messages.claimFiled(profile, 6_000_000, 4_000_000, new Date(Date.now() + 48 * 3_600_000), smsClaimLink(tokenFrom(compact!), "https://kautions-preview-123.vercel.app"), linkCode(e.id, DEMO.payerId));
    expect(preview.length).toBeLessThanOrEqual(160);
  });

  it("expires at the response deadline, rejects another claim/escrow, and never authorizes general party routes", async () => {
    const a = await setupPendingClaim();
    const b = await setupPendingClaim();
    const token = tokenFrom(a.smsLink);
    expect(await verifySmsClaimToken(token, { escrowId: b.escrow.id })).toBeNull();
    expect(await verifySmsClaimToken(token, { claimId: b.claim.id })).toBeNull();
    expect(await verifySmsClaimToken(token, {}, db(), new Date(Date.now() + 49 * 3_600_000))).toBeNull();
    expect((await api("GET", `/v1/party/escrows/${a.escrow.id}`, undefined, { key: null, party: token })).status).toBe(401);
    expect((await api("POST", `/v1/party/escrows/${b.escrow.id}/claims/${b.claim.id}/respond`, { action: "ACCEPT" }, { key: null, party: token })).status).toBe(401);
    expect((await api("POST", `/v1/party/escrows/${a.escrow.id}/claims/${b.claim.id}/respond`, { action: "ACCEPT" }, { key: null, party: token })).status).toBe(401);
    const { loadPartyView } = await import("@/app/e/[id]/party");
    await expect(loadPartyView(a.escrow.id, token)).rejects.toMatchObject({ digest: "NEXT_HTTP_ERROR_FALLBACK;404" });
    const view = await loadPartyView(a.escrow.id, token, true);
    expect(view.claimId).toBe(a.claim.id);
    expect(view.role).toBe("payer");
    await db().update(claims).set({ responseDeadlineAt: new Date(Date.now() - 1000) }).where(eq(claims.id, a.claim.id));
    expect(await verifySmsClaimToken(token)).toBeNull();
    const { GET } = await import("@/app/s/[token]/route");
    expect((await GET(new Request(a.smsLink) as any, { params: Promise.resolve({ token }) })).status).toBe(404);
  });

  it("revokes explicitly, idempotently and automatically after a response; the original invitation still works", async () => {
    const a = await setupPendingClaim();
    const token = tokenFrom(a.smsLink);
    const [row] = await db().select().from(smsClaimTokens).where(eq(smsClaimTokens.claimId, a.claim.id));
    expect(row!.tokenHash).toMatch(/^[0-9a-f]{64}$/);
    expect(row!.tokenHash).not.toBe(token);
    expect(row!.expiresAt).toBeInstanceOf(Date);
    const revoke = await api("POST", `/v1/claims/${a.claim.id}/revoke-sms-link`);
    expect(revoke.status).toBe(200);
    expect(revoke.body).toEqual({ claim_id: a.claim.id, revoked: true });
    expect((await api("POST", `/v1/ops/claims/${a.claim.id}/revoke-sms-link`, undefined, { key: OPS_KEY })).status).toBe(200);
    expect(await verifySmsClaimToken(token)).toBeNull();
    expect((await api("POST", `/v1/party/escrows/${a.escrow.id}/claims/${a.claim.id}/respond`, { action: "ACCEPT" }, { key: null, party: token })).status).toBe(401);
    expect((await api("GET", `/v1/party/escrows/${a.escrow.id}`, undefined, { key: null, party: await payerToken(a.escrow.id) })).status).toBe(200);
    const b = await setupPendingClaim();
    const bToken = tokenFrom(b.smsLink);
    expect((await api("POST", `/v1/party/escrows/${b.escrow.id}/claims/${b.claim.id}/respond`, { action: "CONTEST", rebuttal_text: "Already damaged" }, { key: null, party: bToken })).status).toBe(200);
    expect(await verifySmsClaimToken(bToken)).toBeNull();
    expect((await db().select().from(smsClaimTokens).where(eq(smsClaimTokens.claimId, b.claim.id)))[0]!.revokedAt).toBeInstanceOf(Date);
  });

  it("revokes on silence escalation without disabling the original invitation", async () => {
    const a = await setupPendingClaim();
    const token = tokenFrom(a.smsLink);
    await db().update(claims).set({ responseDeadlineAt: new Date(Date.now() - 1000) }).where(eq(claims.id, a.claim.id));
    const { sweepSilentClaims } = await import("@/core/timers/sweeps");
    expect(await sweepSilentClaims()).toBeGreaterThanOrEqual(1);
    expect(await verifySmsClaimToken(token)).toBeNull();
    expect((await db().select().from(smsClaimTokens).where(eq(smsClaimTokens.claimId, a.claim.id)))[0]!.revokedAt).toBeInstanceOf(Date);
    expect((await db().select().from(claims).where(eq(claims.id, a.claim.id)))[0]!.state).toBe("ESCALATED_SILENCE");
    expect((await api("GET", `/v1/party/escrows/${a.escrow.id}`, undefined, { key: null, party: await payerToken(a.escrow.id) })).status).toBe(200);
  });

  it("allows only counter evidence for the linked payer and does not return the payer token to a holder", async () => {
    const e = await createFundedEscrow();
    await checkIn(e.id);
    await checkOut(e.id);
    const filed = await api("POST", `/v1/party/escrows/${e.id}/claims`, { reason_code: "appliance_damage", amount_kobo: 4_000_000, description: "Cracked screen" }, { key: null, party: await holderToken(e.id) });
    expect(filed.status).toBe(201);
    expect(filed.body.claim_sms_link).toBeUndefined();
    const { outboxEvents } = await import("@/core/db/schema");
    const sms = (await db().select().from(outboxEvents).where(and(eq(outboxEvents.escrowId, e.id), eq(outboxEvents.eventType, "claim.filed"), eq(outboxEvents.kind, "NOTIFICATION"))))[0]!.payloadJson as { text: string };
    const token = tokenFrom(sms.text.match(/https?:\/\/\S+/)![0]);
    const form = new FormData();
    form.set("file", new Blob([new Uint8Array([1, 2, 3])], { type: "image/png" }), "counter.png");
    form.set("slot_key", "counter_evidence");
    form.set("sha256", (await import("./helpers")).sha256(new Uint8Array([1, 2, 3])));
    expect((await api("POST", `/v1/party/escrows/${e.id}/claims/${filed.body.claim.id}/evidence`, undefined, { key: null, party: token, form })).status).toBe(201);
    form.set("slot_key", "living_room");
    expect((await api("POST", `/v1/party/escrows/${e.id}/claims/${filed.body.claim.id}/evidence`, undefined, { key: null, party: token, form })).status).toBe(422);
    expect((await api("POST", `/v1/party/escrows/${e.id}/evidence`, undefined, { key: null, party: token, form })).status).toBe(401);
    form.set("slot_key", "counter_evidence");
    expect((await api("POST", `/v1/party/escrows/${e.id}/claims/${filed.body.claim.id}/evidence`, undefined, { key: null, party: await holderToken(e.id), form })).status).toBe(403);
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
      const party = await api("GET", `/v1/party/escrows/${e.id}`, undefined, { key: null, party: await payerToken(e.id) });
      expect(party.body.subject.attributes).toEqual({ bedrooms: 2 });
      const tenant = await api("GET", `/v1/escrows/${e.id}`);
      expect(tenant.body.subject.attributes).toEqual({ private_note: "private", bedrooms: 2 });
      await db().update(subjectsOfDeposit).set({ attributesJson: { photo_url: DEMO_PHOTO_URL } }).where(eq(subjectsOfDeposit.id, DEMO.subjectId));
      const photo = await api("GET", `/v1/party/escrows/${e.id}`, undefined, { key: null, party: await payerToken(e.id) });
      expect(photo.body.subject.attributes.photo_url).toBe(DEMO_PHOTO_URL);
      expect(subjectAttributes({ photo_url: DEMO_PHOTO_URL }, true)).toEqual({ photo_url: DEMO_PHOTO_URL });
    } finally { vi.unstubAllEnvs(); }
  });

  it("validates explicit and default profile references and keeps them immutable", async () => {
    const base = { holder_id: DEMO.holderId, external_ref: "PROFILE-TEST", title: "Test", city: "Lagos" };
    const valid = await api("POST", "/v1/subjects", { ...base, profile_id: "short_stay_ng" });
    expect(valid.status).toBe(201);
    expect(valid.body.subject.profile_id).toBe("short_stay_ng");
    expect((await api("POST", "/v1/subjects", base)).status).toBe(201);
    const missing = await api("POST", "/v1/subjects", { ...base, profile_id: "missing_profile" });
    expect(missing.status).toBe(422);
    expect(missing.body.error.details).toEqual({ profile_id: "missing_profile" });
    await db().insert(verticalProfiles).values({ profileId: "inactive_profile", version: "1.0.0", configJson: { ...profile, profile_id: "inactive_profile" }, isActive: false });
    expect((await api("POST", "/v1/subjects", { ...base, profile_id: "inactive_profile" })).status).toBe(422);
    expect((await api("POST", "/v1/subjects", { ...base, profile_version: "1.0.0" })).status).toBe(422);
    const patch = await api("PATCH", `/v1/subjects/${valid.body.subject.id}`, { profile_id: "missing_profile" });
    expect(patch.status).toBe(422);
    expect((await db().select().from(subjectsOfDeposit).where(eq(subjectsOfDeposit.id, valid.body.subject.id)))[0]!.profileId).toBe("short_stay_ng");
    await db().update(tenants).set({ defaultProfileId: "missing_default" }).where(eq(tenants.id, DEMO.tenantId));
    expect((await api("POST", "/v1/subjects", base)).status).toBe(422);
    expect((await api("POST", "/v1/subjects", { ...base, profile_id: "short_stay_ng" })).status).toBe(201);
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
    const before = await api("GET", `/v1/party/escrows/${e.id}`, undefined, { key: null, party: await payerToken(e.id) });
    expect(before.body.evidence).toEqual([]);
    expect(before.body.inspections).toEqual([]);
    await checkIn(e.id);
    await checkIn(other.id);
    const payer = await api("GET", `/v1/party/escrows/${e.id}`, undefined, { key: null, party: await payerToken(e.id) });
    expect(payer.body.evidence).toHaveLength(5);
    expect(payer.body.evidence.every((x: any) => x.phase === "CHECK_IN" && x.url && x.sha256)).toBe(true);
    expect(payer.body.evidence.some((x: any) => x.id === draft)).toBe(false);
    expect(payer.body.inspections[0].payload.custom_fields).toEqual({ keycard_count: 2, pre_existing_defects: ["Minor scratch on TV bezel (bottom-left)"] });
    expect(payer.body.holder.phone).toBeUndefined();
    const foreign = await api("GET", `/v1/party/escrows/${other.id}`, undefined, { key: null, party: await payerToken(e.id) });
    expect(foreign.status).toBe(401);
    const holder = await api("GET", `/v1/party/escrows/${e.id}`, undefined, { key: null, party: await holderToken(e.id) });
    expect(holder.body.evidence).toHaveLength(5);
    await checkOut(e.id);
    const afterCheckout = await api("GET", `/v1/party/escrows/${e.id}`, undefined, { key: null, party: await payerToken(e.id) });
    expect(afterCheckout.body.evidence).toHaveLength(5);
    expect(afterCheckout.body.inspections).toHaveLength(1);
    const claim = await api("POST", `/v1/escrows/${e.id}/claims`, { filer_id: DEMO.holderId, reason_code: "appliance_damage", amount_kobo: 1_000_000, description: "Cracked screen" });
    expect(claim.status).toBe(201);
    const afterClaim = await api("GET", `/v1/party/escrows/${e.id}`, undefined, { key: null, party: await payerToken(e.id) });
    expect(afterClaim.body.evidence).toHaveLength(10);
    expect(afterClaim.body.inspections).toHaveLength(2);
  });
});

describe("party-visible dispute and ledger fields", () => {
  it("shows the decision and financial facts to both parties while hiding internal mediator and provider fields", async () => {
    const { escrow, claim } = await setupPendingClaim({ amountKobo: 8_000_000 });
    const other = await createFundedEscrow();
    const contest = await api("POST", `/v1/party/escrows/${escrow.id}/claims/${claim.id}/respond`, { action: "CONTEST", rebuttal_text: "Already damaged" }, { key: null, party: await payerToken(escrow.id) });
    expect(contest.status).toBe(200);
    const disputeId = contest.body.dispute.id as string;
    const pending = await api("GET", `/v1/party/escrows/${escrow.id}`, undefined, { key: null, party: await payerToken(escrow.id) });
    expect(pending.body.disputes).toHaveLength(1);
    expect(pending.body.disputes[0]).toMatchObject({ id: disputeId, claim_id: claim.id, opened_reason: "CONTESTED", mediator_id: null, requires_senior: null, decision: null, awarded_holder_kobo: null, refunded_payer_kobo: null, rationale: null, resolved_at: null });
    expect(pending.body.disputes[0].created_at).toBeTruthy();
    const tenantPending = await api("GET", `/v1/escrows/${escrow.id}`);
    expect(tenantPending.body.disputes[0]).toMatchObject({ mediator_id: null, requires_senior: true });
    const rationale = "The photos show a crack at checkout, but the quote was excessive.";
    const adjudicated = await api("POST", `/v1/disputes/${disputeId}/adjudicate`, { mediator_id: DEMO.seniorOperatorId, decision: "SPLIT_CUSTOM", awarded_holder_kobo: 5_000_000, refunded_payer_kobo: 3_000_000, rationale }, { key: OPS_KEY });
    expect(adjudicated.status).toBe(200);
    await db().update(transactions).set({ psspTxRef: "payer-provider-ref", failureReason: "payer failure" }).where(and(eq(transactions.escrowId, escrow.id), eq(transactions.txType, "PAYOUT_PAYER")));
    await db().update(transactions).set({ psspTxRef: "holder-provider-ref", failureReason: "holder failure" }).where(and(eq(transactions.escrowId, escrow.id), eq(transactions.txType, "PAYOUT_HOLDER")));
    await db().update(transactions).set({ psspTxRef: "collection-provider-ref", failureReason: "internal collection failure" }).where(and(eq(transactions.escrowId, escrow.id), eq(transactions.txType, "COLLECTION")));
    await db().update(escrows).set({ psspRef: "collection-provider-ref", retentionHold: true, retentionHoldReason: "internal legal reason" }).where(eq(escrows.id, escrow.id));
    const payer = await api("GET", `/v1/party/escrows/${escrow.id}`, undefined, { key: null, party: await payerToken(escrow.id) });
    const holder = await api("GET", `/v1/party/escrows/${escrow.id}`, undefined, { key: null, party: await holderToken(escrow.id) });
    for (const graph of [payer, holder]) {
      expect(graph.status).toBe(200);
      expect(graph.body.disputes[0]).toMatchObject({ id: disputeId, claim_id: claim.id, opened_reason: "CONTESTED", mediator_id: null, requires_senior: null, decision: "SPLIT_CUSTOM", awarded_holder_kobo: 5_000_000, refunded_payer_kobo: 3_000_000, rationale });
      expect(graph.body.disputes[0].resolved_at).toBeTruthy();
      expect(graph.body.ledger.balanced).toBe(true);
      expect(graph.body.ledger.totals).toEqual({ debit: 20_500_000, credit: 20_500_000 });
      expect(graph.body.ledger.accounts).toEqual({ CASH_PSSP_CLEARING: 10_500_000, ESCROW_LIABILITY_DEPOSITS: 0, REVENUE_CUSTODY_FEES: -500_000, SETTLEMENT_CLEARING_PAYER: -5_000_000, SETTLEMENT_CLEARING_HOLDER: -5_000_000 });
      expect(graph.body.ledger.entries.length).toBeGreaterThan(0);
      expect(graph.body.ledger.entries.every((e: any) => e.id && e.transaction_id && e.account_code && e.direction && e.amount_kobo && e.created_at)).toBe(true);
      expect(graph.body.transactions.every((t: any) => t.escrow_id === escrow.id && t.idempotency_key === undefined)).toBe(true);
      expect(graph.body.transactions.some((t: any) => t.escrow_id === other.id)).toBe(false);
      expect(graph.body.audit.entries.every((a: any) => Object.keys(a.payload_json).length === 0)).toBe(true);
      expect(graph.body.audit.entries.find((a: any) => a.action === "DISPUTE_ADJUDICATED").actor_id).toBeNull();
      expect(graph.body.retention.hold_reason).toBeNull();
    }
    expect(payer.body.escrow.pssp_ref).toBe("collection-provider-ref");
    expect(holder.body.escrow.pssp_ref).toBeNull();
    const payerTx = (tx: string) => payer.body.transactions.find((t: any) => t.tx_type === tx);
    const holderTx = (tx: string) => holder.body.transactions.find((t: any) => t.tx_type === tx);
    expect(payerTx("COLLECTION")).toMatchObject({ pssp_tx_ref: "collection-provider-ref", failure_reason: null });
    expect(holderTx("COLLECTION")).toMatchObject({ pssp_tx_ref: null, failure_reason: null });
    expect(payerTx("PAYOUT_PAYER")).toMatchObject({ pssp_tx_ref: "payer-provider-ref", failure_reason: "payer failure" });
    expect(payerTx("PAYOUT_HOLDER")).toMatchObject({ pssp_tx_ref: null, failure_reason: null });
    expect(holderTx("PAYOUT_HOLDER")).toMatchObject({ pssp_tx_ref: "holder-provider-ref", failure_reason: "holder failure" });
    expect(holderTx("PAYOUT_PAYER")).toMatchObject({ pssp_tx_ref: null, failure_reason: null });
    for (const key of [undefined, OPS_KEY]) {
      const trusted = await api("GET", `/v1/escrows/${escrow.id}`, undefined, { key });
      expect(trusted.body.disputes[0]).toMatchObject({ mediator_id: DEMO.seniorOperatorId, requires_senior: true, rationale });
      expect(trusted.body.transactions.every((t: any) => !!t.idempotency_key)).toBe(true);
      expect(trusted.body.transactions.find((t: any) => t.tx_type === "PAYOUT_HOLDER")).toMatchObject({ pssp_tx_ref: "holder-provider-ref", failure_reason: "holder failure" });
      expect(trusted.body.retention.hold_reason).toBe("internal legal reason");
      expect(trusted.body.audit.entries.find((a: any) => a.action === "DISPUTE_ADJUDICATED").actor_id).toBe(DEMO.seniorOperatorId);
    }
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
