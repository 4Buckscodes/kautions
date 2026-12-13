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

export const appBaseUrl = (): string => (process.env.APP_BASE_URL ?? "http://localhost:3000").replace(/\/$/, "");
export const envFlag = (name: string, dflt: boolean): boolean => {
  const v = process.env[name];
  return v === undefined ? dflt : v === "true" || v === "1";
};
