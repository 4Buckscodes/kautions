import { startInProcessWorker } from "./core/timers/in-process";

if ((process.env.RUN_WORKER_IN_PROCESS ?? "true") === "true") {
  startInProcessWorker(Number(process.env.WORKER_INTERVAL_MS ?? 15_000));
}
