// Pure, Edge-safe access rules for the /ops console. The middleware cannot query the database, so
// it only makes the cheap decision here; the real gate is `resolveOpsPrincipal` (principal.ts),
// which every /ops page and server action calls and which DOES consult the database.

/** Pages that must stay reachable without being signed in. */
export const OPS_PUBLIC_PATHS = ["/ops/login", "/ops/legacy-login", "/ops/availability"];

export type OpsAccessInput = {
  pathname: string;
  /** The session cookie carries a valid signature and has not expired. */
  sessionValid: boolean;
  /** OPS_BASIC_AUTH_USER and OPS_BASIC_AUTH_PASSWORD are both set. */
  basicConfigured: boolean;
  /** The request's Authorization header matches them. */
  basicValid: boolean;
  production: boolean;
};
/**
 * "probe-disabled": production, nothing configured and no session. The middleware cannot tell whether
 * operator accounts exist (no database on the Edge), so it asks /ops/availability, which answers 503
 * when the console is disabled (no operator password and no legacy credentials) and 204 otherwise.
 */
export type OpsAccessDecision = "allow" | "redirect-login" | "probe-disabled";

/**
 * "allow" only means "let the request reach the server code, which re-checks against the database":
 *  - a valid session, or a valid legacy basic-auth header (honoured by the server only while no
 *    operator has a password), or development with nothing configured (server decides again).
 * Everything else is sent to the login page, which explains which mode applies.
 */
export function decideOpsAccess(i: OpsAccessInput): OpsAccessDecision {
  const path = i.pathname.length > 1 ? i.pathname.replace(/\/+$/, "") : i.pathname;
  if (OPS_PUBLIC_PATHS.includes(path)) return "allow";
  if (i.sessionValid) return "allow";
  if (i.basicConfigured && i.basicValid) return "allow";
  if (!i.basicConfigured && !i.production) return "allow";
  if (!i.basicConfigured && i.production) return "probe-disabled";
  return "redirect-login";
}

/** Constant-time string comparison that works on the Edge runtime (no node:crypto). */
export function constantTimeEqual(a: string, b: string): boolean {
  const ea = new TextEncoder().encode(a);
  const eb = new TextEncoder().encode(b);
  let diff = ea.length ^ eb.length;
  const n = Math.max(ea.length, eb.length);
  for (let i = 0; i < n; i++) diff |= (ea[i] ?? 0) ^ (eb[i] ?? 0);
  return diff === 0;
}

/** Does an `Authorization: Basic ...` header carry exactly these credentials? */
export function basicAuthMatches(header: string | null | undefined, user: string | undefined, pass: string | undefined): boolean {
  if (!user || !pass || !header) return false;
  const [scheme, encoded] = header.split(" ");
  if (scheme?.toLowerCase() !== "basic" || !encoded) return false;
  let decoded: string;
  try {
    decoded = new TextDecoder().decode(Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0)));
  } catch {
    return false;
  }
  const idx = decoded.indexOf(":");
  if (idx < 0) return false;
  const okUser = constantTimeEqual(decoded.slice(0, idx), user);
  const okPass = constantTimeEqual(decoded.slice(idx + 1), pass);
  return okUser && okPass;
}

/**
 * Only same-site paths under /ops are accepted as a post-login destination; anything else
 * (absolute URLs, protocol-relative "//domain", backslash tricks, other sections) becomes "/ops".
 */
export function safeNextPath(next: unknown): string {
  const fallback = "/ops";
  if (typeof next !== "string" || next.length === 0 || next.length > 512) return fallback;
  if (!next.startsWith("/") || next.startsWith("//") || /[\\\u0000-\u001f\u007f]/.test(next)) return fallback;
  let url: URL;
  try {
    url = new URL(next, "http://same-site.invalid");
  } catch {
    return fallback;
  }
  if (url.origin !== "http://same-site.invalid") return fallback;
  if (url.pathname !== "/ops" && !url.pathname.startsWith("/ops/")) return fallback;
  if (OPS_PUBLIC_PATHS.includes(url.pathname.replace(/\/+$/, ""))) return fallback;
  return url.pathname + url.search;
}
