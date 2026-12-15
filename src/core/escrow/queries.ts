import { and, asc, desc, eq, inArray, type SQL } from "drizzle-orm";
import {
  auditLogs,
  claims,
  disputes,
  escrows,
  ESCROW_STATES,
  evidenceItems,
  inspectionRecords,
  ledgerEntries,
  subjectsOfDeposit,
  transactions,
  users,
  type Escrow,
  type EscrowState,
} from "../db/schema";
import { getDb } from "../db/client";
import { NotFoundError, ValidationError } from "../errors";
import { ProfileRegistry } from "../profiles/registry";
import type { ProfileConfig } from "../profiles/schema";
import { escrowAccountBalances, escrowLedgerTotals } from "../ledger/ledger";
import { verifyAuditChain } from "../audit/audit";
import { linkCode, partyLink, signedMediaPath } from "../access";
import { assertEscrowAccess, type Actor } from "./state-machine";
import { dueDates, policyFor } from "../retention/policy";
import { feeBreakdown } from "./service";
import { subjectAttributes } from "./subject";

const HOUR = 3_600_000;

/** Complete escrow entity graph (spec: GET /v1/escrows/:id). */
export async function getEscrowGraph(actor: Actor, escrowId: string, claimId?: string) {
  const db = getDb();
  if (!/^[0-9a-f-]{36}$/i.test(escrowId)) throw new NotFoundError("Escrow");
  const [escrow] = await db.select().from(escrows).where(eq(escrows.id, escrowId));
  if (!escrow) throw new NotFoundError("Escrow");
  assertEscrowAccess(actor, escrow);
  const profile = await ProfileRegistry.load(escrow.profileId, escrow.profileVersion);

  const [subject] = await db.select().from(subjectsOfDeposit).where(eq(subjectsOfDeposit.id, escrow.subjectId));
  const partyRows = await db
    .select({ id: users.id, fullName: users.fullName, phone: users.phone })
    .from(users)
    .where(inArray(users.id, [escrow.payerId, escrow.holderId]));
  const inspections = await db.select().from(inspectionRecords).where(eq(inspectionRecords.escrowId, escrow.id)).orderBy(asc(inspectionRecords.serverTs));
  const evidence = await db.select().from(evidenceItems).where(eq(evidenceItems.escrowId, escrow.id)).orderBy(asc(evidenceItems.capturedAt));
  const claimRows = await db.select().from(claims).where(actor.kind === "party" && claimId ? and(eq(claims.escrowId, escrow.id), eq(claims.id, claimId)) : eq(claims.escrowId, escrow.id)).orderBy(asc(claims.createdAt));
  const disputeRows = claimRows.length
    ? await db.select().from(disputes).where(inArray(disputes.claimId, claimRows.map((c) => c.id)))
    : [];
  const txRows = await db.select().from(transactions).where(eq(transactions.escrowId, escrow.id)).orderBy(asc(transactions.createdAt));
  const ledger = txRows.length
    ? await db.select().from(ledgerEntries).where(inArray(ledgerEntries.transactionId, txRows.map((t) => t.id))).orderBy(asc(ledgerEntries.createdAt))
    : [];
  const audit = await db.select().from(auditLogs).where(eq(auditLogs.escrowId, escrow.id)).orderBy(asc(auditLogs.id));
  const totals = await escrowLedgerTotals(db, escrow.id);
  const chain = await verifyAuditChain(db, escrow.id);

  const party = (id: string) => {
    const u = partyRows.find((p) => p.id === id);
    const code = actor.kind === "party" ? undefined : linkCode(escrow.id, id);
    return u ? { id: u.id, full_name: u.fullName, phone: actor.kind === "party" ? undefined : u.phone, link_code: code } : { id, link_code: code };
  };
  const inspectionType = new Map(inspections.map((i) => [i.id, i.recordType]));
  const payerBeforeClaim = actor.kind === "party" && actor.userId === escrow.payerId && claimRows.length === 0;
  const visibleInspections = payerBeforeClaim ? inspections.filter((i) => i.recordType === "CHECK_IN") : inspections;
  const visibleEvidence = evidence.filter((e) => {
    if (actor.kind !== "party") return true;
    if (e.inspectionId) {
      const phase = inspectionType.get(e.inspectionId);
      return phase === "CHECK_IN" || (phase === "CHECK_OUT" && (!payerBeforeClaim || actor.userId === escrow.holderId));
    }
    // Drafts are private; claim/counter evidence is shared only after a claim exists.
    return !!e.claimId && claimRows.some((c) => c.id === e.claimId);
  });

  return {
    escrow: { ...serializeEscrow(escrow), pssp_ref: actor.kind === "party" && actor.userId !== escrow.payerId ? null : escrow.psspRef },
    fee: feeBreakdown(profile, escrow),
    profile: {
      profile_id: profile.profile_id,
      version: profile.version,
      lexicon: profile.lexicon,
      time_windows: profile.time_windows,
      feature_flags: profile.feature_flags,
      evidence_schema: profile.evidence_schema,
      claim_reason_taxonomy: profile.claim_reason_taxonomy,
    },
    subject: subject ? { id: subject.id, title: subject.title, city: subject.city, external_ref: subject.externalRef, attributes: subjectAttributes(subject.attributesJson, actor.kind === "party") } : null,
    payer: party(escrow.payerId),
    holder: party(escrow.holderId),
    inspections: visibleInspections.map((i) => ({
      id: i.id,
      record_type: i.recordType,
      recorded_by: i.recordedBy,
      client_ts: i.clientTs,
      server_ts: i.serverTs,
      payload: i.payloadJson,
    })),
    evidence: visibleEvidence.map((e) => ({
      id: e.id,
      slot_key: e.slotKey,
      phase: e.inspectionId ? inspectionType.get(e.inspectionId) : e.claimId ? (e.uploaderId === escrow.holderId ? "CLAIM" : "COUNTER") : "UNATTACHED",
      inspection_id: e.inspectionId,
      claim_id: e.claimId,
      uploader_id: e.uploaderId,
      sha256: e.sha256Hash,
      content_type: e.contentType,
      byte_size: e.byteSize,
      captured_at: e.capturedAt,
      uploaded_at: e.uploadedAt,
      purged: e.purgedAt !== null,
      url: e.purgedAt ? null : signedMediaPath(e.id),
    })),
    retention: (() => {
      const due = escrow.closedAt ? dueDates(escrow.closedAt, policyFor(profile)) : null;
      return {
        closed_at: escrow.closedAt,
        evidence_due_at: due?.evidenceDueAt ?? null,
        personal_data_due_at: due?.personalDataDueAt ?? null,
        evidence_removed_at: escrow.evidencePurgedAt,
        personal_data_removed_at: escrow.piiPurgedAt,
        hold: escrow.retentionHold,
        hold_reason: actor.kind === "party" ? null : escrow.retentionHoldReason,
      };
    })(),
    claims: claimRows.map((c) => ({
      ...c,
      reason_label: profile.claim_reason_taxonomy.find((r) => r.code === c.reasonCode)?.label ?? c.reasonCode,
      requires_quote: profile.claim_reason_taxonomy.find((r) => r.code === c.reasonCode)?.requires_quote ?? false,
      quote_outstanding:
        (profile.claim_reason_taxonomy.find((r) => r.code === c.reasonCode)?.requires_quote ?? false) &&
        !evidence.some((e) => e.claimId === c.id && e.slotKey === "quote"),
    })),
    disputes: actor.kind === "party" ? disputeRows.map((d) => ({
      id: d.id, claimId: d.claimId, openedReason: d.openedReason, createdAt: d.createdAt, resolvedAt: d.resolvedAt,
      mediatorId: null, requiresSenior: null,
      decision: d.resolvedAt ? d.decision : null,
      awardedHolderKobo: d.resolvedAt ? d.awardedHolderKobo : null,
      refundedPayerKobo: d.resolvedAt ? d.refundedPayerKobo : null,
      rationale: d.resolvedAt ? d.rationale : null,
    })) : disputeRows,
    transactions: actor.kind === "party" ? txRows.map((t) => ({
      ...t,
      idempotencyKey: undefined,
      psspTxRef: (t.txType === "COLLECTION" && actor.userId === escrow.payerId) || t.recipientId === actor.userId ? t.psspTxRef : null,
      failureReason: t.recipientId === actor.userId ? t.failureReason : null,
    })) : txRows,
    ledger: { entries: ledger, totals, balanced: totals.debit === totals.credit, accounts: await escrowAccountBalances(db, escrow.id) },
    audit: { entries: actor.kind === "party" ? audit.map((a) => ({ ...a, payloadJson: {}, actorId: a.actorId === escrow.payerId || a.actorId === escrow.holderId ? a.actorId : null })) : audit, chain },
    links:
      actor.kind === "party"
        ? undefined
        : {
          payer: partyLink(escrow.id, escrow.payerId), holder: partyLink(escrow.id, escrow.holderId),
          payer_link_code: linkCode(escrow.id, escrow.payerId), holder_link_code: linkCode(escrow.id, escrow.holderId),
          payer_link: { url: partyLink(escrow.id, escrow.payerId), link_code: linkCode(escrow.id, escrow.payerId) },
          holder_link: { url: partyLink(escrow.id, escrow.holderId), link_code: linkCode(escrow.id, escrow.holderId) },
        },
  };
}

export function serializeEscrow(e: Escrow) {
  return {
    id: e.id,
    tenant_id: e.tenantId,
    subject_id: e.subjectId,
    payer_id: e.payerId,
    holder_id: e.holderId,
    profile_id: e.profileId,
    profile_version: e.profileVersion,
    amount_kobo: e.amountKobo,
    fee_kobo: e.feeKobo,
    held_balance_kobo: e.heldBalanceKobo,
    currency: e.currency,
    state: e.state,
    pssp_ref: e.psspRef,
    claim_deadline_at: e.claimDeadlineAt,
    created_at: e.createdAt,
    updated_at: e.updatedAt,
    closed_at: e.closedAt,
  };
}

export type SlaStatus = "ok" | "due_soon" | "breached" | "none";

/** Operator queue (spec: GET /v1/ops/escrows) with aging and SLA indicators from each pinned profile. */
export async function listOpsEscrows(filter: { profileId?: string; state?: string; limit?: number }) {
  const db = getDb();
  const where: SQL[] = [];
  if (filter.profileId) where.push(eq(escrows.profileId, filter.profileId));
  if (filter.state) {
    if (!(ESCROW_STATES as readonly string[]).includes(filter.state)) throw new ValidationError(`unknown state ${filter.state}`);
    where.push(eq(escrows.state, filter.state as EscrowState));
  }
  const rows = await db
    .select({ escrow: escrows, subjectTitle: subjectsOfDeposit.title, city: subjectsOfDeposit.city })
    .from(escrows)
    .innerJoin(subjectsOfDeposit, eq(subjectsOfDeposit.id, escrows.subjectId))
    .where(where.length ? and(...where) : undefined)
    .orderBy(desc(escrows.updatedAt))
    .limit(Math.min(filter.limit ?? 200, 500));
  const ids = rows.map((r) => r.escrow.id);
  const claimRows = ids.length ? await db.select().from(claims).where(inArray(claims.escrowId, ids)) : [];
  const disputeRows = claimRows.length ? await db.select().from(disputes).where(inArray(disputes.claimId, claimRows.map((c) => c.id))) : [];
  const pendingPayouts = ids.length
    ? await db.select().from(transactions).where(and(inArray(transactions.escrowId, ids), inArray(transactions.status, ["PENDING", "FAILED"])))
    : [];
  const evidenceCounts = ids.length ? await db.select({ escrowId: evidenceItems.escrowId, id: evidenceItems.id }).from(evidenceItems).where(inArray(evidenceItems.escrowId, ids)) : [];

  const now = Date.now();
  const profiles = new Map<string, ProfileConfig>();
  for (const { escrow: e } of rows) {
    const key = `${e.profileId}@${e.profileVersion}`;
    if (!profiles.has(key)) profiles.set(key, await ProfileRegistry.load(e.profileId, e.profileVersion));
  }
  const items = rows.map(({ escrow: e, subjectTitle, city }) => {
    const p = profiles.get(`${e.profileId}@${e.profileVersion}`)!;
    const claim = claimRows.find((c) => c.escrowId === e.id) ?? null;
    const dispute = claim ? disputeRows.find((d) => d.claimId === claim.id) ?? null : null;

    let deadline: Date | null = null;
    let windowHours = 0;
    if (e.state === "IN_MEDIATION" && dispute) {
      deadline = new Date(dispute.createdAt.getTime() + p.time_windows.mediation_sla_hours * HOUR);
      windowHours = p.time_windows.mediation_sla_hours;
    } else if (e.state === "CLAIM_PENDING_RESPONSE" && claim) {
      deadline = claim.responseDeadlineAt;
      windowHours = p.time_windows.payer_response_window_hours;
    } else if (e.state === "CLAIM_WINDOW_OPEN" && e.claimDeadlineAt) {
      deadline = e.claimDeadlineAt;
      windowHours = p.time_windows.claim_window_hours;
    }
    const remainingMs = deadline ? deadline.getTime() - now : null;
    const sla: SlaStatus = remainingMs === null ? "none" : remainingMs < 0 ? "breached" : remainingMs < windowHours * HOUR * 0.25 ? "due_soon" : "ok";

    const payouts = pendingPayouts.filter((t) => t.escrowId === e.id && t.txType !== "COLLECTION");
    const payoutBreached = payouts.some((t) => t.status === "FAILED" || now - t.createdAt.getTime() > p.time_windows.auto_release_payout_sla_hours * HOUR);

    return {
      escrow: serializeEscrow(e),
      subject: { title: subjectTitle, city },
      lexicon: p.lexicon,
      claim: claim
        ? {
            id: claim.id,
            state: claim.state,
            reason_code: claim.reasonCode,
            reason_label: p.claim_reason_taxonomy.find((r) => r.code === claim.reasonCode)?.label ?? claim.reasonCode,
            claimed_amount_kobo: claim.claimedAmountKobo,
            response_deadline_at: claim.responseDeadlineAt,
          }
        : null,
      dispute: dispute
        ? { id: dispute.id, opened_reason: dispute.openedReason, requires_senior: dispute.requiresSenior, created_at: dispute.createdAt, resolved_at: dispute.resolvedAt }
        : null,
      aging: {
        age_hours: Math.round(((now - e.createdAt.getTime()) / HOUR) * 10) / 10,
        in_state_hours: Math.round(((now - e.updatedAt.getTime()) / HOUR) * 10) / 10,
        deadline_at: deadline,
        hours_remaining: remainingMs === null ? null : Math.round((remainingMs / HOUR) * 10) / 10,
        sla,
        payouts_pending: payouts.length,
        payout_sla_breached: payoutBreached,
      },
      evidence_count: evidenceCounts.filter((x) => x.escrowId === e.id).length,
    };
  });

  // Priority: open disputes (silence first, then oldest), then other deadlines soonest first.
  const rank = (i: (typeof items)[number]) =>
    i.escrow.state === "IN_MEDIATION" ? (i.dispute?.opened_reason === "PAYER_SILENCE" ? 0 : 1) : i.aging.deadline_at ? 2 : 3;
  items.sort((a, b) => rank(a) - rank(b) || (a.aging.deadline_at?.getTime() ?? Infinity) - (b.aging.deadline_at?.getTime() ?? Infinity));
  return items;
}
