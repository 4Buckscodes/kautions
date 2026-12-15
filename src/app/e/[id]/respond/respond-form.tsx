"use client";
import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { partyPost } from "@/client/party-api";
import { uploadNow } from "@/client/evidence-queue";
import { Icon } from "@/components/kautions";

export function RespondForm({ escrowId, claimId, token, amount, holderLabel, shortLink = false }: { escrowId: string; claimId: string; token: string; amount: string; holderLabel: string; shortLink?: boolean }) {
  const router = useRouter();
  const [mode, setMode] = useState<"CONTEST" | "ACCEPT" | null>(null);
  const [text, setText] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<"CONTEST" | "ACCEPT" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const contestButton = useRef<HTMLButtonElement>(null);
  const acceptButton = useRef<HTMLButtonElement>(null);
  const lastMode = useRef<"CONTEST" | "ACCEPT">("CONTEST");
  const back = () => { setMode(null); requestAnimationFrame(() => (lastMode.current === "CONTEST" ? contestButton : acceptButton).current?.focus()); };

  async function send(action: "ACCEPT" | "CONTEST") {
    setBusy(true);
    setError(null);
    try {
      const ids: string[] = [];
      for (const f of files) ids.push(await uploadNow(escrowId, token, "counter_evidence", f, shortLink ? claimId : undefined));
      await partyPost(escrowId, token, `/claims/${claimId}/respond`, { action, rebuttal_text: text || undefined, counter_evidence_ids: ids });
      if (shortLink) { setDone(action); setBusy(false); }
      else router.refresh();
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  return (
    <section className="card stack" aria-labelledby="respond-title">
      <h2 id="respond-title" className="section-title">
        Your response
      </h2>
      {done && <div className="alert alert-ok" role="status">
        {done === "CONTEST" ? "Your response was sent. A Kautions mediator will review the evidence." : "Your acceptance was sent. The claimed amount is being released to the holder."} Use your original Kautions link to follow the case.
      </div>}
      {!done && mode === null && (
        <div className="actions">
          <button ref={contestButton} className="btn btn-lg" onClick={() => { lastMode.current = "CONTEST"; setMode("CONTEST"); }}>
            <Icon name="scale" size={20} /> Contest this claim
          </button>
          <button ref={acceptButton} className="btn btn-secondary" onClick={() => { lastMode.current = "ACCEPT"; setMode("ACCEPT"); }}>
            Accept the {amount} claim
          </button>
          <span className="caption">Contesting costs you nothing. A Kautions mediator rules from the photos.</span>
        </div>
      )}
      {!done && mode === "CONTEST" && (
        <>
          <label>
            Why do you disagree?
            <textarea autoFocus value={text} onChange={(e) => setText(e.target.value)} placeholder="e.g. The TV was already damaged at check-in" />
          </label>
          <label>
            <span>
              Your own photos <span className="caption" style={{ fontWeight: 400 }}>Optional</span>
            </span>
            <input type="file" accept="image/*,video/*" multiple onChange={(e) => setFiles(Array.from(e.target.files ?? []))} />
          </label>
          <div className="actions">
            <button className="btn btn-lg" disabled={busy || !text.trim()} onClick={() => send("CONTEST")}>
              {busy ? "Sending…" : !text.trim() ? "Say why you disagree first" : "Send to a Kautions mediator"}
            </button>
            <button className="btn btn-quiet" disabled={busy} onClick={back}>
              Back
            </button>
          </div>
        </>
      )}
      {!done && mode === "ACCEPT" && (
        <>
          <p style={{ margin: 0 }}>
            {amount} will be paid to the {holderLabel.toLowerCase()}. This cannot be undone.
          </p>
          <div className="actions">
            <button autoFocus className="btn btn-lg" disabled={busy} onClick={() => send("ACCEPT")}>
              {busy ? "Sending…" : `Accept and release ${amount}`}
            </button>
            <button className="btn btn-quiet" disabled={busy} onClick={back}>
              Back
            </button>
          </div>
        </>
      )}
      {error && (
        <div className="alert alert-error" role="alert">
          {error}
        </div>
      )}
    </section>
  );
}
