import { eq } from "drizzle-orm";
import { escrows, TERMINAL_STATES, type Escrow, type EscrowState } from "../db/schema";
import type { Tx } from "../db/client";
import { ForbiddenError, InvalidStateTransitionError, NotFoundError } from "../errors";
import { requirePartyInvitation } from "./invitations";

/** The only legal escrow transitions (spec section 6). Terminal states have no exits. */
export const TRANSITIONS: Readonly<Record<EscrowState, readonly EscrowState[]>> = {
  CREATED: ["FUNDED", "CANCELLED"],
  FUNDED: ["ACTIVE_ENGAGEMENT"],
  ACTIVE_ENGAGEMENT: ["CLAIM_WINDOW_OPEN"],
  CLAIM_WINDOW_OPEN: ["CLAIM_PENDING_RESPONSE", "REFUNDED_FULL"],
  CLAIM_PENDING_RESPONSE: ["ADJUDICATED_AND_SETTLED", "IN_MEDIATION"],
  IN_MEDIATION: ["ADJUDICATED_AND_SETTLED"],
  ADJUDICATED_AND_SETTLED: [],
  REFUNDED_FULL: [],
  CANCELLED: [],
};

export function assertTransition(from: EscrowState, to: EscrowState): void {
  if (!TRANSITIONS[from].includes(to)) {
    throw new InvalidStateTransitionError(`Escrow cannot move from ${from} to ${to}`, { from, to });
  }
}

export function assertState(escrow: Escrow, expected: EscrowState): void {
  if (escrow.state !== expected) {
    throw new InvalidStateTransitionError(`Escrow not in ${expected} state (current: ${escrow.state})`, {
      expected,
      current: escrow.state,
    });
  }
}

/** Who is calling. Tenants act for their own escrows; parties act via capability links; ops sees all. */
export type Actor =
  | { kind: "tenant"; tenantId: string }
  | { kind: "party"; escrowId: string; userId: string; claimToken?: string; invitationToken?: string }
  | { kind: "ops" }
  | { kind: "system" };

export function assertEscrowAccess(actor: Actor, escrow: Escrow): void {
  switch (actor.kind) {
    case "ops":
    case "system":
      return;
    case "tenant":
      if (escrow.tenantId !== actor.tenantId) throw new NotFoundError("Escrow");
      return;
    case "party":
      if (escrow.id !== actor.escrowId || (actor.userId !== escrow.payerId && actor.userId !== escrow.holderId)) {
        throw new NotFoundError("Escrow");
      }
  }
}

/** When a party acts, the acting user must be the one the body claims. */
export function assertActingUser(actor: Actor, claimedUserId: string): void {
  if (actor.kind === "party" && actor.userId !== claimedUserId) throw new ForbiddenError("Link does not belong to this user");
}

/** SELECT ... FOR UPDATE on the escrow row; every mutation starts here. */
export async function lockEscrow(tx: Tx, escrowId: string, actor: Actor): Promise<Escrow> {
  if (!/^[0-9a-f-]{36}$/i.test(escrowId)) throw new NotFoundError("Escrow");
  const [row] = await tx.select().from(escrows).where(eq(escrows.id, escrowId)).for("update");
  if (!row) throw new NotFoundError("Escrow");
  assertEscrowAccess(actor, row);
  if (actor.kind === "party" && actor.invitationToken) await requirePartyInvitation(escrowId, actor.invitationToken, tx);
  return row;
}

export async function transition(
  tx: Tx,
  escrow: Escrow,
  to: EscrowState,
  patch: Partial<Pick<Escrow, "heldBalanceKobo" | "claimDeadlineAt" | "psspRef">> = {},
): Promise<Escrow> {
  assertTransition(escrow.state, to);
  const [row] = await tx
    .update(escrows)
    .set({ ...patch, state: to, updatedAt: new Date(), ...(TERMINAL_STATES.includes(to) ? { closedAt: new Date() } : {}) })
    .where(eq(escrows.id, escrow.id))
    .returning();
  return row!;
}
