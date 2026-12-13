"use client";
import { useState, useTransition } from "react";
import { runSweepsAction } from "./actions";

export function RunSweepsButton() {
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<string | null>(null);
  return (
    <div className="row">
      {msg && <small>{msg}</small>}
      <button className="btn btn-secondary btn-sm" disabled={pending} onClick={() => start(async () => setMsg((await runSweepsAction()).message))}>
        {pending ? "Running…" : "Run timers now"}
      </button>
    </div>
  );
}
