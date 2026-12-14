"use client";
import { formatMoney } from "@/components/kautions";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { partyPost } from "@/client/party-api";
import { uploadNow } from "@/client/evidence-queue";

type Reason = { code: string; label: string; requires_quote: boolean };

export function ClaimForm({ escrowId, token, heldKobo, currency, reasons }: { escrowId: string; token: string; heldKobo: number; currency: string; reasons: Reason[] }) {
  const router = useRouter();
  const [reason, setReason] = useState(reasons[0]!.code);
  const [amount, setAmount] = useState("");
  const [description, setDescription] = useState("");
  const [photos, setPhotos] = useState<File[]>([]);
  const [quote, setQuote] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const selected = reasons.find((r) => r.code === reason)!;
  const claimKobo = Math.round(Number(amount || 0) * 100);
  const fmt = (k: number) => formatMoney(k, currency);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const ids: string[] = [];
      for (const p of photos) ids.push(await uploadNow(escrowId, token, "claim_photo", p));
      if (quote) ids.push(await uploadNow(escrowId, token, "quote", quote));
      await partyPost(escrowId, token, "/claims", { reason_code: reason, amount_kobo: claimKobo, description, evidence_ids: ids });
      router.refresh();
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  return (
    <form className="stack" onSubmit={submit}>
      <label>
        Reason
        <select value={reason} onChange={(e) => setReason(e.target.value)}>
          {reasons.map((r) => (
            <option key={r.code} value={r.code}>
              {r.label}
            </option>
          ))}
        </select>
      </label>
      <label>
        Amount to claim · at most {fmt(heldKobo)}
        <input inputMode="decimal" placeholder="40000" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, ""))} />
      </label>
      {claimKobo > 0 && claimKobo <= heldKobo && (
        <div className="alert alert-info">
          {fmt(heldKobo - claimKobo)} is refunded instantly. {fmt(claimKobo)} stays held until resolved.
        </div>
      )}
      <label>
        What happened?
        <textarea value={description} onChange={(e) => setDescription(e.target.value)} placeholder="e.g. 55-inch TV panel cracked" />
      </label>
      <label>
        Photos of the damage
        <input type="file" accept="image/*,video/*" capture="environment" multiple onChange={(e) => setPhotos(Array.from(e.target.files ?? []))} />
      </label>
      <label>
        Repair quote {selected.requires_quote ? "(required for this reason)" : "(optional)"}
        <input type="file" accept="image/*,application/pdf" onChange={(e) => setQuote(e.target.files?.[0] ?? null)} />
      </label>
      {error && <div className="alert alert-error">{error}</div>}
      <button className="btn btn-lg" disabled={busy || claimKobo <= 0 || claimKobo > heldKobo || !description.trim()}>
        {busy ? "Filing…" : claimKobo <= 0 || claimKobo > heldKobo ? "Enter an amount to claim" : !description.trim() ? "Say what happened first" : `File claim for ${fmt(claimKobo)}`}
      </button>
    </form>
  );
}
