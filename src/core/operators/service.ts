// Operator accounts: creation, password changes, sign-in with lockout, and per-request validation.
import { and, eq, isNotNull, sql } from "drizzle-orm";
import { getDb, withTx } from "../db/client";
import { users, type UserRole } from "../db/schema";
import { ValidationError } from "../errors";
import { log } from "../util/log";
import { sha256Hex } from "../util/crypto";
import { hashPassword, validatePasswordStrength, verifyDummyPassword, verifyPassword } from "./password";

export const OPERATOR_ROLES = ["OPERATOR", "SENIOR_OPERATOR", "ADMIN"] as const satisfies readonly UserRole[];
export type OperatorRole = (typeof OPERATOR_ROLES)[number];
export const isOperatorRole = (r: string): r is OperatorRole => (OPERATOR_ROLES as readonly string[]).includes(r);

export const MAX_FAILED_LOGINS = 5;
export const LOCKOUT_MINUTES = 15;

export type Operator = { id: string; fullName: string; email: string; role: OperatorRole; passwordSetAt: number };

const normalizeEmail = (e: string) => e.trim().toLowerCase();

export async function createOperator(input: { email: string; fullName: string; role: OperatorRole; password: string }): Promise<{ id: string }> {
  if (!isOperatorRole(input.role)) throw new ValidationError("role must be OPERATOR, SENIOR_OPERATOR or ADMIN");
  const email = normalizeEmail(input.email);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 255) throw new ValidationError("a valid email is required");
  const fullName = input.fullName.trim();
  if (!fullName || fullName.length > 255) throw new ValidationError("full name is required");
  const weak = validatePasswordStrength(input.password, { email, fullName });
  if (weak) throw new ValidationError(weak);
  const passwordHash = await hashPassword(input.password);
  const [row] = await getDb()
    .insert(users)
    .values({ email, fullName, role: input.role, phone: `ops:${crypto.randomUUID().replace(/-/g, "").slice(0, 20)}`, kycTier: 2, passwordHash, passwordSetAt: new Date() })
    .returning({ id: users.id });
  return { id: row!.id };
}

/** Sets (or replaces) an operator's password. Customer accounts can never hold one. */
export async function setOperatorPassword(userId: string, password: string): Promise<void> {
  const [u] = await getDb().select().from(users).where(eq(users.id, userId));
  if (!u) throw new ValidationError("user not found");
  if (!isOperatorRole(u.role)) throw new ValidationError("only operator accounts can have a password");
  const weak = validatePasswordStrength(password, { email: u.email, fullName: u.fullName });
  if (weak) throw new ValidationError(weak);
  await getDb()
    .update(users)
    .set({ passwordHash: await hashPassword(password), passwordSetAt: new Date(), failedLogins: 0, lockedUntil: null })
    .where(eq(users.id, userId));
}

export type LoginResult = { ok: true; operator: Operator } | { ok: false };

const emailFingerprint = (email: string) => sha256Hex(normalizeEmail(email)).slice(0, 12);

/**
 * Checks an email + password. Every failure looks the same to the caller (no user enumeration);
 * the reason is only written to the log, never the password. After MAX_FAILED_LOGINS consecutive
 * failures the account is locked for LOCKOUT_MINUTES; attempts while locked are rejected without
 * even checking the password and do not extend the lock.
 */
export async function authenticateOperator(email: string, password: string, now = new Date()): Promise<LoginResult> {
  const db = getDb();
  const clean = normalizeEmail(email);
  const [u] = clean.length > 255 ? [] : await db.select().from(users).where(sql`lower(${users.email}) = ${clean}`);
  if (!u || !u.passwordHash || !isOperatorRole(u.role) || u.anonymizedAt) {
    await verifyDummyPassword(password);
    log.warn("ops.login.failed", { reason: "unknown_or_no_password", email_fp: emailFingerprint(clean) });
    return { ok: false };
  }
  if (u.lockedUntil && u.lockedUntil > now) {
    await verifyDummyPassword(password);
    log.warn("ops.login.failed", { reason: "locked", user_id: u.id });
    return { ok: false };
  }
  if (!(await verifyPassword(password, u.passwordHash))) {
    const [after] = await db
      .update(users)
      .set({
        failedLogins: sql`CASE WHEN ${users.failedLogins} + 1 >= ${MAX_FAILED_LOGINS} THEN 0 ELSE ${users.failedLogins} + 1 END`,
        lockedUntil: sql`CASE WHEN ${users.failedLogins} + 1 >= ${MAX_FAILED_LOGINS} THEN ${new Date(now.getTime() + LOCKOUT_MINUTES * 60_000)}::timestamptz ELSE ${users.lockedUntil} END`,
      })
      .where(eq(users.id, u.id))
      .returning({ lockedUntil: users.lockedUntil });
    const lockedNow = Boolean(after?.lockedUntil && after.lockedUntil > now);
    log.warn("ops.login.failed", { reason: lockedNow ? "wrong_password_locked" : "wrong_password", user_id: u.id });
    return { ok: false };
  }
  await db.update(users).set({ failedLogins: 0, lockedUntil: null, lastLoginAt: now }).where(eq(users.id, u.id));
  log.info("ops.login.success", { user_id: u.id, role: u.role });
  return { ok: true, operator: toOperator(u) };
}

function toOperator(u: typeof users.$inferSelect): Operator {
  return { id: u.id, fullName: u.fullName, email: u.email, role: u.role as OperatorRole, passwordSetAt: u.passwordSetAt?.getTime() ?? 0 };
}

/**
 * Loads the operator behind a session on EVERY request, so removing a password, demoting a role,
 * locking or anonymising an account takes effect immediately rather than when the cookie expires.
 */
export async function loadActiveOperator(userId: string, expectedPasswordSetAt?: number, now = new Date()): Promise<Operator | null> {
  if (!/^[0-9a-f-]{36}$/i.test(userId)) return null;
  const [u] = await getDb().select().from(users).where(eq(users.id, userId));
  if (!u || !u.passwordHash || !isOperatorRole(u.role) || u.anonymizedAt) return null;
  if (u.lockedUntil && u.lockedUntil > now) return null;
  if (expectedPasswordSetAt !== undefined && (u.passwordSetAt?.getTime() ?? 0) !== expectedPasswordSetAt) return null;
  return toOperator(u);
}

/** True once any operator has a password: from then on the legacy shared password stops working. */
export async function anyOperatorHasPassword(): Promise<boolean> {
  const rows = await getDb().select({ id: users.id }).from(users).where(and(isNotNull(users.passwordHash))).limit(1);
  return rows.length > 0;
}

/**
 * First-operator bootstrap for deployments without shell access (called from the production build).
 * Creates one ADMIN only while NO operator has a password, never overwrites an existing password
 * and is safe to run on every build / concurrently (advisory lock).
 */
export async function bootstrapAdmin(email: string, password: string): Promise<"created" | "skipped_has_operators" | "skipped_invalid"> {
  const clean = normalizeEmail(email);
  const weak = validatePasswordStrength(password, { email: clean });
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean) || weak) {
    log.warn("ops.bootstrap.invalid", { reason: weak ?? "invalid email" });
    return "skipped_invalid";
  }
  const passwordHash = await hashPassword(password); // slow work stays outside the transaction
  return withTx(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('kautions.ops.bootstrap'))`);
    const have = await tx.select({ id: users.id }).from(users).where(isNotNull(users.passwordHash)).limit(1);
    if (have.length > 0) return "skipped_has_operators";
    const [existing] = await tx.select().from(users).where(sql`lower(${users.email}) = ${clean}`);
    if (existing && !isOperatorRole(existing.role)) {
      log.warn("ops.bootstrap.invalid", { reason: "email belongs to a non-operator account" });
      return "skipped_invalid";
    }
    if (existing) {
      await tx.update(users).set({ role: "ADMIN", passwordHash, passwordSetAt: new Date() }).where(and(eq(users.id, existing.id), sql`${users.passwordHash} IS NULL`));
    } else {
      await tx.insert(users).values({
        email: clean,
        fullName: "Operations admin",
        role: "ADMIN",
        phone: `ops:${crypto.randomUUID().replace(/-/g, "").slice(0, 20)}`,
        kycTier: 2,
        passwordHash,
        passwordSetAt: new Date(),
      });
    }
    log.info("ops.bootstrap.created", { email_fp: emailFingerprint(clean) });
    return "created";
  });
}
