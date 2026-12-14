"use client";
import { useState, useTransition } from "react";
import type { ActionResult } from "../../actions";

type Op = { id: string; fullName: string; role: string };
export type AdjudicationInput = {
  mediator_id: string;
  decision: string;
  awarded_holder_kobo: number;
  refunded_payer_kobo: number;
  rationale: string;
};

type Props = {
  /** Server action that settles this dispute (bound to the dispute on the server). */
  submit: (input: AdjudicationInput) => Promise<ActionResult>;
  heldKobo: number;
  currency: string;
  holderLabel: string;
  payerLabel: string;
  requiresSenior: boolean;
  operators: Op[];
  mediationDueAt: string;
};

export function AdjudicationForm(p: Props) {
  const eligible = p.operators.filter((o) => !p.requiresSenior || o.role !== "OPERATOR");
  const [mediator, setMediator] = useState(eligible[0]?.id ?? "");
  const [holderMajor, setHolderMajor] = useState(String(p.heldKobo / 100));
  const [rationale, setRationale] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; message: string } | null>(null);
  const [pending, start] = useTransition();
  const fmt = (k: number) => new Intl.NumberFormat("en-NG", { style: "currency", currency: p.currency }).format(k / 100);

  const holderKobo = Math.min(Math.max(Math.round(Number(holderMajor || 0) * 100), 0), p.heldKobo);
  const payerKobo = p.heldKobo - holderKobo;
  const decision = payerKobo === 0 ? "UPHELD_CLAIMANT" : holderKobo === 0 ? "DISMISSED_CLAIMANT" : "SPLIT_CUSTOM";
  const overdue = new Date(p.mediationDueAt).getTime() < Date.now();

  return (
    <section className="card stack">
      <h2>Adjudicate</h2>
      <small className={overdue ? "" : "muted"} style={overdue ? { color: "var(--danger)" } : undefined}>
        Mediation SLA {overdue ? "breached" : "due"}: {new Date(p.mediationDueAt).toLocaleString("en-NG", { timeZone: "Africa/Lagos" })}
      </small>
      <label>
        Mediator
        <select value={mediator} onChange={(e) => setMediator(e.target.value)}>
          {eligible.map((o) => (
            <option key={o.id} value={o.id}>
              {o.fullName} ({o.role})
            </option>
          ))}
        </select>
      </label>
      <div className="row">
        <button type="button" className="btn btn-secondary btn-sm" onClick={() => setHolderMajor(String(p.heldKobo / 100))}>
          Uphold claim
        </button>
        <button type="button" className="btn btn-secondary btn-sm" onClick={() => setHolderMajor("0")}>
          Dismiss claim
        </button>
      </div>
      <label>
        Award to {p.holderLabel}
        <input inputMode="decimal" value={holderMajor} onChange={(e) => setHolderMajor(e.target.value.replace(/[^\d.]/g, ""))} />
      </label>
      <div className="split-bar" aria-hidden>
        <span style={{ width: `${(holderKobo / p.heldKobo) * 100}%` }} />
        <span style={{ width: `${(payerKobo / p.heldKobo) * 100}%` }} />
      </div>
      <dl className="kv">
        <dt>{p.holderLabel}</dt>
        <dd className="money">{fmt(holderKobo)}</dd>
        <dt>Refund {p.payerLabel}</dt>
        <dd className="money">{fmt(payerKobo)}</dd>
        <dt>Decision</dt>
        <dd>
          <code>{decision}</code>
        </dd>
      </dl>
      <label>
        Rationale (shared with both parties)
        <textarea value={rationale} onChange={(e) => setRationale(e.target.value)} placeholder="What the evidence shows and why this split is fair." />
      </label>
      {msg && <div className={`alert ${msg.ok ? "alert-ok" : "alert-error"}`}>{msg.message}</div>}
      <button
        className="btn"
        disabled={pending || !mediator || rationale.trim().length < 10}
        onClick={() =>
          start(async () =>
            setMsg(
              await p.submit({
                mediator_id: mediator,
                decision,
                awarded_holder_kobo: holderKobo,
                refunded_payer_kobo: payerKobo,
                rationale,
              }),
            ),
          )
        }
      >
        {pending ? "Settling…" : "Confirm Settlement & Release Payouts"}
      </button>
    </section>
  );
}
