// Isolated double-entry ledger. Every money movement is one `transactions` row plus >= 2 balanced
// `ledger_entries` rows written in the same DB transaction. Balance is checked here and again by a
// deferred constraint trigger in Postgres, and entries are append-only.
import { eq, sql } from "drizzle-orm";
import { ledgerEntries, transactions, type Direction, type LedgerAccount, type Transaction, type TxType, type TxStatus } from "../db/schema";
import type { Executor, Tx } from "../db/client";
import { AppError } from "../errors";
import { formatMinor } from "../util/money";
import { log } from "../util/log";

export type Posting = { account: LedgerAccount; direction: Direction; amountKobo: number };

export class LedgerImbalanceError extends AppError {
  constructor(debit: number, credit: number) {
    super("LedgerImbalanceError", `Ledger postings do not balance: debit ${debit} != credit ${credit}`, 500);
  }
}

export const Postings = {
  /** 1. Deposit collection: payer pays deposit + custody fee. */
  collection: (depositKobo: number, feeKobo: number): Posting[] => [
    { account: "CASH_PSSP_CLEARING", direction: "DEBIT", amountKobo: depositKobo + feeKobo },
    { account: "ESCROW_LIABILITY_DEPOSITS", direction: "CREDIT", amountKobo: depositKobo },
    ...(feeKobo > 0 ? [{ account: "REVENUE_CUSTODY_FEES", direction: "CREDIT", amountKobo: feeKobo } as Posting] : []),
  ],
  /** 2 & 3. Full auto-refund on window expiry, or partial release of the uncontested balance. */
  releaseToPayer: (amountKobo: number): Posting[] => [
    { account: "ESCROW_LIABILITY_DEPOSITS", direction: "DEBIT", amountKobo },
    { account: "SETTLEMENT_CLEARING_PAYER", direction: "CREDIT", amountKobo },
  ],
  /** 4. Claim settlement leg awarded to the holder. */
  releaseToHolder: (amountKobo: number): Posting[] => [
    { account: "ESCROW_LIABILITY_DEPOSITS", direction: "DEBIT", amountKobo },
    { account: "SETTLEMENT_CLEARING_HOLDER", direction: "CREDIT", amountKobo },
  ],
};

export function assertBalanced(postings: Posting[]): void {
  let d = 0;
  let c = 0;
  for (const p of postings) {
    if (!Number.isSafeInteger(p.amountKobo) || p.amountKobo <= 0) throw new LedgerImbalanceError(d, c);
    if (p.direction === "DEBIT") d += p.amountKobo;
    else c += p.amountKobo;
  }
  if (postings.length < 2 || d !== c) throw new LedgerImbalanceError(d, c);
}

export type RecordTxInput = {
  escrowId: string;
  txType: TxType;
  amountKobo: number;
  recipientId: string | null;
  idempotencyKey: string;
  status: TxStatus;
  psspTxRef?: string | null;
  currency: string;
};

/** Inserts a transaction row and its balanced postings atomically (caller owns the DB transaction). */
export async function recordTransaction(tx: Tx, input: RecordTxInput, postings: Posting[]): Promise<Transaction> {
  assertBalanced(postings);
  const [row] = await tx
    .insert(transactions)
    .values({
      escrowId: input.escrowId,
      txType: input.txType,
      amountKobo: input.amountKobo,
      recipientId: input.recipientId,
      idempotencyKey: input.idempotencyKey,
      status: input.status,
      psspTxRef: input.psspTxRef ?? null,
    })
    .returning();
  await postEntries(tx, row!.id, input.txType, postings, input.currency);
  return row!;
}

/** Appends balanced postings to an existing transaction row (e.g. a COLLECTION reserved before the PSP call). */
export async function postEntries(tx: Tx, transactionId: string, txType: string, postings: Posting[], currency: string): Promise<void> {
  assertBalanced(postings);
  await tx.insert(ledgerEntries).values(
    postings.map((p) => ({ transactionId, accountCode: p.account, direction: p.direction, amountKobo: p.amountKobo })),
  );
  log.pretty(renderPostings(txType, transactionId, postings, currency));
}

export function renderPostings(txType: string, txId: string, postings: Posting[], currency: string): string {
  const lines = postings.map(
    (p) => `  ${p.direction.padEnd(6)} ${p.account.padEnd(28)} ${formatMinor(p.amountKobo, currency).padStart(16)}`,
  );
  return [`[ledger] ${txType} tx=${txId}`, ...lines].join("\n");
}

/** SUM(debit) vs SUM(credit) for one escrow, across all its transactions. */
export async function escrowLedgerTotals(db: Executor, escrowId: string): Promise<{ debit: number; credit: number }> {
  const res = await db
    .select({
      debit: sql<string>`COALESCE(SUM(CASE WHEN ${ledgerEntries.direction} = 'DEBIT' THEN ${ledgerEntries.amountKobo} ELSE 0 END), 0)`,
      credit: sql<string>`COALESCE(SUM(CASE WHEN ${ledgerEntries.direction} = 'CREDIT' THEN ${ledgerEntries.amountKobo} ELSE 0 END), 0)`,
    })
    .from(ledgerEntries)
    .innerJoin(transactions, eq(ledgerEntries.transactionId, transactions.id))
    .where(eq(transactions.escrowId, escrowId));
  return { debit: Number(res[0]?.debit ?? 0), credit: Number(res[0]?.credit ?? 0) };
}

/** Net balance per account for one escrow (debit-positive). */
export async function escrowAccountBalances(db: Executor, escrowId: string): Promise<Record<string, number>> {
  const rows = await db
    .select({
      account: ledgerEntries.accountCode,
      net: sql<string>`SUM(CASE WHEN ${ledgerEntries.direction} = 'DEBIT' THEN ${ledgerEntries.amountKobo} ELSE -${ledgerEntries.amountKobo} END)`,
    })
    .from(ledgerEntries)
    .innerJoin(transactions, eq(ledgerEntries.transactionId, transactions.id))
    .where(eq(transactions.escrowId, escrowId))
    .groupBy(ledgerEntries.accountCode);
  return Object.fromEntries(rows.map((r) => [r.account, Number(r.net)]));
}
