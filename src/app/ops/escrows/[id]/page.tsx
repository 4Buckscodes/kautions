import Link from "next/link";
import { notFound } from "next/navigation";
import { getEscrowGraph, listOpsEscrows } from "@/core/escrow/queries";
import { fmt, stateLabel } from "@/components/ui";
import { AppError } from "@/core/errors";
import { CaseFile, loadOperators } from "@/components/case-file";
import { adjudicateAction } from "../../actions";
import { requireOpsPrincipal } from "../../auth";

export const dynamic = "force-dynamic";

export default async function OpsEscrow({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const principal = await requireOpsPrincipal();
  let graph;
  try {
    graph = await getEscrowGraph({ kind: "ops" }, id);
  } catch (err) {
    if (err instanceof AppError && err.status === 404) notFound();
    throw err;
  }
  const open = (await listOpsEscrows({})).filter((i) => ["IN_MEDIATION", "CLAIM_PENDING_RESPONSE", "CLAIM_WINDOW_OPEN"].includes(i.escrow.state) || i.escrow.id === id);
  const queue = (
    <>
      <div className="figure-row">
        <h2>Review queue</h2>
        <span className="caption">{open.filter((i) => i.escrow.state === "IN_MEDIATION").length} in mediation</span>
      </div>
      {open.map((i) => (
        <Link key={i.escrow.id} href={`/ops/escrows/${i.escrow.id}`} className={`qrow${i.escrow.id === id ? " on" : ""}`} aria-current={i.escrow.id === id ? "page" : undefined}>
          <span className="top">
            <strong>{i.subject.title}</strong>
            <span>{fmt(i.claim?.claimed_amount_kobo ?? i.escrow.held_balance_kobo, i.escrow.currency)}</span>
          </span>
          <span className="sub">
            <span>{i.claim?.reason_label ?? stateLabel(i.escrow.state)}</span>
            <span style={{ color: i.aging.sla === "breached" ? "var(--danger)" : i.aging.sla === "due_soon" ? "var(--caution)" : "var(--positive)", fontWeight: 600 }}>
              {i.aging.sla === "none" ? stateLabel(i.escrow.state) : i.aging.hours_remaining! < 0 ? "Past SLA" : `${i.aging.hours_remaining}h left`}
            </span>
          </span>
        </Link>
      ))}
    </>
  );
  return (
    <CaseFile
      queue={queue}
      graph={graph}
      operators={await loadOperators()}
      decidingAs={principal.kind === "operator" ? { id: principal.operator.id, fullName: principal.operator.fullName, role: principal.operator.role } : undefined}
      back={{ href: "/ops", label: "← Queue" }}
      adjudicate={(disputeId) => adjudicateAction.bind(null, disputeId, graph.escrow.id)}
      showPartyLinks
      showRedispatch
      showRetentionControls
    />
  );
}
