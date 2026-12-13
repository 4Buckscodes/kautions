import { and, eq } from "drizzle-orm";
import { idempotencyKeys } from "../db/schema";
import { getDb } from "../db/client";
import { IdempotencyConflictError, ValidationError } from "../errors";

export type StoredResponse = { status: number; body: unknown };

const KEY_RE = /^[A-Za-z0-9_\-:.]{1,128}$/;

export function readIdempotencyKey(req: Request): string {
  const key = req.headers.get("idempotency-key");
  if (!key) throw new ValidationError("Idempotency-Key header is required on mutating requests");
  if (!KEY_RE.test(key)) throw new ValidationError("Idempotency-Key must be 1-128 chars of [A-Za-z0-9_-:.]");
  return key;
}

/**
 * Begins an idempotent request. Returns a stored response to replay, or null when the caller
 * should execute (and then call `complete` / `abandon`).
 */
export async function beginIdempotent(scope: string, key: string, method: string, path: string, requestHash: string): Promise<StoredResponse | null> {
  const db = getDb();
  const inserted = await db
    .insert(idempotencyKeys)
    .values({ scope, key, method, path, requestHash, status: "IN_PROGRESS" })
    .onConflictDoNothing()
    .returning({ key: idempotencyKeys.key });
  if (inserted.length) return null;
  const [prior] = await db.select().from(idempotencyKeys).where(and(eq(idempotencyKeys.scope, scope), eq(idempotencyKeys.key, key)));
  if (!prior) return beginIdempotent(scope, key, method, path, requestHash); // raced with an abandon
  if (prior.requestHash !== requestHash || prior.method !== method || prior.path !== path) {
    throw new IdempotencyConflictError("Idempotency-Key was already used for a different request");
  }
  if (prior.status === "IN_PROGRESS") throw new IdempotencyConflictError("A request with this Idempotency-Key is still in progress");
  return { status: prior.responseStatus!, body: prior.responseBody };
}

export async function completeIdempotent(scope: string, key: string, res: StoredResponse): Promise<void> {
  await getDb()
    .update(idempotencyKeys)
    .set({ status: "COMPLETED", responseStatus: res.status, responseBody: res.body as object })
    .where(and(eq(idempotencyKeys.scope, scope), eq(idempotencyKeys.key, key)));
}

/** Unexpected failure: release the key so the client can retry with it. */
export async function abandonIdempotent(scope: string, key: string): Promise<void> {
  await getDb().delete(idempotencyKeys).where(and(eq(idempotencyKeys.scope, scope), eq(idempotencyKeys.key, key)));
}
