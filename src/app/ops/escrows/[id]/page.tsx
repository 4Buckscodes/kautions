import { notFound } from "next/navigation";
import { getEscrowGraph } from "@/core/escrow/queries";
import { AppError } from "@/core/errors";
import { CaseFile, loadOperators } from "@/components/case-file";
import { adjudicateAction } from "../../actions";

export const dynamic = "force-dynamic";

export default async function OpsEscrow({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  let graph;
  try {
    graph = await getEscrowGraph({ kind: "ops" }, id);
  } catch (err) {
    if (err instanceof AppError && err.status === 404) notFound();
    throw err;
  }
  return (
    <CaseFile
      graph={graph}
      operators={await loadOperators()}
      back={{ href: "/ops", label: "← Queue" }}
      adjudicate={(disputeId) => adjudicateAction.bind(null, disputeId, graph.escrow.id)}
      showPartyLinks
      showRedispatch
      showRetentionControls
    />
  );
}
