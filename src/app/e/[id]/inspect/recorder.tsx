"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { enqueueEvidence, listEvidence, removeEvidence, requestSync, type QueuedEvidence } from "@/client/evidence-queue";
import { partyPost } from "@/client/party-api";

type FieldDef = { type: string; items?: string; minimum?: number; maximum?: number; required: boolean };
type Props = {
  escrowId: string;
  token: string;
  phase: "CHECK_IN" | "CHECK_OUT";
  eventName: string;
  slots: string[];
  customFields: Record<string, FieldDef>;
  maxVideoSeconds: number;
  offlineEnabled: boolean;
  ready: boolean;
  currentState: string;
  /** Public demo: offer generated sample photos for visitors without real ones. */
  sampleFill?: boolean;
};

const SAMPLE_TONES: Record<string, string> = {
  living_room: "#c4b496",
  bedrooms: "#96aac4",
  bathrooms: "#b4d2dc",
  kitchen_appliances: "#c8c8c8",
  ac_tv_electronics: "#282c34",
};

/** Draws a labelled sample photo; at check-out the electronics shot shows a cracked screen. */
function samplePhoto(slot: string, phase: string): Promise<File> {
  const c = document.createElement("canvas");
  c.width = 640;
  c.height = 480;
  const g = c.getContext("2d")!;
  g.fillStyle = SAMPLE_TONES[slot] ?? "#bbbbbb";
  g.fillRect(0, 0, 640, 480);
  g.fillStyle = "rgba(255,255,255,0.85)";
  g.fillRect(0, 400, 640, 80);
  g.fillStyle = "#14201b";
  g.font = "bold 28px system-ui, sans-serif";
  g.fillText(`${label(slot)} · ${phase === "CHECK_IN" ? "Check-In" : "Check-Out"} (sample)`, 24, 450);
  if (slot === "ac_tv_electronics") {
    g.fillStyle = "#0b0d10";
    g.fillRect(120, 70, 400, 240);
    if (phase === "CHECK_OUT") {
      g.strokeStyle = "#e5e7eb";
      g.lineWidth = 3;
      g.beginPath();
      g.moveTo(180, 90);
      g.lineTo(300, 190);
      g.lineTo(260, 250);
      g.moveTo(300, 190);
      g.lineTo(470, 280);
      g.stroke();
    }
  }
  return new Promise((resolve) => c.toBlob((b) => resolve(new File([b!], `${slot}.png`, { type: "image/png" })), "image/png"));
}

const label = (s: string) => s.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());

function videoDuration(file: File): Promise<number> {
  return new Promise((resolve) => {
    const v = document.createElement("video");
    v.preload = "metadata";
    v.onloadedmetadata = () => {
      URL.revokeObjectURL(v.src);
      resolve(v.duration);
    };
    v.onerror = () => resolve(0);
    v.src = URL.createObjectURL(file);
  });
}

export function Recorder(p: Props) {
  const router = useRouter();
  const [items, setItems] = useState<QueuedEvidence[]>([]);
  const [online, setOnline] = useState(true);
  const [fields, setFields] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  const refresh = useCallback(async () => setItems(await listEvidence(p.escrowId, p.phase)), [p.escrowId, p.phase]);

  useEffect(() => {
    setOnline(navigator.onLine);
    refresh();
    const on = () => {
      setOnline(true);
      requestSync().then(refresh);
    };
    const off = () => setOnline(false);
    const updated = () => refresh();
    window.addEventListener("online", on);
    window.addEventListener("offline", off);
    window.addEventListener("kautions-evidence-updated", updated);
    navigator.serviceWorker?.addEventListener("message", updated);
    if (navigator.onLine) requestSync().then(refresh);
    const timer = setInterval(() => navigator.onLine && requestSync().then(refresh), 5000);
    return () => {
      window.removeEventListener("online", on);
      window.removeEventListener("offline", off);
      window.removeEventListener("kautions-evidence-updated", updated);
      navigator.serviceWorker?.removeEventListener("message", updated);
      clearInterval(timer);
    };
  }, [refresh]);

  // Latest capture per slot wins.
  const bySlot = useMemo(() => {
    const m = new Map<string, QueuedEvidence>();
    for (const it of items) m.set(it.slotKey, it);
    return m;
  }, [items]);
  // One object URL per capture, revoked when the capture is replaced or the page unmounts.
  const [thumbs, setThumbs] = useState<Record<string, string>>({});
  useEffect(() => {
    const urls = Object.fromEntries(items.map((i) => [i.id, URL.createObjectURL(i.blob)]));
    setThumbs(urls);
    return () => Object.values(urls).forEach((u) => URL.revokeObjectURL(u));
  }, [items]);
  const allSynced = p.slots.every((s) => bySlot.get(s)?.status === "synced");
  const pending = items.filter((i) => i.status === "queued").length;

  async function capture(slot: string, file: File | undefined) {
    if (!file) return;
    setError(null);
    if (file.type.startsWith("video/")) {
      const secs = await videoDuration(file);
      if (secs > p.maxVideoSeconds) {
        setError(`Videos can be at most ${p.maxVideoSeconds} seconds (this one is ${Math.round(secs)}s).`);
        return;
      }
    }
    const previous = bySlot.get(slot);
    await enqueueEvidence({ escrowId: p.escrowId, token: p.token, phase: p.phase, slotKey: slot, file });
    if (previous && previous.status !== "synced") await removeEvidence(previous.id);
    await refresh();
    requestSync().then(refresh);
  }

  async function fillSamples() {
    setError(null);
    for (const slot of p.slots) {
      if (bySlot.get(slot)) continue;
      await enqueueEvidence({ escrowId: p.escrowId, token: p.token, phase: p.phase, slotKey: slot, file: await samplePhoto(slot, p.phase) });
    }
    if (p.phase === "CHECK_IN" && Object.keys(p.customFields).length) {
      setFields((f) => ({ ...f, keycard_count: f.keycard_count || "2", pre_existing_defects: f.pre_existing_defects || "Minor edge scratch on TV bezel (bottom-left)" }));
    }
    await refresh();
    requestSync().then(refresh);
  }

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      const custom: Record<string, unknown> = {};
      for (const [k, def] of Object.entries(p.customFields)) {
        const raw = fields[k]?.trim();
        if (!raw) continue;
        if (def.type === "integer" || def.type === "number") custom[k] = Number(raw);
        else if (def.type === "array") custom[k] = raw.split("\n").map((s) => s.trim()).filter(Boolean);
        else if (def.type === "boolean") custom[k] = raw === "true";
        else custom[k] = raw;
      }
      const evidence_ids = p.slots.map((s) => bySlot.get(s)!.id);
      await partyPost(p.escrowId, p.token, p.phase === "CHECK_IN" ? "/check-in" : "/check-out", { client_ts: new Date().toISOString(), evidence_ids, custom_fields: custom });
      setDone(true);
      router.push(`/e/${p.escrowId}?t=${encodeURIComponent(p.token)}`);
      router.refresh();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (!p.ready && !done) {
    return <div className="alert alert-warn">This escrow is {p.currentState.replace(/_/g, " ").toLowerCase()}; {p.eventName} cannot be recorded now.</div>;
  }

  return (
    <>
      {!online && (
        <div className="net net-offline">
          Offline: captures are hashed and saved on this phone{p.offlineEnabled ? " and will upload automatically" : ""}.
        </div>
      )}
      {p.sampleFill && p.slots.some((slot) => !bySlot.get(slot)) && (
        <button className="btn btn-secondary" onClick={fillSamples}>
          Fill with sample photos (demo)
        </button>
      )}
      <section className="card">
        <h2>Photos or short videos of each area</h2>
        <p className="muted">
          Each file is fingerprinted (SHA-256) on this device before upload, so nobody can swap it later.
        </p>
        {p.slots.map((slot) => {
          const it = bySlot.get(slot);
          const src = it ? thumbs[it.id] : null;
          return (
            <div className="slot" key={slot}>
              <div className="thumb">
                {src ? it!.contentType.startsWith("video/") ? <video src={src} muted /> : <img src={src} alt="" /> : "＋"}
              </div>
              <div>
                <div className="name">{label(slot)}</div>
                {it ? (
                  <>
                    <div className="hash">sha256 {it.sha256.slice(0, 16)}…</div>
                    {it.status === "synced" && <span className="badge badge-ok">Uploaded · hash verified</span>}
                    {it.status === "queued" && <span className="badge badge-warn">{online ? "Uploading…" : "Saved offline"}</span>}
                    {it.status === "rejected" && <span className="badge badge-danger">Rejected: {it.error}</span>}
                  </>
                ) : (
                  <small>Not captured yet</small>
                )}
              </div>
              <label className="btn btn-secondary btn-sm file-btn">
                {it ? "Retake" : "Capture"}
                <input type="file" accept="image/*,video/*" capture="environment" onChange={(e) => capture(slot, e.target.files?.[0])} />
              </label>
            </div>
          );
        })}
      </section>

      {Object.keys(p.customFields).length > 0 && (
        <section className="card stack">
          <h2>Details</h2>
          {Object.entries(p.customFields).map(([k, def]) => (
            <label key={k}>
              {label(k)} {def.required ? "*" : ""}
              {def.type === "array" ? (
                <textarea placeholder="One per line" value={fields[k] ?? ""} onChange={(e) => setFields({ ...fields, [k]: e.target.value })} />
              ) : (
                <input
                  inputMode={def.type === "integer" || def.type === "number" ? "numeric" : "text"}
                  value={fields[k] ?? ""}
                  onChange={(e) => setFields({ ...fields, [k]: e.target.value })}
                />
              )}
            </label>
          ))}
        </section>
      )}

      {error && <div className="alert alert-error">{error}</div>}
      <button className="btn" onClick={submit} disabled={busy || !allSynced || !online}>
        {busy ? "Saving…" : !online ? "Connect to submit" : pending > 0 ? `Uploading ${pending}…` : allSynced ? `Submit ${p.eventName}` : `Capture all ${p.slots.length} areas`}
      </button>
    </>
  );
}
