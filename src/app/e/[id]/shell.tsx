import type { ReactNode } from "react";
import { ProtectedBy } from "@/components/ui";
import { DemoBanner } from "@/components/demo-banner";

export function PartyShell({ title, sub, children }: { title: string; sub?: string; children: ReactNode }) {
  return (
    <div className="app" data-theme="dark">
      <DemoBanner />
      <header className="app-header">
        <div className="brand">
          <img src="/icon.svg" alt="" /> Kautions
        </div>
        <h1>{title}</h1>
        {sub && <div className="sub">{sub}</div>}
      </header>
      <main className="app-main">{children}</main>
      <footer className="app-footer"><ProtectedBy /></footer>
    </div>
  );
}
