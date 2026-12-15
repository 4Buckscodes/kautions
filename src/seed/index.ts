// Demo/seed data. Lives outside src/core because it is vertical-specific (Layer B data only).
import fs from "node:fs/promises";
import path from "node:path";
import { and, eq, sql } from "drizzle-orm";
import { subjectsOfDeposit, tenants, users, verticalProfiles } from "@/core/db/schema";
import { getDb } from "@/core/db/client";
import { parseProfile } from "@/core/profiles/registry";
import { hashApiKey } from "@/core/http/auth";
import { canonicalJson } from "@/core/util/crypto";

import { DEMO_PHOTO_URL } from "@/demo-photo";
export { DEMO_PHOTO_URL } from "@/demo-photo";

export const DEMO = {
  tenantId: "5d1a0000-0000-4000-8000-000000000001",
  holderId: "7b2e3c10-2a7f-4e11-a80a-530b3ce01400",
  payerId: "9a3d4f40-3b8a-4c22-b91b-640a4cf02511",
  subjectId: "1e5c2b00-1d6e-4c00-9a2f-410a2bd00399",
  operatorId: "0be70000-0000-4000-8000-000000000001",
  seniorOperatorId: "0be70000-0000-4000-8000-000000000002",
} as const;

/** Loads every profiles/<profile_id>/<version>.json. Published versions are immutable. */
export async function seedProfiles(dir = path.resolve(process.cwd(), "profiles")): Promise<string[]> {
  const db = getDb();
  const out: string[] = [];
  for (const profileDir of (await fs.readdir(dir, { withFileTypes: true })).filter((d) => d.isDirectory())) {
    for (const file of (await fs.readdir(path.join(dir, profileDir.name))).filter((f) => f.endsWith(".json"))) {
      const raw = JSON.parse(await fs.readFile(path.join(dir, profileDir.name, file), "utf8")) as unknown;
      const cfg = parseProfile(raw); // halts on any design violation
      if (cfg.profile_id !== profileDir.name || `${cfg.version}.json` !== file) {
        throw new Error(`profiles/${profileDir.name}/${file} declares ${cfg.profile_id}@${cfg.version}`);
      }
      const [existing] = await db
        .select()
        .from(verticalProfiles)
        .where(and(eq(verticalProfiles.profileId, cfg.profile_id), eq(verticalProfiles.version, cfg.version)));
      if (existing) {
        if (canonicalJson(existing.configJson) !== canonicalJson(raw)) {
          throw new Error(`${cfg.profile_id}@${cfg.version} is already published with different content; bump the version instead`);
        }
      } else {
        await db.insert(verticalProfiles).values({ profileId: cfg.profile_id, version: cfg.version, configJson: raw });
      }
      out.push(`${cfg.profile_id}@${cfg.version}`);
    }
  }
  return out;
}

export async function seedDemo(opts: { tenantApiKey?: string; webhookUrl?: string | null } = {}) {
  const db = getDb();
  const apiKey = opts.tenantApiKey ?? process.env.DEMO_TENANT_API_KEY ?? "kt_test_demo_tenant_key";
  await db
    .insert(tenants)
    .values({
      id: DEMO.tenantId,
      name: "Lekki Shortlets (demo tenant)",
      apiKeyHash: hashApiKey(apiKey),
      webhookUrl: opts.webhookUrl ?? null,
      webhookSecret: "whsec_demo_only",
      defaultProfileId: "short_stay_ng",
    })
    .onConflictDoUpdate({ target: tenants.id, set: { apiKeyHash: hashApiKey(apiKey), webhookUrl: opts.webhookUrl ?? null } });

  const people = [
    { id: DEMO.holderId, fullName: "Adaeze Okafor", phone: "+2348010000001", email: "holder.demo@example.com", role: "USER" as const, bankCode: "058", accountNumber: "0123456789" },
    { id: DEMO.payerId, fullName: "Tunde Bakare", phone: "+2348010000002", email: "payer.demo@example.com", role: "USER" as const, bankCode: "044", accountNumber: "0987654321" },
    { id: DEMO.operatorId, fullName: "Kemi Adeyemi (Mediator)", phone: "+2348010000101", email: "mediator@kautions.example", role: "OPERATOR" as const },
    { id: DEMO.seniorOperatorId, fullName: "Ifeanyi Nwosu (Senior Mediator)", phone: "+2348010000102", email: "senior.mediator@kautions.example", role: "SENIOR_OPERATOR" as const },
  ];
  for (const p of people) await db.insert(users).values({ ...p, kycTier: 2 }).onConflictDoNothing();

  await db
    .insert(subjectsOfDeposit)
    .values({
      id: DEMO.subjectId,
      tenantId: DEMO.tenantId,
      holderId: DEMO.holderId,
      profileId: "short_stay_ng",
      externalRef: "LEKKI-PH1-2BR-001",
      title: "Lekki Phase 1 · 2-Bedroom Serviced Apartment",
      city: "Lagos",
      attributesJson: { bedrooms: 2, bathrooms: 2, address_area: "Lekki Phase 1", photo_url: DEMO_PHOTO_URL },
    })
    .onConflictDoUpdate({
      target: subjectsOfDeposit.id,
      set: { attributesJson: sql`CASE WHEN ${subjectsOfDeposit.attributesJson} ? 'photo_url' THEN ${subjectsOfDeposit.attributesJson} ELSE ${subjectsOfDeposit.attributesJson} || ${JSON.stringify({ photo_url: DEMO_PHOTO_URL })}::jsonb END` },
    });
  return { apiKey };
}
