"use client";
import { useState } from "react";
import { formatMoney, SplitBar } from "./kautions";

/** Design D's "And if something breaks?": drag a hypothetical claim, watch the deposit split. */
export function SplitExplainer({ deposit, currency, payerLabel }: { deposit: number; currency: string; payerLabel: string }) {
  const step = Math.max(Math.round(deposit / 20 / 100) * 100, 100);
  const [claim, setClaim] = useState(Math.round((deposit * 0.4) / step) * step);
  return (
    <div className="stack" style={{ gap: "var(--space-4)" }}>
      <SplitBar leftAmount={deposit - claim} rightAmount={claim} leftLabel="back to you now" rightLabel="held until decided" currency={currency} size="md" />
      <div className="k-slider">
        <div className="k-slider__head">
          <label htmlFor="what-if" className="k-slider__label">
            If the host claimed
          </label>
          <output htmlFor="what-if" className="k-slider__value">
            {formatMoney(claim, currency)}
          </output>
        </div>
        <input
          id="what-if"
          className="k-slider__input"
          type="range"
          min={step}
          max={deposit}
          step={step}
          value={claim}
          aria-valuetext={`${formatMoney(claim, currency)} claimed, ${formatMoney(deposit - claim, currency)} back to the ${payerLabel.toLowerCase()}`}
          onChange={(e) => setClaim(Number(e.target.value))}
        />
      </div>
    </div>
  );
}
