import type { ReactNode } from "react";
import Link from "next/link";
import { inArray } from "drizzle-orm";
import { getDb } from "@/core/db/client";
import { users } from "@/core/db/schema";
import type { getEscrowGraph } from "@/core/escrow/queries";
import { Badge, fmt, fmtDate, humanize, StateBadge, stateLabel } from "@/components/ui";
import { Money, slotLabel, Timeline, type Step } from "@/components/kautions";
import { EvidenceTabs, type EvidenceArea } from "@/components/evidence-tabs";
import { RedispatchButton } from "@/app/ops/escrows/[id]/redispatch-button";
import { AdjudicationForm, type AdjudicationInput } from "@/app/ops/escrows/[id]/adjudication-form";
import { HoldControl } from "@/app/ops/escrows/[id]/hold-control";
import type { ActionResult } from "@/app/ops/actions";
import { issuePartyAccessLink } from "@/core/party-access";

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
  decidingAs,
  back,
  adjudicate,
  showPartyLinks,
  showRedispatch,
  showRetentionControls = false,
  aside,
  queue,
}: {
  graph: EscrowGraph;
  operators: Operator[];
  /** The signed-in operator who will decide (real ops). Absent in the public demo and the transitional shared login, which pick from `operators`. */
  decidingAs?: Operator;
  back: { href: string; label: string };
  /** Bound server action that settles the open dispute; omit to hide the settlement form. */
  adjudicate?: (disputeId: string) => (input: AdjudicationInput) => Promise<ActionResult>;
  showPartyLinks: boolean;
  showRedispatch: boolean;
  showRetentionControls?: boolean;
  aside?: ReactNode;
  /** The review queue column (design F). Omitted in the public demo's single-case view. */
  queue?: ReactNode;
}) {
  const { escrow, profile, subject } = graph;
  const lx = profile.lexicon;
  const cur = escrow.currency;
  const partyLinks = showPartyLinks ? await Promise.all([
    issuePartyAccessLink({ kind: "system" }, escrow.id, "holder", "", undefined, false),
    issuePartyAccessLink({ kind: "system" }, escrow.id, "payer", "", undefined, false),
  ]) : null;
  const claim = graph.claims[0];
  const dispute = graph.disputes[0];
  const ev = graph.evidence;
  const checkin = graph.inspections.find((i) => i.record_type === "CHECK_IN");
  const checkout = graph.inspections.find((i) => i.record_type === "CHECK_OUT");
  const checkinFields = ((checkin?.payload as { custom_fields?: Record<string, unknown> })?.custom_fields ?? {}) as Record<string, unknown>;
  const checkoutFields = ((checkout?.payload as { custom_fields?: Record<string, unknown> })?.custom_fields ?? {}) as Record<string, unknown>;
  const defects = Array.isArray(checkinFields.pre_existing_defects) ? (checkinFields.pre_existing_defects as string[]) : [];
  const slots = Array.from(new Set([...profile.evidence_schema.checkin_required_slots, ...profile.evidence_schema.checkout_required_slots]));
  const actorName = (uid: string | null) =>
    uid === escrow.payer_id ? lx.deposit_payer : uid === escrow.holder_id ? lx.deposit_holder : operators.find((o) => o.id === uid)?.fullName ?? (uid ? "user" : "system");
  const side = (e: (typeof ev)[number] | undefined) =>
    e ? { url: e.url, contentType: e.content_type, time: fmtDate(e.captured_at), hash: e.sha256, purged: e.purged } : null;
  const areas: EvidenceArea[] = slots.map((slot) => ({
    key: slot,
    label: slotLabel(slot),
    before: side(ev.find((e) => e.slot_key === slot && e.phase === "CHECK_IN")),
    after: side(ev.find((e) => e.slot_key === slot && e.phase === "CHECK_OUT")),
  }));
  const extraEvidence = ev.filter((e) => e.phase === "CLAIM" || e.phase === "COUNTER");
  const settled = ["ADJUDICATED_AND_SETTLED", "REFUNDED_FULL"].includes(escrow.state);
  const order = ["CREATED", "FUNDED", "ACTIVE_ENGAGEMENT", "CLAIM_WINDOW_OPEN", "CLAIM_PENDING_RESPONSE", "IN_MEDIATION"];
  const at = settled ? order.length : order.indexOf(escrow.state);
  const caseSteps: Step[] = [
    { label: "Funded", i: 1 },
    { label: `${lx.checkin_event} sealed`, i: 2, detail: checkin ? fmtDate(checkin.server_ts) : undefined },
    { label: `${lx.checkout_event} sealed`, i: 3, detail: checkout ? fmtDate(checkout.server_ts) : undefined },
    { label: "Claim filed", i: 4, detail: claim ? fmt(claim.claimedAmountKobo, cur) : undefined },
    { label: "In mediation", i: 5 },
    { label: "Settled", i: 6 },
  ].map((s) => ({ label: s.label, detail: s.i === at && !settled ? "You are here" : s.detail, state: s.i < at || (settled && s.i <= at) ? "done" : s.i === at ? "current" : "upcoming" }) as Step);

  const decisionColumn = (
    <>
      {dispute && !dispute.resolvedAt && escrow.state === "IN_MEDIATION" && adjudicate && (
        <AdjudicationForm
          submit={adjudicate(dispute.id)}
          heldKobo={escrow.held_balance_kobo}
          currency={cur}
          holderLabel={lx.deposit_holder}
          payerLabel={lx.deposit_payer}
          requiresSenior={!!dispute.requiresSenior}
          operators={operators}
          fixedMediator={decidingAs}
          mediationDueAt={new Date(new Date(dispute.createdAt).getTime() + profile.time_windows.mediation_sla_hours * 3_600_000).toISOString()}
          renderedAt={Date.now()}
        />
      )}
      {dispute?.resolvedAt && (
        <section className="card stack">
          <h2 className="section-title">Decision</h2>
          <div className="chips">
            <Badge tone="ok">{dispute.decision}</Badge>
          </div>
          <span className="caption">
            By {actorName(dispute.mediatorId)} on {fmtDate(dispute.resolvedAt)}
          </span>
          <div className="figure-row">
            <span>To the {lx.deposit_holder.toLowerCase()}</span>
            <Money amount={dispute.awardedHolderKobo ?? 0} currency={cur} />
          </div>
          <div className="figure-row">
            <span>Back to the {lx.deposit_payer.toLowerCase()}</span>
            <Money amount={dispute.refundedPayerKobo ?? 0} currency={cur} />
          </div>
          {dispute.rationale && <p style={{ margin: 0 }}>“{dispute.rationale}”</p>}
        </section>
      )}
      {aside}
      <section className="card stack">
        <h2 className="section-title">Money</h2>
        <div className="figure-row">
          <span>Held now</span>
          <Money amount={escrow.held_balance_kobo} currency={cur} size="lg" />
        </div>
        <div className="figure-row">
          <span>Deposit</span>
          <Money amount={escrow.amount_kobo} currency={cur} />
        </div>
        <div className="figure-row">
          <span>Custody fee</span>
          <Money amount={escrow.fee_kobo} currency={cur} tone="muted" />
        </div>
        <div className="figure-row">
          <span>{lx.deposit_payer}</span>
          <span>{graph.payer.full_name}</span>
        </div>
        <div className="figure-row">
          <span>{lx.deposit_holder}</span>
          <span>{graph.holder.full_name}</span>
        </div>
        {escrow.claim_deadline_at && (
          <div className="figure-row">
            <span>Claim deadline</span>
            <span>{fmtDate(escrow.claim_deadline_at)}</span>
          </div>
        )}
      </section>
      <section className="card stack">
        <h2 className="section-title">Data retention</h2>
        {graph.retention.closed_at ? (
          <dl className="kv">
            <dt>Photos &amp; videos</dt>
            <dd>{graph.retention.evidence_removed_at ? `removed ${fmtDate(graph.retention.evidence_removed_at)}` : `removed after ${fmtDate(graph.retention.evidence_due_at)}`}</dd>
            <dt>Personal details &amp; free text</dt>
            <dd>{graph.retention.personal_data_removed_at ? `removed ${fmtDate(graph.retention.personal_data_removed_at)}` : `removed after ${fmtDate(graph.retention.personal_data_due_at)}`}</dd>
            <dt>Money records</dt>
            <dd>kept</dd>
            <dt>Legal hold</dt>
            <dd>{graph.retention.hold ? <Badge tone="warn">On</Badge> : "none"}</dd>
          </dl>
        ) : (
          <small>The retention clock starts when this escrow closes.</small>
        )}
        {graph.retention.hold && graph.retention.hold_reason && <p style={{ margin: 0 }}>Reason: {graph.retention.hold_reason}</p>}
        {showRetentionControls && !graph.retention.personal_data_removed_at && <HoldControl escrowId={escrow.id} held={graph.retention.hold} />}
      </section>
      {showPartyLinks && partyLinks && (
        <section className="card stack">
          <h2 className="section-title">Party links</h2>
          <small>Fresh, expiring demo/support links. Reissuing a link revokes the previous one.</small>
          <a href={partyLinks[0].url} target="_blank" rel="noopener">
            Open as {lx.deposit_holder} ↗
          </a>
          <a href={partyLinks[1].url} target="_blank" rel="noopener">
            Open as {lx.deposit_payer} ↗
          </a>
        </section>
      )}
    </>
  );

  return (
    <>
      <div className="stack" style={{ gap: "var(--space-2)" }}>
        <small>
          <Link href={back.href}>{back.label}</Link>
        </small>
        <div className="chips">
          <StateBadge state={escrow.state} />
          {claim?.payerResponseText && escrow.state === "IN_MEDIATION" && <Badge tone="warn">{lx.deposit_payer} contested</Badge>}
          {dispute?.openedReason === "PAYER_SILENCE" && <Badge tone="danger">{lx.deposit_payer} did not respond</Badge>}
          {dispute?.requiresSenior && <Badge tone="warn">Senior mediator required</Badge>}
          <Badge tone={graph.audit.chain.valid ? "ok" : "danger"}>Audit chain {graph.audit.chain.valid ? `verified · ${graph.audit.chain.entries}` : "BROKEN"}</Badge>
          <Badge tone={graph.ledger.balanced ? "ok" : "danger"}>Ledger {graph.ledger.balanced ? "balanced" : "UNBALANCED"}</Badge>
          <Badge>
            {escrow.profile_id}@{escrow.profile_version}
          </Badge>
        </div>
        <h1 style={{ margin: 0 }}>
          {subject?.title}
          {subject?.city ? ` · ${subject.city}` : ""}
        </h1>
        <div className="caption" style={{ fontSize: "0.85rem" }}>
          {lx.deposit_holder} <strong style={{ color: "var(--ink)" }}>{graph.holder.full_name}</strong> · {lx.deposit_payer}{" "}
          <strong style={{ color: "var(--ink)" }}>{graph.payer.full_name}</strong> · Deposit <strong style={{ color: "var(--ink)" }}>{fmt(escrow.amount_kobo, cur)}</strong> · {stateLabel(escrow.state)}
        </div>
      </div>

      <div className="console" style={queue ? undefined : { gridTemplateColumns: "minmax(0, 1fr) 380px" }}>
        {queue && <aside className="console-queue">{queue}</aside>}
        <div className="console-main">
          <section className="card stack">
            <div className="figure-row" style={{ flexWrap: "wrap" }}>
              <h2 className="section-title">
                Evidence · {lx.checkin_event} vs {lx.checkout_event}
              </h2>
              <span className="caption">Photos can’t be edited after capture. Hashes re-verified on upload.</span>
            </div>
            <EvidenceTabs
              areas={areas}
              beforeLabel={lx.checkin_event}
              afterLabel={lx.checkout_event}
              note={defects.length ? defects.join("; ") : undefined}
              noteTitle={`Noted by the ${lx.deposit_holder.toLowerCase()} at ${lx.checkin_event}:`}
            />
            {(Object.keys(checkinFields).length > 0 || Object.keys(checkoutFields).length > 0) && (
              <dl className="kv">
                {Object.entries(checkinFields).map(([k, v]) => (
                  <div key={`in-${k}`} style={{ display: "contents" }}>
                    <dt>
                      {humanize(k)} ({lx.checkin_event})
                    </dt>
                    <dd>{Array.isArray(v) ? v.join("; ") : String(v)}</dd>
                  </div>
                ))}
                {Object.entries(checkoutFields).map(([k, v]) => (
                  <div key={`out-${k}`} style={{ display: "contents" }}>
                    <dt>
                      {humanize(k)} ({lx.checkout_event})
                    </dt>
                    <dd>{Array.isArray(v) ? v.join("; ") : String(v)}</dd>
                  </div>
                ))}
              </dl>
            )}
          </section>

          {claim && (
            <div className="statements">
              <section className="card stack">
                <div className="figure-row">
                  <h2 className="section-title">{lx.deposit_holder}’s claim</h2>
                  <Money amount={claim.claimedAmountKobo} currency={cur} />
                </div>
                <div className="chips">
                  <Badge>{claim.reason_label}</Badge>
                  {claim.quote_outstanding && <Badge tone="warn">Quote not provided</Badge>}
                </div>
                <p style={{ margin: 0 }}>“{claim.description}”</p>
                <span className="caption">Filed {fmtDate(claim.createdAt)}</span>
              </section>
              <section className="card stack">
                <div className="figure-row">
                  <h2 className="section-title">{lx.deposit_payer}’s response</h2>
                  {claim.payerResponseText ? <Badge tone="warn">Contested</Badge> : <Badge>{humanize(claim.state.toLowerCase())}</Badge>}
                </div>
                <p style={{ margin: 0 }}>{claim.payerResponseText ? `“${claim.payerResponseText}”` : "No written response."}</p>
                {claim.respondedAt && <span className="caption">Responded {fmtDate(claim.respondedAt)}</span>}
              </section>
            </div>
          )}

          {extraEvidence.length > 0 && (
            <section className="card stack">
              <h2 className="section-title">Claim and counter evidence</h2>
              <div className="compare">
                {extraEvidence.map((e) => (
                  <figure key={e.id}>
                    {e.purged || !e.url ? (
                      <div className="empty-media">Removed after the retention period</div>
                    ) : e.content_type === "application/pdf" ? (
                      <a href={e.url} target="_blank" rel="noopener">
                        Open PDF
                      </a>
                    ) : e.content_type.startsWith("video/") ? (
                      <video src={e.url} controls preload="metadata" />
                    ) : (
                      <img src={e.url} alt={slotLabel(e.slot_key)} loading="lazy" />
                    )}
                    <figcaption>
                      {e.phase === "CLAIM" ? lx.deposit_holder : lx.deposit_payer} · {slotLabel(e.slot_key)}
                    </figcaption>
                  </figure>
                ))}
              </div>
            </section>
          )}

          <section className="card stack">
            <h2 className="section-title">Case timeline</h2>
            <Timeline steps={caseSteps} orientation="horizontal" />
          </section>

          {graph.transactions.some((t) => t.status === "FAILED" && t.txType !== "COLLECTION") && (
            <section className="card stack">
              <h2 className="section-title">Failed payouts</h2>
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

          <section className="card stack">
            <h2 className="section-title">Ledger</h2>
            <div className="table-wrap" tabIndex={0} role="region" aria-label="Ledger table">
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
                          <code>{tx.txType}</code> <Badge tone={tx.status === "SUCCESS" ? "ok" : tx.status === "FAILED" ? "danger" : "warn"}>{humanize(tx.status.toLowerCase())}</Badge>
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
            </div>
            <small>
              Σ debit {fmt(graph.ledger.totals.debit, cur)} · Σ credit {fmt(graph.ledger.totals.credit, cur)}
            </small>
          </section>

          <section className="card stack">
            <h2 className="section-title">Audit trail</h2>
            <div className="table-wrap" tabIndex={0} role="region" aria-label="Audit trail table">
              <table className="grid ledger-table">
                <tbody>
                  {graph.audit.entries.map((a) => (
                    <tr key={a.id}>
                      <td style={{ whiteSpace: "nowrap" }}>{fmtDate(a.createdAt)}</td>
                      <td>
                        <code>{a.action}</code>
                      </td>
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
            </div>
          </section>
        </div>
        <div className="console-side">{decisionColumn}</div>
      </div>
    </>
  );
}
