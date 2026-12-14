"use client";
import { useActionState } from "react";
import { loginAction, type LoginState } from "./actions";

export function LoginForm({ next }: { next: string }) {
  const [state, action, pending] = useActionState<LoginState, FormData>(loginAction, { error: null });
  return (
    <form action={action} className="stack" style={{ gap: "var(--space-4)" }} aria-describedby={state.error ? "login-error" : undefined}>
      <input type="hidden" name="next" value={next} />
      <label>
        Work email
        <input name="email" type="email" autoComplete="username" autoCapitalize="none" spellCheck={false} required autoFocus aria-invalid={state.error ? true : undefined} />
      </label>
      <label>
        Password
        <input name="password" type="password" autoComplete="current-password" required aria-invalid={state.error ? true : undefined} />
      </label>
      {state.error && (
        <div id="login-error" className="alert alert-error" role="alert">
          <strong>Could not sign in.</strong> {state.error} Try again, or ask an admin to reset your password.
        </div>
      )}
      <button className="btn btn-lg" type="submit" disabled={pending}>
        {pending ? "Signing in…" : "Sign in"}
      </button>
    </form>
  );
}
