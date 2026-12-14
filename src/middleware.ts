import { NextResponse, type NextRequest } from "next/server";
import { basicConfigured } from "@/core/operators/basic-config";
import { basicAuthMatches, decideOpsAccess } from "@/core/operators/access";
import { sessionCookieName, verifySessionToken } from "@/core/operators/session";

/**
 * First filter in front of /ops (Edge runtime: no database here). It only checks the signed session
 * cookie, or - while the legacy shared password is still configured - the basic-auth header, and
 * sends everyone else to /ops/login. The authoritative checks (operator still exists, role,
 * lockout, "has any operator got a password yet?") run in server components and actions via
 * `resolveOpsPrincipal`, so revocation never waits for a cookie to expire.
 */
export async function middleware(req: NextRequest) {
  const sessionValid = (await verifySessionToken(req.cookies.get(sessionCookieName())?.value).catch(() => null)) !== null;
  const configured = basicConfigured();
  const decision = decideOpsAccess({
    pathname: req.nextUrl.pathname,
    sessionValid,
    basicConfigured: configured,
    basicValid: configured && basicAuthMatches(req.headers.get("authorization"), process.env.OPS_BASIC_AUTH_USER, process.env.OPS_BASIC_AUTH_PASSWORD),
    production: process.env.NODE_ENV === "production",
  });
  if (decision === "allow") return NextResponse.next();
  if (decision === "probe-disabled") {
    // Production with no legacy credentials: 503 (console disabled) unless operator accounts exist.
    const probe = await fetch(new URL("/ops/availability", req.nextUrl.origin), { cache: "no-store", signal: AbortSignal.timeout(3000) }).catch(() => null);
    if (probe?.status === 503) return new NextResponse("Operator console disabled: no operator account exists yet (see README, Operator accounts)", { status: 503 });
  }
  const login = req.nextUrl.clone();
  login.pathname = "/ops/login";
  login.search = req.method === "GET" ? `?next=${encodeURIComponent(req.nextUrl.pathname + req.nextUrl.search)}` : "";
  return NextResponse.redirect(login, 303);
}

export const config = { matcher: ["/ops", "/ops/:path*"] };
