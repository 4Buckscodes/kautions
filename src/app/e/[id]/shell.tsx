import type { ReactNode } from "react";
import { ProtectedBy } from "@/components/ui";
import { DemoBanner } from "@/components/demo-banner";
import { AppBar, Badge } from "@/components/kautions";
import { DEMO_PHOTO_LOCAL } from "@/demo-photo";

/** The guest and host phone app: dark theme, the mark, a verified-link badge, one column. */
export function PartyShell({ title, sub, children, kicker, photo, host }: { title: ReactNode; sub?: ReactNode; kicker?: ReactNode; photo?: { url: string; alt: string }; host?: ReactNode; children: ReactNode }) {
  return (
    <div className="app" data-theme="dark">
      <DemoBanner />
      {photo ? (
        <>
          <div className="party-photo">
            <img src={photo.url} srcSet={photo.url === DEMO_PHOTO_LOCAL ? "/demo/subject-photo-480.webp 480w, /demo/subject-photo-960.webp 960w" : undefined} sizes={photo.url === DEMO_PHOTO_LOCAL ? "(max-width: 480px) 100vw, 480px" : undefined} alt={photo.alt} width={960} height={496} fetchPriority="high" decoding="async" />
            <AppBar variant="overlay"><Badge tone="positive" icon="seal">Verified link</Badge></AppBar>
          </div>
          {host && <div className="party-host">{host}</div>}
          <header className="app-header party-photo-header">
            {kicker && <div className="eyebrow">{kicker}</div>}
            <h1>{title}</h1>
            {sub && <div className="sub">{sub}</div>}
          </header>
        </>
      ) : (
        <header className="app-header">
          <AppBar><Badge tone="positive" icon="seal">Verified link</Badge></AppBar>
          {kicker && <div className="eyebrow" style={{ marginTop: "1rem" }}>{kicker}</div>}
          <h1>{title}</h1>
          {sub && <div className="sub">{sub}</div>}
        </header>
      )}
      {!photo && host && <div className="party-host party-host--plain">{host}</div>}
      <main className="app-main">{children}</main>
      <footer className="app-footer">
        <ProtectedBy />
      </footer>
    </div>
  );
}
