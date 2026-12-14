import { loadPartyView } from "../party";
import { PartyShell } from "../shell";
import { fmt, fmtDate } from "@/components/ui";
import { RespondForm } from "./respond-form";

export const dynamic = "force-dynamic";

const label = (s: string) => s.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());

export default async function RespondPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ t?: string }> }) {
  const { id } = await params;
  const { t } = await searchParams;
  const { graph, role, token } = await loadPartyView(id, t);
  const { escrow, profile } = graph;
  const lx = profile.lexicon;
  const claim = graph.claims[0];
  if (!claim) return <PartyShell title="No claim">{<div className="alert alert-ok">There is no claim on your deposit.</div>}</PartyShell>;

  const ev = graph.evidence;
  const slots = Array.from(new Set([...profile.evidence_schema.checkin_required_slots, ...profile.evidence_schema.checkout_required_slots]));
  const checkin = graph.inspections.find((i) => i.record_type === "CHECK_IN");
  const defects = ((checkin?.payload as { custom_fields?: Record<string, unknown> })?.custom_fields?.pre_existing_defects as string[] | undefined) ?? [];
  const claimEv = ev.filter((e) => e.phase === "CLAIM");
  const canRespond = role === "payer" && claim.state === "FILED" && escrow.state === "CLAIM_PENDING_RESPONSE";
  const released = graph.transactions.filter((tx) => tx.txType === "PARTIAL_RELEASE").reduce((s, tx) => s + tx.amountKobo, 0);
  const media = (e: (typeof ev)[number]) =>
    e.purged || !e.url ? (
      <div className="empty-media">Removed after retention period</div>
    ) : e.content_type.startsWith("video/") ? (
      <video src={e.url} controls preload="metadata" />
    ) : (
      <img src={e.url} alt={e.slot_key} loading="lazy" />
    );

  return (
    <PartyShell title="Claim on your deposit" sub={`Filed by the ${lx.deposit_holder} · ${fmtDate(claim.createdAt)}`}>
      <section className="card">
        <div className="big-amount">{fmt(claim.claimedAmountKobo, escrow.currency)}</div>
        <p>
          <strong>{claim.reason_label}</strong>
        </p>
        <p>“{claim.description}”</p>
        <dl className="kv">
          {released > 0 && (
            <>
              <dt>Already refunded to you</dt>
              <dd>{fmt(released, escrow.currency)}</dd>
            </>
          )}
          <dt>Respond by</dt>
          <dd>{fmtDate(claim.responseDeadlineAt)}</dd>
        </dl>
      </section>

      <div className="alert alert-info">
        If you don’t respond, the claim goes to a Kautions mediator. Silence never pays the {lx.deposit_holder} automatically.
      </div>

      <section className="card">
        <h2>
          {lx.checkin_event} vs {lx.checkout_event}
        </h2>
        {defects.length > 0 && (
          <div className="alert alert-warn" style={{ marginBottom: "0.75rem" }}>
            Noted at {lx.checkin_event}: {defects.join("; ")}
          </div>
        )}
        <div className="stack">
          {slots.map((slot) => {
            const a = ev.find((e) => e.slot_key === slot && e.phase === "CHECK_IN");
            const b = ev.find((e) => e.slot_key === slot && e.phase === "CHECK_OUT");
            return (
              <div key={slot}>
                <h3>{label(slot)}</h3>
                <div className="compare">
                  <figure>
                    {a ? media(a) : <div className="empty-media">none</div>}
                    <figcaption>{lx.checkin_event}</figcaption>
                  </figure>
                  <figure>
                    {b ? media(b) : <div className="empty-media">none</div>}
                    <figcaption>{lx.checkout_event}</figcaption>
                  </figure>
                </div>
              </div>
            );
          })}
        </div>
        {claimEv.length > 0 && (
          <>
            <h3 style={{ marginTop: "1rem" }}>Claim attachments</h3>
            <div className="compare">
              {claimEv.map((e) => (
                <figure key={e.id}>
                  {e.content_type === "application/pdf" && e.url ? <a href={e.url}>Open PDF</a> : media(e)}
                  <figcaption>{label(e.slot_key)}</figcaption>
                </figure>
              ))}
            </div>
          </>
        )}
      </section>

      {canRespond ? (
        <RespondForm escrowId={id} claimId={claim.id} token={token} amount={fmt(claim.claimedAmountKobo, escrow.currency)} holderLabel={lx.deposit_holder} />
      ) : (
        <div className="alert alert-ok">
          {claim.state === "CONTESTED_BY_PAYER" || claim.state === "ESCALATED_SILENCE"
            ? "A Kautions mediator is reviewing the evidence. You will get an SMS with the decision."
            : `This claim is ${claim.state.replace(/_/g, " ").toLowerCase()}.`}
        </div>
      )}
    </PartyShell>
  );
}
