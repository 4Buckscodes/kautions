import Link from "next/link";
import { desc } from "drizzle-orm";
import { getDb } from "@/core/db/client";
import { escrows } from "@/core/db/schema";
import { issuePartyAccessLink } from "@/core/party-access";
import { fmt, ProtectedBy, StateBadge } from "@/components/ui";
import { DemoBanner } from "@/components/demo-banner";
import { demoMode } from "@/core/util/config";
import { startDemoAction } from "./demo/actions";

export const dynamic = "force-dynamic";

const steps = [
  { number: "01", title: "Agree the deposit", description: "Both parties confirm the caution amount and terms before the stay begins." },
  { number: "02", title: "Record the condition", description: "The holder documents check-in and check-out with time-stamped evidence." },
  { number: "03", title: "Resolve fairly", description: "Any damage claim is supported by evidence. Only the amount in dispute stays held." },
  { number: "04", title: "Release the balance", description: "Undisputed funds are released through the agreed process." },
];

export default async function Home({ searchParams }: { searchParams: Promise<{ demo?: string }> }) {
  const publicDemo = demoMode();
  const full = (await searchParams).demo === "full";
  const demo = process.env.NODE_ENV !== "production";
  const recent = demo ? await getDb().select().from(escrows).orderBy(desc(escrows.createdAt)).limit(10) : [];

  return (
    <div className="app landing-app">
      <DemoBanner />
      <header className="app-header">
        <div className="brand"><img src="/brand/kautions-logo-reversed.svg" alt="Kautions" /></div>
        <div className="landing-main landing-hero">
          <div className="landing-hero-copy">
            <span className="eyebrow">A fairer way to handle caution deposits</span>
            <h1>Your deposit deserves a fair process.</h1>
            <p className="sub">Neutral custody. Verifiable evidence. Clear decisions. Kautions gives guests and property hosts a shared process for handling caution deposits without guesswork or one-sided promises.</p>
            <div className="hero-actions">
              {publicDemo && !full && <form action={startDemoAction}><button className="btn hero-primary">Start the demo</button></form>}
              <a className={publicDemo && !full ? "btn hero-secondary" : "btn hero-primary"} href="#how-it-works">See how it works</a>
              <a className="btn hero-secondary" href="#for-parties">I have an escrow link</a>
            </div>
            <div className="trust-line"><span>✓</span> Evidence-led decisions <span>✓</span> Undisputed funds released <span>✓</span> Clear audit trail</div>
          </div>
          <div className="landing-visual" aria-label="Illustration of a protected caution deposit">
            <div className="landing-visual-top"><span>KAUTIONS · PROTECTED CUSTODY</span><span>NGN</span></div>
            <div>
              <div className="caption" style={{color:"#9db3a8"}}>A caution deposit, held fairly</div>
              <div className="landing-visual-amount">₦100,000</div>
              <div className="caption" style={{color:"#9db3a8"}}>The host cannot access funds while they are held.</div>
            </div>
            <div className="landing-visual-split">
              <div><div className="caption" style={{color:"#9db3a8"}}>Undisputed</div><strong>Released</strong></div>
              <div><div className="caption" style={{color:"#9db3a8"}}>Disputed</div><strong>Reviewed fairly</strong></div>
            </div>
          </div>
        </div>
      </header>

      <main className="app-main landing-main">
        <section className="landing-section" id="how-it-works">
          <span className="eyebrow">A clear four-step process</span>
          <h2>From check-in to fair release.</h2>
          <p className="section-intro">Everyone knows what happens next, before checkout day arrives. The process is designed to protect both sides.</p>
          <div className="steps-grid">
            {steps.map((step) => <article className="step-card" key={step.number}><span className="step-number">{step.number}</span><h3>{step.title}</h3><p>{step.description}</p></article>)}
          </div>
        </section>

        <section className="landing-section">
          <div className="principle-panel">
            <div><span className="eyebrow">The Kautions principle</span><h2>Only what is genuinely disputed stays on hold.</h2></div>
            <p>When a claim is filed, the undisputed balance is separated for release. If a claim is contested or unanswered, it goes through mediation. Silence never counts as agreement.</p>
          </div>
        </section>

        <section className="landing-section party-panel" id="for-parties">
          <div>
            <span className="eyebrow">Already using Kautions?</span>
            <h2>Your escrow journey starts with your secure link.</h2>
            <p className="section-intro">Guests and property holders receive a private link to review the deposit, submit evidence, respond to a claim, and follow the escrow status.</p>
            <small>For your security, do not share your private escrow link outside the agreement.</small>
          </div>
          <div className="party-actions">
            <div className="party-action"><strong>Guest / Payer</strong><span>Review the deposit, see evidence and respond to a claim.</span></div>
            <div className="party-action"><strong>Property holder</strong><span>Record condition and submit supporting evidence.</span></div>
          </div>
        </section>

        {publicDemo && <section className="landing-section" id="demo">
          <div className="demo-panel">
            <span className="eyebrow">Explore the product</span>
            <h2>Try a complete shortlet escrow demo.</h2>
            <p className="section-intro">Experience the guest, property holder and mediator journeys using sample data. No real money moves in the demo.</p>
            {full ? <div className="alert alert-warn">Today&apos;s demo slots are used up. Please try again tomorrow.</div> : <form action={startDemoAction}><button className="btn">Start the demo</button></form>}
          </div>
        </section>}

        {demo && <section className="landing-section">
          <h2>Development demo escrows</h2>
          {recent.length === 0 && <small>None yet. Run the demo script or POST /v1/escrows.</small>}
          <div className="stack">
            {(await Promise.all(recent.map(async (e) => ({ e, holderUrl: (await issuePartyAccessLink({ kind: "system" }, e.id, "holder", "", undefined, false)).url, payerUrl: (await issuePartyAccessLink({ kind: "system" }, e.id, "payer", "", undefined, false)).url })))).map(({ e, holderUrl, payerUrl }) => <div key={e.id} className="card">
              <div className="row" style={{justifyContent:"space-between"}}><code>{e.id.slice(0,8)}</code><StateBadge state={e.state}/></div>
              <small>{fmt(e.amountKobo,e.currency)} · held {fmt(e.heldBalanceKobo,e.currency)}</small>
              <div className="row" style={{marginTop:".6rem",flexWrap:"wrap"}}>
                <a className="btn btn-secondary btn-sm" href={holderUrl}>Holder app</a>
                <a className="btn btn-secondary btn-sm" href={payerUrl}>Payer app</a>
                <Link className="btn btn-secondary btn-sm" href={`/ops/escrows/${e.id}`}>Ops</Link>
              </div>
            </div>)}
          </div>
        </section>}
      </main>
      <footer className="app-footer"><ProtectedBy /></footer>
    </div>
  );
}
