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

/** Public base URL for links in SMS and emails. On Vercel, falls back to the production domain. */
export const appBaseUrl = (): string => {
  const explicit = process.env.APP_BASE_URL;
  if (explicit) return explicit.replace(/\/$/, "");
  const domain = process.env.VERCEL_ENV === "production" ? process.env.VERCEL_PROJECT_PRODUCTION_URL : process.env.VERCEL_URL;
  return domain ? `https://${domain}` : "http://localhost:3000";
};
export const envFlag = (name: string, dflt: boolean): boolean => {
  const v = process.env[name];
  return v === undefined ? dflt : v === "true" || v === "1";
};

/** Public demo mode: self-serve demo escrows, sample evidence, mock checkout in production. */
export const demoMode = (): boolean => process.env.DEMO_MODE === "true";

/** The mock payment UI may be used outside development only when explicitly allowed. */
export const mockPaymentsAllowed = (): boolean =>
  process.env.NODE_ENV !== "production" || process.env.ALLOW_MOCK_PAYMENTS === "true";
