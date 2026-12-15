import { beforeEach, describe, expect, it, vi } from "vitest";
import { eq, sql } from "drizzle-orm";
import { jobRuns, outboxEvents } from "@/core/db/schema";
import { getJobStatuses, pruneJobRuns, runTracked, safeErrorMessage, STALE_RUNNING_MS } from "@/core/jobs/runs";
import { runRetention } from "@/core/retention/job";
import { GET as cronSweeps } from "@/app/api/cron/sweeps/route";
import { GET as cronRetention } from "@/app/api/cron/retention/route";
import { log } from "@/core/util/log";
import { flushOutbox } from "@/core/outbox/outbox";
import { db, resetDatabase } from "./helpers";

const SECRET = "test-cron-secret-0123456789";
const authed = () => new Request("http://localhost/api/cron/x", { headers: { authorization: `Bearer ${SECRET}` } });
const rows = (job?: string) => db().select().from(jobRuns).where(job ? eq(jobRuns.jobName, job) : undefined);
const MIN = 60_000;
const HOUR = 3_600_000;

beforeEach(async () => {
  await resetDatabase();
  process.env.CRON_SECRET = SECRET;
});

describe("runTracked", () => {
  it("records SUCCESS with the summary and returns the result", async () => {
    const r = await runTracked("sweeps", "cron", async () => ({ refunded: 2, escalated: 1 }));
    expect(r).toEqual({ refunded: 2, escalated: 1 });
    const [row] = await rows("sweeps");
    expect(row).toMatchObject({ status: "SUCCESS", trigger: "cron", summaryJson: { refunded: 2, escalated: 1 }, error: null });
    expect(row!.finishedAt).toBeInstanceOf(Date);
  });

  it("records FAILED with a short, scrubbed error and re-throws", async () => {
    const msg = `connect failed postgres://user:hunter2@db.example/x Bearer abc.def-123 ${"x".repeat(2000)}`;
    await expect(runTracked("sweeps", "manual", async () => { throw new Error(msg); })).rejects.toThrow("connect failed");
    const [row] = await rows("sweeps");
    expect(row!.status).toBe("FAILED");
    expect(row!.trigger).toBe("manual");
    expect(row!.error!.length).toBeLessThanOrEqual(500);
    expect(row!.error).not.toContain("hunter2");
    expect(row!.error).not.toContain("abc.def-123");
    expect(safeErrorMessage("token kt_ops_abcdefghijk leaked")).not.toContain("kt_ops_abcdefghijk");
  });

  it("still runs the job when recording fails", async () => {
    await db().execute(sql`ALTER TABLE job_runs RENAME TO job_runs_gone`);
    const spy = vi.spyOn(log, "error").mockImplementation(() => undefined);
    try {
      const r = await runTracked("sweeps", "cron", async () => 42, () => ({}));
      expect(r).toBe(42);
      expect(spy.mock.calls.some((c) => c[0] === "job_runs.start_failed")).toBe(true);
    } finally {
      spy.mockRestore();
      await db().execute(sql`ALTER TABLE job_runs_gone RENAME TO job_runs`);
    }
  });
});

describe("job status for the console", () => {
  it("reports never_ran and overdue for a job with no rows", async () => {
    const jobs = await getJobStatuses();
    expect(jobs.map((j) => j.name)).toEqual(["sweeps", "retention"]);
    expect(jobs[0]).toMatchObject({ health: "never_ran", overdue: true, lastRun: null, lastSuccessAt: null });
  });

  it("flags healthy, then overdue after 26 hours", async () => {
    await runTracked("sweeps", "cron", async () => ({ refunded: 3, escalated: 0 }));
    const now = new Date();
    let [s] = await getJobStatuses(now);
    expect(s).toMatchObject({ health: "healthy", overdue: false });
    expect(s!.lastRun!.summary).toMatchObject({ refunded: 3 });
    [s] = await getJobStatuses(new Date(now.getTime() + 25 * HOUR));
    expect(s!.overdue).toBe(false);
    [s] = await getJobStatuses(new Date(now.getTime() + 27 * HOUR));
    expect(s!.overdue).toBe(true);
  });

  it("treats old RUNNING rows as unknown without rewriting them, and fresh ones as running", async () => {
    const now = new Date();
    await db().insert(jobRuns).values({ jobName: "sweeps", startedAt: new Date(now.getTime() - 6 * MIN) });
    let [s] = await getJobStatuses(now);
    expect(s).toMatchObject({ health: "unknown", lastRun: { status: "STALE" } });
    expect((await rows("sweeps"))[0]!.status).toBe("RUNNING"); // history untouched
    await db().update(jobRuns).set({ startedAt: new Date(now.getTime() - MIN) });
    [s] = await getJobStatuses(now);
    expect(s!.health).toBe("running");
  });

  it("shows a FAILED last run and keeps the earlier success for the overdue check", async () => {
    await runTracked("retention", "cron", async () => ({ errors: 0 }));
    await expect(runTracked("retention", "cron", async () => { throw new Error("boom"); })).rejects.toThrow();
    const s = (await getJobStatuses()).find((j) => j.name === "retention")!;
    expect(s).toMatchObject({ health: "failed", overdue: false, lastRun: { status: "FAILED", error: "boom" } });
  });

  it("shows retention runs with item errors as completed_with_errors", async () => {
    await runTracked("retention", "cron", async () => ({ errors: 2, errorSamples: ["a", "b"] }));
    const s = (await getJobStatuses()).find((j) => j.name === "retention")!;
    expect(s).toMatchObject({ health: "completed_with_errors", lastRun: { status: "SUCCESS", errorCount: 2 } });
  });
});

describe("cron routes", () => {
  it("return 401 without the secret and record nothing", async () => {
    expect((await cronSweeps(new Request("http://localhost/api/cron/sweeps"))).status).toBe(401);
    expect((await cronRetention(new Request("http://localhost/api/cron/retention", { headers: { authorization: "Bearer wrong" } }))).status).toBe(401);
    expect(await rows()).toHaveLength(0);
  });

  it("record a SUCCESS run for sweeps and retention", async () => {
    const a = await cronSweeps(authed());
    expect(a.status).toBe(200);
    const b = await cronRetention(authed());
    expect(b.status).toBe(200);
    const [sw] = await rows("sweeps");
    const [re] = await rows("retention");
    expect(sw).toMatchObject({ status: "SUCCESS", trigger: "cron" });
    expect(sw!.summaryJson).toMatchObject({ refunded: 0, escalated: 0 });
    expect(re).toMatchObject({ status: "SUCCESS", trigger: "cron" });
    expect(re!.summaryJson).toMatchObject({ errors: 0, evidenceFiles: 0, jobRunsDeleted: 0 });
  });
});

describe("outbox scheduling", () => {
  it("uses the database clock so immediately due rows are not skipped by app-clock skew or timestamp precision", async () => {
    const [row] = await db().insert(outboxEvents).values({ kind: "NOTIFICATION", eventType: "clock-test", payloadJson: { channel: "ops", text: "clock" } }).returning();
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2000-01-01T00:00:00Z"));
    try {
      expect(await flushOutbox()).toEqual({ delivered: 1, failed: 0 });
      expect((await db().select().from(outboxEvents).where(eq(outboxEvents.id, row!.id)))[0]).toMatchObject({ status: "DONE", attempts: 1 });
      const [retry] = await db().insert(outboxEvents).values({ kind: "NOTIFICATION", eventType: "clock-retry", payloadJson: { channel: "sms", user_id: "00000000-0000-4000-8000-000000000001", text: "clock" } }).returning();
      expect(await flushOutbox()).toEqual({ delivered: 0, failed: 1 });
      const failed = (await db().select().from(outboxEvents).where(eq(outboxEvents.id, retry!.id)))[0]!;
      expect(failed).toMatchObject({ status: "PENDING", attempts: 1 });
      expect(failed.nextAttemptAt.getFullYear()).toBeGreaterThan(2000);
    } finally { vi.useRealTimers(); }
  });
});

describe("pruning", () => {
  it("removes job runs older than 90 days, via pruneJobRuns and the retention job", async () => {
    const now = new Date();
    const old = new Date(now.getTime() - 91 * 86_400_000);
    const recent = new Date(now.getTime() - 89 * 86_400_000);
    await db().insert(jobRuns).values([
      { jobName: "sweeps", startedAt: old, status: "SUCCESS" },
      { jobName: "sweeps", startedAt: old, status: "FAILED" },
      { jobName: "sweeps", startedAt: recent, status: "SUCCESS" },
    ]);
    expect(await pruneJobRuns(now)).toBe(2);
    expect(await rows("sweeps")).toHaveLength(1);

    await db().insert(jobRuns).values({ jobName: "retention", startedAt: old, status: "SUCCESS" });
    const r = await runRetention({ now });
    expect(r.jobRunsDeleted).toBe(1);
    expect((await rows("retention")).length).toBe(0);
    expect(await rows("sweeps")).toHaveLength(1);
  });
});
