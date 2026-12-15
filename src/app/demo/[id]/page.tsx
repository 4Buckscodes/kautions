import Link from "next/link";
import { notFound } from "next/navigation";
import { and, asc, eq } from "drizzle-orm";
import { getDb } from "@/core/db/client";
import { outboxEvents } from "@/core/db/schema";
import { getEscrowGraph } from "@/core/escrow/queries";
import { verifyDemoToken } from "@/core/access";
import { issuePartyAccessLink } from "@/core/party-access";
import { demoMode } from "@/core/util/config";
import { DEMO } from "@/seed";
import { fmt, fmtDate, ProtectedBy, StateBadge } from "@/components/ui";
import { DemoBanner } from "@/components/demo-banner";
import { startDemoAction } from "../actions";

export const dynamic = "force-dynamic";

type Step = { who: "guest" | "host" | "mediator" | null; text: string };

function nextStep(state: string, guest: string, host: string): Step {
  switch (state) {
    case "CREATED": return { who: "guest", text: `As the ${guest}, pay the caution deposit (mock checkout, no real money).` };
    case "FUNDED": return { who: "host", text: `As the ${host}, record the Check-In. Tap “Fill with sample photos” if you have none handy, enter a keycard count, then submit.` };
    case "ACTIVE_ENGAGEMENT": return { who: "host", text: `As the ${host}, record the Check-Out (sample photos work here too; the TV one shows a crack).` };
    case "CLAIM_WINDOW_OPEN": return { who: "host", text: `As the ${host}, file a claim, e.g. ₦40,000 for the broken TV. The rest goes back to the ${guest} instantly.` };
    case "CLAIM_PENDING_RESPONSE": return { who: "guest", text: `As the ${guest}, review the evidence and contest (or accept) the claim.` };
    case "IN_MEDIATION": return { who: "mediator", text: "As the Kautions mediator, compare the evidence and decide the split." };
    default: return { who: null, text: "Done. Every naira is accounted for in the ledger. Open the mediator view to see it, or start another demo." };
  }
}

export default async function DemoHub({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ k?: string }> }) {
  const { id } = await params;
  const { k } = await searchParams;
  if (!demoMode() || !verifyDemoToken(id, k)) notFound();
  const graph = await getEscrowGraph({ kind: "ops" }, id).catch(() => null);
  if (!graph || graph.escrow.tenant_id !== DEMO.tenantId) notFound();
  const { escrow, profile, subject } = graph;
  const lx = profile.lexicon;
  const step = nextStep(escrow.state, lx.deposit_payer, lx.deposit_holder);
  const paidTo = (uid: string) => graph.transactions.filter((t) => t.recipientId === uid && t.status === "SUCCESS").reduce((s, t) => s + t.amountKobo, 0);
  const messages = await getDb()
    .select()
    .from(outboxEvents)
    .where(and(eq(outboxEvents.escrowId, id), eq(outboxEvents.kind, "NOTIFICATION")))
    .orderBy(asc(outboxEvents.id));
  const sms = messages
    .map((m) => m.payloadJson as { channel: string; user_id?: string; text: string })
    .filter((p) => p.channel === "sms");

  const [guestLink, hostLink] = await Promise.all([
    issuePartyAccessLink({ kind: "system" }, id, "payer", "", undefined, false),
    issuePartyAccessLink({ kind: "system" }, id, "holder", "", undefined, false),
  ]);
  const roles = [
    { key: "guest", title: `${lx.deposit_payer} app`, sub: graph.payer.full_name, href: guestLink.url },
    { key: "host", title: `${lx.deposit_holder} app`, sub: graph.holder.full_name, href: hostLink.url },
    { key: "mediator", title: "Kautions mediator", sub: "Case file & settlement", href: `/demo/${id}/mediate?k=${k}` },
  ] as const;

  return (
    <div className="app demo-hub" data-theme="light" style={{ maxWidth: 640 }}>
      <DemoBanner />
      <header className="app-header">
        <div className="brand">
          <img src="/icon.svg" alt="" /> Kautions demo
        </div>
        <h1>{subject?.title}</h1>
        <div className="sub">Play all three roles. Keep this page open and come back after each step.</div>
      </header>
      <main className="app-main">
        <section className="card stack">
          <div className="row" style={{ justifyContent: "space-between" }}>
            <strong>Next step</strong>
            <StateBadge state={escrow.state} />
          </div>
          <p style={{ margin: 0 }}>{step.text}</p>
          {step.who && (
            <a className="btn" href={roles.find((r) => r.key === step.who)!.href} target="_blank" rel="noopener">
              Open {roles.find((r) => r.key === step.who)!.title} ↗
            </a>
          )}
          <Link className="btn btn-secondary" href={`/demo/${id}?k=${k}`}>
            Refresh this page
          </Link>
        </section>

        <section className="card">
          <h2>Money</h2>
          <dl className="kv">
            <dt>Deposit</dt>
            <dd>{fmt(escrow.amount_kobo, escrow.currency)}</dd>
            <dt>Held by Kautions now</dt>
            <dd className="money">{fmt(escrow.held_balance_kobo, escrow.currency)}</dd>
            <dt>Paid back to {lx.deposit_payer}</dt>
            <dd>{fmt(paidTo(escrow.payer_id), escrow.currency)}</dd>
            <dt>Paid to {lx.deposit_holder}</dt>
            <dd>{fmt(paidTo(escrow.holder_id), escrow.currency)}</dd>
          </dl>
        </section>

        <section className="card stack">
          <h2>All roles</h2>
          {roles.map((r) => (
            <a key={r.key} className="btn btn-secondary" href={r.href} target="_blank" rel="noopener" style={{ justifyContent: "space-between" }}>
              <span>{r.title}</span>
              <small>{r.sub} ↗</small>
            </a>
          ))}
        </section>

        <section className="card">
          <h2>SMS the system sent</h2>
          {sms.length === 0 ? (
            <small>None yet.</small>
          ) : (
            <ol className="timeline">
              {sms.map((m, i) => (
                <li key={i} className="done">
                  <span className="dot" />
                  <span>
                    <strong>To {m.user_id === escrow.payer_id ? lx.deposit_payer : lx.deposit_holder}:</strong> {m.text.replace(/https?:\/\/\S+/g, "[link]")}
                  </span>
                </li>
              ))}
            </ol>
          )}
          <p className="caption" style={{ margin: "0.75rem 0 0" }}>Demo started {fmtDate(escrow.created_at)}</p>
        </section>

        <form action={startDemoAction}>
          <button className="btn btn-secondary">Start a fresh demo</button>
        </form>
      </main>
      <footer className="app-footer">
        <ProtectedBy />
      </footer>
    </div>
  );
}
