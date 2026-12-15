import Link from "next/link";
import { loadPartyView } from "./party";
import { PartyShell } from "./shell";
import { fmt, fmtDate, StateBadge } from "@/components/ui";
import { Banner, Icon, Money, slotLabel, SplitBar, Timeline, timeLeft, type Step } from "@/components/kautions";
import { SplitExplainer } from "@/components/kautions-client";
import { ClaimForm } from "./claim-form";
import { PayButton } from "./pay-button";
import { linkCode } from "@/core/access";
import { EvidenceTabs, type EvidenceArea } from "@/components/evidence-tabs";
import { demoPhotoSource } from "@/demo-photo";

export const dynamic = "force-dynamic";

const ORDER = ["CREATED", "FUNDED", "ACTIVE_ENGAGEMENT", "CLAIM_WINDOW_OPEN", "CLAIM_PENDING_RESPONSE", "IN_MEDIATION", "SETTLED"];
const firstName = (full: string | undefined, fallback: string) => full?.trim().split(/\s+/)[0] || fallback;
const initials = (full: string | undefined) =>
  (full ?? "")
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join("") || "?";

export default async function EscrowHome({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ t?: string }> }) {
  const { id } = await params;
  const { t } = await searchParams;
  const { graph, role, token, userId } = await loadPartyView(id, t);
  const { escrow, profile, subject } = graph;
  const lx = profile.lexicon;
  const cur = escrow.currency;
  const me = role === "payer" ? lx.deposit_payer : lx.deposit_holder;
  const q = `?t=${encodeURIComponent(token)}`;
  const claim = graph.claims[0];
  const dispute = graph.disputes[0];
  const holderName = (graph.holder as { full_name?: string }).full_name;
  const payerName = (graph.payer as { full_name?: string }).full_name;
  const holderFirst = firstName(holderName, `the ${lx.deposit_holder}`);
  const areas = profile.evidence_schema.checkin_required_slots.length;
  const claimHours = profile.time_windows.claim_window_hours;
  const released = graph.transactions.filter((tx) => tx.txType === "PARTIAL_RELEASE").reduce((s, tx) => s + tx.amountKobo, 0);
  const settled = ["ADJUDICATED_AND_SETTLED", "REFUNDED_FULL"].includes(escrow.state);
  const stateIdx = settled ? ORDER.length - 1 : ORDER.indexOf(escrow.state);
  const paymentPending = graph.transactions.some((tx) => tx.txType === "COLLECTION" && tx.status === "PENDING" && tx.psspTxRef);

  // Design D: the guest's first screen, before payment.
  if (role === "payer" && escrow.state === "CREATED") {
    const firstSteps: Step[] = [
      { label: "Today · You pay", detail: `Your deposit is locked with Kautions. Not with ${holderFirst}.`, state: "current" },
      { label: lx.checkin_event, detail: `${holderFirst} photographs ${areas} areas. Each photo is sealed the moment it’s taken.`, state: "upcoming" },
      { label: lx.checkout_event, detail: `The same ${areas} areas again, so any change is plain to see.`, state: "upcoming" },
      { label: `${claimHours} hours later · Money back`, detail: `No claim? ${fmt(escrow.amount_kobo, cur)} returns to you automatically.`, state: "upcoming" },
    ];
    return (
      <PartyShell
        kicker={`${lx.deposit_payer} · caution deposit`}
        title={`Hi ${firstName(payerName, "there")}, your ${fmt(escrow.amount_kobo, cur)} comes back to you.`}
        sub={`Kautions holds it for the stay, not ${holderFirst}. If the place is left as you found it, it’s yours again ${claimHours} hours after you leave.`}
        photo={typeof subject?.attributes.photo_url === "string" ? { url: demoPhotoSource(subject.attributes.photo_url), alt: `${subject.title}${subject.city ? `, ${subject.city}` : ""}` } : undefined}
        host={<section className="card host-line">
          <span className="avatar" aria-hidden>
            {initials(holderName)}
          </span>
          <div>
            <div className="caption">{holderName ?? `The ${lx.deposit_holder}`} is hosting you at</div>
            <div className="section-title">
              {subject?.title ?? lx.subject}
              {subject?.city ? `, ${subject.city}` : ""}
            </div>
          </div>
        </section>}
      >
        <section className="card stack" style={{ gap: "var(--space-4)" }}>
          <div>
            <div className="caption">You pay today</div>
            <Money amount={escrow.amount_kobo + escrow.fee_kobo} currency={cur} size="xl" />
          </div>
          <div className="stack" style={{ gap: "var(--space-2)" }}>
            <div className="figure-row">
              <span>Caution deposit · refundable</span>
              <Money amount={escrow.amount_kobo} currency={cur} />
            </div>
            <div className="figure-row">
              <span>Kautions fee (the {lx.deposit_payer.toLowerCase()} pays)</span>
              <Money amount={escrow.fee_kobo} currency={cur} tone="muted" />
            </div>
          </div>
          <Banner tone="caution" icon="lock" title={`${fmt(escrow.amount_kobo, cur)} locked with Kautions`}>
            {holderFirst} can’t touch it while it’s held.
          </Banner>
        </section>

        <Banner tone="neutral" icon="message" title="Same code as in your SMS?" aside={<code className="link-code">{linkCode(id, userId)}</code>}>
          Then this page is genuine.
        </Banner>

        {paymentPending && <Banner tone="neutral" icon="clock" title="Confirming your payment">This page updates once the bank confirms it.</Banner>}

        <section className="stack" style={{ gap: "var(--space-4)" }}>
          <h2 className="section-title">How it comes back to you</h2>
          <Timeline steps={firstSteps} />
        </section>

        <section className="card stack" style={{ gap: "var(--space-3)" }}>
          <h2 className="section-title">And if something breaks?</h2>
          <p className="caption" style={{ fontSize: "0.85rem", lineHeight: 1.45 }}>
            Drag to see it. Only the amount claimed stays locked. The rest comes back to you the same minute.
          </p>
          <SplitExplainer deposit={escrow.amount_kobo} currency={cur} payerLabel={lx.deposit_payer} />
        </section>

        <section className="stack" style={{ gap: "var(--space-4)" }}>
          <div className="promise">
            <Icon name="message" size={22} />
            <div>
              <strong>Silence never counts as yes</strong>
              <span>If you don’t reply to a claim, it goes to a mediator. {holderFirst} doesn’t win by default.</span>
            </div>
          </div>
          <div className="promise">
            <Icon name="scale" size={22} />
            <div>
              <strong>A neutral person decides</strong>
              <span>A Kautions mediator rules within {profile.time_windows.mediation_sla_hours} hours, using the photos.</span>
            </div>
          </div>
          <div className="promise">
            <Icon name="seal" size={22} />
            <div>
              <strong>Photos can’t be swapped</strong>
              <span>Each photo is sealed with a digital fingerprint the moment it’s taken.</span>
            </div>
          </div>
        </section>

        <div className="actions">
          <PayButton escrowId={id} token={token} label={`Lock ${fmt(escrow.amount_kobo + escrow.fee_kobo, cur)} with Kautions`} />
          <div className="caption">You confirm the payment on a secure checkout page.</div>
        </div>
      </PartyShell>
    );
  }

  const steps: Step[] = [
    { key: "FUNDED", label: "Deposit secured by Kautions" },
    { key: "ACTIVE_ENGAGEMENT", label: `${lx.checkin_event} recorded`, detail: `${areas} areas photographed and sealed` },
    { key: "CLAIM_WINDOW_OPEN", label: `${lx.checkout_event} recorded`, detail: escrow.claim_deadline_at ? `Claim window closes ${fmtDate(escrow.claim_deadline_at)}` : `${claimHours}-hour claim window` },
    { key: "CLAIM_PENDING_RESPONSE", label: "Claim filed", detail: claim ? `${fmt(claim.claimedAmountKobo, cur)} · ${claim.reason_label}` : undefined },
    { key: "IN_MEDIATION", label: "Kautions mediation", detail: `A neutral mediator decides within ${profile.time_windows.mediation_sla_hours} hours` },
    { key: "SETTLED", label: escrow.state === "REFUNDED_FULL" ? "Fully refunded" : "Settled" },
  ]
    .filter((s) => (s.key === "CLAIM_PENDING_RESPONSE" ? !!claim : s.key === "IN_MEDIATION" ? graph.disputes.length > 0 : true))
    .map((s) => ({ label: s.label, detail: s.detail, reached: ORDER.indexOf(s.key) <= stateIdx }))
    // Milestones reached are done; the first one not reached is what everyone is waiting on.
    .map((s, i, all) => ({ label: s.label, detail: s.detail, state: s.reached ? "done" : all.findIndex((x) => !x.reached) === i ? "current" : "upcoming" }) as Step);

  const claimPendingForPayer = role === "payer" && escrow.state === "CLAIM_PENDING_RESPONSE" && claim;
  const title = claimPendingForPayer
    ? `${holderFirst} made a claim. Your ${fmt(released, cur)} is already coming back.`
    : (subject?.title ?? lx.subject);
  const sub = claimPendingForPayer ? undefined : `${subject?.city ?? ""} · You are the ${me}`;
  const checkin = graph.inspections.find((i) => i.record_type === "CHECK_IN");
  const checkinFields = (checkin?.payload as { custom_fields?: Record<string, unknown> } | undefined)?.custom_fields ?? {};
  const defects = Array.isArray(checkinFields.pre_existing_defects) ? checkinFields.pre_existing_defects.filter((v): v is string => typeof v === "string") : [];
  const keycards = typeof checkinFields.keycard_count === "number" ? checkinFields.keycard_count : undefined;
  const recordAreas: EvidenceArea[] = profile.evidence_schema.checkin_required_slots.map((slot) => {
    const e = graph.evidence.find((x) => x.slot_key === slot && x.phase === "CHECK_IN");
    return { key: slot, label: slotLabel(slot), before: e ? { url: e.url, contentType: e.content_type, time: fmtDate(e.captured_at), hash: e.sha256, purged: e.purged } : null, after: null };
  });

  return (
    <PartyShell title={title} sub={sub} kicker={claimPendingForPayer ? `Claim filed · ${fmtDate(claim.createdAt)}` : undefined}>
      {claimPendingForPayer ? (
        <>
          <section className="card">
            <SplitBar leftAmount={released} rightAmount={escrow.held_balance_kobo} leftLabel="back to you now" rightLabel="held until this is settled" currency={cur} animate />
          </section>
          <section className="card stack">
            <div className="row" style={{ justifyContent: "space-between" }}>
              <h2 className="section-title">What they’re claiming</h2>
              <Money amount={claim.claimedAmountKobo} currency={cur} />
            </div>
            <div className="figure-row">
              <span>Reason</span>
              <span>{claim.reason_label}</span>
            </div>
            <p className="caption" style={{ fontSize: "0.85rem", margin: 0 }}>
              “{claim.description}”
            </p>
          </section>
          <Banner tone="caution" icon="clock" title={`${timeLeft(claim.responseDeadlineAt)} to respond`}>
            No reply? It goes to a mediator. You don’t lose by staying silent.
          </Banner>
          <div className="actions">
            <Link className="btn btn-lg" href={`/e/${id}/respond${q}`}>
              <Icon name="scale" size={20} /> Review the photos and respond
            </Link>
            <div className="caption">Contesting costs you nothing.</div>
          </div>
        </>
      ) : (
        <section className="card stack" style={{ gap: "var(--space-3)" }}>
          <div className="row" style={{ justifyContent: "space-between" }}>
            <span className="caption">Held by Kautions</span>
            <StateBadge state={escrow.state} />
          </div>
          <Money amount={escrow.held_balance_kobo} currency={cur} size="xl" />
          <div className="stack" style={{ gap: "var(--space-2)" }}>
            <div className="figure-row">
              <span>Caution deposit</span>
              <Money amount={escrow.amount_kobo} currency={cur} />
            </div>
            <div className="figure-row">
              <span>Kautions fee ({lx.deposit_payer} pays)</span>
              <Money amount={escrow.fee_kobo} currency={cur} tone="muted" />
            </div>
            {escrow.claim_deadline_at && escrow.state === "CLAIM_WINDOW_OPEN" && (
              <div className="figure-row">
                <span>{role === "payer" ? "Refunded automatically after" : "Claim window closes"}</span>
                <span>{fmtDate(escrow.claim_deadline_at)}</span>
              </div>
            )}
          </div>
        </section>
      )}

      {role === "holder" && escrow.state === "CREATED" && (
        <Banner tone="neutral" icon="clock" title={`Waiting for the ${lx.deposit_payer.toLowerCase()} to pay`}>
          You’ll get an SMS once the deposit is secured. Then you record the {lx.checkin_event}.
        </Banner>
      )}
      {role === "holder" && escrow.state === "FUNDED" && (
        <div className="actions">
          <Link className="btn btn-lg" href={`/e/${id}/inspect${q}&phase=CHECK_IN`}>
            <Icon name="camera" size={20} /> Record {lx.checkin_event}
          </Link>
          <div className="caption">Photograph {areas} areas. Takes about five minutes.</div>
        </div>
      )}
      {role === "holder" && escrow.state === "ACTIVE_ENGAGEMENT" && (
        <div className="actions">
          <Link className="btn btn-lg" href={`/e/${id}/inspect${q}&phase=CHECK_OUT`}>
            <Icon name="camera" size={20} /> Record {lx.checkout_event}
          </Link>
          <div className="caption">The same {areas} areas as the {lx.checkin_event}.</div>
        </div>
      )}
      {role === "holder" && escrow.state === "CLAIM_WINDOW_OPEN" && (
        <section className="card stack">
          <h2 className="section-title">File a claim</h2>
          <p className="caption" style={{ fontSize: "0.85rem", margin: 0 }}>
            Only the amount you claim stays held. The rest goes back to the {lx.deposit_payer} the moment you file.
            {escrow.claim_deadline_at ? ` ${timeLeft(escrow.claim_deadline_at)} to file.` : ""}
          </p>
          <ClaimForm escrowId={id} token={token} heldKobo={escrow.held_balance_kobo} currency={cur} reasons={profile.claim_reason_taxonomy} />
        </section>
      )}
      {role === "holder" && escrow.state === "CLAIM_PENDING_RESPONSE" && claim && (
        <Banner tone="caution" icon="clock" title={`Waiting for the ${lx.deposit_payer.toLowerCase()}’s response`}>
          {fmt(released, cur)} has gone back to them. {fmt(claim.claimedAmountKobo, cur)} stays held. If they don’t reply by {fmtDate(claim.responseDeadlineAt)}, a Kautions mediator decides.
        </Banner>
      )}
      {escrow.state === "IN_MEDIATION" && (
        <Banner tone="neutral" icon="scale" title="A Kautions mediator is reviewing the photos">
          {fmt(escrow.held_balance_kobo, cur)} stays held until they decide. You’ll get an SMS with the decision and the reasons.
        </Banner>
      )}
      {settled && dispute?.resolvedAt && (
        <section className="card stack">
          <h2 className="section-title">The mediator’s decision</h2>
          <SplitBar
            leftAmount={dispute.awardedHolderKobo ?? 0}
            rightAmount={dispute.refundedPayerKobo ?? 0}
            leftTone="awarded"
            rightTone="returned"
            leftLabel={`to the ${lx.deposit_holder.toLowerCase()}`}
            rightLabel={`back to the ${lx.deposit_payer.toLowerCase()}`}
            currency={cur}
            size="md"
          />
          {dispute.rationale && <p className="caption" style={{ fontSize: "0.85rem", margin: 0 }}>“{dispute.rationale}”</p>}
        </section>
      )}

      {role === "payer" && checkin && (
        <section className="card stack" aria-labelledby="checkin-record-title">
          <h2 id="checkin-record-title" className="section-title">{lx.checkin_event} record</h2>
          <p className="caption" style={{ margin: 0 }}>A read-only copy, sealed when recorded. You can view it; you can’t change it.</p>
          <dl className="kv">
            {keycards !== undefined && <><dt>Keycards handed over</dt><dd>{keycards}</dd></>}
            <dt>Pre-existing defects</dt><dd>{defects.length ? defects.join("; ") : "None recorded"}</dd>
          </dl>
          <EvidenceTabs areas={recordAreas} beforeLabel={lx.checkin_event} afterLabel={lx.checkout_event} single />
        </section>
      )}

      <section className="card stack">
        <h2 className="section-title">Progress</h2>
        <Timeline steps={steps} />
      </section>
    </PartyShell>
  );
}
