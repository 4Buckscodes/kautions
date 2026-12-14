import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { and, eq } from "drizzle-orm";
import { getDb } from "@/core/db/client";
import { escrows, transactions } from "@/core/db/schema";
import { getAdapters } from "@/core/adapters";
import { applyProviderOutcome } from "@/core/payments/events";
import { flushOutbox } from "@/core/outbox/outbox";
import { appBaseUrl, mockPaymentsAllowed } from "@/core/util/config";
import { fmt, ProtectedBy } from "@/components/ui";
import { DemoBanner } from "@/components/demo-banner";

export const dynamic = "force-dynamic";

/**
 * Stand-in for a hosted checkout page when PAYMENT_PROVIDER=mock. Stateless: the pending payment
 * is read from the database, so it works when this page and the API run in separate functions.
 */
async function pendingCollection(ref: string) {
  const [row] = await getDb()
    .select({ amountKobo: transactions.amountKobo, currency: escrows.currency })
    .from(transactions)
    .innerJoin(escrows, eq(escrows.id, transactions.escrowId))
    .where(and(eq(transactions.psspTxRef, ref), eq(transactions.txType, "COLLECTION"), eq(transactions.status, "PENDING")));
  return row ?? null;
}

export default async function MockCheckout({ params, searchParams }: { params: Promise<{ ref: string }>; searchParams: Promise<{ callback?: string }> }) {
  const { ref } = await params;
  const { callback } = await searchParams;
  if (!mockPaymentsAllowed() || getAdapters().payment.name !== "mock") notFound();
  const pending = await pendingCollection(ref);
  // Return only to this app: the configured base URL or the domain this page was served from.
  const h = await headers();
  const host = h.get("x-forwarded-host")?.split(",")[0]?.trim() || h.get("host") || "";
  const proto = h.get("x-forwarded-proto")?.split(",")[0]?.trim() || "https";
  const own = [appBaseUrl(`${proto}://${host}`), `${proto}://${host}`];
  const back = callback && own.some((o) => callback.startsWith(`${o}/`)) ? callback : "/";

  async function complete(formData: FormData) {
    "use server";
    if (!mockPaymentsAllowed() || getAdapters().payment.name !== "mock") notFound();
    const p = await pendingCollection(ref);
    if (p) {
      const ok = formData.get("outcome") !== "fail";
      await applyProviderOutcome(
        "charge",
        { status: ok ? "SUCCESS" : "FAILED", providerRef: ref, amountKobo: p.amountKobo, currency: p.currency, failureReason: ok ? undefined : "declined at mock checkout" },
        "mock-checkout",
      );
      await flushOutbox();
    }
    redirect(back);
  }

  return (
    <div className="app">
      <DemoBanner />
      <header className="app-header">
        <div className="brand">Mock payment provider</div>
        <h1>{pending ? fmt(pending.amountKobo, pending.currency) : "Nothing to pay"}</h1>
        <div className="sub">Simulated checkout: no card is charged. In production this is Paystack&apos;s checkout.</div>
      </header>
      <main className="app-main">
        {pending ? (
          <form action={complete} className="card stack">
            <button className="btn" name="outcome" value="success">
              Pay successfully
            </button>
            <button className="btn btn-secondary" name="outcome" value="fail">
              Decline
            </button>
          </form>
        ) : (
          <a className="btn btn-secondary" href={back}>
            Back
          </a>
        )}
      </main>
      <footer className="app-footer">
        <ProtectedBy />
      </footer>
    </div>
  );
}
