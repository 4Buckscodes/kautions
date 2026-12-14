import { runAllSweeps } from "@/core/timers/sweeps";
import { runTracked } from "@/core/jobs/runs";
import { safeEqual } from "@/core/util/crypto";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Vercel Cron: claim-window refunds, the silence rule, outbox retries and payment reconciliation. */
export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  const auth = req.headers.get("authorization") ?? "";
  if (!secret || secret.length < 16 || !safeEqual(auth, `Bearer ${secret}`)) {
    return new Response("Unauthorized", { status: 401 });
  }
  const result = await runTracked("sweeps", "cron", () => runAllSweeps());
  return Response.json({ ok: true, ...result });
}
