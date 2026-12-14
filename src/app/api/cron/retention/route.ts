import { runRetention } from "@/core/retention/job";
import { runTracked, safeErrorMessage } from "@/core/jobs/runs";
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
  const result = await runTracked(
    "retention",
    "cron",
    () => runRetention({ budgetMs: 45_000 }),
    // Counts only, plus a few short error samples. SUCCESS with errors > 0 shows as "completed with errors".
    (r) => ({
      escrowsScanned: r.escrowsScanned,
      evidenceFiles: r.evidence.files,
      evidenceEscrows: r.evidence.escrows,
      personalDataEscrows: r.personalData.escrows,
      usersAnonymized: r.usersAnonymized,
      outboxDeleted: r.outboxDeleted,
      idempotencyDeleted: r.idempotencyDeleted,
      jobRunsDeleted: r.jobRunsDeleted,
      errors: r.errors.length,
      errorSamples: r.errors.slice(0, 5).map(safeErrorMessage),
    }),
  );
  return Response.json({ ok: true, ...result });
}
