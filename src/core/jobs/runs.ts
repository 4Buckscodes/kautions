// Run history for scheduled jobs. Platform logs are short-lived, so each cron run leaves a row in
// job_runs: RUNNING when it starts, then SUCCESS (with a small summary) or FAILED (with a short error).
// Recording is best effort: if the database write fails the job still runs and the problem is logged.
//
// A run that crashes or times out never gets closed and stays RUNNING. We do not rewrite history;
// readers treat RUNNING rows older than STALE_RUNNING_MS as "unknown" (see jobHealth).
import { desc, eq, sql } from "drizzle-orm";
import { getDb } from "../db/client";
import { jobRuns, type JobRun, type JobRunTrigger } from "../db/schema";
import { log } from "../util/log";

export const STALE_RUNNING_MS = 5 * 60_000;
/** Both jobs are daily; a day plus two hours of slack before we warn. */
export const OVERDUE_AFTER_MS = 26 * 3_600_000;
export const JOB_RUN_RETENTION_DAYS = 90;
const MAX_ERROR_CHARS = 500;

/** Scheduled jobs shown in the console. */
export const TRACKED_JOBS = [
  { name: "sweeps", label: "Timer sweeps", schedule: "daily, 05:00 UTC" },
  { name: "retention", label: "Data retention", schedule: "daily, 03:00 UTC" },
] as const;

/** One line, no URLs with credentials or bearer tokens, capped in length. */
export function safeErrorMessage(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  return raw
    .replace(/\s+/g, " ")
    .replace(/(bearer|basic)\s+[A-Za-z0-9._~+/=-]+/gi, "$1 [redacted]")
    .replace(/\/\/[^/\s:@]+:[^/\s@]+@/g, "//[redacted]@")
    .replace(/\b(sk|pk|kt)_[A-Za-z0-9_]{8,}/g, "[redacted]")
    .trim()
    .slice(0, MAX_ERROR_CHARS);
}

async function startRun(jobName: string, trigger: JobRunTrigger): Promise<string | null> {
  try {
    const [row] = await getDb().insert(jobRuns).values({ jobName, trigger }).returning({ id: jobRuns.id });
    return row!.id;
  } catch (err) {
    log.error("job_runs.start_failed", { job: jobName, error: safeErrorMessage(err) });
    return null;
  }
}

async function finishRun(id: string | null, jobName: string, patch: { status: "SUCCESS" | "FAILED"; summary?: Record<string, unknown>; error?: string }): Promise<void> {
  if (!id) return;
  try {
    await getDb()
      .update(jobRuns)
      .set({ status: patch.status, finishedAt: new Date(), summaryJson: patch.summary ?? {}, error: patch.error ?? null })
      .where(eq(jobRuns.id, id));
  } catch (err) {
    log.error("job_runs.finish_failed", { job: jobName, runId: id, error: safeErrorMessage(err) });
  }
}

/**
 * Runs fn and records the run. Returns fn's result; if fn throws the run is marked FAILED and the
 * error is re-thrown. `summarize` picks the small, non-sensitive JSON stored with a successful run.
 * A run with errors in its summary (retention) is still SUCCESS: the job completed and its partial
 * failures are retried next run; the console shows them as "completed with errors".
 */
export async function runTracked<T>(
  jobName: string,
  trigger: JobRunTrigger,
  fn: () => Promise<T>,
  summarize: (result: T) => Record<string, unknown> = (r) => (r && typeof r === "object" ? (r as Record<string, unknown>) : {}),
): Promise<T> {
  const id = await startRun(jobName, trigger);
  let result: T;
  try {
    result = await fn();
  } catch (err) {
    await finishRun(id, jobName, { status: "FAILED", error: safeErrorMessage(err) });
    throw err;
  }
  let summary: Record<string, unknown> = {};
  try {
    summary = summarize(result);
  } catch (err) {
    log.error("job_runs.summarize_failed", { job: jobName, error: safeErrorMessage(err) });
  }
  await finishRun(id, jobName, { status: "SUCCESS", summary });
  return result;
}

export type JobHealth = "healthy" | "completed_with_errors" | "failed" | "running" | "unknown" | "never_ran";

export type JobStatusView = {
  name: string;
  label: string;
  schedule: string;
  /** Overall verdict for the card. */
  health: JobHealth;
  /** True when there is no SUCCESS within OVERDUE_AFTER_MS (or none at all). */
  overdue: boolean;
  lastRun: { startedAt: Date; finishedAt: Date | null; status: JobRun["status"] | "STALE"; trigger: string; summary: Record<string, unknown>; error: string | null; errorCount: number } | null;
  lastSuccessAt: Date | null;
};

function errorCountOf(summary: Record<string, unknown>): number {
  const e = summary.errors;
  if (typeof e === "number") return e;
  return Array.isArray(e) ? e.length : 0;
}

/** Latest run and latest success per tracked job, with staleness rules applied at read time. */
export async function getJobStatuses(now: Date = new Date()): Promise<JobStatusView[]> {
  const db = getDb();
  const out: JobStatusView[] = [];
  for (const job of TRACKED_JOBS) {
    const [last] = await db.select().from(jobRuns).where(eq(jobRuns.jobName, job.name)).orderBy(desc(jobRuns.startedAt)).limit(1);
    const [lastOk] = await db
      .select({ startedAt: jobRuns.startedAt, finishedAt: jobRuns.finishedAt })
      .from(jobRuns)
      .where(sql`${jobRuns.jobName} = ${job.name} AND ${jobRuns.status} = 'SUCCESS'`)
      .orderBy(desc(jobRuns.startedAt))
      .limit(1);
    const lastSuccessAt = lastOk ? (lastOk.finishedAt ?? lastOk.startedAt) : null;
    const overdue = !lastSuccessAt || now.getTime() - lastSuccessAt.getTime() > OVERDUE_AFTER_MS;
    let health: JobHealth = "never_ran";
    let status: JobRun["status"] | "STALE" = "SUCCESS";
    let errorCount = 0;
    if (last) {
      status = last.status;
      errorCount = errorCountOf(last.summaryJson);
      if (last.status === "RUNNING") {
        const stale = now.getTime() - last.startedAt.getTime() > STALE_RUNNING_MS;
        status = stale ? "STALE" : "RUNNING";
        health = stale ? "unknown" : "running";
      } else if (last.status === "FAILED") health = "failed";
      else health = errorCount > 0 ? "completed_with_errors" : "healthy";
    }
    out.push({
      ...job,
      health,
      overdue,
      lastSuccessAt,
      lastRun: last ? { startedAt: last.startedAt, finishedAt: last.finishedAt, status, trigger: last.trigger, summary: last.summaryJson, error: last.error, errorCount } : null,
    });
  }
  return out;
}

/** Deletes job-run rows past the retention period. Returns how many were removed. */
export async function pruneJobRuns(now: Date = new Date()): Promise<number> {
  const cutoff = new Date(now.getTime() - JOB_RUN_RETENTION_DAYS * 86_400_000);
  const res = await getDb().execute(sql`DELETE FROM job_runs WHERE started_at < ${cutoff.toISOString()}::timestamptz RETURNING id`);
  return res.rows.length;
}
