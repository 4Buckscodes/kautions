import { randomBytes } from "node:crypto";
import { and, eq, gt, isNull } from "drizzle-orm";
import { escrows, partyAccessTokens } from "./db/schema";
import { getDb, withTx } from "./db/client";
import { NotFoundError, ValidationError } from "./errors";
import { recordAuditLog } from "./audit/audit";
import { lockEscrow, type Actor } from "./escrow/state-machine";
import { appBaseUrl } from "./util/config";
import { sha256Hex } from "./util/crypto";
const TTL_MS = 30 * 24 * 60 * 60 * 1000;
type Issuer = Extract<Actor, { kind: "tenant" | "ops" | "system" }>;
export async function issuePartyAccessLink(actor: Issuer, escrowId: string, party: "payer" | "holder", path = "", origin?: string, rotate = true) {
  if (path && !/^\/[a-z0-9/_-]{0,80}$/i.test(path)) throw new ValidationError("Invalid party link path");
  const raw = randomBytes(32).toString("base64url"), tokenHash = sha256Hex(raw), expiresAt = new Date(Date.now() + TTL_MS);
  const userId = await withTx(async (tx) => {
    const escrow = await lockEscrow(tx, escrowId, actor), target = party === "payer" ? escrow.payerId : escrow.holderId;
    if (rotate) await tx.update(partyAccessTokens).set({ revokedAt: new Date() }).where(and(eq(partyAccessTokens.escrowId, escrow.id), eq(partyAccessTokens.userId, target), eq(partyAccessTokens.purpose, "party"), isNull(partyAccessTokens.revokedAt)));
    await tx.insert(partyAccessTokens).values({ escrowId: escrow.id, userId: target, tokenHash, purpose: "party", expiresAt });
    await recordAuditLog(tx, { escrowId: escrow.id, actorId: null, action: "PARTY_LINK_ISSUED", prevState: escrow.state, newState: escrow.state, payload: { user_id: target, party, purpose: "party", expires_at: expiresAt.toISOString(), token_hash_prefix: tokenHash.slice(0, 12) } });
    return target;
  });
  return { user_id: userId, party, url: `${appBaseUrl(origin)}/e/${escrowId}${path}?t=${encodeURIComponent(raw)}`, expires_at: expiresAt };
}
export async function verifyPartyAccessToken(escrowId: string, token: string | null | undefined): Promise<{ userId: string } | null> {
  if (!token || !/^[A-Za-z0-9_-]{43}$/.test(token) || !/^[0-9a-f-]{36}$/i.test(escrowId)) return null;
  const [row] = await getDb().select({ userId: partyAccessTokens.userId, payerId: escrows.payerId, holderId: escrows.holderId }).from(partyAccessTokens).innerJoin(escrows, eq(escrows.id, partyAccessTokens.escrowId)).where(and(eq(partyAccessTokens.escrowId, escrowId), eq(partyAccessTokens.tokenHash, sha256Hex(token)), eq(partyAccessTokens.purpose, "party"), isNull(partyAccessTokens.revokedAt), gt(partyAccessTokens.expiresAt, new Date()))).limit(1);
  return row && (row.userId === row.payerId || row.userId === row.holderId) ? { userId: row.userId } : null;
}
export async function revokePartyAccessLink(actor: Issuer, escrowId: string, userId: string) {
  return withTx(async (tx) => {
    const escrow = await lockEscrow(tx, escrowId, actor);
    if (userId !== escrow.payerId && userId !== escrow.holderId) throw new NotFoundError("Party");
    const rows = await tx.update(partyAccessTokens).set({ revokedAt: new Date() }).where(and(eq(partyAccessTokens.escrowId, escrow.id), eq(partyAccessTokens.userId, userId), eq(partyAccessTokens.purpose, "party"), isNull(partyAccessTokens.revokedAt))).returning({ id: partyAccessTokens.id });
    await recordAuditLog(tx, { escrowId: escrow.id, actorId: null, action: "PARTY_LINK_REVOKED", prevState: escrow.state, newState: escrow.state, payload: { user_id: userId, revoked_count: rows.length, purpose: "party" } });
    return { escrow_id: escrow.id, user_id: userId, revoked_count: rows.length };
  });
}