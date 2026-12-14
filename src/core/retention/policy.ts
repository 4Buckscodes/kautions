// Data retention policy. Platform defaults come from the environment; a vertical profile may
// override them with its own `retention` block (pinned per escrow like every other profile rule).
import type { ProfileConfig } from "../profiles/schema";

export type RetentionPolicy = { evidenceMonths: number; personalDataYears: number };

function intEnv(name: string, dflt: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw === "") return dflt;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1) throw new Error(`${name} must be a positive whole number`);
  return n;
}

export function assertValidPolicy(p: RetentionPolicy): RetentionPolicy {
  if (p.evidenceMonths < 1 || p.personalDataYears < 1) throw new Error("retention periods must be at least 1");
  if (p.evidenceMonths > p.personalDataYears * 12) throw new Error("evidence retention must not exceed personal data retention");
  return p;
}

/** Platform defaults: photos and videos 12 months, personal details 6 years after the escrow closes. */
export function platformPolicy(): RetentionPolicy {
  return assertValidPolicy({
    evidenceMonths: intEnv("RETENTION_EVIDENCE_MONTHS", 12),
    personalDataYears: intEnv("RETENTION_PERSONAL_DATA_YEARS", 6),
  });
}

export function policyFor(profile: Pick<ProfileConfig, "retention">): RetentionPolicy {
  const r = profile.retention;
  return r ? { evidenceMonths: r.evidence_months, personalDataYears: r.personal_data_years } : platformPolicy();
}

/** Adds calendar months in UTC, clamping to month end like Postgres (31 Jan + 1 month = 28/29 Feb). */
export function addMonthsUtc(d: Date, months: number): Date {
  const total = d.getUTCFullYear() * 12 + d.getUTCMonth() + months;
  const year = Math.floor(total / 12);
  const month = total % 12;
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return new Date(Date.UTC(year, month, Math.min(d.getUTCDate(), lastDay), d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds(), d.getUTCMilliseconds()));
}

export function dueDates(closedAt: Date, policy: RetentionPolicy) {
  return {
    evidenceDueAt: addMonthsUtc(closedAt, policy.evidenceMonths),
    personalDataDueAt: addMonthsUtc(closedAt, policy.personalDataYears * 12),
  };
}

export const outboxRetentionDays = () => intEnv("RETENTION_OUTBOX_DAYS", 30);
export const idempotencyRetentionDays = () => intEnv("RETENTION_IDEMPOTENCY_DAYS", 7);
