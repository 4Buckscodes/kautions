export type ProviderResult = { status: "SUCCESS" | "FAILED"; providerRef: string; failureReason?: string };

/** Payment service provider boundary (Paystack / Monnify / Providus in production). */
export interface IPaymentProvider {
  readonly name: string;
  /** Collects funds from the payer. Must be idempotent on `reference`. */
  charge(input: { amountKobo: number; currency: string; token: string; reference: string; payerId: string }): Promise<ProviderResult>;
  /** Sends funds to a beneficiary. Must be idempotent on `reference`. */
  transfer(input: { amountKobo: number; currency: string; recipientId: string; reference: string }): Promise<ProviderResult>;
  verify(reference: string): Promise<(ProviderResult & { amountKobo: number }) | null>;
}

/**
 * In-memory PSP. Tokens starting with `tok_fail` are declined; everything else succeeds.
 * Tracks a clearing balance so the demo can show money in == money out.
 */
export class MockPaymentAdapter implements IPaymentProvider {
  readonly name = "mock";
  private readonly byRef = new Map<string, ProviderResult & { amountKobo: number; kind: "charge" | "transfer" }>();
  clearingBalanceKobo = 0;
  failTransfers = false;

  async charge(input: { amountKobo: number; currency: string; token: string; reference: string }): Promise<ProviderResult> {
    const prior = this.byRef.get(input.reference);
    if (prior) return prior;
    const ok = !input.token.startsWith("tok_fail");
    const res = {
      status: ok ? ("SUCCESS" as const) : ("FAILED" as const),
      providerRef: `mockchg_${input.reference.slice(-24)}`,
      failureReason: ok ? undefined : "card_declined",
      amountKobo: input.amountKobo,
      kind: "charge" as const,
    };
    this.byRef.set(input.reference, res);
    if (ok) this.clearingBalanceKobo += input.amountKobo;
    return res;
  }

  async transfer(input: { amountKobo: number; currency: string; recipientId: string; reference: string }): Promise<ProviderResult> {
    const prior = this.byRef.get(input.reference);
    if (prior && prior.status === "SUCCESS") return prior;
    const ok = !this.failTransfers;
    const res = {
      status: ok ? ("SUCCESS" as const) : ("FAILED" as const),
      providerRef: `mocktrf_${input.reference.slice(-24)}`,
      failureReason: ok ? undefined : "beneficiary_bank_unavailable",
      amountKobo: input.amountKobo,
      kind: "transfer" as const,
    };
    this.byRef.set(input.reference, res);
    if (ok) this.clearingBalanceKobo -= input.amountKobo;
    return res;
  }

  async verify(reference: string) {
    return this.byRef.get(reference) ?? null;
  }
}
