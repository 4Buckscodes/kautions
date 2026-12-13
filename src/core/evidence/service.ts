import { and, eq, inArray } from "drizzle-orm";
import { escrows, evidenceItems, type EvidenceItem } from "../db/schema";
import { getDb, type Tx } from "../db/client";
import { CryptographicHashMismatchError, InvalidStateTransitionError, NotFoundError, ValidationError } from "../errors";
import { sha256Hex } from "../util/crypto";
import { getObjectStore } from "./object-store";
import { log } from "../util/log";

const HEX64 = /^[0-9a-f]{64}$/;
const SLOT = /^[a-z0-9_]{1,64}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ALLOWED_TYPES = /^(image\/(jpeg|png|webp|heic|heif)|video\/(mp4|webm|quicktime)|application\/pdf)$/;
const CLOSED_STATES = new Set(["ADJUDICATED_AND_SETTLED", "REFUNDED_FULL", "CANCELLED"]);

export type UploadEvidenceInput = {
  escrowId: string;
  slotKey: string;
  fileBuffer: Uint8Array;
  clientDeclaredHash: string;
  uploaderId?: string;
  capturedAt?: Date;
  contentType?: string;
  /** Client-generated id: makes offline replays idempotent. */
  evidenceId?: string;
};

export const evidenceService = {
  /**
   * Verifies the declared SHA-256 against the received bytes *before* anything else, then stores
   * the object write-once and records it. Replaying the same evidenceId + bytes returns the
   * existing record.
   */
  async uploadEvidence(input: UploadEvidenceInput): Promise<EvidenceItem> {
    const declared = String(input.clientDeclaredHash ?? "").toLowerCase();
    if (!HEX64.test(declared)) throw new ValidationError("sha256 must be 64 lowercase hex characters");
    const actual = sha256Hex(input.fileBuffer);
    if (actual !== declared) {
      log.warn("evidence.hash_mismatch", { escrowId: input.escrowId, slotKey: input.slotKey, declared, actual });
      throw new CryptographicHashMismatchError(declared, actual);
    }

    if (!SLOT.test(input.slotKey)) throw new ValidationError("slot_key must be lower_snake_case (max 64)");
    const contentType = (input.contentType ?? "application/octet-stream").split(";")[0]!.trim().toLowerCase();
    if (!ALLOWED_TYPES.test(contentType)) throw new ValidationError(`content type ${contentType} is not accepted as evidence`);
    const maxBytes = Number(process.env.MAX_EVIDENCE_BYTES ?? 50 * 1024 * 1024);
    if (input.fileBuffer.byteLength === 0) throw new ValidationError("file is empty");
    if (input.fileBuffer.byteLength > maxBytes) throw new ValidationError(`file exceeds ${maxBytes} bytes`);
    const capturedAt = input.capturedAt ?? new Date();
    if (Number.isNaN(capturedAt.getTime())) throw new ValidationError("captured_at is not a valid timestamp");
    if (capturedAt.getTime() > Date.now() + 10 * 60_000) throw new ValidationError("captured_at is in the future");
    if (input.evidenceId !== undefined && !UUID.test(input.evidenceId)) throw new ValidationError("evidence id must be a UUID");
    if (!input.uploaderId) throw new ValidationError("uploader is required");

    const db = getDb();
    if (!UUID.test(input.escrowId)) throw new NotFoundError("Escrow");
    const [escrow] = await db.select().from(escrows).where(eq(escrows.id, input.escrowId));
    if (!escrow) throw new NotFoundError("Escrow");
    if (input.uploaderId !== escrow.payerId && input.uploaderId !== escrow.holderId) {
      throw new ValidationError("uploader must be a party to the escrow");
    }
    if (CLOSED_STATES.has(escrow.state)) throw new InvalidStateTransitionError(`Escrow is ${escrow.state}; evidence is closed`);

    if (input.evidenceId) {
      const [prior] = await db.select().from(evidenceItems).where(eq(evidenceItems.id, input.evidenceId));
      if (prior) {
        if (prior.escrowId === escrow.id && prior.sha256Hash === actual && prior.slotKey === input.slotKey) return prior;
        throw new ValidationError("evidence id already used for different content");
      }
    }

    const id = input.evidenceId ?? crypto.randomUUID();
    const mediaUrl = await getObjectStore().put(`escrows/${escrow.id}/${id}`, input.fileBuffer, { sha256Hex: actual, contentType });
    const [row] = await db
      .insert(evidenceItems)
      .values({
        id,
        escrowId: escrow.id,
        uploaderId: input.uploaderId,
        slotKey: input.slotKey,
        mediaUrl,
        sha256Hash: actual,
        capturedAt,
        contentType,
        byteSize: input.fileBuffer.byteLength,
      })
      .onConflictDoNothing()
      .returning();
    const saved = row ?? (await db.select().from(evidenceItems).where(eq(evidenceItems.id, id)))[0]!;
    log.info("evidence.stored", { escrowId: escrow.id, evidenceId: saved.id, slotKey: saved.slotKey, sha256: actual, bytes: saved.byteSize, store: getObjectStore().name });
    return saved;
  },
};

/**
 * Loads unattached evidence rows for an escrow and checks ownership. Used when anchoring evidence
 * to an inspection or a claim.
 */
async function loadAttachable(tx: Tx, escrowId: string, ids: string[], uploaderIds: string[]): Promise<EvidenceItem[]> {
  const unique = [...new Set(ids)];
  if (unique.some((id) => !UUID.test(id))) throw new ValidationError("evidence_ids must be UUIDs");
  if (unique.length === 0) return [];
  const rows = await tx
    .select()
    .from(evidenceItems)
    .where(and(eq(evidenceItems.escrowId, escrowId), inArray(evidenceItems.id, unique)))
    .for("update");
  if (rows.length !== unique.length) {
    const found = new Set(rows.map((r) => r.id));
    throw new ValidationError("unknown evidence ids for this escrow", unique.filter((id) => !found.has(id)));
  }
  const taken = rows.filter((r) => r.inspectionId || r.claimId);
  if (taken.length) throw new ValidationError("evidence already attached elsewhere", taken.map((r) => r.id));
  const foreign = rows.filter((r) => !uploaderIds.includes(r.uploaderId));
  if (foreign.length) throw new ValidationError("evidence was uploaded by a different party", foreign.map((r) => r.id));
  return rows;
}

export async function attachToInspection(
  tx: Tx,
  a: { escrowId: string; inspectionId: string; evidenceIds: string[]; requiredSlots: string[]; uploaderIds: string[] },
): Promise<EvidenceItem[]> {
  const rows = await loadAttachable(tx, a.escrowId, a.evidenceIds, a.uploaderIds);
  const allowed = new Set(a.requiredSlots);
  const stray = rows.filter((r) => !allowed.has(r.slotKey));
  if (stray.length) throw new ValidationError("evidence slot not defined for this inspection", stray.map((r) => r.slotKey));
  const covered = new Set(rows.map((r) => r.slotKey));
  const missing = a.requiredSlots.filter((s) => !covered.has(s));
  if (missing.length) throw new ValidationError("required evidence slots missing", { missing_slots: missing });
  await tx.update(evidenceItems).set({ inspectionId: a.inspectionId }).where(inArray(evidenceItems.id, rows.map((r) => r.id)));
  return rows;
}

export async function attachToClaim(
  tx: Tx,
  a: { escrowId: string; claimId: string; evidenceIds: string[]; uploaderId: string },
): Promise<EvidenceItem[]> {
  const rows = await loadAttachable(tx, a.escrowId, a.evidenceIds, [a.uploaderId]);
  if (rows.length) await tx.update(evidenceItems).set({ claimId: a.claimId }).where(inArray(evidenceItems.id, rows.map((r) => r.id)));
  return rows;
}
