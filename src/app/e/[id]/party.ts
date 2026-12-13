import { notFound } from "next/navigation";
import { verifyPartyToken } from "@/core/access";
import { getEscrowGraph } from "@/core/escrow/queries";
import { AppError } from "@/core/errors";

export type PartyView = Awaited<ReturnType<typeof loadPartyView>>;

/** Resolves the capability token from the link and loads the escrow as that party sees it. */
export async function loadPartyView(escrowId: string, token: string | undefined) {
  const userId = verifyPartyToken(escrowId, token);
  if (!userId) notFound();
  try {
    const graph = await getEscrowGraph({ kind: "party", escrowId, userId }, escrowId);
    const role = graph.escrow.payer_id === userId ? ("payer" as const) : ("holder" as const);
    return { graph, role, userId, token: token! };
  } catch (err) {
    if (err instanceof AppError && err.status === 404) notFound();
    throw err;
  }
}
