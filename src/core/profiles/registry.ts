import { and, eq } from "drizzle-orm";
import { verticalProfiles } from "../db/schema";
import { getDb, type Executor } from "../db/client";
import { NotFoundError, ProfileDesignViolationError } from "../errors";
import { profileConfigSchema, type ProfileConfig } from "./schema";

/** Parses and validates a raw profile document. Throws ProfileDesignViolationError when invalid. */
export function parseProfile(raw: unknown): ProfileConfig {
  const res = profileConfigSchema.safeParse(raw);
  if (!res.success) {
    throw new ProfileDesignViolationError(
      "Vertical profile requests behaviour the core engine cannot express",
      res.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
    );
  }
  return res.data;
}

const cache = new Map<string, ProfileConfig>(); // profile versions are immutable once published

function compareSemver(a: string, b: string): number {
  const pa = a.split(".").map(Number);
  const pb = b.split(".").map(Number);
  for (let i = 0; i < 3; i++) if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) - (pb[i] ?? 0);
  return 0;
}

export const ProfileRegistry = {
  /** Loads the exact pinned profile version an escrow was created against. */
  async load(profileId: string, version: string, db: Executor = getDb()): Promise<ProfileConfig> {
    const key = `${profileId}@${version}`;
    const hit = cache.get(key);
    if (hit) return hit;
    const [row] = await db
      .select()
      .from(verticalProfiles)
      .where(and(eq(verticalProfiles.profileId, profileId), eq(verticalProfiles.version, version)));
    if (!row) throw new NotFoundError(`Profile ${key}`);
    const cfg = parseProfile(row.configJson);
    if (cfg.profile_id !== profileId || cfg.version !== version) {
      throw new ProfileDesignViolationError(`Profile row ${key} contains a document for ${cfg.profile_id}@${cfg.version}`);
    }
    cache.set(key, cfg);
    return cfg;
  },

  /** Latest active version, used only when creating a new escrow (which then pins it). */
  async latestActive(profileId: string, db: Executor = getDb()): Promise<ProfileConfig> {
    const rows = await db
      .select({ version: verticalProfiles.version })
      .from(verticalProfiles)
      .where(and(eq(verticalProfiles.profileId, profileId), eq(verticalProfiles.isActive, true)));
    if (rows.length === 0) throw new NotFoundError(`Active profile ${profileId}`);
    const latest = rows.map((r) => r.version).sort(compareSemver).at(-1)!;
    return this.load(profileId, latest, db);
  },

  async listProfileIds(db: Executor = getDb()): Promise<string[]> {
    const rows = await db.selectDistinct({ id: verticalProfiles.profileId }).from(verticalProfiles);
    return rows.map((r) => r.id).sort();
  },

  clearCache() {
    cache.clear();
  },
};
