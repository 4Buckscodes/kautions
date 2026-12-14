// Runs the timer sweeps on ordinary traffic, at most once a minute per instance and never twice at
// once across instances. Complements the scheduled cron job, which may run as rarely as daily.
import { getPool } from "../db/client";
import { runAllSweeps } from "./sweeps";
import { log } from "../util/log";

const LOCK_KEY = 727274002;
const MIN_INTERVAL_MS = 60_000;
const g = globalThis as unknown as { __kautionsLastSweep?: number };

export async function maybeRunSweeps(): Promise<void> {
  const now = Date.now();
  if (g.__kautionsLastSweep && now - g.__kautionsLastSweep < MIN_INTERVAL_MS) return;
  g.__kautionsLastSweep = now;
  const client = await getPool().connect();
  try {
    const { rows } = await client.query<{ ok: boolean }>("SELECT pg_try_advisory_lock($1) AS ok", [LOCK_KEY]);
    if (!rows[0]?.ok) return;
    try {
      const r = await runAllSweeps();
      if (r.refunded || r.escalated || r.payments.settled || r.payments.expired) log.info("sweeps.opportunistic", r);
    } finally {
      await client.query("SELECT pg_advisory_unlock($1)", [LOCK_KEY]);
    }
  } catch (err) {
    log.error("sweeps.opportunistic_failed", { error: (err as Error).message });
  } finally {
    client.release();
  }
}
