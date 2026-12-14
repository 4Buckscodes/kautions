// Named operator accounts for /ops: passwords, sessions, lockout, middleware rules, audit actor.
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { users } from "@/core/db/schema";
import { hashPassword, validatePasswordStrength, verifyPassword } from "@/core/operators/password";
import { createSessionToken, SESSION_TTL_SECONDS, verifySessionToken } from "@/core/operators/session";
import { basicAuthMatches, decideOpsAccess, safeNextPath } from "@/core/operators/access";
import {
  anyOperatorHasPassword, authenticateOperator, bootstrapAdmin, createOperator, loadActiveOperator, LOCKOUT_MINUTES, MAX_FAILED_LOGINS, setOperatorPassword,
} from "@/core/operators/service";
import { opsAuthMode, resolveOpsPrincipal } from "@/core/operators/principal";
import { adjudicateDispute } from "@/core/disputes/service";
import { setRetentionHold } from "@/core/retention/hold";
import { verifyAuditChain } from "@/core/audit/audit";
import { auditLogs } from "@/core/db/schema";
import { api, db, DEMO, resetDatabase, setupPendingClaim } from "./helpers";

const PW = "correct horse battery staple";
const SECRET = "test-secret-0123456789";

beforeAll(async () => {
  await resetDatabase();
});

describe("password hashing", () => {
  it("round-trips, salts every hash and stores the parameters", async () => {
    const a = await hashPassword(PW);
    const b = await hashPassword(PW);
    expect(a).not.toBe(b);
    expect(a).toMatch(/^scrypt\$32768\$8\$1\$[\w-]+\$[\w-]+$/);
    expect(a).not.toContain(PW);
    expect(await verifyPassword(PW, a)).toBe(true);
    expect(await verifyPassword(PW + "x", a)).toBe(false);
    expect(await verifyPassword("", a)).toBe(false);
  });

  it("treats malformed or hostile stored values as a non-match", async () => {
    for (const bad of [null, undefined, "", "plain", "scrypt$1$1$1$a$b", "bcrypt$32768$8$1$AAAAAAAAAAAAAAAAAAAA$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA", `scrypt$${2 ** 30}$8$1$AAAAAAAAAAAAAAAAAAAA$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA`, "scrypt$3$8$1$AAAAAAAAAAAAAAAAAAAA$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"]) {
      expect(await verifyPassword(PW, bad as string)).toBe(false);
    }
  });

  it("enforces a 12 character minimum and rejects obviously weak passwords", () => {
    expect(validatePasswordStrength("short1!")).toMatch(/at least 12/);
    expect(validatePasswordStrength("password1234")).toMatch(/common/);
    expect(validatePasswordStrength("Password123456")).toMatch(/common/);
    expect(validatePasswordStrength("aaaaaaaaaaaaaa")).toMatch(/variety/);
    expect(validatePasswordStrength("ada.obi.is.great", { email: "ada.obi@example.com" })).toMatch(/email/);
    expect(validatePasswordStrength(" has-edge-spaces-1 ")).toMatch(/spaces/);
    expect(validatePasswordStrength(PW)).toBeNull();
  });
});

describe("session cookie", () => {
  const payload = { uid: "0be70000-0000-4000-8000-000000000001", role: "ADMIN", pw: 1700000000000 };

  it("verifies a fresh token and exposes only {uid, role, exp, pw}", async () => {
    const now = Date.now();
    const t = await createSessionToken(payload, now, SECRET);
    const p = await verifySessionToken(t, now + 1000, SECRET);
    expect(p).toEqual({ ...payload, exp: Math.floor(now / 1000) + SESSION_TTL_SECONDS });
  });

  it("expires after twelve hours", async () => {
    const now = Date.now();
    const t = await createSessionToken(payload, now, SECRET);
    expect(SESSION_TTL_SECONDS).toBe(43_200);
    expect(await verifySessionToken(t, now + (SESSION_TTL_SECONDS - 5) * 1000, SECRET)).not.toBeNull();
    expect(await verifySessionToken(t, now + (SESSION_TTL_SECONDS + 1) * 1000, SECRET)).toBeNull();
  });

  it("rejects tampering, other keys and garbage", async () => {
    const now = Date.now();
    const t = await createSessionToken(payload, now, SECRET);
    const [body, sig] = t.split(".");
    const forged = Buffer.from(JSON.stringify({ ...payload, role: "SENIOR_OPERATOR", exp: Math.floor(now / 1000) + 99999 })).toString("base64url");
    expect(await verifySessionToken(`${forged}.${sig}`, now, SECRET)).toBeNull();
    expect(await verifySessionToken(`${body}.${sig!.slice(0, -2)}AA`, now, SECRET)).toBeNull();
    expect(await verifySessionToken(t, now, "another-secret-0123456789")).toBeNull();
    for (const junk of ["", "x", "a.b.c", ".", "..", "!!!.???", t + "."]) expect(await verifySessionToken(junk, now, SECRET)).toBeNull();
    expect(await verifySessionToken(undefined, now, SECRET)).toBeNull();
  });
});

describe("middleware decision (pure)", () => {
  const base = { pathname: "/ops", sessionValid: false, basicConfigured: false, basicValid: false, production: true };
  it("always lets the login pages through", () => {
    expect(decideOpsAccess({ ...base, pathname: "/ops/login" })).toBe("allow");
    expect(decideOpsAccess({ ...base, pathname: "/ops/login/" })).toBe("allow");
    expect(decideOpsAccess({ ...base, pathname: "/ops/legacy-login" })).toBe("allow");
    expect(decideOpsAccess({ ...base, pathname: "/ops/loginx" })).toBe("probe-disabled");
  });
  it("requires a valid session otherwise", () => {
    expect(decideOpsAccess({ ...base, pathname: "/ops/escrows/1" })).toBe("probe-disabled");
    expect(decideOpsAccess({ ...base, pathname: "/ops/escrows/1", basicConfigured: true })).toBe("redirect-login");
    expect(decideOpsAccess({ ...base, pathname: "/ops/escrows/1", sessionValid: true })).toBe("allow");
  });
  it("accepts basic auth only while it is configured and correct (the server then re-checks the mode)", () => {
    expect(decideOpsAccess({ ...base, basicConfigured: true, basicValid: true })).toBe("allow");
    expect(decideOpsAccess({ ...base, basicConfigured: true, basicValid: false })).toBe("redirect-login");
  });
  it("stays closed in production with nothing configured and open only in development", () => {
    expect(decideOpsAccess({ ...base })).toBe("probe-disabled"); // middleware asks /ops/availability: 503 when no operator exists
    expect(decideOpsAccess({ ...base, sessionValid: true })).toBe("allow");
    expect(decideOpsAccess({ ...base, production: false })).toBe("allow");
    expect(decideOpsAccess({ ...base, production: false, basicConfigured: true })).toBe("redirect-login");
  });
  it("parses basic auth strictly", () => {
    const h = (u: string, p: string) => "Basic " + Buffer.from(`${u}:${p}`).toString("base64");
    expect(basicAuthMatches(h("ops", "se:cret"), "ops", "se:cret")).toBe(true);
    expect(basicAuthMatches(h("ops", "wrong"), "ops", "se:cret")).toBe(false);
    expect(basicAuthMatches(h("OPS", "se:cret"), "ops", "se:cret")).toBe(false);
    expect(basicAuthMatches("Basic %%%", "ops", "x")).toBe(false);
    expect(basicAuthMatches(null, "ops", "x")).toBe(false);
    expect(basicAuthMatches(h("ops", "x"), undefined, undefined)).toBe(false);
  });
});

describe("open redirect protection", () => {
  it("keeps same-site /ops paths and rejects everything else", () => {
    expect(safeNextPath("/ops")).toBe("/ops");
    expect(safeNextPath("/ops/escrows/abc?x=1")).toBe("/ops/escrows/abc?x=1");
    for (const bad of [
      "https://evil.example/ops", "//evil.example", "///evil.example", "/\\evil.example", "/ops/..\\..\\x", "javascript:alert(1)", "/ops\r\nSet-Cookie: a=b",
      "/", "/e/123", "/opsy", "/ops/login", "/ops/legacy-login", "http:/evil.example", "evil.example", "", null, undefined, 42, "/ops/%0d%0a" + "a".repeat(600),
    ]) {
      expect(safeNextPath(bad)).toBe("/ops");
    }
  });
});

describe("operator accounts", () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  const mk = (role: "OPERATOR" | "SENIOR_OPERATOR" | "ADMIN" = "OPERATOR", email = "ada@kautions.test") => createOperator({ email, fullName: "Ada Obi", role, password: PW });

  it("logs in with the right password (case-insensitive email) and records last_login_at", async () => {
    const { id } = await mk();
    const r = await authenticateOperator("  ADA@kautions.test ", PW);
    expect(r.ok && r.operator.id).toBe(id);
    const [u] = await db().select().from(users).where(eq(users.id, id));
    expect(u!.lastLoginAt).not.toBeNull();
    expect(u!.passwordHash).not.toContain(PW);
    expect(u!.passwordHash!.startsWith("scrypt$")).toBe(true);
  });

  it("fails identically for wrong password, unknown email and customer accounts", async () => {
    await mk();
    expect(await authenticateOperator("ada@kautions.test", "wrong password 123")).toEqual({ ok: false });
    expect(await authenticateOperator("nobody@kautions.test", PW)).toEqual({ ok: false });
    expect(await authenticateOperator("holder.demo@example.com", PW)).toEqual({ ok: false });
  });

  it("locks after 5 consecutive failures for 15 minutes, then unlocks; success resets the counter", async () => {
    const { id } = await mk();
    const t0 = new Date("2030-01-01T10:00:00Z");
    for (let i = 0; i < MAX_FAILED_LOGINS - 1; i++) await authenticateOperator("ada@kautions.test", "wrong password 123", t0);
    // a success in between resets the streak
    expect((await authenticateOperator("ada@kautions.test", PW, t0)).ok).toBe(true);
    for (let i = 0; i < MAX_FAILED_LOGINS; i++) await authenticateOperator("ada@kautions.test", "wrong password 123", t0);
    const [locked] = await db().select().from(users).where(eq(users.id, id));
    expect(locked!.lockedUntil!.getTime()).toBe(t0.getTime() + LOCKOUT_MINUTES * 60_000);
    // the right password is refused while locked, and does not extend the lock
    expect((await authenticateOperator("ada@kautions.test", PW, new Date(t0.getTime() + 60_000))).ok).toBe(false);
    expect((await loadActiveOperator(id, undefined, new Date(t0.getTime() + 60_000)))).toBeNull();
    const [still] = await db().select().from(users).where(eq(users.id, id));
    expect(still!.lockedUntil!.getTime()).toBe(locked!.lockedUntil!.getTime());
    // after 15 minutes the account works again
    const later = new Date(t0.getTime() + LOCKOUT_MINUTES * 60_000 + 1000);
    expect((await authenticateOperator("ada@kautions.test", PW, later)).ok).toBe(true);
  });

  it("demo operators have no password and cannot be given one by sign-in; customers cannot hold passwords", async () => {
    for (const email of ["mediator@kautions.example", "senior.mediator@kautions.example"]) {
      const [u] = await db().select().from(users).where(eq(users.email, email));
      expect(u!.passwordHash).toBeNull();
      for (const guess of ["", "mediator", PW, "password"]) expect((await authenticateOperator(email, guess)).ok).toBe(false);
    }
    await expect(setOperatorPassword(DEMO.holderId, PW)).rejects.toThrow(/only operator/);
    await expect(db().update(users).set({ passwordHash: "scrypt$x" }).where(eq(users.id, DEMO.holderId))).rejects.toMatchObject({ cause: { constraint: "users_password_operators_only" } });
    await expect(createOperator({ email: "x@kautions.test", fullName: "X Y", role: "USER" as any, password: PW })).rejects.toThrow();
    await expect(createOperator({ email: "x@kautions.test", fullName: "X Y", role: "ADMIN", password: "short" })).rejects.toThrow(/at least 12/);
  });

  it("revocation takes effect on the next request: removed password, demotion to customer, new password", async () => {
    const { id } = await mk("SENIOR_OPERATOR");
    const ok = await authenticateOperator("ada@kautions.test", PW);
    if (!ok.ok) throw new Error("login failed");
    const token = await createSessionToken({ uid: id, role: ok.operator.role, pw: ok.operator.passwordSetAt });
    expect((await resolveOpsPrincipal({ sessionToken: token }))?.kind).toBe("operator");
    // changing the password signs old sessions out
    await new Promise((r) => setTimeout(r, 5));
    await setOperatorPassword(id, "another long passphrase 42");
    expect(await resolveOpsPrincipal({ sessionToken: token })).toBeNull();
    // demotion / removal
    const ok2 = await authenticateOperator("ada@kautions.test", "another long passphrase 42");
    if (!ok2.ok) throw new Error("login failed");
    const t2 = await createSessionToken({ uid: id, role: "SENIOR_OPERATOR", pw: ok2.operator.passwordSetAt });
    await db().update(users).set({ passwordHash: null }).where(eq(users.id, id));
    expect(await resolveOpsPrincipal({ sessionToken: t2 })).toBeNull();
    // restored password but demoted to a customer role: the DB constraint forbids the combination outright
    await expect(db().update(users).set({ passwordHash: await hashPassword("x".repeat(14)), role: "USER" }).where(eq(users.id, id))).rejects.toThrow();
  });

  it("uses the role stored in the database, not the one in the cookie", async () => {
    const { id } = await mk("OPERATOR");
    const r = await authenticateOperator("ada@kautions.test", PW);
    if (!r.ok) throw new Error("login failed");
    const forgedRole = await createSessionToken({ uid: id, role: "ADMIN", pw: r.operator.passwordSetAt });
    const p = await resolveOpsPrincipal({ sessionToken: forgedRole });
    expect(p?.kind === "operator" && p.operator.role).toBe("OPERATOR");
  });
});

describe("console mode and legacy fallback", () => {
  const basicHeader = "Basic " + Buffer.from("ops:legacy-pass").toString("base64");
  beforeEach(async () => {
    await resetDatabase();
    delete process.env.OPS_BASIC_AUTH_USER;
    delete process.env.OPS_BASIC_AUTH_PASSWORD;
  });

  it("legacy basic auth works only while no operator has a password", async () => {
    process.env.OPS_BASIC_AUTH_USER = "ops";
    process.env.OPS_BASIC_AUTH_PASSWORD = "legacy-pass";
    expect(await opsAuthMode()).toBe("legacy");
    expect((await resolveOpsPrincipal({ authorization: basicHeader }))?.kind).toBe("legacy");
    expect(await resolveOpsPrincipal({ authorization: "Basic " + Buffer.from("ops:nope").toString("base64") })).toBeNull();
    expect(await resolveOpsPrincipal({})).toBeNull();
    await createOperator({ email: "ada@kautions.test", fullName: "Ada Obi", role: "ADMIN", password: PW });
    expect(await anyOperatorHasPassword()).toBe(true);
    expect(await opsAuthMode()).toBe("accounts");
    expect(await resolveOpsPrincipal({ authorization: basicHeader })).toBeNull();
  });

  it("is open only outside production with nothing configured", async () => {
    expect(await opsAuthMode()).toBe("open");
    expect((await resolveOpsPrincipal({}))?.kind).toBe("dev");
    const env = process.env as Record<string, string | undefined>;
    const prev = env.NODE_ENV;
    env.NODE_ENV = "production";
    try {
      expect(await opsAuthMode()).toBe("disabled");
      expect(await resolveOpsPrincipal({})).toBeNull();
    } finally {
      env.NODE_ENV = prev;
    }
    // the Edge middleware's probe: 503 while disabled, 204 once an operator account exists
    const { GET: availability } = await import("@/app/ops/availability/route");
    env.NODE_ENV = "production";
    try {
      expect((await availability()).status).toBe(503);
      await createOperator({ email: "grace@kautions.test", fullName: "Grace Eze", role: "ADMIN", password: PW });
      expect((await availability()).status).toBe(204);
    } finally {
      env.NODE_ENV = prev;
    }
    await resetDatabase();
    // once accounts exist the console is never "open", even in development
    await createOperator({ email: "ada@kautions.test", fullName: "Ada Obi", role: "ADMIN", password: PW });
    expect(await resolveOpsPrincipal({})).toBeNull();
  });
});

describe("audit actor and role enforcement", () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  async function contested(amountKobo: number) {
    const { escrow, claim } = await setupPendingClaim({ amountKobo });
    const c = await api("POST", `/v1/claims/${claim.id}/respond`, { action: "CONTEST", rebuttal_text: "no" });
    return { escrowId: escrow.id, disputeId: c.body.dispute.id as string, requiresSenior: c.body.dispute.requires_senior as boolean };
  }
  const body = (mediator_id: string) => ({ mediator_id, decision: "SPLIT_CUSTOM", awarded_holder_kobo: 4_000_000, refunded_payer_kobo: 6_000_000, rationale: "Evidence supports a partial award." });

  it("records the signed-in operator as the audit actor and keeps the chain valid", async () => {
    const op = await createOperator({ email: "ada@kautions.test", fullName: "Ada Obi", role: "OPERATOR", password: PW });
    const { escrowId, disputeId } = await contested(4_000_000);
    await setRetentionHold(escrowId, { hold: true, reason: "regulator enquiry" }, op.id);
    await setRetentionHold(escrowId, { hold: false }, op.id);
    await adjudicateDispute(disputeId, { ...body(op.id), awarded_holder_kobo: 3_000_000, refunded_payer_kobo: 1_000_000 });
    const rows = await db().select().from(auditLogs).where(eq(auditLogs.escrowId, escrowId));
    const actor = (a: string) => rows.find((r) => r.action === a)?.actorId;
    expect(actor("RETENTION_HOLD_PLACED")).toBe(op.id);
    expect(actor("RETENTION_HOLD_RELEASED")).toBe(op.id);
    expect(actor("DISPUTE_ADJUDICATED")).toBe(op.id);
    expect((await verifyAuditChain(db(), escrowId)).valid).toBe(true);
  });

  it("the machine API key keeps working with no personal identity", async () => {
    const { escrowId } = await contested(4_000_000);
    const r = await api("POST", `/v1/ops/escrows/${escrowId}/retention-hold`, { hold: true, reason: "legal request" }, { key: process.env.KAUTIONS_OPS_API_KEY });
    expect(r.status).toBe(200);
    const rows = await db().select().from(auditLogs).where(eq(auditLogs.escrowId, escrowId));
    expect(rows.find((x) => x.action === "RETENTION_HOLD_PLACED")?.actorId).toBeNull();
    expect((await verifyAuditChain(db(), escrowId)).valid).toBe(true);
  });

  it("a dispute above the escalation threshold needs a senior operator or admin", async () => {
    const junior = await createOperator({ email: "jun@kautions.test", fullName: "Jun Ior", role: "OPERATOR", password: PW });
    const senior = await createOperator({ email: "sen@kautions.test", fullName: "Sen Ior", role: "SENIOR_OPERATOR", password: PW });
    const { disputeId, requiresSenior } = await contested(8_000_000);
    expect(requiresSenior).toBe(true);
    const split = { awarded_holder_kobo: 4_000_000, refunded_payer_kobo: 4_000_000 };
    await expect(adjudicateDispute(disputeId, { ...body(junior.id), ...split })).rejects.toThrow(/senior/);
    const r = await adjudicateDispute(disputeId, { ...body(senior.id), ...split });
    expect(r.dispute.mediatorId).toBe(senior.id);
  });

  it("a customer account cannot adjudicate", async () => {
    const { disputeId } = await contested(4_000_000);
    await expect(adjudicateDispute(disputeId, body(DEMO.holderId))).rejects.toThrow(/operator/);
  });
});

describe("bootstrap", () => {
  beforeEach(async () => {
    await resetDatabase();
  });
  const BOOT = "bootstrap passphrase 2026";

  it("creates one ADMIN when nobody has a password, and is idempotent", async () => {
    expect(await bootstrapAdmin("Owner@Kautions.test", BOOT)).toBe("created");
    const [u] = await db().select().from(users).where(eq(users.email, "owner@kautions.test"));
    expect(u!.role).toBe("ADMIN");
    expect(await verifyPassword(BOOT, u!.passwordHash)).toBe(true);
    expect((await authenticateOperator("owner@kautions.test", BOOT)).ok).toBe(true);
    expect(await bootstrapAdmin("Owner@Kautions.test", BOOT)).toBe("skipped_has_operators");
    expect(await bootstrapAdmin("other@kautions.test", "a different passphrase 99")).toBe("skipped_has_operators");
    const admins = await db().select().from(users).where(eq(users.role, "ADMIN"));
    expect(admins).toHaveLength(1);
  });

  it("never overwrites an existing password, even for the same email with a new bootstrap password", async () => {
    await createOperator({ email: "ada@kautions.test", fullName: "Ada Obi", role: "SENIOR_OPERATOR", password: PW });
    expect(await bootstrapAdmin("ada@kautions.test", BOOT)).toBe("skipped_has_operators");
    expect((await authenticateOperator("ada@kautions.test", PW)).ok).toBe(true);
    expect((await authenticateOperator("ada@kautions.test", BOOT)).ok).toBe(false);
  });

  it("rejects weak passwords, bad emails and customer emails, and the seeded demo operators stay passwordless", async () => {
    expect(await bootstrapAdmin("owner@kautions.test", "short")).toBe("skipped_invalid");
    expect(await bootstrapAdmin("not-an-email", BOOT)).toBe("skipped_invalid");
    expect(await bootstrapAdmin("holder.demo@example.com", BOOT)).toBe("skipped_invalid");
    // an existing passwordless operator (the seeded demo mediators) is never adopted either
    const [demoOp] = await db().select().from(users).where(eq(users.role, "OPERATOR"));
    if (demoOp) expect(await bootstrapAdmin(demoOp.email, BOOT)).toBe("skipped_invalid");
    expect(await anyOperatorHasPassword()).toBe(false);
  });
});
