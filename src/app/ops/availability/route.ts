import { NextResponse } from "next/server";
import { opsAuthMode } from "@/core/operators/principal";

export const dynamic = "force-dynamic";

/**
 * Used by the Edge middleware, which has no database access: 503 while the console is disabled
 * (production, no operator has a password, no legacy shared credentials), 204 otherwise.
 * Carries no body, so it reveals nothing beyond that single bit.
 */
export async function GET() {
  return new NextResponse(null, { status: (await opsAuthMode()) === "disabled" ? 503 : 204, headers: { "Cache-Control": "no-store" } });
}
