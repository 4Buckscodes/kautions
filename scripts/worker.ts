// Standalone background worker for production: timer sweeps + outbox delivery.
import { closeDb } from "../src/core/db/client";
import { runAllSweeps } from "../src/core/timers/sweeps";
import { log } from "../src/core/util/log";

const interval = Number(process.env.WORKER_INTERVAL_MS ?? 15_000);
let stopping = false;
process.on("SIGINT", () => (stopping = true));
process.on("SIGTERM", () => (stopping = true));
log.info("worker.started", { interval });
while (!stopping) {
  try {
    const r = await runAllSweeps();
    if (r.refunded || r.escalated || r.outbox.delivered || r.outbox.failed) log.info("worker.tick", r);
  } catch (err) {
    log.error("worker.tick_failed", { error: (err as Error).message });
  }
  await new Promise((r) => setTimeout(r, interval));
}
await closeDb();
