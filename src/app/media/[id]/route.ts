import { eq } from "drizzle-orm";
import { getDb } from "@/core/db/client";
import { evidenceItems } from "@/core/db/schema";
import { getObjectStore } from "@/core/evidence/object-store";
import { verifyMediaSignature } from "@/core/access";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Serves one evidence object behind a short-lived HMAC signature (pre-signed GET equivalent). */
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const url = new URL(req.url);
  if (!verifyMediaSignature(id, url.searchParams.get("exp"), url.searchParams.get("sig"))) {
    return new Response("Link expired or invalid", { status: 403 });
  }
  if (!/^[0-9a-f-]{36}$/i.test(id)) return new Response("Not found", { status: 404 });
  const [item] = await getDb().select().from(evidenceItems).where(eq(evidenceItems.id, id));
  if (!item) return new Response("Not found", { status: 404 });
  if (item.purgedAt) return new Response("This file was removed under the retention policy (its SHA-256 fingerprint is kept).", { status: 410 });
  const obj = await getObjectStore().get(item.mediaUrl);
  if (!obj) return new Response("Object missing from store", { status: 410 });
  return new Response(Buffer.from(obj.bytes), {
    headers: {
      "content-type": item.contentType,
      "cache-control": "private, no-store",
      "referrer-policy": "no-referrer",
      "x-content-sha256": item.sha256Hash,
      "x-content-type-options": "nosniff",
    },
  });
}
