import { NextRequest, NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { partyLink, verifySmsClaimToken } from "@/core/access";
import { getDb } from "@/core/db/client";
import { escrows } from "@/core/db/schema";

export const dynamic = "force-dynamic";

/** A payer-only capability in claim SMS; no token is accepted for another party or escrow. */
export async function GET(_req: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const id = verifySmsClaimToken(token);
  if (!id) return new NextResponse("Not found", { status: 404 });
  const [escrow] = await getDb().select({ payerId: escrows.payerId }).from(escrows).where(eq(escrows.id, id));
  if (!escrow) return new NextResponse("Not found", { status: 404 });
  const destination = partyLink(id, escrow.payerId, "/respond");
  const parsed = new URL(destination);
  // An explicit public origin wins; otherwise stay on the origin the visitor actually opened (including previews).
  const location = process.env.APP_BASE_URL ? destination : `${parsed.pathname}${parsed.search}`;
  return new NextResponse(null, { status: 302, headers: { location, "cache-control": "no-store", "referrer-policy": "no-referrer" } });
}
