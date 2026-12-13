/** Identity boundary (Dojah / Youverify in production). */
export interface IKycProvider {
  readonly name: string;
  verifyBvn(bvn: string): Promise<KycResult>;
  verifyNin(nin: string): Promise<KycResult>;
  verifyAccount(bankCode: string, accountNumber: string): Promise<{ verified: boolean; accountName?: string; reason?: string }>;
}
export type KycResult = { verified: boolean; reason?: string; fullName?: string };

/**
 * Deterministic mock: an 11-digit BVN/NIN verifies unless it is all one repeated digit (treated as
 * "not found"). A 10-digit NUBAN with a 3-6 digit bank code verifies unless it ends in "0000".
 */
export class MockKycAdapter implements IKycProvider {
  readonly name = "mock";
  private check(id: string, kind: string): KycResult {
    if (!/^\d{11}$/.test(id)) return { verified: false, reason: `${kind} must be 11 digits` };
    if (/^(\d)\1{10}$/.test(id)) return { verified: false, reason: `${kind} not found` };
    return { verified: true, fullName: `Verified Person ${id.slice(-4)}` };
  }
  async verifyBvn(bvn: string) {
    return this.check(bvn, "BVN");
  }
  async verifyNin(nin: string) {
    return this.check(nin, "NIN");
  }
  async verifyAccount(bankCode: string, accountNumber: string) {
    if (!/^\d{3,6}$/.test(bankCode)) return { verified: false, reason: "invalid bank code" };
    if (!/^\d{10}$/.test(accountNumber)) return { verified: false, reason: "account number must be 10 digits (NUBAN)" };
    if (accountNumber.endsWith("0000")) return { verified: false, reason: "account not found" };
    return { verified: true, accountName: `ACCOUNT HOLDER ${accountNumber.slice(-4)}` };
  }
}
