import Link from "next/link";
import { after } from "next/server";
import { maybeRunSweeps } from "@/core/timers/opportunistic";
import { listOpsEscrows } from "@/core/escrow/queries";
import { ProfileRegistry } from "@/core/profiles/registry";
import { ESCROW_STATES } from "@/core/db/schema";
import { Badge, fmt, StateBadge } from "@/components/ui";
import { JobsCard } from "./jobs-card";
import { RunSweepsButton } from "./run-sweeps";
import { requireOpsPrincipal } from "./auth";

export const dynamic = "force-dynamic";

const SLA_TONE = { ok: "ok", due_soon: "warn", breached: "danger", none: "neutral" } as const;

export default async function OpsQueue({ searchParams }: { searchParams: Promise<{ profile_id?: string; state?: string }> }) {
  await requireOpsPrincipal();
  after(maybeRunSweeps); // opening the console also runs any overdue timers
  const sp = await searchParams;
  const profileId = sp.profile_id || undefined;
  const state = sp.state || undefined;
  const [items, profiles] = await Promise.all([listOpsEscrows({ profileId, state }), ProfileRegistry.listProfileIds()]);
  const counts = {
    mediation: items.filter((i) => i.escrow.state === "IN_MEDIATION").length,
    breached: items.filter((i) => i.aging.sla === "breached" || i.aging.payout_sla_breached).length,
    held: items.reduce((s, i) => s + i.escrow.held_balance_kobo, 0),
  };

  return (
    <>
      <div className="row" style={{ justifyContent: "space-between", flexWrap: "wrap" }}>
        <div>
          <h1>Escrow queue</h1>
          <small>
            {items.length} {items.length === 1 ? "escrow" : "escrows"} · {counts.mediation} in mediation · {counts.breached} past SLA · {fmt(counts.held)} held
          </small>
        </div>
        <RunSweepsButton />
      </div>

      <JobsCard />

      <form className="filters card" method="get">
        <label>
          Vertical profile
          <select name="profile_id" defaultValue={profileId ?? ""}>
            <option value="">All verticals</option>
            {profiles.map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </select>
        </label>
        <label>
          State
          <select name="state" defaultValue={state ?? ""}>
            <option value="">All states</option>
            {ESCROW_STATES.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </label>
        <button className="btn btn-sm">Filter</button>
        <Link className="btn btn-secondary btn-sm" href="/ops?state=IN_MEDIATION">
          Disputes only
        </Link>
      </form>

      <div className="table-wrap" tabIndex={0} role="region" aria-label="Escrow queue table">
      <table className="grid">
        <thead>
          <tr>
            <th>Subject</th>
            <th>Profile</th>
            <th>State</th>
            <th>Claim</th>
            <th className="num">Held</th>
            <th>Aging / SLA</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {items.length === 0 && (
            <tr>
              <td colSpan={7}>
                <small>No escrows match.</small>
              </td>
            </tr>
          )}
          {items.map((i) => (
            <tr key={i.escrow.id} className="row-link">
              <td>
                <strong>{i.subject.title}</strong>
                <br />
                <small>
                  {i.subject.city} · <code>{i.escrow.id.slice(0, 8)}</code>
                </small>
              </td>
              <td>
                <code>
                  {i.escrow.profile_id}@{i.escrow.profile_version}
                </code>
              </td>
              <td>
                <div className="chips">
                  <StateBadge state={i.escrow.state} />
                  {i.dispute?.opened_reason === "PAYER_SILENCE" && <Badge tone="danger">{i.lexicon.deposit_payer} silent</Badge>}
                  {i.dispute?.requires_senior && <Badge tone="warn">Senior mediator</Badge>}
                </div>
              </td>
              <td>
                {i.claim ? (
                  <>
                    {i.claim.reason_label}
                    <br />
                    <small>{fmt(i.claim.claimed_amount_kobo, i.escrow.currency)}</small>
                  </>
                ) : (
                  <small>—</small>
                )}
              </td>
              <td className="num">{fmt(i.escrow.held_balance_kobo, i.escrow.currency)}</td>
              <td>
                <div className="chips">
                  {i.aging.sla !== "none" && (
                    <Badge tone={SLA_TONE[i.aging.sla]}>
                      {i.aging.hours_remaining! < 0 ? `${Math.abs(i.aging.hours_remaining!)}h overdue` : `${i.aging.hours_remaining}h left`}
                    </Badge>
                  )}
                  {i.aging.payout_sla_breached && <Badge tone="danger">payout SLA</Badge>}
                </div>
                <small>
                  {i.aging.in_state_hours}h in state · {i.aging.age_hours}h old
                </small>
              </td>
              <td>
                <Link className="btn btn-secondary btn-sm" href={`/ops/escrows/${i.escrow.id}`}>
                  {i.escrow.state === "IN_MEDIATION" ? "Review" : "Open"}
                </Link>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      </div>
    </>
  );
}
