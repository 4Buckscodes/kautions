import { startInProcessWorker } from "./core/timers/in-process";

// On Vercel, functions are suspended between requests, so timers run from Vercel Cron and after() instead.
const defaultOn = process.env.VERCEL ? "false" : "true";
if ((process.env.RUN_WORKER_IN_PROCESS ?? defaultOn) === "true") {
  startInProcessWorker(Number(process.env.WORKER_INTERVAL_MS ?? 15_000));
}
