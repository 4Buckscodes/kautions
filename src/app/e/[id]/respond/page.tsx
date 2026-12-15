import { loadPartyView } from "../party";
import { PartyShell } from "../shell";
import { fmt, fmtDate } from "@/components/ui";
import { Badge, Banner, Money, slotLabel, SplitBar, timeLeft } from "@/components/kautions";
import { EvidenceTabs, type EvidenceArea } from "@/components/evidence-tabs";
import { RespondForm } from "./respond-form";
import { linkCode } from "@/core/access";

export const dynamic = "force-dynamic";

export default async function RespondPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ t?: string }> }) {
  const { id } = await params;
  const { t } = await searchParams;
  const { graph, role, token, userId, claimId } = await loadPartyView(id, t, true);
  const { escrow, profile } = graph;
  const lx = profile.lexicon;
  const cur = escrow.currency;
  const claim = claimId ? graph.claims.find((c) => c.id === claimId) : graph.claims[0];
  if (!claim)
    return (
      <PartyShell title="No claim">
        <Banner tone="positive" title="There is no claim on your deposit." />
      </PartyShell>
    );

  const ev = graph.evidence;
  const slots = Array.from(new Set([...profile.evidence_schema.checkin_required_slots, ...profile.evidence_schema.checkout_required_slots]));
  const checkin = graph.inspections.find((i) => i.record_type === "CHECK_IN");
  const defects = ((checkin?.payload as { custom_fields?: Record<string, unknown> })?.custom_fields?.pre_existing_defects as string[] | undefined) ?? [];
  const claimEv = ev.filter((e) => e.phase === "CLAIM");
  const canRespond = role === "payer" && claim.state === "FILED" && escrow.state === "CLAIM_PENDING_RESPONSE";
  const released = graph.transactions.filter((tx) => tx.txType === "PARTIAL_RELEASE").reduce((s, tx) => s + tx.amountKobo, 0);
  const side = (e: (typeof ev)[number] | undefined) =>
    e ? { url: e.url, contentType: e.content_type, time: fmtDate(e.captured_at), hash: e.sha256, purged: e.purged } : null;
  const areas: EvidenceArea[] = slots.map((slot) => ({
    key: slot,
    label: slotLabel(slot),
    before: side(ev.find((e) => e.slot_key === slot && e.phase === "CHECK_IN")),
    after: side(ev.find((e) => e.slot_key === slot && e.phase === "CHECK_OUT")),
  }));

  return (
    <PartyShell kicker={`Claim filed · ${fmtDate(claim.createdAt)}`} title="Judge it yourself." sub={`The same spots, photographed at ${lx.checkin_event} and ${lx.checkout_event}. Neither photo can be changed.`}>
      {role === "payer" && <Banner tone="neutral" icon="message" title="Same code as in your SMS?" aside={<code className="link-code">{linkCode(id, userId)}</code>}>Then this page is genuine.</Banner>}
      {released > 0 && (
        <section className="card">
          <SplitBar leftAmount={released} rightAmount={claim.claimedAmountKobo} leftLabel="already back to you" rightLabel="held until this is settled" currency={cur} />
        </section>
      )}

      <section className="card stack">
        <div className="figure-row">
          <h2 className="section-title">What they’re claiming</h2>
          <Money amount={claim.claimedAmountKobo} currency={cur} />
        </div>
        <div className="chips">
          <Badge>{claim.reason_label}</Badge>
          {claim.quote_outstanding && <Badge tone="caution">Repair quote not provided</Badge>}
        </div>
        <p className="caption" style={{ fontSize: "0.85rem", margin: 0 }}>
          “{claim.description}”
        </p>
      </section>

      <EvidenceTabs areas={areas} beforeLabel={lx.checkin_event} afterLabel={lx.checkout_event} note={defects.length ? defects.join("; ") : undefined} noteTitle={`Noted at ${lx.checkin_event}:`} />

      {claimEv.length > 0 && (
        <section className="card stack">
          <h2 className="section-title">Their attachments</h2>
          <div className="compare">
            {claimEv.map((e) => (
              <figure key={e.id}>
                {e.purged || !e.url ? (
                  <div className="empty-media">Removed after the retention period</div>
                ) : e.content_type === "application/pdf" ? (
                  <a href={e.url}>Open PDF</a>
                ) : e.content_type.startsWith("video/") ? (
                  <video src={e.url} controls preload="metadata" />
                ) : (
                  <img src={e.url} alt={slotLabel(e.slot_key)} loading="lazy" />
                )}
                <figcaption>{slotLabel(e.slot_key)}</figcaption>
              </figure>
            ))}
          </div>
        </section>
      )}

      {canRespond ? (
        <>
          <Banner tone="caution" icon="clock" title={`${timeLeft(claim.responseDeadlineAt)} to respond`}>
            No reply by {fmtDate(claim.responseDeadlineAt)}? It goes to a Kautions mediator. Silence never pays the {lx.deposit_holder.toLowerCase()}.
          </Banner>
          <RespondForm escrowId={id} claimId={claim.id} token={token} amount={fmt(claim.claimedAmountKobo, cur)} holderLabel={lx.deposit_holder} shortLink={!!claimId} />
        </>
      ) : (
        <Banner tone={claim.state === "ACCEPTED_BY_PAYER" ? "positive" : "neutral"} icon={claim.state === "ACCEPTED_BY_PAYER" ? "check" : "scale"}
          title={claim.state === "CONTESTED_BY_PAYER" || claim.state === "ESCALATED_SILENCE" ? "A Kautions mediator is reviewing the photos" : `This claim is ${claim.state.replace(/_/g, " ").toLowerCase()}.`}>
          {claim.state === "CONTESTED_BY_PAYER" || claim.state === "ESCALATED_SILENCE" ? "You’ll get an SMS with the decision and the reasons." : undefined}
        </Banner>
      )}
    </PartyShell>
  );
}
