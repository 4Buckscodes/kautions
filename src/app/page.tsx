import Link from "next/link";
import { desc } from "drizzle-orm";
import { getDb } from "@/core/db/client";
import { escrows } from "@/core/db/schema";
import { partyLink } from "@/core/access";
import { fmt, ProtectedBy, StateBadge } from "@/components/ui";
import { DemoBanner } from "@/components/demo-banner";
import { demoMode } from "@/core/util/config";
import { startDemoAction } from "./demo/actions";

export const dynamic = "force-dynamic";

export default async function Home({ searchParams }: { searchParams: Promise<{ demo?: string }> }) {
  const publicDemo = demoMode();
  const full = (await searchParams).demo === "full";
  const demo = process.env.NODE_ENV !== "production";
  const recent = demo ? await getDb().select().from(escrows).orderBy(desc(escrows.createdAt)).limit(10) : [];
  return (
    <div className="app">
      <DemoBanner />
      <header className="app-header">
        <div className="brand">
          <img src="/icon.svg" alt="" /> Kautions
        </div>
        <h1>Caution deposits, held fairly.</h1>
        <div className="sub">Neutral custody, tamper-proof evidence, instant release of anything not in dispute.</div>
      </header>
      <main className="app-main">
        {publicDemo && (
          <section className="card stack">
            <h2>Try it: one shortlet stay, start to finish</h2>
            <p className="muted" style={{ margin: 0 }}>
              You play the Guest who pays a ₦100,000 caution deposit, the Host who records the apartment and files a claim, and the
              Kautions mediator who settles it. It takes about five minutes. No real money moves.
            </p>
            {full ? (
              <div className="alert alert-warn">Today&apos;s demo slots are used up. Please try again tomorrow.</div>
            ) : (
              <form action={startDemoAction}>
                <button className="btn">Start the demo</button>
              </form>
            )}
          </section>
        )}
        {!publicDemo && (
        <section className="card stack">
          <Link className="btn" href="/ops">
            Operator console
          </Link>
          <small>Parties open their escrow from the link in their SMS.</small>
        </section>
        )}
        {demo && (
          <section className="card">
            <h2>Demo escrows</h2>
            {recent.length === 0 && <small>None yet. Run the demo script or POST /v1/escrows.</small>}
            <div className="stack">
              {recent.map((e) => (
                <div key={e.id} style={{ borderTop: "1px solid var(--line)", paddingTop: "0.6rem" }}>
                  <div className="row" style={{ justifyContent: "space-between" }}>
                    <code>{e.id.slice(0, 8)}</code>
                    <StateBadge state={e.state} />
                  </div>
                  <small>
                    {fmt(e.amountKobo, e.currency)} · held {fmt(e.heldBalanceKobo, e.currency)}
                  </small>
                  <div className="row" style={{ marginTop: "0.4rem" }}>
                    <a className="btn btn-secondary btn-sm" href={partyLink(e.id, e.holderId)}>
                      Holder app
                    </a>
                    <a className="btn btn-secondary btn-sm" href={partyLink(e.id, e.payerId)}>
                      Payer app
                    </a>
                    <Link className="btn btn-secondary btn-sm" href={`/ops/escrows/${e.id}`}>
                      Ops
                    </Link>
                  </div>
                </div>
              ))}
            </div>
          </section>
        )}
      </main>
      <footer className="app-footer">
        <ProtectedBy />
      </footer>
    </div>
  );
}
