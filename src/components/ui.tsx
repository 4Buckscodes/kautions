import type { ReactNode } from "react";
import { Badge as KBadge, formatMoney, type Tone } from "./kautions";

/** Money from minor units. Whole amounts show no decimals (₦105,000), as the design system specifies. */
export const fmt = (minor: number, currency = "NGN") => formatMoney(minor, currency);

export const fmtDate = (d: string | Date | null | undefined) =>
  d ? new Intl.DateTimeFormat("en-NG", { dateStyle: "medium", timeStyle: "short", timeZone: "Africa/Lagos" }).format(new Date(d)) : "—";

export const humanize = (s: string) => s.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());

/** Escrow states in the words parties and operators use, with the design system's status tone. */
const STATE: Record<string, [Tone, string]> = {
  CREATED: ["neutral", "Awaiting payment"],
  FUNDED: ["positive", "Deposit secured"],
  ACTIVE_ENGAGEMENT: ["positive", "Stay in progress"],
  CLAIM_WINDOW_OPEN: ["caution", "Claim window open"],
  CLAIM_PENDING_RESPONSE: ["caution", "Claim filed"],
  IN_MEDIATION: ["caution", "In mediation"],
  ADJUDICATED_AND_SETTLED: ["positive", "Settled"],
  REFUNDED_FULL: ["positive", "Fully refunded"],
  CANCELLED: ["neutral", "Cancelled"],
};

export const stateLabel = (state: string) => STATE[state]?.[1] ?? humanize(state.toLowerCase());

export function StateBadge({ state }: { state: string }) {
  const [tone, label] = STATE[state] ?? ["neutral", humanize(state.toLowerCase())];
  return (
    <KBadge tone={tone} icon={tone === "neutral" ? null : undefined}>
      {label}
    </KBadge>
  );
}

const LEGACY_TONE: Record<string, Tone> = { ok: "positive", warn: "caution", danger: "danger", info: "neutral", neutral: "neutral" };

/** Status pill. Accepts the legacy tones (ok, warn, info) and the design system's own. */
export function Badge({ tone = "neutral", children }: { tone?: string; children: ReactNode }) {
  const t = (LEGACY_TONE[tone] ?? tone) as Tone;
  return (
    <KBadge tone={t} icon={t === "neutral" ? null : undefined}>
      {children}
    </KBadge>
  );
}

export function ProtectedBy() {
  return (
    <>
      <div className="protected">
        <img src="/icon.svg" width="16" height="16" alt="" aria-hidden="true" />
        Protected by <strong>Kautions</strong>
      </div>
      <p className="product-credit">A product of Abundance Abodes Limited</p>
    </>
  );
}

export function Money({ minor, currency }: { minor: number; currency: string }) {
  return <span className="money">{fmt(minor, currency)}</span>;
}
