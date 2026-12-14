import { NextResponse, type NextRequest } from "next/server";
import { opsAuthMode } from "@/core/operators/principal";
import { basicAuthMatches, safeNextPath } from "@/core/operators/access";

export const dynamic = "force-dynamic";

/**
 * Transitional only: triggers the browser's basic-auth prompt while NO operator has a password yet.
 * As soon as one operator account has a password this route stops working and redirects to the login page.
 */
export async function GET(req: NextRequest) {
  const url = req.nextUrl.clone();
  if ((await opsAuthMode()) !== "legacy") {
    url.pathname = "/ops/login";
    url.search = "";
    return NextResponse.redirect(url, 303);
  }
  if (basicAuthMatches(req.headers.get("authorization"), process.env.OPS_BASIC_AUTH_USER, process.env.OPS_BASIC_AUTH_PASSWORD)) {
    const dest = req.nextUrl.clone();
    const target = new URL(safeNextPath(req.nextUrl.searchParams.get("next")), req.url);
    dest.pathname = target.pathname;
    dest.search = target.search;
    return NextResponse.redirect(dest, 303);
  }
  return new NextResponse("Authentication required", { status: 401, headers: { "WWW-Authenticate": 'Basic realm="Kautions Ops"' } });
}
