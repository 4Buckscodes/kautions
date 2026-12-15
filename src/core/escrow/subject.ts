import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "../db/client";
import { subjectsOfDeposit, tenants, users } from "../db/schema";
import { NotFoundError, ValidationError } from "../errors";
import { ProfileRegistry } from "../profiles/registry";
import type { Actor } from "./state-machine";
import { parse } from "./service";

const uuid = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i, "must be a UUID");
const attributes = z.record(z.string(), z.unknown());
const subjectInput = z.object({
  holder_id: uuid,
  profile_id: z.string().min(1).max(64).optional(),
  external_ref: z.string().trim().min(1).max(128),
  title: z.string().trim().min(1).max(255),
  city: z.string().trim().min(1).max(128),
  attributes_json: attributes.optional(),
}).strict();
const subjectPatch = subjectInput.partial().omit({ holder_id: true, profile_id: true }).strict();

/** An optional photo is a browser-facing URL, never an arbitrary URL from tenant data. */
export function allowedPhotoUrl(value: unknown, configured = process.env.ALLOWED_PHOTO_HOSTS ?? ""): string | undefined {
  if (typeof value !== "string" || value.length > 2048 || !/^https:\/\//i.test(value)) return undefined;
  const allowed = new Set(configured.split(",").map((s) => s.trim().toLowerCase()).filter(Boolean));
  if (!allowed.size) return undefined;
  try {
    const u = new URL(value);
    if (u.protocol !== "https:" || u.username || u.password || (u.port && u.port !== "443") || !allowed.has(u.hostname.toLowerCase())) return undefined;
    return u.href;
  } catch {
    return undefined;
  }
}

/** The party receives only explicitly public attributes. The tenant and operators retain their own data. */
export function subjectAttributes(raw: unknown, party = false): Record<string, unknown> {
  const data = raw && typeof raw === "object" && !Array.isArray(raw) ? raw as Record<string, unknown> : {};
  const safe = party ? {} : { ...data };
  if (party) {
    for (const key of ["bedrooms", "bathrooms", "address_area"]) if (key in data) safe[key] = data[key];
  }
  const photo = allowedPhotoUrl(data.photo_url);
  if (photo) safe.photo_url = photo;
  else delete safe.photo_url;
  return safe;
}

/** Tenant subject creation/update; untrusted photo domains are ignored, never fetched on the server. */
export async function createSubject(actor: Extract<Actor, { kind: "tenant" }>, body: unknown) {
  const input = parse(subjectInput, body);
  const db = getDb();
  const [tenant] = await db.select().from(tenants).where(eq(tenants.id, actor.tenantId));
  if (!tenant) throw new NotFoundError("Tenant");
  const [holder] = await db.select({ id: users.id }).from(users).where(eq(users.id, input.holder_id));
  if (!holder) throw new NotFoundError("User");
  const profileId = input.profile_id ?? tenant.defaultProfileId;
  try { await ProfileRegistry.latestActive(profileId, db); }
  catch (err) {
    if (err instanceof NotFoundError) throw new ValidationError("profile_id must reference an active profile", { profile_id: profileId });
    throw err;
  }
  const [subject] = await db.insert(subjectsOfDeposit).values({
    tenantId: actor.tenantId,
    holderId: input.holder_id,
    profileId,
    externalRef: input.external_ref,
    title: input.title,
    city: input.city,
    attributesJson: subjectAttributes(input.attributes_json),
  }).returning();
  return subject!;
}

export async function updateSubject(actor: Extract<Actor, { kind: "tenant" }>, id: string, body: unknown) {
  if (!uuid.safeParse(id).success) throw new NotFoundError("Subject");
  const input = parse(subjectPatch, body);
  if (!Object.keys(input).length) throw new ValidationError("No subject fields to update");
  const db = getDb();
  const [subject] = await db.select().from(subjectsOfDeposit).where(and(eq(subjectsOfDeposit.id, id), eq(subjectsOfDeposit.tenantId, actor.tenantId)));
  if (!subject) throw new NotFoundError("Subject");
  const [updated] = await db.update(subjectsOfDeposit).set({
    ...(input.external_ref !== undefined && { externalRef: input.external_ref }),
    ...(input.title !== undefined && { title: input.title }),
    ...(input.city !== undefined && { city: input.city }),
    ...(input.attributes_json !== undefined && { attributesJson: subjectAttributes({ ...subjectAttributes(subject.attributesJson), ...input.attributes_json }) }),
  }).where(eq(subjectsOfDeposit.id, id)).returning();
  return updated!;
}
