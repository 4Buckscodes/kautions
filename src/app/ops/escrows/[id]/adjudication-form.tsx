"use client";
import { useEffect, useState, useTransition } from "react";
import type { ActionResult } from "../../actions";
import { formatMoney, Money, Select, SplitBar } from "@/components/kautions";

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
  /** Real ops: the signed-in operator decides; no picker. Omitted for the demo and the transitional shared login. */
  fixedMediator?: Op;
  mediationDueAt: string;
  renderedAt: number;
};

const ROLE: Record<string, string> = { OPERATOR: "Mediator", SENIOR_OPERATOR: "Senior mediator", ADMIN: "Admin" };

function timeLeft(deadline: string, now: number): { text: string; overdue: boolean; usedPct: number } {
  const ms = new Date(deadline).getTime() - now;
  if (ms <= 0) return { text: "Past SLA", overdue: true, usedPct: 100 };
  const h = Math.floor(ms / 3_600_000);
  const m = Math.floor((ms % 3_600_000) / 60_000);
  return { text: `${h}h ${m}m`, overdue: false, usedPct: 0 };
}

/**
 * Design F's decision panel. The award starts undecided: pre-filling the full claim nudged
 * mediators toward the holder, so the mediator must choose an outcome before confirming.
 */
export function AdjudicationForm(p: Props) {
  const eligible = p.operators.filter((o) => !p.requiresSenior || o.role !== "OPERATOR");
  const fixed = p.fixedMediator;
  const fixedBlocked = !!fixed && p.requiresSenior && fixed.role === "OPERATOR";
  const [picked, setMediator] = useState(eligible[0]?.id ?? "");
  const mediator = fixed ? (fixedBlocked ? "" : fixed.id) : picked;
  const [award, setAward] = useState<number | null>(null);
  const [rationale, setRationale] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; message: string } | null>(null);
  const [pending, start] = useTransition();
  const [now, setNow] = useState(p.renderedAt);
  useEffect(() => { setNow(Date.now()); const timer = setInterval(() => setNow(Date.now()), 60_000); return () => clearInterval(timer); }, []);
  const held = p.heldKobo;
  const step = Math.max(Math.round(held / 40 / 100) * 100, 100);
  const holderKobo = award === null ? 0 : Math.min(Math.max(award, 0), held);
  const payerKobo = held - holderKobo;
  const decision = award === null ? null : payerKobo === 0 ? "UPHELD_CLAIMANT" : holderKobo === 0 ? "DISMISSED_CLAIMANT" : "SPLIT_CUSTOM";
  const sla = timeLeft(p.mediationDueAt, now);
  const hasWhy = rationale.trim().length >= 10;
  const ready = decision !== null && hasWhy && !!mediator && !pending;
  const label = pending
    ? "Settling…"
    : fixedBlocked
      ? "Senior mediator required"
    : decision === null
      ? "Choose an outcome first"
      : !hasWhy
        ? "Add a rationale (10+ characters)"
        : "Confirm and release payouts";

  return (
    <section className="card stack" style={{ gap: "var(--space-4)" }} aria-labelledby="decide-title">
      <div className="stack" style={{ gap: "var(--space-2)" }}>
        <div className="figure-row">
          <h2 id="decide-title" className="section-title">
            Decision due
          </h2>
          <strong style={{ color: sla.overdue ? "var(--danger)" : "var(--positive)", fontVariantNumeric: "tabular-nums" }}>{sla.text}</strong>
        </div>
        <span className="caption">
          {p.requiresSenior ? "Senior mediator required" : "Standard mediator"} · due{" "}
          {new Date(p.mediationDueAt).toLocaleString("en-NG", { timeZone: "Africa/Lagos", dateStyle: "medium", timeStyle: "short" })}
        </span>
      </div>

      <div className="stack" style={{ gap: "var(--space-3)" }}>
        <div className="figure-row">
          <span style={{ fontWeight: 600, color: "var(--ink)" }}>Outcome</span>
          <span className="caption">
            <Money amount={held} currency={p.currency} size="sm" /> held
          </span>
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", gap: "6px" }}>
          <button type="button" className={`btn btn-secondary btn-sm${award === held ? " is-on" : ""}`} aria-pressed={award === held} onClick={() => setAward(held)}>
            Uphold
          </button>
          <button type="button" className={`btn btn-secondary btn-sm${award !== null && award === Math.round(held / 2) ? " is-on" : ""}`} aria-pressed={award !== null && award === Math.round(held / 2)} onClick={() => setAward(Math.round(held / 2))}>
            Split 50/50
          </button>
          <button type="button" className={`btn btn-secondary btn-sm${award === 0 ? " is-on" : ""}`} aria-pressed={award === 0} onClick={() => setAward(0)}>
            Dismiss
          </button>
        </div>
        <div className="k-slider">
          <div className="k-slider__head">
            <label htmlFor="award" className="k-slider__label">
              Award to the {p.holderLabel.toLowerCase()}
            </label>
            <output htmlFor="award" className="k-slider__value">
              {award === null ? "Not set" : formatMoney(holderKobo, p.currency)}
            </output>
          </div>
          <input
            id="award"
            className="k-slider__input"
            type="range"
            min={0}
            max={held}
            step={step}
            value={award ?? Math.round(held / 2)}
            aria-valuetext={award === null ? "Not set" : formatMoney(holderKobo, p.currency)}
            onChange={(e) => setAward(Number(e.target.value))}
          />
        </div>
        <label>
          Exact amount to the {p.holderLabel.toLowerCase()}
          <input
            inputMode="decimal"
            placeholder="Choose an outcome or type an amount"
            value={award === null ? "" : String(holderKobo / 100)}
            onChange={(e) => {
              const v = e.target.value.replace(/[^\d.]/g, "");
              setAward(v === "" ? null : Math.round(Number(v) * 100));
            }}
          />
        </label>
        {award !== null && (
          <SplitBar
            leftAmount={holderKobo}
            rightAmount={payerKobo}
            leftTone="awarded"
            rightTone="returned"
            leftLabel={`to the ${p.holderLabel.toLowerCase()}`}
            rightLabel={`refund to the ${p.payerLabel.toLowerCase()}`}
            currency={p.currency}
            size="md"
          />
        )}
        <div className="figure-row" style={{ padding: "10px 12px", borderRadius: "var(--radius-md)", background: "var(--surface-sunken)" }}>
          <span>Decision code</span>
          <code>{decision ?? "NOT SET"}</code>
        </div>
      </div>

      <label>
        Rationale · both parties will read this
        <textarea value={rationale} onChange={(e) => setRationale(e.target.value)} placeholder="What the photos show, and why this split is fair." />
      </label>

      {fixed ? (
        <div className="figure-row" style={{ padding: "10px 12px", borderRadius: "var(--radius-md)", background: "var(--surface-sunken)" }}>
          <span>Deciding as</span>
          <strong>
            {fixed.fullName} · {ROLE[fixed.role] ?? fixed.role}
          </strong>
        </div>
      ) : (
        <Select id="deciding-mediator" label="Deciding mediator" value={mediator} onChange={setMediator}
          options={eligible.map((o) => ({ value: o.id, label: `${o.fullName} · ${ROLE[o.role] ?? o.role}` }))} />
      )}
      {fixedBlocked && (
        <div className="alert alert-warn" role="status">
          This claim is above the escalation threshold, so only a senior mediator or an admin can decide it. Ask one to open this case.
        </div>
      )}

      {decision !== null && (
        <div className="stack" style={{ gap: "var(--space-2)", border: "1px solid var(--line)", borderRadius: "var(--radius-md)", padding: "12px 14px" }}>
          <span className="caption" style={{ fontWeight: 600, letterSpacing: "0.08em" }}>
            WILL POST TO LEDGER
          </span>
          <div className="figure-row">
            <code>PAYOUT_HOLDER</code>
            <Money amount={holderKobo} currency={p.currency} size="sm" />
          </div>
          <div className="figure-row">
            <code>PAYOUT_PAYER</code>
            <Money amount={payerKobo} currency={p.currency} size="sm" />
          </div>
        </div>
      )}

      {msg && (
        <div className={`alert ${msg.ok ? "alert-ok" : "alert-error"}`} role={msg.ok ? "status" : "alert"}>
          {msg.message}
        </div>
      )}
      <div className="actions">
        <button
          className="btn btn-lg"
          disabled={!ready}
          onClick={() =>
            decision &&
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
          {label}
        </button>
        <span className="caption">Payouts release once confirmed. This decision is final and written to the audit chain.</span>
      </div>
    </section>
  );
}
