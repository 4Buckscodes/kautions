// Spec section 1: Layer A must stay vertical-agnostic; escrows pin their profile version; profiles
// asking for behaviour the core cannot express are rejected ("halt and flag the design violation").
import fs from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { escrows, verticalProfiles } from "@/core/db/schema";
import { parseProfile, ProfileRegistry } from "@/core/profiles/registry";
import { ProfileDesignViolationError } from "@/core/errors";
import { api, checkIn, checkOut, createFundedEscrow, db, resetDatabase } from "./helpers";

const baseProfile = () => JSON.parse(fs.readFileSync(path.resolve("profiles/short_stay_ng/1.0.0.json"), "utf8"));

function walk(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) => (d.isDirectory() ? walk(path.join(dir, d.name)) : [path.join(dir, d.name)]));
}

describe("Layer A purity", () => {
  it("core services, schema and API contain no vertical-specific terms or hard-coded windows", () => {
    const forbidden = [/short_?stay/i, /shortlet/i, /\bguests?\b/i, /\bhosts?\b/i, /\brooms?\b/i, /\b\d+\s*\*\s*3600\b/, /\b\d+\s*h(ours?)?\b/i];
    const files = [...walk("src/core"), ...walk("db/migrations")];
    const hits: string[] = [];
    for (const f of files) {
      fs.readFileSync(f, "utf8")
        .split("\n")
        .forEach((line, i) => {
          // The HTTP "Host" header and URL.host are web plumbing, not shortlet vocabulary.
          const plumbing = line.replace(/x-forwarded-host|get\("host"\)|\burl\.host\b/g, "");
          for (const re of forbidden) if (re.test(plumbing)) hits.push(`${f}:${i + 1}: ${line.trim()}`);
        });
    }
    expect(hits).toEqual([]);
  });
});

describe("profile validation (anti-goal constraint)", () => {
  it("accepts the shipped short_stay_ng@1.0.0 profile", () => {
    expect(parseProfile(baseProfile()).profile_id).toBe("short_stay_ng");
  });

  it.each([
    ["silence may never auto-approve", (p: any) => (p.feature_flags.silence_auto_approves_claim = true)],
    ["multiple claims not implemented", (p: any) => (p.feature_flags.allow_multiple_claims = true)],
    ["mileage capture not implemented", (p: any) => (p.feature_flags.mileage_capture = true)],
    ["unknown release trigger", (p: any) => (p.release_trigger = "end_of_month")],
    ["holder-borne fee not implemented", (p: any) => (p.custody_fee.borne_by = "deposit_holder")],
    ["min fee above max", (p: any) => (p.custody_fee.min_kobo = 2_000_000)],
    ["unknown top-level key", (p: any) => (p.auto_approve_after_hours = 12)],
    ["duplicate reason codes", (p: any) => p.claim_reason_taxonomy.push(p.claim_reason_taxonomy[0])],
  ])("rejects: %s", (_name, mutate) => {
    const p = baseProfile();
    mutate(p);
    expect(() => parseProfile(p)).toThrow(ProfileDesignViolationError);
  });
});

describe("escrow profile pinning", () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  it("existing escrows keep their pinned version; new escrows pick up the newest version", async () => {
    const old = await createFundedEscrow();
    const v2 = { ...baseProfile(), version: "1.1.0", time_windows: { ...baseProfile().time_windows, claim_window_hours: 24 } };
    await db().insert(verticalProfiles).values({ profileId: "short_stay_ng", version: "1.1.0", configJson: v2 });
    ProfileRegistry.clearCache();

    await checkIn(old.id);
    await checkOut(old.id);
    const [o] = await db().select().from(escrows).where(eq(escrows.id, old.id));
    expect(o!.profileVersion).toBe("1.0.0");
    expect(Math.round((o!.claimDeadlineAt!.getTime() - Date.now()) / 3_600_000)).toBe(48);

    const fresh = await createFundedEscrow();
    await checkIn(fresh.id);
    await checkOut(fresh.id);
    const [n] = await db().select().from(escrows).where(eq(escrows.id, fresh.id));
    expect(n!.profileVersion).toBe("1.1.0");
    expect(Math.round((n!.claimDeadlineAt!.getTime() - Date.now()) / 3_600_000)).toBe(24);
  });

  it("the profile endpoint serves the pinned configuration", async () => {
    const r = await api("GET", "/v1/profiles/short_stay_ng/1.0.0");
    expect(r.status).toBe(200);
    expect(r.body.lexicon.deposit_payer).toBe("Guest");
  });
});
