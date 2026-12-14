// Who is making this /ops request? This is the authoritative check (it reads the database);
// the Edge middleware is only a cheap first filter. Pages and server actions both call it.
import { anyOperatorHasPassword, loadActiveOperator, type Operator } from "./service";
import { basicAuthMatches } from "./access";
import { basicConfigured } from "./basic-config";
import { verifySessionToken } from "./session";

export type OpsMode =
  /** at least one operator has a password: named sign-in only, the shared password is dead */
  | "accounts"
  /** no operator password yet but the old shared credentials are configured: temporary fallback */
  | "legacy"
  /** development with nothing configured: console open, as before */
  | "open"
  /** production with nothing configured: console disabled */
  | "disabled";

export type OpsPrincipal =
  | { kind: "operator"; operator: Operator }
  /** shared basic-auth login during the transition: no personal identity, audit actor stays empty */
  | { kind: "legacy" }
  | { kind: "dev" };


export async function opsAuthMode(): Promise<OpsMode> {
  if (await anyOperatorHasPassword()) return "accounts";
  if (basicConfigured()) return "legacy";
  return process.env.NODE_ENV === "production" ? "disabled" : "open";
}

export async function resolveOpsPrincipal(input: { sessionToken?: string | null; authorization?: string | null; now?: Date }): Promise<OpsPrincipal | null> {
  const now = input.now ?? new Date();
  const session = await verifySessionToken(input.sessionToken, now.getTime());
  if (session) {
    const operator = await loadActiveOperator(session.uid, session.pw, now);
    // A revoked/locked/demoted operator is signed out; a stale session never falls through to the legacy password.
    return operator ? { kind: "operator", operator } : null;
  }
  const mode = await opsAuthMode();
  if (mode === "legacy" && basicAuthMatches(input.authorization, process.env.OPS_BASIC_AUTH_USER, process.env.OPS_BASIC_AUTH_PASSWORD)) return { kind: "legacy" };
  if (mode === "open") return { kind: "dev" };
  return null;
}
