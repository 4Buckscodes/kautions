type Level = "debug" | "info" | "warn" | "error";
const ORDER: Record<Level | "silent", number> = { debug: 10, info: 20, warn: 30, error: 40, silent: 100 };

function enabled(level: Level): boolean {
  const cfg = (process.env.LOG_LEVEL ?? "info") as Level | "silent";
  return ORDER[level] >= (ORDER[cfg] ?? 20);
}

function emit(level: Level, event: string, fields?: Record<string, unknown>) {
  if (!enabled(level)) return;
  const line = JSON.stringify({ ts: new Date().toISOString(), level, event, ...fields });
  (level === "error" || level === "warn" ? console.error : console.log)(line);
}

/** Structured JSON logs (stdout). */
export const log = {
  debug: (e: string, f?: Record<string, unknown>) => emit("debug", e, f),
  info: (e: string, f?: Record<string, unknown>) => emit("info", e, f),
  warn: (e: string, f?: Record<string, unknown>) => emit("warn", e, f),
  error: (e: string, f?: Record<string, unknown>) => emit("error", e, f),
  /** Human-readable block for demo output (e.g. ledger postings), still gated by LOG_LEVEL. */
  pretty: (text: string) => {
    if (enabled("info")) console.log(text);
  },
};
