import { Banner } from "@/components/kautions";
import { Badge, fmtDate } from "@/components/ui";
import { getJobStatuses, OVERDUE_AFTER_MS, STALE_RUNNING_MS, type JobHealth, type JobStatusView } from "@/core/jobs/runs";

const BADGE: Record<JobHealth, { tone: string; label: string }> = {
  healthy: { tone: "positive", label: "Succeeded" },
  completed_with_errors: { tone: "caution", label: "Completed with errors" },
  failed: { tone: "danger", label: "Failed" },
  running: { tone: "neutral", label: "Running" },
  unknown: { tone: "caution", label: "Unknown (never finished)" },
  never_ran: { tone: "neutral", label: "Never ran" },
};

const n = (v: unknown) => (typeof v === "number" ? v : 0);

/** Key numbers per job, read from the run summary. */
function figures(job: JobStatusView): string[] {
  const s = job.lastRun?.summary;
  if (!s || job.lastRun?.status !== "SUCCESS") return [];
  if (job.name === "sweeps") {
    const out = s.outbox as { delivered?: number; failed?: number } | undefined;
    return [`${n(s.refunded)} refunded`, `${n(s.escalated)} escalated`, ...(out ? [`${n(out.delivered)} outbox delivered`, ...(n(out.failed) ? [`${n(out.failed)} outbox failed`] : [])] : [])];
  }
  if (job.name === "retention") {
    return [`${n(s.evidenceFiles)} files removed`, `${n(s.personalDataEscrows)} escrows de-identified`, `${n(s.usersAnonymized)} users anonymised`];
  }
  return [];
}

const hoursAgo = (d: Date, now: number) => Math.max(0, Math.round((now - d.getTime()) / 3_600_000));

export async function JobsCard() {
  const jobs = await getJobStatuses();
  const now = Date.now();
  const overdueHours = OVERDUE_AFTER_MS / 3_600_000;
  return (
    <section className="card jobs-card" aria-labelledby="jobs-heading">
      <h2 id="jobs-heading">Scheduled jobs</h2>
      <ul className="jobs-list">
        {jobs.map((j) => {
          const b = BADGE[j.health];
          const nums = figures(j);
          return (
            <li key={j.name} className="jobs-item">
              <div className="jobs-head">
                <strong>{j.label}</strong>
                <small>{j.schedule}</small>
                <Badge tone={b.tone}>{b.label}</Badge>
              </div>
              <small>
                {j.lastRun ? (
                  <>
                    Last run <time dateTime={j.lastRun.startedAt.toISOString()}>{fmtDate(j.lastRun.startedAt)}</time>
                    {j.lastRun.trigger === "manual" ? " (manual)" : ""}
                    {nums.length > 0 && <> · {nums.join(" · ")}</>}
                    {j.lastRun.status === "STALE" && ` · started but never reported back after ${STALE_RUNNING_MS / 60_000} minutes; it may have timed out`}
                  </>
                ) : (
                  "No run recorded yet."
                )}
              </small>
              {j.lastRun?.status === "FAILED" && j.lastRun.error && <small className="jobs-error">Error: {j.lastRun.error}</small>}
              {j.lastRun && j.lastRun.errorCount > 0 && (
                <small className="jobs-error">
                  {j.lastRun.errorCount} {j.lastRun.errorCount === 1 ? "item" : "items"} failed and will be retried next run
                  {Array.isArray(j.lastRun.summary.errorSamples) && j.lastRun.summary.errorSamples[0] ? `: ${String(j.lastRun.summary.errorSamples[0])}` : ""}
                </small>
              )}
              {j.overdue && (
                <Banner tone="caution" title={j.lastSuccessAt ? `No successful run in ${hoursAgo(j.lastSuccessAt, now)} hours` : "This job has never succeeded"}>
                  {j.lastSuccessAt
                    ? `Last success ${fmtDate(j.lastSuccessAt)}. It should run ${j.schedule}; warning after ${overdueHours} hours.`
                    : `It should run ${j.schedule}. Check the cron configuration and CRON_SECRET.`}
                </Banner>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
