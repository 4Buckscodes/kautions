import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import type { PgTransaction } from "drizzle-orm/pg-core";
import type { NodePgQueryResultHKT } from "drizzle-orm/node-postgres";
import type { ExtractTablesWithRelations } from "drizzle-orm";
import pg from "pg";
import { attachDatabasePool } from "@vercel/functions";
import * as schema from "./schema";

export type Schema = typeof schema;
export type Db = NodePgDatabase<Schema>;
export type Tx = PgTransaction<NodePgQueryResultHKT, Schema, ExtractTablesWithRelations<Schema>>;
/** Anything that can run queries: the root db or an open transaction. */
export type Executor = Db | Tx;

// Postgres returns BIGINT as string by default; every amount here is integer kobo well within 2^53.
pg.types.setTypeParser(20, (v) => {
  const n = Number(v);
  if (!Number.isSafeInteger(n)) throw new Error(`BIGINT ${v} exceeds JS safe integer range`);
  return n;
});

type Holder = { pool: pg.Pool; db: Db; url: string };
const g = globalThis as unknown as { __kautionsDb?: Holder };

/** pg treats these legacy sslmode aliases as verify-full unless libpq compatibility is explicitly requested. */
export function normalizeConnectionString(value: string): string {
  const aliases = new Set(["prefer", "require", "verify-ca"]);
  const params = (value.split("?", 2)[1] ?? "").split("&");
  const keyOf = (part: string) => { try { return decodeURIComponent(part.split("=", 1)[0]!).toLowerCase(); } catch { return ""; } };
  const hasCompat = params.some((part) => keyOf(part) === "uselibpqcompat");
  if (hasCompat) return value;
  return value.replace(/([?&])([^&#=]+)=([^&#]*)/g, (match, separator: string, key: string, raw: string) => {
    if (keyOf(`${key}=`) !== "sslmode" || !aliases.has(raw.toLowerCase())) return match;
    return `${separator}${key}=verify-full`;
  });
}

export function getDb(): Db {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set (see .env.example)");
  if (g.__kautionsDb && g.__kautionsDb.url === url) return g.__kautionsDb.db;
  const onVercel = Boolean(process.env.VERCEL);
  const pool = new pg.Pool({
    connectionString: normalizeConnectionString(url),
    max: Number(process.env.DB_POOL_MAX ?? (onVercel ? 5 : 10)),
    idleTimeoutMillis: onVercel ? 5_000 : 30_000,
  });
  // On Vercel, release idle connections before a function instance is suspended.
  if (onVercel) attachDatabasePool(pool);
  const db = drizzle(pool, { schema });
  g.__kautionsDb = { pool, db, url };
  return db;
}

export function getPool(): pg.Pool {
  getDb();
  return g.__kautionsDb!.pool;
}

export async function closeDb(): Promise<void> {
  if (g.__kautionsDb) {
    const { pool } = g.__kautionsDb;
    g.__kautionsDb = undefined;
    await pool.end();
  }
}

const RETRYABLE = new Set(["40001", "40P01"]); // serialization_failure, deadlock_detected

/**
 * Runs `fn` in a SERIALIZABLE transaction, retrying on serialization failures. `fn` must only touch
 * the database (external effects go through the outbox), so a retry is always safe.
 */
export async function withTx<T>(fn: (tx: Tx) => Promise<T>, db: Db = getDb()): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await db.transaction(fn, { isolationLevel: "serializable" });
    } catch (err) {
      const code = pgErrorCode(err);
      if (code && RETRYABLE.has(code) && attempt < 5) {
        await new Promise((r) => setTimeout(r, 10 * attempt + Math.random() * 25));
        continue;
      }
      throw err;
    }
  }
}

export function pgErrorCode(err: unknown): string | undefined {
  let e: unknown = err;
  for (let i = 0; i < 4 && e; i++) {
    const code = (e as { code?: unknown }).code;
    if (typeof code === "string" && /^[0-9A-Z]{5}$/.test(code)) return code;
    e = (e as { cause?: unknown }).cause;
  }
  return undefined;
}
