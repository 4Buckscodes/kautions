import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { resolveOpsPrincipal, type OpsPrincipal } from "@/core/operators/principal";
import { sessionCookieName } from "@/core/operators/session";

/** Who is calling? Re-validated against the database on every call (never trusts the cookie alone). */
export async function getOpsPrincipal(): Promise<OpsPrincipal | null> {
  const [jar, h] = await Promise.all([cookies(), headers()]);
  return resolveOpsPrincipal({ sessionToken: jar.get(sessionCookieName())?.value, authorization: h.get("authorization") });
}

/** For pages: send anonymous visitors to the login page. */
export async function requireOpsPrincipal(): Promise<OpsPrincipal> {
  const p = await getOpsPrincipal();
  if (!p) redirect("/ops/login");
  return p;
}

export const ROLE_LABEL: Record<string, string> = { OPERATOR: "Mediator", SENIOR_OPERATOR: "Senior mediator", ADMIN: "Admin" };
