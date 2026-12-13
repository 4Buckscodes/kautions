import { notFound, redirect } from "next/navigation";
import { getAdapters } from "@/core/adapters";
import type { MockPaymentAdapter } from "@/core/adapters/payment";
import { handleProviderWebhook } from "@/core/payments/events";
import { flushOutbox } from "@/core/outbox/outbox";
import { fmt, ProtectedBy } from "@/components/ui";

export const dynamic = "force-dynamic";

/** Development stand-in for a hosted checkout page (only with PAYMENT_PROVIDER=mock). */
export default async function MockCheckout({ params, searchParams }: { params: Promise<{ ref: string }>; searchParams: Promise<{ callback?: string }> }) {
  const { ref } = await params;
  const { callback } = await searchParams;
  // Name check, not instanceof: route handlers and pages can load separate copies of the class.
  if (process.env.NODE_ENV === "production" || getAdapters().payment.name !== "mock") notFound();
  const psp = getAdapters().payment as MockPaymentAdapter;
  const pending = psp.pending(ref);
  const back = callback && callback.startsWith((process.env.APP_BASE_URL ?? "http://localhost:3000").replace(/\/$/, "")) ? callback : "/";

  async function complete(formData: FormData) {
    "use server";
    const adapter = getAdapters().payment as MockPaymentAdapter;
    const outcome = formData.get("outcome") === "fail" ? "FAILED" : "SUCCESS";
    const hook = adapter.settle(ref, outcome);
    await handleProviderWebhook(hook.headers, new TextEncoder().encode(hook.body));
    await flushOutbox();
    redirect(back);
  }

  return (
    <div className="app">
      <header className="app-header">
        <div className="brand">Mock payment provider</div>
        <h1>{pending ? fmt(pending.amountKobo, pending.currency) : "Nothing to pay"}</h1>
        <div className="sub">Development only. With PAYMENT_PROVIDER=paystack this is Paystack&apos;s checkout.</div>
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
