// Scheduled data retention. After an escrow closes (and all its payouts settled):
//   - evidence files are deleted after the evidence period (rows + SHA-256 fingerprints are kept),
//   - free text and personal details are removed after the personal-data period,
// unless a legal hold is set. Money records (ledger, transactions) are never touched.
// Also trims delivered outbox rows, old idempotency keys and old job-run history.
import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { claims, disputes, escrows, evidenceItems, inspectionRecords, transactions, TERMINAL_STATES } from "../db/schema";
import { getDb, withTx } from "../db/client";
import { ProfileRegistry } from "../profiles/registry";
import { recordAuditLog } from "../audit/audit";
import { getObjectStore } from "../evidence/object-store";
import { lockEscrow } from "../escrow/state-machine";
import { PAYOUT_TYPES } from "../outbox/outbox";
import { addMonthsUtc, idempotencyRetentionDays, outboxRetentionDays, platformPolicy, policyFor } from "./policy";
import { pruneJobRuns } from "../jobs/runs";
import { log } from "../util/log";

export const REMOVED_TEXT = "[removed under the retention policy]";

export type RetentionSummary = {
  escrowsScanned: number;
  evidence: { escrows: number; files: number; bytes: number };
  personalData: { escrows: number };
  usersAnonymized: number;
  outboxDeleted: number;
  idempotencyDeleted: number;
  jobRunsDeleted: number;
  errors: string[];
};

type Candidate = { id: string; evidence_due: boolean; pii_due: boolean };

async function findCandidates(now: Date, limit: number): Promise<Candidate[]> {
  const d = platformPolicy();
  const states = sql.join(TERMINAL_STATES.map((s) => sql`${s}`), sql`, `);
  const payouts = sql.join(PAYOUT_TYPES.map((t) => sql`${t}`), sql`, `);
  const ts = now.toISOString();
  const evidenceDue = sql`(e.evidence_purged_at IS NULL AND e.closed_at + make_interval(months => COALESCE((p.config_json->'retention'->>'evidence_months')::int, ${d.evidenceMonths})) <= ${ts}::timestamptz)`;
  const piiDue = sql`(e.pii_purged_at IS NULL AND e.closed_at + make_interval(years => COALESCE((p.config_json->'retention'->>'personal_data_years')::int, ${d.personalDataYears})) <= ${ts}::timestamptz)`;
  const res = await getDb().execute(sql`
    SELECT e.id, ${evidenceDue} AS evidence_due, ${piiDue} AS pii_due
    FROM escrows e
    JOIN vertical_profiles p ON p.profile_id = e.profile_id AND p.version = e.profile_version
    WHERE e.state IN (${states})
      AND e.closed_at IS NOT NULL
      AND NOT e.retention_hold
      AND NOT EXISTS (SELECT 1 FROM transactions t WHERE t.escrow_id = e.id AND t.tx_type IN (${payouts}) AND t.status <> 'SUCCESS')
      AND (${evidenceDue} OR ${piiDue})
    ORDER BY e.closed_at ASC
    LIMIT ${limit}`);
  return res.rows as Candidate[];
}

/** Deletes an escrow's evidence files. Rows stay, marked purged, with their fingerprints. */
async function purgeEvidence(escrowId: string, now: Date, summary: RetentionSummary): Promise<void> {
  const db = getDb();
  const items = await db.select().from(evidenceItems).where(and(eq(evidenceItems.escrowId, escrowId), isNull(evidenceItems.purgedAt)));
  if (items.length) {
    // Last check before the irreversible step: a hold placed meanwhile wins.
    const [held] = await db.select({ hold: escrows.retentionHold }).from(escrows).where(eq(escrows.id, escrowId));
    if (!held || held.hold) return;
    const res = await getObjectStore().deleteMany(items.map((i) => i.mediaUrl));
    const gone = new Set(res.deleted);
    const done = items.filter((i) => gone.has(i.mediaUrl));
    if (done.length) {
      await db.update(evidenceItems).set({ purgedAt: now }).where(inArray(evidenceItems.id, done.map((i) => i.id)));
      summary.evidence.files += done.length;
      summary.evidence.bytes += done.reduce((n, i) => n + i.byteSize, 0);
    }
    for (const f of res.failed) summary.errors.push(`evidence ${f.url}: ${f.error}`);
    if (res.failed.length) return; // try again next run
  }
  await withTx(async (tx) => {
    const e = await lockEscrow(tx, escrowId, { kind: "system" });
    if (e.evidencePurgedAt || e.retentionHold) return;
    const left = await tx.select({ id: evidenceItems.id }).from(evidenceItems).where(and(eq(evidenceItems.escrowId, escrowId), isNull(evidenceItems.purgedAt))).limit(1);
    if (left.length) return;
    await tx.update(escrows).set({ evidencePurgedAt: now }).where(eq(escrows.id, escrowId));
    await recordAuditLog(tx, {
      escrowId,
      actorId: null,
      action: "RETENTION_EVIDENCE_REMOVED",
      prevState: e.state,
      newState: e.state,
      payload: { files: items.length, bytes: items.reduce((n, i) => n + i.byteSize, 0) },
    });
    summary.evidence.escrows++;
  });
}

/** Removes free text from an escrow's claims, disputes and inspections. */
async function removePersonalData(escrowId: string, now: Date, summary: RetentionSummary): Promise<void> {
  await withTx(async (tx) => {
    const e = await lockEscrow(tx, escrowId, { kind: "system" });
    if (e.piiPurgedAt || e.retentionHold || !e.evidencePurgedAt || !e.closedAt || !TERMINAL_STATES.includes(e.state)) return;
    const profile = await ProfileRegistry.load(e.profileId, e.profileVersion, tx);
    if (addMonthsUtc(e.closedAt, policyFor(profile).personalDataYears * 12) > now) return;
    const unsettled = await tx
      .select({ id: transactions.id })
      .from(transactions)
      .where(and(eq(transactions.escrowId, escrowId), inArray(transactions.txType, [...PAYOUT_TYPES]), sql`${transactions.status} <> 'SUCCESS'`))
      .limit(1);
    if (unsettled.length) return;

    const claimRows = await tx.select({ id: claims.id }).from(claims).where(eq(claims.escrowId, escrowId));
    const claimIds = claimRows.map((c) => c.id);
    if (claimIds.length) {
      await tx.update(claims).set({ description: REMOVED_TEXT, payerResponseText: null }).where(inArray(claims.id, claimIds));
      await tx.update(disputes).set({ rationale: REMOVED_TEXT }).where(and(inArray(disputes.claimId, claimIds), sql`${disputes.rationale} IS NOT NULL`));
    }
    await tx.update(inspectionRecords).set({ payloadJson: { removed: "retention" } }).where(eq(inspectionRecords.escrowId, escrowId));
    await tx.update(escrows).set({ piiPurgedAt: now }).where(eq(escrows.id, escrowId));
    await recordAuditLog(tx, { escrowId, actorId: null, action: "RETENTION_PERSONAL_DATA_REMOVED", prevState: e.state, newState: e.state, payload: { claims: claimIds.length } });
    summary.personalData.escrows++;
  });
}

/** Anonymises users whose every escrow has had its personal data removed. */
async function anonymizeUsers(now: Date): Promise<number> {
  return withTx(async (tx) => {
    const res = await tx.execute(sql`
      UPDATE users u SET
        phone = 'deleted-' || substr(replace(u.id::text, '-', ''), 1, 24),
        email = 'deleted-' || replace(u.id::text, '-', '') || '@anonymized.invalid',
        full_name = 'Deleted user', bvn_nin_hash = NULL, bank_code = NULL, account_number = NULL,
        anonymized_at = ${now.toISOString()}::timestamptz
      WHERE u.role = 'USER' AND u.anonymized_at IS NULL
        AND EXISTS (SELECT 1 FROM escrows e WHERE e.payer_id = u.id OR e.holder_id = u.id)
        AND NOT EXISTS (SELECT 1 FROM escrows e WHERE (e.payer_id = u.id OR e.holder_id = u.id) AND e.pii_purged_at IS NULL)
      RETURNING u.id`);
    return res.rows.length;
  });
}

async function trim(table: "outbox" | "idempotency", now: Date, deadline: number): Promise<number> {
  const db = getDb();
  let total = 0;
  while (Date.now() < deadline) {
    const res =
      table === "outbox"
        ? await db.execute(sql`DELETE FROM outbox_events WHERE id IN (SELECT id FROM outbox_events WHERE (status = 'DONE' AND processed_at < ${new Date(now.getTime() - outboxRetentionDays() * 86_400_000).toISOString()}::timestamptz) OR (status = 'FAILED' AND created_at < ${new Date(now.getTime() - 3 * outboxRetentionDays() * 86_400_000).toISOString()}::timestamptz) LIMIT 5000) RETURNING id`)
        : await db.execute(sql`DELETE FROM idempotency_keys WHERE (scope, key) IN (SELECT scope, key FROM idempotency_keys WHERE created_at < ${new Date(now.getTime() - idempotencyRetentionDays() * 86_400_000).toISOString()}::timestamptz LIMIT 5000) RETURNING key`);
    total += res.rows.length;
    if (res.rows.length < 5000) break;
  }
  return total;
}

export async function runRetention(opts: { now?: Date; maxEscrows?: number; budgetMs?: number } = {}): Promise<RetentionSummary> {
  const now = opts.now ?? new Date();
  const deadline = Date.now() + (opts.budgetMs ?? 45_000);
  const summary: RetentionSummary = {
    escrowsScanned: 0,
    evidence: { escrows: 0, files: 0, bytes: 0 },
    personalData: { escrows: 0 },
    usersAnonymized: 0,
    outboxDeleted: 0,
    idempotencyDeleted: 0,
    jobRunsDeleted: 0,
    errors: [],
  };
  const candidates = await findCandidates(now, opts.maxEscrows ?? 200);
  summary.escrowsScanned = candidates.length;
  for (const c of candidates) {
    if (Date.now() > deadline) break;
    try {
      if (c.evidence_due || c.pii_due) await purgeEvidence(c.id, now, summary);
      if (c.pii_due) await removePersonalData(c.id, now, summary);
    } catch (err) {
      summary.errors.push(`escrow ${c.id}: ${(err as Error).message}`);
      log.error("retention.escrow_failed", { escrowId: c.id, error: (err as Error).message });
    }
  }
  try {
    summary.usersAnonymized = await anonymizeUsers(now);
    summary.outboxDeleted = await trim("outbox", now, deadline);
    summary.idempotencyDeleted = await trim("idempotency", now, deadline);
    summary.jobRunsDeleted = await pruneJobRuns(now);
  } catch (err) {
    summary.errors.push(`cleanup: ${(err as Error).message}`);
  }
  log.info("retention.run", { ...summary, errors: summary.errors.length });
  return summary;
}
