import { runRetention } from "@/core/retention/job";
import { safeEqual } from "@/core/util/crypto";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Vercel Cron, daily: data retention (expired evidence, personal data, old outbox and idempotency rows). */
export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  const auth = req.headers.get("authorization") ?? "";
  if (!secret || secret.length < 16 || !safeEqual(auth, `Bearer ${secret}`)) {
    return new Response("Unauthorized", { status: 401 });
  }
  return Response.json({ ok: true, ...(await runRetention({ budgetMs: 45_000 })) });
}
