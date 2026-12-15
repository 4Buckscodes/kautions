import { NextRequest, NextResponse } from "next/server";
import { verifySmsClaimToken } from "@/core/claims/sms-tokens";
import { appBaseUrl } from "@/core/util/config";

export const dynamic = "force-dynamic";

const headers = { "cache-control": "no-store", "referrer-policy": "no-referrer" };

/** The redirect keeps the same scoped token; it never issues a permanent party capability. */
export async function GET(_req: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const access = await verifySmsClaimToken(token);
  if (!access) return new NextResponse("Not found", { status: 404, headers });
  const path = `/e/${access.escrowId}/respond?t=${encodeURIComponent(token)}`;
  const location = process.env.APP_BASE_URL ? `${appBaseUrl()}${path}` : path;
  return new NextResponse(null, { status: 302, headers: { ...headers, location } });
}
