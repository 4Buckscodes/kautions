import { beforeEach, describe, expect, it, vi } from "vitest";
import { and, eq } from "drizzle-orm";
import { legacyPartyToken, linkCode, partyToken, verifyPartyToken } from "@/core/access";
import { getPool, withTx } from "@/core/db/client";
import { migrate } from "@/core/db/migrate";
import { auditLogs, idempotencyKeys, partyInvitations, transactions } from "@/core/db/schema";
import { getPartyInvitationToken, verifyPartyInvitation } from "@/core/escrow/invitations";
import { lockEscrow } from "@/core/escrow/state-machine";
import { hashApiKey } from "@/core/http/auth";
import { sha256Hex } from "@/core/util/crypto";
import { api, createEscrowRecord, db, DEMO, OPS_KEY, resetDatabase } from "./helpers";

const tokenFrom = (url: string) => new URL(url).searchParams.get("t")!;
const get = (id: string, token?: string) => api("GET", `/v1/party/escrows/${id}`, undefined, { key: null, party: token });
const graph = async (id: string) => (await api("GET", `/v1/escrows/${id}`)).body.links;
const row = async (id: string, userId: string) => (await db().select().from(partyInvitations).where(and(eq(partyInvitations.escrowId, id), eq(partyInvitations.userId, userId))))[0]!;

beforeEach(async () => { await resetDatabase(); });

describe("party invitations", () => {
  it("issues independent random, digest-only invitations and returns the same active URLs to trusted callers", async () => {
    const e = await createEscrowRecord();
    const first = await graph(e.id);
    const second = await graph(e.id);
    expect(first).toEqual(second);
    expect(first.payer).toBe(first.payer_link.url);
    expect(first.holder).toBe(first.holder_link.url);
    expect(first.payer_link_code).toBe(linkCode(e.id, DEMO.payerId));
    expect(first.holder_link_code).toBe(linkCode(e.id, DEMO.holderId));
    expect(first.payer_link).toMatchObject({ status: "active", expires_at: expect.any(String), revoked_at: null });
    expect(first.holder_link).toMatchObject({ status: "active", expires_at: expect.any(String), revoked_at: null });
    const payer = tokenFrom(first.payer), holder = tokenFrom(first.holder);
    expect(payer).not.toBe(holder);
    expect(payer).not.toBe(legacyPartyToken(e.id, DEMO.payerId));
    expect(payer).not.toBe(partyToken(e.id, DEMO.payerId));
    expect(await verifyPartyInvitation(e.id, payer)).toBe(DEMO.payerId);
    expect(await verifyPartyInvitation(e.id, holder)).toBe(DEMO.holderId);
    expect(await getPartyInvitationToken(e.id, DEMO.payerId)).toBe(payer);
    const [pr, hr] = await Promise.all([row(e.id, DEMO.payerId), row(e.id, DEMO.holderId)]);
    expect(pr.nonce).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(pr.nonce).not.toBe(hr.nonce);
    expect(pr.tokenHash).toBe(sha256Hex(payer));
    expect(hr.tokenHash).toBe(sha256Hex(holder));
    expect(JSON.stringify([pr, hr])).not.toContain(payer);
    expect(JSON.stringify([pr, hr])).not.toContain(holder);
    const storedResponses = await db().select().from(idempotencyKeys).where(eq(idempotencyKeys.path, "/v1/escrows"));
    expect(JSON.stringify(storedResponses)).not.toContain(payer);
    expect(JSON.stringify(storedResponses)).not.toContain(holder);
    expect(pr.legacyExpiresAt).toBeNull();
    expect(pr.expiresAt.getTime() - Date.now()).toBeGreaterThan(29 * 86_400_000);
    expect(pr.expiresAt.getTime() - Date.now()).toBeLessThanOrEqual(30 * 86_400_000);
    const party = await get(e.id, payer);
    expect(party.status).toBe(200);
    expect(party.body.links).toBeUndefined();
    expect(party.body.holder.phone).toBeUndefined();
    const ops = await api("GET", `/v1/escrows/${e.id}/party-links`, undefined, { key: OPS_KEY });
    expect(ops.status).toBe(200);
    expect(ops.body.links).toEqual(first);
  });

  it("rejects missing, forged, cross-escrow and legacy tokens for new escrows", async () => {
    const a = await createEscrowRecord(), b = await createEscrowRecord();
    const links = await graph(a.id);
    const payer = tokenFrom(links.payer), holder = tokenFrom(links.holder);
    expect((await get(a.id)).status).toBe(401);
    expect((await get(b.id, payer)).status).toBe(401);
    expect((await get(a.id, payer.replace(DEMO.payerId, DEMO.holderId))).status).toBe(401);
    expect((await get(a.id, payer.replace(payer.split(".")[1]!, (await row(a.id, DEMO.holderId)).nonce))).status).toBe(401);
    expect((await get(a.id, payer.slice(0, -1) + (payer.endsWith("A") ? "B" : "A"))).status).toBe(401);
    expect((await get(a.id, legacyPartyToken(a.id, DEMO.payerId))).status).toBe(401);
    expect((await get(a.id, holder)).status).toBe(200);
    expect(await verifyPartyInvitation(a.id, partyToken(a.id, DEMO.payerId))).toBeNull();
    expect(await verifyPartyInvitation(a.id, legacyPartyToken(a.id, DEMO.payerId))).toBeNull();
  });

  it("expires at the exact boundary and never renews from a trusted read", async () => {
    vi.stubEnv("PARTY_INVITATION_TTL_DAYS", "2");
    try {
      const e = await createEscrowRecord();
      const links = await graph(e.id), token = tokenFrom(links.payer);
      const stored = await row(e.id, DEMO.payerId);
      expect(stored.expiresAt.getTime() - Date.now()).toBeGreaterThan(86_400_000);
      expect(stored.expiresAt.getTime() - Date.now()).toBeLessThanOrEqual(2 * 86_400_000);
      expect(await verifyPartyInvitation(e.id, token, db(), new Date(stored.expiresAt.getTime() - 1000))).toBe(DEMO.payerId);
      expect(await verifyPartyInvitation(e.id, token, db(), stored.expiresAt)).toBeNull();
      await db().update(partyInvitations).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(partyInvitations.escrowId, e.id));
      expect((await get(e.id, token)).status).toBe(401);
      const expired = await graph(e.id);
      expect(expired.payer).toBeNull();
      expect(expired.payer_link.status).toBe("expired");
      expect(expired.holder).toBeNull();
      expect(await getPartyInvitationToken(e.id, DEMO.payerId)).toBeNull();
      const rotated = await api("POST", `/v1/escrows/${e.id}/party-links/payer/rotate`, { ttl_days: 3 });
      expect(rotated.status).toBe(200);
      expect(rotated.body.links.payer_link.status).toBe("active");
      expect((await get(e.id, tokenFrom(rotated.body.links.payer))).status).toBe(200);
      expect((await get(e.id, token)).status).toBe(401);
    } finally { vi.unstubAllEnvs(); }
  });

  it("revokes one party immediately and idempotently, rotates without reviving old links, and audits without tokens", async () => {
    const e = await createEscrowRecord();
    const links = await graph(e.id), payer = tokenFrom(links.payer), holder = tokenFrom(links.holder);
    const revoke = await api("POST", `/v1/escrows/${e.id}/party-links/payer/revoke`, undefined, { idem: "revoke-payer" });
    expect(revoke.status).toBe(200);
    expect(revoke.body).toMatchObject({ escrow_id: e.id, party: "payer", revoked: true });
    expect(revoke.body.links.payer).toBeNull();
    expect(revoke.body.links.payer_link.status).toBe("revoked");
    expect(revoke.body.links.holder).toBe(links.holder);
    expect((await get(e.id, payer)).status).toBe(401);
    expect((await get(e.id, holder)).status).toBe(200);
    const { loadPartyView } = await import("@/app/e/[id]/party");
    await expect(loadPartyView(e.id, payer)).rejects.toMatchObject({ digest: "NEXT_HTTP_ERROR_FALLBACK;404" });
    expect(await getPartyInvitationToken(e.id, DEMO.payerId)).toBeNull();
    const again = await api("POST", `/v1/escrows/${e.id}/party-links/payer/revoke`, undefined, { idem: "revoke-payer" });
    expect(again.headers.get("idempotent-replayed")).toBe("true");
    expect((await api("POST", `/v1/escrows/${e.id}/revoke-party-link`, { party: "payer" })).status).toBe(200);
    const audits = await db().select().from(auditLogs).where(and(eq(auditLogs.escrowId, e.id), eq(auditLogs.action, "PARTY_INVITATION_REVOKED")));
    expect(audits).toHaveLength(1);
    expect(audits[0]!.payloadJson).toEqual({ parties: ["payer"] });
    expect(JSON.stringify(audits)).not.toContain(payer);
    const rotated = await api("POST", `/v1/escrows/${e.id}/party-links/payer/rotate`, undefined, { key: OPS_KEY, idem: "rotate-payer" });
    expect(rotated.status).toBe(200);
    const fresh = tokenFrom(rotated.body.links.payer);
    const replay = await api("POST", `/v1/escrows/${e.id}/party-links/payer/rotate`, undefined, { key: OPS_KEY, idem: "rotate-payer" });
    expect(replay.headers.get("idempotent-replayed")).toBe("true");
    expect(tokenFrom(replay.body.links.payer)).toBe(fresh);
    const stored = (await db().select().from(idempotencyKeys).where(and(eq(idempotencyKeys.scope, "ops"), eq(idempotencyKeys.key, "rotate-payer"))))[0]!;
    expect(JSON.stringify(stored.responseBody)).not.toContain(fresh);
    expect(fresh).not.toBe(payer);
    expect(rotated.body.links.payer_link_code).toBe(links.payer_link_code);
    expect((await get(e.id, fresh)).status).toBe(200);
    expect((await get(e.id, payer)).status).toBe(401);
    expect((await get(e.id, holder)).status).toBe(200);
    expect(rotated.body.links.holder).toBe(links.holder);
    expect((await row(e.id, DEMO.payerId)).revokedAt).toBeNull();
  });

  it("limits management to the owning tenant or ops and supports bulk revocation/rotation", async () => {
    const e = await createEscrowRecord();
    const links = await graph(e.id), payer = tokenFrom(links.payer), holder = tokenFrom(links.holder);
    await getPool().query(`INSERT INTO tenants(name, api_key_hash, default_profile_id) VALUES ('Other', $1, 'short_stay_ng')`, [hashApiKey("kt_other")]);
    expect((await api("POST", `/v1/escrows/${e.id}/party-links/payer/revoke`, undefined, { key: "kt_other" })).status).toBe(404);
    expect((await api("POST", `/v1/escrows/${e.id}/party-links/payer/revoke`, undefined, { key: null, party: payer })).status).toBe(401);
    expect((await api("POST", `/v1/escrows/${e.id}/party-links/invalid/revoke`)).status).toBe(422);
    expect((await api("POST", `/v1/escrows/${e.id}/party-links/payer/rotate`, { ttl_days: 0 })).status).toBe(422);
    expect((await api("POST", `/v1/escrows/${e.id}/party-links/payer/rotate`, { ttl_days: 366 })).status).toBe(422);
    expect((await api("POST", `/v1/escrows/${e.id}/party-links/revoke`, { party: "both" })).status).toBe(200);
    expect((await get(e.id, payer)).status).toBe(401);
    expect((await get(e.id, holder)).status).toBe(401);
    const rotated = await api("POST", `/v1/escrows/${e.id}/party-links/rotate`, undefined, { key: OPS_KEY });
    expect(rotated.status).toBe(200);
    expect(rotated.body.party).toBe("both");
    expect(rotated.body.links.payer).not.toBe(links.payer);
    expect(rotated.body.links.holder).not.toBe(links.holder);
    expect((await get(e.id, tokenFrom(rotated.body.links.payer))).status).toBe(200);
    expect((await get(e.id, tokenFrom(rotated.body.links.holder))).status).toBe(200);
  });

  it("rechecks revocation under the escrow lock and does not reserve checkout when the default invitation is unavailable", async () => {
    const e = await createEscrowRecord();
    const token = tokenFrom((await graph(e.id)).payer);
    await api("POST", `/v1/escrows/${e.id}/party-links/payer/revoke`);
    await expect(withTx((tx) => lockEscrow(tx, e.id, { kind: "party", escrowId: e.id, userId: DEMO.payerId, invitationToken: token }))).rejects.toMatchObject({ status: 401 });
    const checkout = await api("POST", `/v1/escrows/${e.id}/checkout`, {});
    expect(checkout.status).toBe(409);
    expect(await db().select().from(transactions).where(eq(transactions.escrowId, e.id))).toEqual([]);
    const explicit = await api("POST", `/v1/escrows/${e.id}/checkout`, { callback_url: "https://tenant.example/return" });
    expect(explicit.status).toBe(201);
  });

  it("backfills existing escrows with a bounded, revocable legacy grace period but never enables it for new escrows", async () => {
    const e = await createEscrowRecord();
    const legacy = legacyPartyToken(e.id, DEMO.payerId);
    expect(await verifyPartyInvitation(e.id, legacy)).toBeNull();
    await getPool().query("DROP TABLE party_invitations; DELETE FROM schema_migrations WHERE name = '0007_party_invitations.sql'");
    expect(await migrate(getPool())).toEqual(["0007_party_invitations.sql"]);
    const stored = await row(e.id, DEMO.payerId);
    expect(stored.tokenHash).toBeNull();
    expect(stored.legacyExpiresAt).toBeInstanceOf(Date);
    expect(stored.legacyExpiresAt!.getTime()).toBe(stored.expiresAt.getTime());
    expect(stored.legacyExpiresAt!.getTime() - Date.now()).toBeGreaterThan(29 * 86_400_000);
    expect(await verifyPartyInvitation(e.id, legacy)).toBe(DEMO.payerId);
    expect((await get(e.id, legacy)).status).toBe(200);
    const fresh = tokenFrom((await graph(e.id)).payer);
    expect(verifyPartyToken(e.id, fresh)).toBe(DEMO.payerId);
    expect((await get(e.id, fresh)).status).toBe(200);
    expect(await verifyPartyInvitation(e.id, legacy, db(), stored.legacyExpiresAt!)).toBeNull();
    const newer = await createEscrowRecord();
    expect(await verifyPartyInvitation(newer.id, legacyPartyToken(newer.id, DEMO.payerId))).toBeNull();
    await api("POST", `/v1/escrows/${e.id}/party-links/payer/revoke`);
    expect(await verifyPartyInvitation(e.id, legacy)).toBeNull();
    expect(await verifyPartyInvitation(e.id, fresh)).toBeNull();
    const rotated = await api("POST", `/v1/escrows/${e.id}/party-links/payer/rotate`);
    expect((await get(e.id, tokenFrom(rotated.body.links.payer))).status).toBe(200);
    expect(await verifyPartyInvitation(e.id, legacy)).toBeNull();
  });
});
