import { randomBytes } from "node:crypto";
import { and, eq, isNull } from "drizzle-orm";
import { claims, escrows, smsClaimTokens } from "../db/schema";
import { getDb, withTx, type Executor, type Tx } from "../db/client";
import { NotFoundError } from "../errors";
import { isSmsClaimToken } from "../access";
import { safeEqual, sha256Hex } from "../util/crypto";
import { lockEscrow, type Actor } from "../escrow/state-machine";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const compact = (id: string) => Buffer.from(id.replace(/-/g, ""), "hex").toString("base64url");

/** The token's first 22 characters are the claim ID; the remaining 22 are 128 random bits. */
export function newSmsClaimToken(claimId: string): { token: string; hash: string } {
  if (!UUID.test(claimId)) throw new Error("Invalid claim ID");
  const token = compact(claimId) + randomBytes(16).toString("base64url");
  return { token, hash: sha256Hex(token) };
}

function claimIdFromToken(token: string): string | null {
  if (!isSmsClaimToken(token)) return null;
  const idBytes = Buffer.from(token.slice(0, 22), "base64url");
  const nonce = Buffer.from(token.slice(22), "base64url");
  if (idBytes.length !== 16 || idBytes.toString("base64url") !== token.slice(0, 22) || nonce.length !== 16 || nonce.toString("base64url") !== token.slice(22)) return null;
  const hex = idBytes.toString("hex");
  const id = `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  return UUID.test(id) ? id : null;
}

export type SmsClaimAccess = { claimId: string; escrowId: string; payerId: string };

/** Lookup is bound to the claim, escrow and payer; expired, revoked or superseded tokens fail closed. */
export async function verifySmsClaimToken(token: string | null | undefined, expected: { escrowId?: string; claimId?: string } = {}, db: Executor = getDb(), now = new Date()): Promise<SmsClaimAccess | null> {
  if (!token) return null;
  const claimId = claimIdFromToken(token);
  if (!claimId || (expected.claimId && expected.claimId !== claimId)) return null;
  const [row] = await db.select({
    escrowId: claims.escrowId, payerId: escrows.payerId, claimState: claims.state, escrowState: escrows.state,
    deadline: claims.responseDeadlineAt, hash: smsClaimTokens.tokenHash, expiresAt: smsClaimTokens.expiresAt, revokedAt: smsClaimTokens.revokedAt,
  }).from(claims).innerJoin(escrows, eq(claims.escrowId, escrows.id))
    .innerJoin(smsClaimTokens, eq(smsClaimTokens.claimId, claims.id)).where(eq(claims.id, claimId));
  if (!row || (expected.escrowId && expected.escrowId !== row.escrowId) || row.claimState !== "FILED" || row.escrowState !== "CLAIM_PENDING_RESPONSE" || row.revokedAt || row.deadline <= now || row.expiresAt <= now || !safeEqual(row.hash, sha256Hex(token))) return null;
  return { claimId, escrowId: row.escrowId, payerId: row.payerId };
}

/** Called in the same transaction as an accept/contest or silence escalation. */
export async function revokeSmsClaimTokenInTx(tx: Tx, claimId: string, now = new Date()) {
  await tx.update(smsClaimTokens).set({ revokedAt: now }).where(and(eq(smsClaimTokens.claimId, claimId), isNull(smsClaimTokens.revokedAt)));
}

/** Idempotent explicit revocation for a tenant's own claim or an operator's claim. */
export async function revokeSmsClaimToken(actor: Extract<Actor, { kind: "tenant" | "ops" }>, claimId: string) {
  if (!UUID.test(claimId)) throw new NotFoundError("Claim");
  return withTx(async (tx) => {
    const [claim] = await tx.select({ id: claims.id, escrowId: claims.escrowId }).from(claims).where(eq(claims.id, claimId));
    if (!claim) throw new NotFoundError("Claim");
    await lockEscrow(tx, claim.escrowId, actor);
    await revokeSmsClaimTokenInTx(tx, claim.id);
    return { claim_id: claim.id, revoked: true };
  });
}
