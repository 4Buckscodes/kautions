import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { escrows, inspectionRecords, subjectsOfDeposit, tenants, transactions, users, type Escrow, type InspectionType } from "../db/schema";
import { getDb, pgErrorCode, withTx } from "../db/client";
import { InvalidStateTransitionError, NotFoundError, PaymentFailedError, ValidationError } from "../errors";
import { ProfileRegistry } from "../profiles/registry";
import { validateCustomFields } from "../profiles/custom-fields";
import type { ProfileConfig } from "../profiles/schema";
import { computeCustodyFee } from "../fees";
import { Postings, postEntries } from "../ledger/ledger";
import { recordAuditLog } from "../audit/audit";
import { Outbox } from "../outbox/outbox";
import { getAdapters } from "../adapters";
import { attachToInspection } from "../evidence/service";
import { assertActingUser, assertState, lockEscrow, transition, type Actor } from "./state-machine";
import { Messages } from "./messages";

const uuid = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i, "must be a UUID");
const MAX_DEPOSIT_KOBO = 1_000_000_000_000; // 10bn in major units; keeps fee math inside 2^53

export const createEscrowInput = z.object({
  subject_id: uuid,
  payer_id: uuid,
  holder_id: uuid,
  profile_id: z.string().min(1).max(64).optional(),
  profile_version: z.string().max(32).optional(),
  amount_kobo: z.number().int().positive().max(MAX_DEPOSIT_KOBO),
});

export async function createEscrow(actor: Extract<Actor, { kind: "tenant" }>, body: unknown) {
  const input = parse(createEscrowInput, body);
  const db = getDb();
  const [tenant] = await db.select().from(tenants).where(eq(tenants.id, actor.tenantId));
  if (!tenant) throw new NotFoundError("Tenant");
  const profileId = input.profile_id ?? tenant.defaultProfileId;
  const profile = input.profile_version
    ? await ProfileRegistry.load(profileId, input.profile_version)
    : await ProfileRegistry.latestActive(profileId);

  if (input.payer_id === input.holder_id) throw new ValidationError("payer and holder must be different users");
  const [subject] = await db
    .select()
    .from(subjectsOfDeposit)
    .where(and(eq(subjectsOfDeposit.id, input.subject_id), eq(subjectsOfDeposit.tenantId, tenant.id)));
  if (!subject) throw new NotFoundError("Subject");
  if (subject.holderId !== input.holder_id) throw new ValidationError("holder_id does not own this subject");
  if (subject.profileId !== profile.profile_id) {
    throw new ValidationError(`subject belongs to profile ${subject.profileId}, not ${profile.profile_id}`);
  }
  const parties = await db.select({ id: users.id }).from(users).where(eq(users.id, input.payer_id));
  if (parties.length === 0) throw new NotFoundError("Payer");

  const feeKobo = computeCustodyFee(profile, input.amount_kobo);
  return withTx(async (tx) => {
    const [row] = await tx
      .insert(escrows)
      .values({
        tenantId: tenant.id,
        subjectId: subject.id,
        payerId: input.payer_id,
        holderId: input.holder_id,
        profileId: profile.profile_id,
        profileVersion: profile.version, // pinned for the escrow's whole life
        amountKobo: input.amount_kobo,
        feeKobo,
        heldBalanceKobo: 0,
        currency: profile.currency,
        state: "CREATED",
      })
      .returning();
    await recordAuditLog(tx, {
      escrowId: row!.id,
      actorId: null,
      action: "ESCROW_CREATED",
      prevState: null,
      newState: "CREATED",
      payload: { amount_kobo: input.amount_kobo, fee_kobo: feeKobo, profile: `${profile.profile_id}@${profile.version}` },
    });
    return { escrow: row!, fee: feeBreakdown(profile, row!) };
  });
}

export function feeBreakdown(profile: ProfileConfig, e: Escrow) {
  return {
    model: profile.custody_fee.model,
    rate_bps: profile.custody_fee.rate_bps,
    min_kobo: profile.custody_fee.min_kobo,
    max_kobo: profile.custody_fee.max_kobo,
    borne_by: profile.custody_fee.borne_by,
    deposit_kobo: e.amountKobo,
    fee_kobo: e.feeKobo,
    total_payable_kobo: e.amountKobo + e.feeKobo,
  };
}

export const fundEscrowInput = z.object({
  payment_method: z.string().max(32).optional(),
  pssp_token: z.string().min(1).max(256),
});

/**
 * Collects deposit + custody fee. Three steps so no PSP call happens inside a DB transaction:
 * (1) reserve a PENDING COLLECTION row, (2) charge, (3) settle ledger + state atomically.
 */
export async function fundEscrow(actor: Actor, escrowId: string, body: unknown, attemptKey: string) {
  const input = parse(fundEscrowInput, body);
  const reservation = await withTx(async (tx) => {
    const escrow = await lockEscrow(tx, escrowId, actor);
    assertState(escrow, "CREATED");
    const inflight = await tx
      .select()
      .from(transactions)
      .where(and(eq(transactions.escrowId, escrow.id), eq(transactions.txType, "COLLECTION"), eq(transactions.status, "PENDING")));
    const key = `COLLECTION:${escrow.id}:${attemptKey}`.slice(0, 128);
    const mine = inflight.find((t) => t.idempotencyKey === key);
    if (inflight.length && !mine) throw new InvalidStateTransitionError("A payment for this escrow is already in progress");
    const t =
      mine ??
      (
        await tx
          .insert(transactions)
          .values({
            escrowId: escrow.id,
            txType: "COLLECTION",
            amountKobo: escrow.amountKobo + escrow.feeKobo,
            recipientId: null,
            idempotencyKey: key,
            status: "PENDING",
          })
          .returning()
      )[0]!;
    return { escrow, t };
  });

  const { escrow, t } = reservation;
  const charge = await getAdapters().payment.charge({
    amountKobo: t.amountKobo,
    currency: escrow.currency,
    token: input.pssp_token,
    reference: t.idempotencyKey,
    payerId: escrow.payerId,
  });

  return withTx(async (tx) => {
    const locked = await lockEscrow(tx, escrowId, actor);
    if (charge.status !== "SUCCESS") {
      await tx
        .update(transactions)
        .set({ status: "FAILED", psspTxRef: charge.providerRef, failureReason: charge.failureReason ?? "declined", updatedAt: new Date() })
        .where(eq(transactions.id, t.id));
      await recordAuditLog(tx, {
        escrowId: locked.id,
        actorId: null,
        action: "FUNDING_FAILED",
        prevState: locked.state,
        newState: locked.state,
        payload: { reason: charge.failureReason ?? "declined", reference: t.idempotencyKey },
      });
      return { failed: charge.failureReason ?? "declined" } as const;
    }
    assertState(locked, "CREATED");
    const profile = await ProfileRegistry.load(locked.profileId, locked.profileVersion, tx);
    await tx
      .update(transactions)
      .set({ status: "SUCCESS", psspTxRef: charge.providerRef, updatedAt: new Date() })
      .where(eq(transactions.id, t.id));
    await postEntries(tx, t.id, t.txType, Postings.collection(locked.amountKobo, locked.feeKobo), locked.currency);
    const updated = await transition(tx, locked, "FUNDED", { heldBalanceKobo: locked.amountKobo, psspRef: charge.providerRef });
    await recordAuditLog(tx, {
      escrowId: locked.id,
      actorId: locked.payerId,
      action: "ESCROW_FUNDED",
      prevState: locked.state,
      newState: "FUNDED",
      payload: { transaction_id: t.id, collected_kobo: t.amountKobo, pssp_ref: charge.providerRef },
    });
    await Outbox.webhook(tx, updated, "escrow.funded", {
      escrow_id: updated.id,
      amount_kobo: updated.amountKobo,
      fee_kobo: updated.feeKobo,
      collected_kobo: t.amountKobo,
      pssp_ref: charge.providerRef,
    });
    await Outbox.sms(tx, updated, updated.payerId, "escrow.funded", Messages.funded(profile, updated.amountKobo, updated.feeKobo));
    return { escrow: updated, transaction_id: t.id } as const;
  }).then((r) => {
    if ("failed" in r) throw new PaymentFailedError(`Payment declined: ${r.failed}`);
    return r;
  });
}

export async function cancelEscrow(actor: Actor, escrowId: string) {
  return withTx(async (tx) => {
    const escrow = await lockEscrow(tx, escrowId, actor);
    assertState(escrow, "CREATED");
    const pending = await tx
      .select({ id: transactions.id })
      .from(transactions)
      .where(and(eq(transactions.escrowId, escrow.id), eq(transactions.status, "PENDING")));
    if (pending.length) throw new InvalidStateTransitionError("A payment is in progress; cannot cancel");
    const updated = await transition(tx, escrow, "CANCELLED");
    await recordAuditLog(tx, { escrowId: escrow.id, actorId: null, action: "ESCROW_CANCELLED", prevState: escrow.state, newState: "CANCELLED", payload: {} });
    return updated;
  });
}

export const inspectionInput = z.object({
  recorded_by: uuid,
  client_ts: z.string().datetime({ offset: true }),
  evidence_ids: z.array(uuid).max(200).default([]),
  custom_fields: z.record(z.string(), z.unknown()).optional(),
  notes: z.string().max(4000).optional(),
});

/** CHECK_IN: FUNDED -> ACTIVE_ENGAGEMENT. CHECK_OUT: ACTIVE_ENGAGEMENT -> CLAIM_WINDOW_OPEN. */
export async function recordInspection(actor: Actor, escrowId: string, type: InspectionType, body: unknown) {
  const input = parse(inspectionInput, body);
  assertActingUser(actor, input.recorded_by);
  const clientTs = new Date(input.client_ts);
  if (clientTs.getTime() > Date.now() + 10 * 60_000) throw new ValidationError("client_ts is in the future");

  return withTx(async (tx) => {
    const escrow = await lockEscrow(tx, escrowId, actor);
    const opening = type === "CHECK_IN";
    assertState(escrow, opening ? "FUNDED" : "ACTIVE_ENGAGEMENT");
    if (input.recorded_by !== escrow.holderId && input.recorded_by !== escrow.payerId) {
      throw new ValidationError("recorded_by must be a party to the escrow");
    }
    const profile = await ProfileRegistry.load(escrow.profileId, escrow.profileVersion, tx);
    const customFields = validateCustomFields(profile, input.custom_fields, opening);
    const requiredSlots = opening ? profile.evidence_schema.checkin_required_slots : profile.evidence_schema.checkout_required_slots;

    let inspection;
    try {
      [inspection] = await tx
        .insert(inspectionRecords)
        .values({
          escrowId: escrow.id,
          recordType: type,
          recordedBy: input.recorded_by,
          clientTs,
          payloadJson: { custom_fields: customFields, notes: input.notes ?? null },
        })
        .returning();
    } catch (err) {
      if (pgErrorCode(err) === "23505") throw new InvalidStateTransitionError(`${type} already recorded`);
      throw err;
    }
    const evidence = await attachToInspection(tx, {
      escrowId: escrow.id,
      inspectionId: inspection!.id,
      evidenceIds: input.evidence_ids,
      requiredSlots,
      uploaderIds: [escrow.holderId, escrow.payerId],
    });

    const evidenceSummary = evidence.map((e) => ({ id: e.id, slot_key: e.slotKey, sha256: e.sha256Hash }));
    let updated: Escrow;
    if (opening) {
      updated = await transition(tx, escrow, "ACTIVE_ENGAGEMENT");
      await Outbox.webhook(tx, updated, "checkin.recorded", { escrow_id: escrow.id, inspection_id: inspection!.id, evidence: evidenceSummary, custom_fields: customFields });
    } else {
      // release_trigger "checkout_recorded": the closing inspection opens the claim window.
      const deadline = new Date(Date.now() + profile.time_windows.claim_window_hours * 3_600_000);
      updated = await transition(tx, escrow, "CLAIM_WINDOW_OPEN", { claimDeadlineAt: deadline });
      await Outbox.webhook(tx, updated, "checkout.recorded", {
        escrow_id: escrow.id,
        inspection_id: inspection!.id,
        evidence: evidenceSummary,
        claim_deadline_at: deadline.toISOString(),
        claim_window_hours: profile.time_windows.claim_window_hours,
      });
      await Outbox.sms(tx, updated, updated.payerId, "checkout.recorded", Messages.closingRecorded(profile, updated.heldBalanceKobo, deadline));
    }
    await recordAuditLog(tx, {
      escrowId: escrow.id,
      actorId: input.recorded_by,
      action: opening ? "CHECK_IN_RECORDED" : "CHECK_OUT_RECORDED",
      prevState: escrow.state,
      newState: updated.state,
      payload: { inspection_id: inspection!.id, client_ts: clientTs.toISOString(), evidence: evidenceSummary, custom_fields: customFields },
    });
    return { escrow: updated, inspection: inspection! };
  });
}

export function parse<T extends z.ZodTypeAny>(schema: T, body: unknown): z.infer<T> {
  const res = schema.safeParse(body ?? {});
  if (!res.success) {
    throw new ValidationError(
      "Request body failed validation",
      res.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
    );
  }
  return res.data;
}

