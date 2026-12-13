"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { partyPost } from "@/client/party-api";
import { uploadNow } from "@/client/evidence-queue";

export function RespondForm({ escrowId, claimId, token, amount, holderLabel }: { escrowId: string; claimId: string; token: string; amount: string; holderLabel: string }) {
  const router = useRouter();
  const [mode, setMode] = useState<"CONTEST" | "ACCEPT" | null>(null);
  const [text, setText] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function send(action: "ACCEPT" | "CONTEST") {
    setBusy(true);
    setError(null);
    try {
      const ids: string[] = [];
      for (const f of files) ids.push(await uploadNow(escrowId, token, "counter_evidence", f));
      await partyPost(escrowId, token, `/claims/${claimId}/respond`, { action, rebuttal_text: text || undefined, counter_evidence_ids: ids });
      router.refresh();
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  return (
    <section className="card stack">
      <h2>Your response</h2>
      <div className="row">
        <button className={`btn ${mode === "CONTEST" ? "btn-danger" : "btn-secondary"}`} onClick={() => setMode("CONTEST")}>
          Contest claim
        </button>
        <button className={`btn ${mode === "ACCEPT" ? "" : "btn-secondary"}`} onClick={() => setMode("ACCEPT")}>
          Accept
        </button>
      </div>
      {mode === "CONTEST" && (
        <>
          <label>
            Why do you disagree?
            <textarea value={text} onChange={(e) => setText(e.target.value)} placeholder="e.g. The TV was already damaged at check-in" />
          </label>
          <label>
            Your own photos (optional)
            <input type="file" accept="image/*,video/*" multiple onChange={(e) => setFiles(Array.from(e.target.files ?? []))} />
          </label>
          <button className="btn btn-danger" disabled={busy || !text.trim()} onClick={() => send("CONTEST")}>
            {busy ? "Sending…" : "Send to Kautions mediation"}
          </button>
        </>
      )}
      {mode === "ACCEPT" && (
        <>
          <p>
            {amount} will be paid to the {holderLabel}. This cannot be undone.
          </p>
          <button className="btn" disabled={busy} onClick={() => send("ACCEPT")}>
            {busy ? "Sending…" : `Accept and release ${amount}`}
          </button>
        </>
      )}
      {error && <div className="alert alert-error">{error}</div>}
    </section>
  );
}
