"use client";
import { useState } from "react";
import { partyPost } from "@/client/party-api";

export function PayButton({ escrowId, token, label }: { escrowId: string; token: string; label: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function pay() {
    setBusy(true);
    setError(null);
    try {
      const r = await partyPost<{ authorization_url: string }>(escrowId, token, "/checkout", {});
      window.location.href = r.authorization_url;
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }
  return (
    <>
      <button className="btn btn-lg" onClick={pay} disabled={busy}>
        {busy ? "Opening secure checkout…" : label}
      </button>
      {error && <div className="alert alert-error" role="alert">{error}</div>}
    </>
  );
}
