"use client";
import { useState, useTransition } from "react";
import { redispatchAction } from "../../actions";

export function RedispatchButton({ transactionId, escrowId }: { transactionId: string; escrowId: string }) {
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<string | null>(null);
  return (
    <span className="row">
      <button className="btn btn-secondary btn-sm" disabled={pending} onClick={() => start(async () => setMsg((await redispatchAction(transactionId, escrowId)).message))}>
        {pending ? "Sending…" : "Re-dispatch payout"}
      </button>
      {msg && <small>{msg}</small>}
    </span>
  );
}
