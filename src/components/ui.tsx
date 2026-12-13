import type { ReactNode } from "react";

export const fmt = (minor: number, currency = "NGN") =>
  new Intl.NumberFormat("en-NG", { style: "currency", currency, minimumFractionDigits: 2 }).format(minor / 100);

export const fmtDate = (d: string | Date | null | undefined) =>
  d ? new Intl.DateTimeFormat("en-NG", { dateStyle: "medium", timeStyle: "short", timeZone: "Africa/Lagos" }).format(new Date(d)) : "—";

export const humanize = (s: string) => s.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());

const STATE_TONE: Record<string, string> = {
  CREATED: "neutral",
  FUNDED: "info",
  ACTIVE_ENGAGEMENT: "info",
  CLAIM_WINDOW_OPEN: "warn",
  CLAIM_PENDING_RESPONSE: "warn",
  IN_MEDIATION: "danger",
  ADJUDICATED_AND_SETTLED: "ok",
  REFUNDED_FULL: "ok",
  CANCELLED: "neutral",
};

export function StateBadge({ state }: { state: string }) {
  return <span className={`badge badge-${STATE_TONE[state] ?? "neutral"}`}>{humanize(state.toLowerCase())}</span>;
}

export function Badge({ tone = "neutral", children }: { tone?: string; children: ReactNode }) {
  return <span className={`badge badge-${tone}`}>{children}</span>;
}

export function ProtectedBy() {
  return (
    <div className="protected">
      <svg viewBox="0 0 64 64" width="16" height="16" aria-hidden>
        <path d="M32 6l20 8v15c0 14-9 24-20 28C21 53 12 43 12 29V14z" fill="currentColor" />
      </svg>
      Protected by <strong>Kautions</strong>
    </div>
  );
}

export function Money({ minor, currency }: { minor: number; currency: string }) {
  return <span className="money">{fmt(minor, currency)}</span>;
}
