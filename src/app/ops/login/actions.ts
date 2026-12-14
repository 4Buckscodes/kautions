"use server";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { authenticateOperator } from "@/core/operators/service";
import { opsAuthMode } from "@/core/operators/principal";
import { safeNextPath } from "@/core/operators/access";
import { createSessionToken, sessionCookieName, sessionCookieOptions } from "@/core/operators/session";
import { log } from "@/core/util/log";

export type LoginState = { error: string | null };
export const LOGIN_ERROR = "Email or password is incorrect, or the account is temporarily locked.";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Sign in with email + password. Every failure shows the same message after the same small delay. */
export async function loginAction(_prev: LoginState, form: FormData): Promise<LoginState> {
  const started = Date.now();
  const email = String(form.get("email") ?? "");
  const password = String(form.get("password") ?? "");
  const next = safeNextPath(form.get("next"));
  const fail = async (): Promise<LoginState> => {
    // Constant minimum latency for every failure path, so timing reveals nothing either.
    const floor = Number(process.env.OPS_LOGIN_DELAY_MS ?? 600);
    await sleep(Math.max(0, floor - (Date.now() - started)));
    return { error: LOGIN_ERROR };
  };
  if (!email || !password || password.length > 1000 || (await opsAuthMode()) !== "accounts") {
    if (email || password) log.warn("ops.login.failed", { reason: "rejected_before_check", ip: (await headers()).get("x-forwarded-for")?.split(",")[0]?.trim() });
    return fail();
  }
  const result = await authenticateOperator(email, password);
  if (!result.ok) return fail();
  const { operator } = result;
  const token = await createSessionToken({ uid: operator.id, role: operator.role, pw: operator.passwordSetAt });
  (await cookies()).set(sessionCookieName(), token, sessionCookieOptions());
  redirect(next);
}

export async function logoutAction(): Promise<void> {
  (await cookies()).set(sessionCookieName(), "", { ...sessionCookieOptions(0), maxAge: 0 });
  redirect("/ops/login");
}
