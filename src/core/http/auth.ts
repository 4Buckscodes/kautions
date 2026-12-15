import { eq } from "drizzle-orm";
import { tenants } from "../db/schema";
import { getDb } from "../db/client";
import { UnauthorizedError } from "../errors";
import { secret } from "../util/config";
import { safeEqual, sha256Hex } from "../util/crypto";
import { isSmsClaimToken } from "../access";
import { verifySmsClaimToken } from "../claims/sms-tokens";
import { verifyPartyInvitation } from "../escrow/invitations";

export type Principal =
  | { kind: "tenant"; tenantId: string; scope: string }
  | { kind: "ops"; scope: "ops" }
  | { kind: "party"; escrowId: string; userId: string; scope: string; claimToken?: string; invitationToken?: string };

export const hashApiKey = (key: string) => sha256Hex(`kautions-api-key:${key}`);

function bearer(req: Request): string | null {
  const h = req.headers.get("authorization");
  const m = h ? /^Bearer\s+(\S+)$/i.exec(h) : null;
  return m ? m[1]! : null;
}

export async function authenticateApiKey(req: Request): Promise<Principal> {
  const key = bearer(req);
  if (!key) throw new UnauthorizedError("Authorization: Bearer <api key> required");
  if (safeEqual(hashApiKey(key), hashApiKey(secret("KAUTIONS_OPS_API_KEY")))) return { kind: "ops", scope: "ops" };
  const [t] = await getDb().select({ id: tenants.id }).from(tenants).where(eq(tenants.apiKeyHash, hashApiKey(key)));
  if (!t) throw new UnauthorizedError("Unknown API key");
  return { kind: "tenant", tenantId: t.id, scope: t.id };
}

/** Party capability token (from the SMS/app link) bound to one escrow. */
export async function authenticateParty(req: Request, escrowId: string, opts: { claimId?: string; claimAction?: "respond" | "evidence" } = {}): Promise<Principal> {
  const token = req.headers.get("x-party-token");
  if (isSmsClaimToken(token)) {
    if (!opts.claimId || !opts.claimAction) throw new UnauthorizedError("Invalid or missing party link token");
    const access = await verifySmsClaimToken(token, { escrowId, claimId: opts.claimId });
    if (!access) throw new UnauthorizedError("Invalid or expired claim link token");
    return { kind: "party", escrowId, userId: access.payerId, scope: `claim:${access.claimId}`, claimToken: token };
  }
  const userId = await verifyPartyInvitation(escrowId, token);
  if (!userId) throw new UnauthorizedError("Invalid or expired party link token");
  return { kind: "party", escrowId, userId, scope: `party:${userId}`, invitationToken: token! };
}
