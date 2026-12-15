import { notFound } from "next/navigation";
import { isSmsClaimToken } from "@/core/access";
import { verifySmsClaimToken } from "@/core/claims/sms-tokens";
import { verifyPartyInvitation } from "@/core/escrow/invitations";
import { getEscrowGraph } from "@/core/escrow/queries";
import { AppError } from "@/core/errors";

export type PartyView = Awaited<ReturnType<typeof loadPartyView>>;

/** Resolves the capability token from the link and loads the escrow as that party sees it. */
export async function loadPartyView(escrowId: string, token: string | undefined, allowClaim = false) {
  let userId: string | null = null;
  let claimId: string | undefined;
  if (isSmsClaimToken(token)) {
    if (!allowClaim) notFound();
    const access = await verifySmsClaimToken(token, { escrowId });
    if (!access) notFound();
    userId = access.payerId;
    claimId = access.claimId;
  } else userId = await verifyPartyInvitation(escrowId, token);
  if (!userId) notFound();
  try {
    const graph = await getEscrowGraph({ kind: "party", escrowId, userId, invitationToken: claimId ? undefined : token }, escrowId, claimId);
    const role = graph.escrow.payer_id === userId ? ("payer" as const) : ("holder" as const);
    return { graph, role, userId, token: token!, claimId };
  } catch (err) {
    if (err instanceof AppError && (err.status === 404 || err.status === 401)) notFound();
    throw err;
  }
}
