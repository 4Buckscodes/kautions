import { notFound } from "next/navigation";
import { getEscrowGraph } from "@/core/escrow/queries";
import { verifyDemoToken } from "@/core/access";
import { demoMode } from "@/core/util/config";
import { DEMO } from "@/seed";
import { CaseFile, loadOperators } from "@/components/case-file";
import { DemoBanner } from "@/components/demo-banner";
import { Mark } from "@/components/kautions";
import { demoAdjudicateAction } from "../../actions";

export const dynamic = "force-dynamic";

/** One visitor's mediator view: the ops case file, limited to their own demo escrow. */
export default async function DemoMediate({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ k?: string }> }) {
  const { id } = await params;
  const { k } = await searchParams;
  if (!demoMode() || !verifyDemoToken(id, k)) notFound();
  const graph = await getEscrowGraph({ kind: "ops" }, id).catch(() => null);
  if (!graph || graph.escrow.tenant_id !== DEMO.tenantId) notFound();
  return (
    <div className="ops" data-theme="light">
      <DemoBanner />
      <nav className="ops-top">
        <span style={{ display: "inline-flex", alignItems: "center", gap: "0.5rem", fontWeight: 600 }}>
          <Mark size={24} /> Kautions <span className="ops-product">Mediator (demo)</span>
        </span>
        <span className="spacer" />
        <small className="ops-who">You are acting as a Kautions mediator for your demo escrow only</small>
      </nav>
      <div className="ops-body">
        <CaseFile
          graph={graph}
          operators={(await loadOperators()).filter((o) => o.id === DEMO.operatorId || o.id === DEMO.seniorOperatorId)}
          back={{ href: `/demo/${id}?k=${k}`, label: "← Back to the demo" }}
          adjudicate={(disputeId) => demoAdjudicateAction.bind(null, id, k!, disputeId)}
          showPartyLinks={false}
          showRedispatch={false}
          aside={
            graph.escrow.state !== "IN_MEDIATION" ? (
              <section className="card">
                <h2>Nothing to decide yet</h2>
                <small>The settlement form appears here once the guest contests a claim.</small>
              </section>
            ) : undefined
          }
        />
      </div>
    </div>
  );
}
