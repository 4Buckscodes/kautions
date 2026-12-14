import Link from "next/link";
import type { ReactNode } from "react";
import { Mark } from "@/components/kautions";
import { getOpsPrincipal, ROLE_LABEL } from "./auth";
import { logoutAction } from "./login/actions";

export const dynamic = "force-dynamic";

export default async function OpsLayout({ children }: { children: ReactNode }) {
  const principal = await getOpsPrincipal();
  return (
    <div className="ops" data-theme="light">
      <nav className="ops-top">
        <Link href="/ops">
          <Mark size={24} /> Kautions <span className="ops-product">Resolution</span>
        </Link>
        <span className="spacer" />
        {principal?.kind === "operator" && (
          <>
            <small className="ops-who">
              Signed in as <strong>{principal.operator.fullName}</strong> ({ROLE_LABEL[principal.operator.role] ?? principal.operator.role})
            </small>
            <form action={logoutAction}>
              <button type="submit" className="ops-signout">
                Sign out
              </button>
            </form>
          </>
        )}
        {principal?.kind === "legacy" && <small className="ops-who">Signed in with the shared console password (no personal account)</small>}
        {principal?.kind === "dev" && <small className="ops-who">Dev mode · no auth</small>}
      </nav>
      <div className="ops-body">{children}</div>
    </div>
  );
}
