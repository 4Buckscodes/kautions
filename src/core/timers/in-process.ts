import { runAllSweeps } from "./sweeps";
import { log } from "../util/log";

const g = globalThis as unknown as { __kautionsWorker?: NodeJS.Timeout };

/** Dev/demo convenience: run timer sweeps + outbox delivery inside the web server process. */
export function startInProcessWorker(intervalMs: number): void {
  if (g.__kautionsWorker) return;
  let running = false;
  g.__kautionsWorker = setInterval(async () => {
    if (running) return;
    running = true;
    try {
      const r = await runAllSweeps();
      if (r.refunded || r.escalated || r.outbox.failed) log.info("worker.tick", r);
    } catch (err) {
      log.error("worker.tick_failed", { error: (err as Error).message });
    } finally {
      running = false;
    }
  }, intervalMs);
  g.__kautionsWorker.unref?.();
  log.info("worker.in_process_started", { intervalMs });
}
