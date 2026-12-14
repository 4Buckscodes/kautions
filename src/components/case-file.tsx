import type { ReactNode } from "react";
import Link from "next/link";
import { inArray } from "drizzle-orm";
import { getDb } from "@/core/db/client";
import { users } from "@/core/db/schema";
import type { getEscrowGraph } from "@/core/escrow/queries";
import { Badge, fmt, fmtDate, humanize, StateBadge } from "@/components/ui";
import { RedispatchButton } from "@/app/ops/escrows/[id]/redispatch-button";
import { AdjudicationForm, type AdjudicationInput } from "@/app/ops/escrows/[id]/adjudication-form";
import { HoldControl } from "@/app/ops/escrows/[id]/hold-control";
import type { ActionResult } from "@/app/ops/actions";

export type EscrowGraph = Awaited<ReturnType<typeof getEscrowGraph>>;
export type Operator = { id: string; fullName: string; role: string };

export async function loadOperators(): Promise<Operator[]> {
  return getDb()
    .select({ id: users.id, fullName: users.fullName, role: users.role })
    .from(users)
    .where(inArray(users.role, ["OPERATOR", "SENIOR_OPERATOR", "ADMIN"]));
}

/**
 * The mediator's case file for one escrow: evidence comparison, claim, ledger, audit trail and
 * settlement. Rendered by the ops console and by a visitor's public demo mediator view.
 */
export async function CaseFile({
  graph,
  operators,
  back,
  adjudicate,
  showPartyLinks,
  showRedispatch,
  showRetentionControls = false,
  aside,
}: {
  graph: EscrowGraph;
  operators: Operator[];
  back: { href: string; label: string };
  /** Bound server action that settles the open dispute; omit to hide the settlement form. */
  adjudicate?: (disputeId: string) => (input: AdjudicationInput) => Promise<ActionResult>;
  showPartyLinks: boolean;
  showRedispatch: boolean;
  showRetentionControls?: boolean;
  aside?: ReactNode;
}) {
  const { escrow, profile, subject } = graph;
  const lx = profile.lexicon;
  const cur = escrow.currency;
  const claim = graph.claims[0];
  const dispute = graph.disputes[0];
  const ev = graph.evidence;
  const checkin = graph.inspections.find((i) => i.record_type === "CHECK_IN");
  const checkout = graph.inspections.find((i) => i.record_type === "CHECK_OUT");
  const checkinFields = ((checkin?.payload as { custom_fields?: Record<string, unknown> })?.custom_fields ?? {}) as Record<string, unknown>;
  const checkoutFields = ((checkout?.payload as { custom_fields?: Record<string, unknown> })?.custom_fields ?? {}) as Record<string, unknown>;
  const slots = Array.from(new Set([...profile.evidence_schema.checkin_required_slots, ...profile.evidence_schema.checkout_required_slots]));
  const actorName = (uid: string | null) =>
    uid === escrow.payer_id ? lx.deposit_payer : uid === escrow.holder_id ? lx.deposit_holder : operators.find((o) => o.id === uid)?.fullName ?? (uid ? "user" : "system");

  const media = (e: (typeof ev)[number] | undefined, caption: string) => (
    <figure style={{ margin: 0 }}>
      {e?.purged ? (
        <div className="empty-media">
          Removed after
          <br />
          retention period
        </div>
      ) : e ? (
        e.content_type.startsWith("video/") ? (
          <video src={e.url!} controls preload="metadata" />
        ) : e.content_type === "application/pdf" ? (
          <a href={e.url!} target="_blank">
            Open PDF
          </a>
        ) : (
          <a href={e.url!} target="_blank">
            <img src={e.url!} alt={e.slot_key} loading="lazy" />
          </a>
        )
      ) : (
        <div className="empty-media">no capture</div>
      )}
      <figcaption>
        <small>
          {caption}
          {e && ` · ${fmtDate(e.captured_at)}`}
        </small>
        {e && <div className="verified">✓ sha256 {e.sha256.slice(0, 20)}…</div>}
      </figcaption>
    </figure>
  );

  return (
    <>
      <div>
        <small>
          <Link href={back.href}>{back.label}</Link>
        </small>
        <h1>{subject?.title}</h1>
        <div className="chips">
          <StateBadge state={escrow.state} />
          <Badge>
            {escrow.profile_id}@{escrow.profile_version}
          </Badge>
          {dispute?.openedReason === "PAYER_SILENCE" && <Badge tone="danger">{lx.deposit_payer} did not respond</Badge>}
          {dispute?.requiresSenior && <Badge tone="warn">Senior mediator required</Badge>}
          <Badge tone={graph.audit.chain.valid ? "ok" : "danger"}>Audit chain {graph.audit.chain.valid ? `verified (${graph.audit.chain.entries})` : "BROKEN"}</Badge>
          <Badge tone={graph.ledger.balanced ? "ok" : "danger"}>Ledger {graph.ledger.balanced ? "balanced" : "UNBALANCED"}</Badge>
        </div>
      </div>

      <div className="two-col">
        <div className="stack">
          <section className="card">
            <h2>
              {lx.checkin_event} vs {lx.checkout_event} evidence
            </h2>
            {Array.isArray(checkinFields.pre_existing_defects) && (checkinFields.pre_existing_defects as string[]).length > 0 && (
              <div className="alert alert-warn" style={{ marginBottom: "0.5rem" }}>
                <strong>Pre-existing defects noted at {lx.checkin_event}:</strong> {(checkinFields.pre_existing_defects as string[]).join("; ")}
              </div>
            )}
            {slots.map((slot) => (
              <div className="slot-compare" key={slot}>
                <div className="label">{humanize(slot)}</div>
                {media(ev.find((e) => e.slot_key === slot && e.phase === "CHECK_IN"), lx.checkin_event)}
                {media(ev.find((e) => e.slot_key === slot && e.phase === "CHECK_OUT"), lx.checkout_event)}
              </div>
            ))}
            <dl className="kv" style={{ marginTop: "0.75rem" }}>
              {Object.entries(checkinFields).map(([k, v]) => (
                <span key={k} style={{ display: "contents" }}>
                  <dt>
                    {humanize(k)} ({lx.checkin_event})
                  </dt>
                  <dd>{Array.isArray(v) ? v.join("; ") : String(v)}</dd>
                </span>
              ))}
              {Object.entries(checkoutFields).map(([k, v]) => (
                <span key={k} style={{ display: "contents" }}>
                  <dt>
                    {humanize(k)} ({lx.checkout_event})
                  </dt>
                  <dd>{Array.isArray(v) ? v.join("; ") : String(v)}</dd>
                </span>
              ))}
            </dl>
          </section>

          {claim && (
            <section className="card">
              <h2>Claim</h2>
              <dl className="kv">
                <dt>Reason</dt>
                <dd>
                  {claim.reason_label} {claim.quote_outstanding && <Badge tone="warn">quote not provided</Badge>}
                </dd>
                <dt>Claimed by {lx.deposit_holder}</dt>
                <dd>{fmt(claim.claimedAmountKobo, cur)}</dd>
                <dt>Filed</dt>
                <dd>{fmtDate(claim.createdAt)}</dd>
                <dt>State</dt>
                <dd>{claim.state}</dd>
              </dl>
              <p style={{ marginTop: "0.75rem" }}>
                <strong>{lx.deposit_holder}:</strong> “{claim.description}”
              </p>
              {claim.payerResponseText && (
                <p>
                  <strong>{lx.deposit_payer}:</strong> “{claim.payerResponseText}”
                </p>
              )}
              {ev.some((e) => e.phase === "CLAIM" || e.phase === "COUNTER") && (
                <div className="compare">
                  {ev
                    .filter((e) => e.phase === "CLAIM" || e.phase === "COUNTER")
                    .map((e) => (
                      <div key={e.id}>{media(e, `${e.phase === "CLAIM" ? lx.deposit_holder : lx.deposit_payer} · ${humanize(e.slot_key)}`)}</div>
                    ))}
                </div>
              )}
            </section>
          )}

          {graph.transactions.some((t) => t.status === "FAILED" && t.txType !== "COLLECTION") && (
            <section className="card stack">
              <h2>Failed payouts</h2>
              {graph.transactions
                .filter((t) => t.status === "FAILED" && t.txType !== "COLLECTION")
                .map((t) => (
                  <div key={t.id} className="alert alert-error">
                    <div className="row" style={{ justifyContent: "space-between", flexWrap: "wrap" }}>
                      <span>
                        <strong>{t.txType}</strong> {fmt(t.amountKobo, cur)} to {t.recipientId === escrow.payer_id ? lx.deposit_payer : lx.deposit_holder}: {t.failureReason}
                        {t.payoutAttempt > 0 && ` (attempt ${t.payoutAttempt + 1})`}
                      </span>
                      {showRedispatch && <RedispatchButton transactionId={t.id} escrowId={escrow.id} />}
                    </div>
                  </div>
                ))}
            </section>
          )}

          <section className="card">
            <h2>Ledger</h2>
            <table className="grid ledger-table">
              <thead>
                <tr>
                  <th>Transaction</th>
                  <th>Account</th>
                  <th>Dr / Cr</th>
                  <th className="num">Amount</th>
                </tr>
              </thead>
              <tbody>
                {graph.ledger.entries.map((le) => {
                  const tx = graph.transactions.find((t) => t.id === le.transactionId)!;
                  return (
                    <tr key={le.id}>
                      <td>
                        {tx.txType} <Badge tone={tx.status === "SUCCESS" ? "ok" : tx.status === "FAILED" ? "danger" : "warn"}>{tx.status}</Badge>
                      </td>
                      <td>
                        <code>{le.accountCode}</code>
                      </td>
                      <td>{le.direction}</td>
                      <td className="num">{fmt(le.amountKobo, cur)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <small>
              Σ debit {fmt(graph.ledger.totals.debit, cur)} · Σ credit {fmt(graph.ledger.totals.credit, cur)}
            </small>
          </section>

          <section className="card">
            <h2>Audit trail</h2>
            <table className="grid ledger-table">
              <tbody>
                {graph.audit.entries.map((a) => (
                  <tr key={a.id}>
                    <td style={{ whiteSpace: "nowrap" }}>{fmtDate(a.createdAt)}</td>
                    <td>{a.action}</td>
                    <td>{actorName(a.actorId)}</td>
                    <td>
                      {a.prevState ?? "∅"} → {a.newState}
                    </td>
                    <td>
                      <code>{a.payloadHash.slice(0, 12)}</code>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        </div>

        <div className="stack">
          <section className="card">
            <h2>Money</h2>
            <dl className="kv">
              <dt>Deposit</dt>
              <dd>{fmt(escrow.amount_kobo, cur)}</dd>
              <dt>Custody fee</dt>
              <dd>{fmt(escrow.fee_kobo, cur)}</dd>
              <dt>Held now</dt>
              <dd className="money">{fmt(escrow.held_balance_kobo, cur)}</dd>
              <dt>{lx.deposit_payer}</dt>
              <dd>{graph.payer.full_name}</dd>
              <dt>{lx.deposit_holder}</dt>
              <dd>{graph.holder.full_name}</dd>
              {escrow.claim_deadline_at && (
                <>
                  <dt>Claim deadline</dt>
                  <dd>{fmtDate(escrow.claim_deadline_at)}</dd>
                </>
              )}
            </dl>
          </section>

          {aside}
          <section className="card">
            <h2>Data retention</h2>
            {graph.retention.closed_at ? (
              <dl className="kv">
                <dt>Photos &amp; videos</dt>
                <dd>{graph.retention.evidence_removed_at ? `removed ${fmtDate(graph.retention.evidence_removed_at)}` : `removed after ${fmtDate(graph.retention.evidence_due_at)}`}</dd>
                <dt>Personal details &amp; free text</dt>
                <dd>{graph.retention.personal_data_removed_at ? `removed ${fmtDate(graph.retention.personal_data_removed_at)}` : `removed after ${fmtDate(graph.retention.personal_data_due_at)}`}</dd>
                <dt>Money records</dt>
                <dd>kept</dd>
                <dt>Legal hold</dt>
                <dd>{graph.retention.hold ? <Badge tone="warn">ON</Badge> : "none"}</dd>
              </dl>
            ) : (
              <small>The retention clock starts when this escrow closes.</small>
            )}
            {graph.retention.hold && graph.retention.hold_reason && <p style={{ marginTop: "0.5rem" }}>Reason: {graph.retention.hold_reason}</p>}
            {showRetentionControls && !graph.retention.personal_data_removed_at && (
              <div style={{ marginTop: "0.75rem" }}>
                <HoldControl escrowId={escrow.id} held={graph.retention.hold} />
              </div>
            )}
          </section>
          {dispute && !dispute.resolvedAt && escrow.state === "IN_MEDIATION" && adjudicate && (
            <AdjudicationForm
              submit={adjudicate(dispute.id)}
              heldKobo={escrow.held_balance_kobo}
              currency={cur}
              holderLabel={lx.deposit_holder}
              payerLabel={lx.deposit_payer}
              requiresSenior={dispute.requiresSenior}
              operators={operators}
              mediationDueAt={new Date(new Date(dispute.createdAt).getTime() + profile.time_windows.mediation_sla_hours * 3_600_000).toISOString()}
            />
          )}
          {dispute?.resolvedAt && (
            <section className="card">
              <h2>Decision</h2>
              <p>
                <Badge tone="ok">{dispute.decision}</Badge> by {actorName(dispute.mediatorId)} on {fmtDate(dispute.resolvedAt)}
              </p>
              <dl className="kv">
                <dt>{lx.deposit_holder}</dt>
                <dd>{fmt(dispute.awardedHolderKobo ?? 0, cur)}</dd>
                <dt>{lx.deposit_payer}</dt>
                <dd>{fmt(dispute.refundedPayerKobo ?? 0, cur)}</dd>
              </dl>
              <p style={{ marginTop: "0.5rem" }}>{dispute.rationale}</p>
            </section>
          )}

          {showPartyLinks && graph.links && (
            <section className="card">
              <h2>Party links</h2>
              <small>Sent by SMS. Shown here for the demo.</small>
              <div className="stack" style={{ marginTop: "0.5rem" }}>
                <a href={graph.links.holder} target="_blank">
                  Open as {lx.deposit_holder} ↗
                </a>
                <a href={graph.links.payer} target="_blank">
                  Open as {lx.deposit_payer} ↗
                </a>
              </div>
            </section>
          )}
        </div>
      </div>
    </>
  );
}
