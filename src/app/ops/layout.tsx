import Link from "next/link";
import type { ReactNode } from "react";
import { Mark } from "@/components/kautions";

export default function OpsLayout({ children }: { children: ReactNode }) {
  return (
    <div className="ops" data-theme="light">
      <nav className="ops-top">
        <Link href="/ops">
          <Mark size={24} /> Kautions <span className="ops-product">Resolution</span>
        </Link>
        <span className="spacer" />
        <small className="ops-who">{process.env.OPS_BASIC_AUTH_USER ? `Signed in as ${process.env.OPS_BASIC_AUTH_USER}` : "Dev mode · no auth"}</small>
      </nav>
      <div className="ops-body">{children}</div>
    </div>
  );
}
