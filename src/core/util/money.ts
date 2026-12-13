/** Formats integer minor units (kobo, cents...) for display. Currency comes from the pinned profile. */
export function formatMinor(amountMinor: number, currency: string): string {
  return new Intl.NumberFormat("en-NG", { style: "currency", currency, minimumFractionDigits: 2 }).format(amountMinor / 100);
}

export function assertMinorUnits(n: number, field: string): void {
  if (!Number.isSafeInteger(n)) throw new Error(`${field} must be an integer amount in minor units`);
}
