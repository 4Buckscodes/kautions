// Vercel build: apply migrations and seed vertical profiles, then build Next.js.
// Production deployments always migrate. Preview deployments only migrate with MIGRATE_ON_PREVIEW=true
// (use it while previews share the production database only before real data exists, or with Neon
// preview branching, where each preview gets its own database branch).
import { spawnSync } from "node:child_process";

const vercelEnv = process.env.VERCEL_ENV ?? "local";
const shouldMigrate = vercelEnv === "production" || process.env.MIGRATE_ON_PREVIEW === "true";

if (shouldMigrate) {
  // Migrations need a direct (non-pooled) connection for advisory locks and DDL.
  const direct = process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL;
  if (!direct) throw new Error("DATABASE_URL (or DATABASE_URL_UNPOOLED) is required to migrate during the build");
  process.env.DATABASE_URL = direct;
  const { getPool, closeDb } = await import("../src/core/db/client");
  const { migrate } = await import("../src/core/db/migrate");
  const { seedProfiles, seedDemo } = await import("../src/seed");
  const applied = await migrate(getPool());
  console.log(`[vercel-build] migrations: ${applied.length ? applied.join(", ") : "up to date"}`);
  console.log(`[vercel-build] profiles: ${(await seedProfiles()).join(", ")}`);
  if (process.env.SEED_DEMO_DATA === "true") {
    await seedDemo();
    console.log("[vercel-build] demo tenant, users and subject seeded");
  }
  // First-operator bootstrap for deployments without shell access (production builds only).
  // Idempotent: does nothing once any operator has a password, never overwrites one, never logs the password.
  const { OPS_BOOTSTRAP_EMAIL: bootEmail, OPS_BOOTSTRAP_PASSWORD: bootPassword } = process.env;
  if (vercelEnv === "production" && bootEmail && bootPassword) {
    const { bootstrapAdmin } = await import("../src/core/operators/service");
    const outcome = await bootstrapAdmin(bootEmail, bootPassword);
    console.log(
      outcome === "created"
        ? `[vercel-build] ops bootstrap: created ADMIN operator ${bootEmail}. Sign in at /ops/login, then REMOVE OPS_BOOTSTRAP_EMAIL / OPS_BOOTSTRAP_PASSWORD from the environment.`
        : outcome === "skipped_has_operators"
          ? "[vercel-build] ops bootstrap: an operator already has a password, nothing changed. Remove OPS_BOOTSTRAP_EMAIL / OPS_BOOTSTRAP_PASSWORD."
          : "[vercel-build] WARNING ops bootstrap skipped: invalid email, weak password (min 12 characters, not common) or the email belongs to a non-operator account.",
    );
  }
  await closeDb();
} else {
  console.log(`[vercel-build] ${vercelEnv} build: skipping migrations (set MIGRATE_ON_PREVIEW=true to enable)`);
}

// Prove evidence storage works with this deployment's credentials (result visible in the build log).
if ((process.env.OBJECT_STORE ?? "local") === "s3") {
  // Fail the build early if a preview points at the production bucket.
  const { resolveBucket } = await import("../src/core/evidence/object-store");
  resolveBucket();
  const { objectStoreSelfTest } = await import("../src/core/evidence/self-test");
  try {
    const r = await objectStoreSelfTest();
    console.log(`[vercel-build] object store OK: ${r.store} write-once round trip with SHA-256 verified in ${r.ms}ms (${r.key})`);
    console.log(
      r.deleteOk
        ? "[vercel-build] object store delete OK (retention can remove expired evidence)"
        : `[vercel-build] WARNING object store delete FAILED: ${r.deleteError} (a bucket lock rule would cause this; retention cannot remove evidence until it is fixed)`,
    );
  } catch (err) {
    const e = err as { name?: string; message?: string; $metadata?: { httpStatusCode?: number } };
    console.warn(`[vercel-build] WARNING object store check FAILED: ${e.name ?? "Error"} (HTTP ${e.$metadata?.httpStatusCode ?? "?"}): ${e.message}`);
  }
}

const build = spawnSync("npx", ["next", "build"], { stdio: "inherit", env: process.env });
process.exit(build.status ?? 1);
