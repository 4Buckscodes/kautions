import { NextResponse, type NextRequest } from "next/server";

/** HTTP basic auth in front of the /ops console. Mandatory in production. */
export function middleware(req: NextRequest) {
  const user = process.env.OPS_BASIC_AUTH_USER;
  const pass = process.env.OPS_BASIC_AUTH_PASSWORD;
  if (!user || !pass) {
    if (process.env.NODE_ENV === "production") {
      return new NextResponse("Operator console disabled: set OPS_BASIC_AUTH_USER / OPS_BASIC_AUTH_PASSWORD", { status: 503 });
    }
    return NextResponse.next();
  }
  const header = req.headers.get("authorization") ?? "";
  const [scheme, encoded] = header.split(" ");
  if (scheme === "Basic" && encoded) {
    const [u, ...rest] = atob(encoded).split(":");
    if (u === user && rest.join(":") === pass) return NextResponse.next();
  }
  return new NextResponse("Authentication required", { status: 401, headers: { "WWW-Authenticate": 'Basic realm="Kautions Ops"' } });
}

export const config = { matcher: ["/ops", "/ops/:path*"] };
