"use client";
import { useRef, useState } from "react";
import { Icon, Seal } from "./kautions";

export type EvidenceSide = { url: string | null; contentType: string; time: string; hash: string; purged: boolean } | null;
export type EvidenceArea = { key: string; label: string; before: EvidenceSide; after: EvidenceSide };

function Panel({ side, label }: { side: EvidenceSide; label: string }) {
  return (
    <figure className="k-stage__panel">
      <figcaption className="k-stage__head">
        <span>{label}</span>
        {side && <span className="k-stage__time">{side.time}</span>}
      </figcaption>
      <div className="k-stage__media">
        {!side ? (
          <span>No capture</span>
        ) : side.purged || !side.url ? (
          <span>Removed after the retention period</span>
        ) : side.contentType.startsWith("video/") ? (
          <video src={side.url} controls preload="metadata" style={{ width: "100%", height: "100%" }} />
        ) : (
          <a href={side.url} target="_blank" rel="noopener" style={{ display: "block", width: "100%", height: "100%" }}>
            <img src={side.url} alt={label} loading="lazy" />
          </a>
        )}
      </div>
      {side && <Seal state="sealed" hash={side.hash} />}
    </figure>
  );
}

/** Design F: one evidence area at a time, check-in beside check-out on the dark stage, each with its seal. */
export function EvidenceTabs({ areas, beforeLabel, afterLabel, note, noteTitle }: { areas: EvidenceArea[]; beforeLabel: string; afterLabel: string; note?: string; noteTitle?: string }) {
  const [on, setOn] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  const area = areas[on];
  function key(e: React.KeyboardEvent, i: number) {
    const d = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (!d) return;
    e.preventDefault();
    const n = (i + d + areas.length) % areas.length;
    setOn(n);
    list.current?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[n]?.focus();
  }
  if (!area) return null;
  return (
    <div className="area-tabs">
      <div className="k-tabs" role="tablist" aria-label="Evidence area" ref={list}>
        {areas.map((a, i) => (
          <button
            key={a.key}
            type="button"
            role="tab"
            id={`area-tab-${a.key}`}
            aria-selected={i === on}
            aria-controls="area-panel"
            tabIndex={i === on ? 0 : -1}
            className={`k-tab${i === on ? " k-tab--on" : ""}`}
            onClick={() => setOn(i)}
            onKeyDown={(e) => key(e, i)}
          >
            {a.label}
          </button>
        ))}
      </div>
      <section className="k-stage" id="area-panel" role="tabpanel" aria-labelledby={`area-tab-${area.key}`}>
        {note && (
          <div className="k-stage__note" role="note">
            <Icon name="alert" size={18} />
            <div>
              <strong>{noteTitle ?? "Noted at check-in:"}</strong> {note}
            </div>
          </div>
        )}
        <div className="k-stage__grid">
          <Panel side={area.before} label={beforeLabel} />
          <Panel side={area.after} label={afterLabel} />
        </div>
      </section>
    </div>
  );
}
