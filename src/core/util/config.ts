import { log } from "./log";

const DEV_DEFAULTS: Record<string, string> = {
  APP_SECRET: "kautions-dev-only-app-secret",
  KAUTIONS_OPS_API_KEY: "kt_ops_dev_key",
};
const warned = new Set<string>();

/** Reads a secret. In production a missing secret is fatal; in dev an insecure default is used once-warned. */
export function secret(name: keyof typeof DEV_DEFAULTS): string {
  const v = process.env[name];
  if (v) return v;
  if (process.env.NODE_ENV === "production") throw new Error(`${name} must be set in production`);
  if (!warned.has(name)) {
    warned.add(name);
    log.warn("config.insecure_default", { name });
  }
  return DEV_DEFAULTS[name]!;
}

/**
 * Public base URL for links (SMS, checkout, callbacks). An explicit APP_BASE_URL always wins; otherwise
 * the origin of the request being served (the domain the visitor is actually on), then Vercel's
 * deployment domain, and only as a last resort localhost for local development.
 */
export const appBaseUrl = (requestOrigin?: string): string => {
  const explicit = process.env.APP_BASE_URL;
  if (explicit) return explicit.replace(/\/$/, "");
  if (requestOrigin) return requestOrigin.replace(/\/$/, "");
  const domain = process.env.VERCEL_ENV === "production" ? process.env.VERCEL_PROJECT_PRODUCTION_URL : process.env.VERCEL_URL;
  return domain ? `https://${domain}` : "http://localhost:3000";
};

/** Origin (scheme://domain) of an incoming request, honouring the proxy headers Vercel sets. */
export function requestOrigin(req: Request): string {
  const url = new URL(req.url);
  const domain = req.headers.get("x-forwarded-host")?.split(",")[0]?.trim() || req.headers.get("host") || url.host;
  const proto = req.headers.get("x-forwarded-proto")?.split(",")[0]?.trim() || url.protocol.replace(":", "");
  return `${proto}://${domain}`;
}
export const envFlag = (name: string, dflt: boolean): boolean => {
  const v = process.env[name];
  return v === undefined ? dflt : v === "true" || v === "1";
};

/** Public demo mode: self-serve demo escrows, sample evidence, mock checkout in production. */
export const demoMode = (): boolean => process.env.DEMO_MODE === "true";

/** Party invitations are finite; operators/tenants can rotate them for longer-running escrows. */
export function partyInvitationTtlDays(): number {
  const raw = process.env.PARTY_INVITATION_TTL_DAYS;
  if (raw === undefined || raw === "") return 30;
  const days = Number(raw);
  if (!Number.isInteger(days) || days < 1 || days > 365) throw new Error("PARTY_INVITATION_TTL_DAYS must be a whole number from 1 to 365");
  return days;
}

/** The mock payment UI may be used outside development only when explicitly allowed. */
export const mockPaymentsAllowed = (): boolean =>
  process.env.NODE_ENV !== "production" || process.env.ALLOW_MOCK_PAYMENTS === "true";
