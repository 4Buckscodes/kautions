import Link from "next/link";
import { loadPartyView } from "./party";
import { PartyShell } from "./shell";
import { Badge, fmt, fmtDate, StateBadge } from "@/components/ui";
import { ClaimForm } from "./claim-form";
import { PayButton } from "./pay-button";

export const dynamic = "force-dynamic";

const ORDER = ["CREATED", "FUNDED", "ACTIVE_ENGAGEMENT", "CLAIM_WINDOW_OPEN", "CLAIM_PENDING_RESPONSE", "IN_MEDIATION", "SETTLED"];

export default async function EscrowHome({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ t?: string }> }) {
  const { id } = await params;
  const { t } = await searchParams;
  const { graph, role, token } = await loadPartyView(id, t);
  const { escrow, profile, subject } = graph;
  const lx = profile.lexicon;
  const me = role === "payer" ? lx.deposit_payer : lx.deposit_holder;
  const q = `?t=${encodeURIComponent(token)}`;
  const claim = graph.claims[0];
  const stateIdx = ["ADJUDICATED_AND_SETTLED", "REFUNDED_FULL"].includes(escrow.state) ? ORDER.length - 1 : ORDER.indexOf(escrow.state);

  const steps = [
    { key: "FUNDED", label: "Deposit secured by Kautions" },
    { key: "ACTIVE_ENGAGEMENT", label: `${lx.checkin_event} recorded` },
    { key: "CLAIM_WINDOW_OPEN", label: `${lx.checkout_event} recorded · claim window open` },
    { key: "CLAIM_PENDING_RESPONSE", label: "Claim filed" },
    { key: "IN_MEDIATION", label: "Kautions mediation" },
    { key: "SETTLED", label: escrow.state === "REFUNDED_FULL" ? "Fully refunded" : "Settled" },
  ].filter((s) => {
    if (s.key === "CLAIM_PENDING_RESPONSE" || s.key === "IN_MEDIATION") return !!claim && (s.key !== "IN_MEDIATION" || graph.disputes.length > 0);
    return true;
  });

  return (
    <PartyShell title={subject?.title ?? lx.subject} sub={`${subject?.city ?? ""} · You are the ${me}`}>
      <section className="card">
        <div className="row" style={{ justifyContent: "space-between" }}>
          <small>Held by Kautions</small>
          <StateBadge state={escrow.state} />
        </div>
        <div className="big-amount">{fmt(escrow.held_balance_kobo, escrow.currency)}</div>
        <dl className="kv">
          <dt>Caution deposit</dt>
          <dd>{fmt(escrow.amount_kobo, escrow.currency)}</dd>
          <dt>Kautions fee ({profile.lexicon.deposit_payer} pays)</dt>
          <dd>{fmt(escrow.fee_kobo, escrow.currency)}</dd>
          {escrow.claim_deadline_at && escrow.state === "CLAIM_WINDOW_OPEN" && (
            <>
              <dt>Auto-refund after</dt>
              <dd>{fmtDate(escrow.claim_deadline_at)}</dd>
            </>
          )}
        </dl>
      </section>

      {role === "payer" && escrow.state === "CREATED" && (
        <section className="card stack">
          <h2>Secure your caution deposit</h2>
          <p className="muted">
            Kautions holds it, not the {lx.deposit_holder}. Anything not claimed after {lx.checkout_event.toLowerCase()} comes straight back to you.
          </p>
          {graph.transactions.some((t) => t.txType === "COLLECTION" && t.status === "PENDING" && t.psspTxRef) ? (
            <div className="alert alert-info">Your payment is being confirmed. This page updates once the bank confirms it.</div>
          ) : null}
          <PayButton escrowId={id} token={token} label={`Pay ${fmt(escrow.amount_kobo + escrow.fee_kobo, escrow.currency)}`} />
        </section>
      )}
      {role === "holder" && escrow.state === "FUNDED" && (
        <Link className="btn" href={`/e/${id}/inspect${q}&phase=CHECK_IN`}>
          Record {lx.checkin_event}
        </Link>
      )}
      {role === "holder" && escrow.state === "ACTIVE_ENGAGEMENT" && (
        <Link className="btn" href={`/e/${id}/inspect${q}&phase=CHECK_OUT`}>
          Record {lx.checkout_event}
        </Link>
      )}
      {role === "holder" && escrow.state === "CLAIM_WINDOW_OPEN" && (
        <section className="card">
          <h2>File a claim</h2>
          <p className="muted">
            Only the amount you claim stays held. The rest goes back to the {lx.deposit_payer} the moment you file.
          </p>
          <ClaimForm escrowId={id} token={token} heldKobo={escrow.held_balance_kobo} currency={escrow.currency} reasons={profile.claim_reason_taxonomy} />
        </section>
      )}
      {role === "payer" && escrow.state === "CLAIM_PENDING_RESPONSE" && claim && (
        <section className="card">
          <h2>The {lx.deposit_holder} has filed a claim</h2>
          <p>
            <strong>{fmt(claim.claimedAmountKobo, escrow.currency)}</strong> for <em>{claim.reason_label}</em>. Respond by{" "}
            {fmtDate(claim.responseDeadlineAt)}.
          </p>
          <Link className="btn" href={`/e/${id}/respond${q}`}>
            Review evidence &amp; respond
          </Link>
        </section>
      )}
      {claim && (
        <section className="card">
          <h2>Claim</h2>
          <dl className="kv">
            <dt>Reason</dt>
            <dd>{claim.reason_label}</dd>
            <dt>Claimed</dt>
            <dd>{fmt(claim.claimedAmountKobo, escrow.currency)}</dd>
            <dt>Status</dt>
            <dd>
              <Badge tone={claim.state === "FILED" ? "warn" : "neutral"}>{claim.state.replace(/_/g, " ").toLowerCase()}</Badge>
            </dd>
          </dl>
          {graph.disputes[0]?.resolvedAt && (
            <p style={{ marginTop: "0.75rem" }}>
              Mediator decision: {lx.deposit_holder} {fmt(graph.disputes[0].awardedHolderKobo ?? 0, escrow.currency)} · {lx.deposit_payer}{" "}
              {fmt(graph.disputes[0].refundedPayerKobo ?? 0, escrow.currency)}
            </p>
          )}
        </section>
      )}

      <section className="card">
        <h2>Progress</h2>
        <ol className="timeline">
          {steps.map((s) => {
            const idx = ORDER.indexOf(s.key);
            const cls = idx < stateIdx || (s.key === "SETTLED" && stateIdx === ORDER.length - 1) ? "done" : idx === stateIdx ? "current" : "";
            return (
              <li key={s.key} className={cls}>
                <span className="dot" />
                <span>{s.label}</span>
              </li>
            );
          })}
        </ol>
      </section>
    </PartyShell>
  );
}
