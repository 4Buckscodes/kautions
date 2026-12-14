import Link from "next/link";
import type { ReactNode } from "react";

export default function OpsLayout({ children }: { children: ReactNode }) {
  return (
    <div className="ops" data-theme="light">
      <nav className="ops-top">
        <Link href="/ops">Kautions · Operator Console</Link>
        <span className="spacer" />
        <small style={{ color: "#bfc7c2" }}>{process.env.OPS_BASIC_AUTH_USER ? `signed in as ${process.env.OPS_BASIC_AUTH_USER}` : "dev mode · no auth"}</small>
      </nav>
      <div className="ops-body">{children}</div>
    </div>
  );
}
