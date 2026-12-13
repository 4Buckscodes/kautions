import type { ProfileConfig } from "./profiles/schema";

/** Custody fee in minor units, driven entirely by the pinned profile's custody_fee block. */
export function computeCustodyFee(profile: ProfileConfig, amountMinor: number): number {
  const f = profile.custody_fee;
  switch (f.model) {
    case "percentage_capped": {
      // Integer math, round half up: (amount * bps + 5000) / 10000
      const raw = Math.floor((amountMinor * f.rate_bps + 5_000) / 10_000);
      return Math.min(Math.max(raw, f.min_kobo), f.max_kobo);
    }
  }
}
