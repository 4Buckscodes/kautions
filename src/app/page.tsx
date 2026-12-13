import Link from "next/link";
import { desc } from "drizzle-orm";
import { getDb } from "@/core/db/client";
import { escrows } from "@/core/db/schema";
import { partyLink } from "@/core/access";
import { fmt, ProtectedBy, StateBadge } from "@/components/ui";

export const dynamic = "force-dynamic";

const steps = [
  { number: "01", title: "Agree the deposit", description: "Both parties confirm the caution amount and terms before the stay begins." },
  { number: "02", title: "Record the condition", description: "The holder documents check-in and check-out with time-stamped photos and notes." },
  { number: "03", title: "Resolve fairly", description: "Any damage claim is supported by evidence. Only the amount in dispute is held back." },
  { number: "04", title: "Release the balance", description: "The undisputed balance is released according to the agreed process." },
];

export default async function Home() {
  const demo = process.env.NODE_ENV !== "production";
  const recent = demo ? await getDb().select().from(escrows).orderBy(desc(escrows.createdAt)).limit(10) : [];
  return (
    <div className="app">
      <header className="app-header">
        <div className="brand"><img src="/icon.svg" alt="" /> Kautions</div>
        <div className="hero-copy">
          <span className="eyebrow">A fairer way to handle caution deposits</span>
          <h1>Your deposit deserves a fair process.</h1>
          <p className="sub">Neutral custody. Verifiable evidence. Clear decisions. Kautions helps guests and property hosts handle caution deposits without guesswork or one-sided promises.</p>
          <div className="hero-actions">
            <a className="btn hero-primary" href="#how-it-works">See how it works</a>
            <a className="btn hero-secondary" href="#for-parties">I have an escrow link</a>
          </div>
          <div className="trust-line"><span>●</span> Evidence-led decisions <span>●</span> Undisputed funds released <span>●</span> Clear audit trail</div>
        </div>
      </header>
      <main className="app-main landing-main">
        <section className="intro-grid">
          <div className="intro-panel">
            <span className="eyebrow dark">THE PROBLEM</span>
            <h2>A caution deposit should not become a point of conflict.</h2>
            <p>Deposits can protect a property, but unclear expectations and missing evidence can leave both sides exposed. Kautions gives every party a shared process from the start.</p>
          </div>
          <div className="principle-card">
            <div className="principle-mark">₦</div>
            <h3>Only what is genuinely disputed stays on hold.</h3>
            <p>The process separates agreed amounts from disputed claims, with evidence available for review.</p>
          </div>
        </section>
        <section className="how-section" id="how-it-works">
          <div className="section-heading"><span className="eyebrow dark">A CLEAR FOUR-STEP PROCESS</span><h2>From check-in to fair release.</h2><p>Everyone knows what happens next, before checkout day arrives.</p></div>
          <div className="steps-grid">
            {steps.map((step) => <article className="step-card" key={step.number}><span className="step-number">{step.number}</span><h3>{step.title}</h3><p>{step.description}</p></article>)}
          </div>
        </section>
        <section className="party-panel" id="for-parties">
          <div><span className="eyebrow">ALREADY USING KAUTIONS?</span><h2>Your escrow journey starts with your secure link.</h2><p>Guests and holders receive a private link by SMS. Open it to review the deposit, submit evidence, respond to a claim, or follow the status of your escrow.</p><small>For your security, do not share your private escrow link outside the agreement.</small></div>
          <div className="party-actions">
            <div className="party-action"><strong>Guest / Payer</strong><span>Review the deposit and respond to a claim.</span></div>
            <div className="party-action"><strong>Property holder</strong><span>Record condition and submit supporting evidence.</span></div>
          </div>
        </section>
        {demo && <section className="card"><h2>Demo escrows</h2>{recent.length === 0 && <small>None yet. Run the demo script or POST /v1/escrows.</small>}<div className="stack">{recent.map((e) => <div key={e.id} style={{ borderTop: "1px solid var(--line)", paddingTop: "0.6rem" }}><div className="row" style={{ justifyContent: "space-between" }}><code>{e.id.slice(0, 8)}</code><StateBadge state={e.state} /></div><small>{fmt(e.amountKobo, e.currency)} · held {fmt(e.heldBalanceKobo, e.currency)}</small><div className="row" style={{ marginTop: "0.4rem" }}><a className="btn btn-secondary btn-sm" href={partyLink(e.id, e.holderId)}>Holder app</a><a className="btn btn-secondary btn-sm" href={partyLink(e.id, e.payerId)}>Payer app</a><Link className="btn btn-secondary btn-sm" href={`/ops/escrows/${e.id}`}>Ops</Link></div></div>)}</div></section>}
      </main>
      <footer className="app-footer landing-footer"><div className="footer-copy"><strong>Kautions</strong><span>Caution deposits, held fairly.</span></div><Link href="/ops" className="ops-link">Operator access</Link><ProtectedBy /></footer>
    </div>
  );
}
