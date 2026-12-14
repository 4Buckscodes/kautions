"use client";
import { useState, useTransition } from "react";
import { retentionHoldAction } from "../../actions";

export function HoldControl({ escrowId, held }: { escrowId: string; held: boolean }) {
  const [reason, setReason] = useState("");
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<string | null>(null);
  return (
    <div className="stack">
      {!held && <input placeholder="Reason for the hold (e.g. regulator request)" value={reason} onChange={(e) => setReason(e.target.value)} />}
      <button
        className={`btn btn-sm ${held ? "btn-secondary" : ""}`}
        disabled={pending || (!held && reason.trim().length < 5)}
        onClick={() => start(async () => setMsg((await retentionHoldAction(escrowId, !held, reason)).message))}
      >
        {pending ? "Saving…" : held ? "Release hold" : "Place legal hold"}
      </button>
      {msg && <small>{msg}</small>}
    </div>
  );
}
