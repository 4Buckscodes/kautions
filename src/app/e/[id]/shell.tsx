import type { ReactNode } from "react";
import { ProtectedBy } from "@/components/ui";
import { DemoBanner } from "@/components/demo-banner";
import { Badge, Mark } from "@/components/kautions";

/** The guest and host phone app: dark theme, the mark, a verified-link badge, one column. */
export function PartyShell({ title, sub, children, kicker }: { title: ReactNode; sub?: ReactNode; kicker?: ReactNode; children: ReactNode }) {
  return (
    <div className="app" data-theme="dark">
      <DemoBanner />
      <header className="app-header">
        <div className="k-appbar k-appbar--phone">
          <div className="k-appbar__brand">
            <Mark size={24} />
            <span className="k-appbar__word">Kautions</span>
          </div>
          <div className="k-appbar__slot">
            <Badge tone="positive" icon="seal">
              Verified link
            </Badge>
          </div>
        </div>
        {kicker && <div className="eyebrow" style={{ marginTop: "1rem" }}>{kicker}</div>}
        <h1>{title}</h1>
        {sub && <div className="sub">{sub}</div>}
      </header>
      <main className="app-main">{children}</main>
      <footer className="app-footer">
        <ProtectedBy />
      </footer>
    </div>
  );
}
