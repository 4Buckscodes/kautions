import { redirect } from "next/navigation";
import { Mark } from "@/components/kautions";
import { opsAuthMode } from "@/core/operators/principal";
import { safeNextPath } from "@/core/operators/access";
import { getOpsPrincipal } from "../auth";
import { LoginForm } from "./login-form";

export const dynamic = "force-dynamic";
export const metadata = { title: "Sign in · Kautions Resolution" };

export default async function OpsLogin({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const next = safeNextPath((await searchParams).next);
  if (await getOpsPrincipal()) redirect(next);
  const mode = await opsAuthMode();
  return (
    <main className="stack" style={{ maxWidth: 420, margin: "10vh auto 0", padding: "0 var(--space-4)", gap: "var(--space-4)" }}>
      <div className="card stack" style={{ gap: "var(--space-4)", padding: "var(--space-6, 1.5rem)" }}>
        <div className="stack" style={{ gap: "var(--space-2)" }}>
          <span style={{ display: "inline-flex", alignItems: "center", gap: "0.5rem", fontWeight: 600 }}>
            <Mark size={24} /> Kautions <span className="ops-product">Resolution</span>
          </span>
          <h1 style={{ margin: 0 }}>Sign in</h1>
          <span className="caption">For Kautions mediators and admins. Every decision you make is recorded under your name.</span>
        </div>
        {mode === "accounts" && <LoginForm next={next} />}
        {mode === "legacy" && (
          <div className="stack" style={{ gap: "var(--space-3)" }}>
            <div className="alert alert-warn" role="status">
              <strong>Personal accounts are not set up yet.</strong> Until the first operator account exists, the console still accepts the shared console password. Actions taken that way are not tied to a person.
            </div>
            <a className="btn btn-lg" href={`/ops/legacy-login?next=${encodeURIComponent(next)}`}>
              Continue with the shared password
            </a>
          </div>
        )}
        {mode === "open" && (
          <div className="alert alert-info" role="status">
            Development mode: no operator account or shared password is configured, so the console is open. Create an operator with <code>npx tsx scripts/create-operator.ts</code> to turn sign-in on.
          </div>
        )}
        {mode === "disabled" && (
          <div className="alert alert-error" role="alert">
            <strong>The operator console is disabled.</strong> No operator account exists yet. Set the bootstrap variables described in the README and redeploy.
          </div>
        )}
      </div>
      {mode === "open" && (
        <a href={next} className="btn btn-secondary">
          Open the console
        </a>
      )}
    </main>
  );
}
