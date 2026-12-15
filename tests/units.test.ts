import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { computeCustodyFee } from "@/core/fees";
import { parseProfile } from "@/core/profiles/registry";
import { validateCustomFields } from "@/core/profiles/custom-fields";
import { MockKycAdapter } from "@/core/adapters/kyc";
import { assertBalanced, Postings } from "@/core/ledger/ledger";
import { TRANSITIONS } from "@/core/escrow/state-machine";
import { formatMinor } from "@/core/util/money";
import { newPartyNonce, partyInvitationExpiry, partyToken, signedMediaPath, verifyMediaSignature, verifyPartyToken } from "@/core/access";

const profile = parseProfile(JSON.parse(fs.readFileSync("profiles/short_stay_ng/1.0.0.json", "utf8")));

describe("custody fee (percentage_capped, 5%, min ₦1,500, max ₦10,000)", () => {
  it.each([
    [10_000_000, 500_000], // ₦100,000 -> ₦5,000
    [1_000_000, 150_000], // ₦10,000 -> 5% is ₦500, clamped to min ₦1,500
    [50_000_000, 1_000_000], // ₦500,000 -> 5% is ₦25,000, clamped to max ₦10,000
    [3_333_333, 166_667], // rounds half up
  ])("deposit %i kobo -> fee %i kobo", (amount, fee) => expect(computeCustodyFee(profile, amount)).toBe(fee));
});

describe("custom fields", () => {
  it("enforces required + types at check-in only", () => {
    expect(() => validateCustomFields(profile, {}, true)).toThrow();
    expect(validateCustomFields(profile, {}, false)).toEqual({});
    expect(() => validateCustomFields(profile, { keycard_count: 0 }, true)).toThrow();
    expect(() => validateCustomFields(profile, { keycard_count: 1.5 }, true)).toThrow();
    expect(() => validateCustomFields(profile, { keycard_count: 1, pre_existing_defects: [3] }, true)).toThrow();
    expect(() => validateCustomFields(profile, { keycard_count: 1, smell: "fine" }, true)).toThrow();
    expect(validateCustomFields(profile, { keycard_count: 2, pre_existing_defects: ["scratch"] }, true)).toEqual({ keycard_count: 2, pre_existing_defects: ["scratch"] });
  });
});

describe("ledger posting rules", () => {
  it("every posting template balances", () => {
    expect(() => assertBalanced(Postings.collection(10_000_000, 500_000))).not.toThrow();
    expect(() => assertBalanced(Postings.releaseToPayer(6_000_000))).not.toThrow();
    expect(() => assertBalanced(Postings.releaseToHolder(3_000_000))).not.toThrow();
    expect(() => assertBalanced([{ account: "CASH_PSSP_CLEARING", direction: "DEBIT", amountKobo: 1 }])).toThrow();
  });
});

describe("state machine", () => {
  it("terminal states have no exits and silence can never lead straight to settlement", () => {
    expect(TRANSITIONS.REFUNDED_FULL).toEqual([]);
    expect(TRANSITIONS.ADJUDICATED_AND_SETTLED).toEqual([]);
    expect(TRANSITIONS.CANCELLED).toEqual([]);
    expect(TRANSITIONS.IN_MEDIATION).toEqual(["ADJUDICATED_AND_SETTLED"]);
  });
});

describe("mock KYC", () => {
  const kyc = new MockKycAdapter();
  it("is deterministic", async () => {
    expect((await kyc.verifyBvn("22212345678")).verified).toBe(true);
    expect((await kyc.verifyBvn("11111111111")).verified).toBe(false);
    expect((await kyc.verifyNin("123")).verified).toBe(false);
    expect((await kyc.verifyAccount("058", "0123456789")).verified).toBe(true);
    expect((await kyc.verifyAccount("058", "0123450000")).verified).toBe(false);
  });
});

describe("signed links", () => {
  it("party tokens and media URLs verify and expire", () => {
    const t = partyToken("e1", "u1");
    expect(verifyPartyToken("e1", t)).toBe("u1");
    expect(verifyPartyToken("e2", t)).toBeNull();
    expect(partyToken("e1", "u1")).not.toBe(t);
    const nonce = newPartyNonce();
    const expiresAt = partyInvitationExpiry(new Date("2026-12-15T12:00:00Z"), 1);
    const expiring = partyToken("e1", "u1", { nonce, expiresAt });
    expect(verifyPartyToken("e1", expiring, new Date(expiresAt.getTime() - 1000))).toBe("u1");
    expect(verifyPartyToken("e1", expiring, expiresAt)).toBeNull();
    expect(verifyPartyToken("e1", expiring.replace(nonce, newPartyNonce()), new Date("2026-12-15T12:00:00Z"))).toBeNull();
    const u = new URL(signedMediaPath("ev1"), "http://x");
    expect(verifyMediaSignature("ev1", u.searchParams.get("exp"), u.searchParams.get("sig"))).toBe(true);
    expect(verifyMediaSignature("ev2", u.searchParams.get("exp"), u.searchParams.get("sig"))).toBe(false);
    expect(verifyMediaSignature("ev1", "1", u.searchParams.get("sig"))).toBe(false);
  });
});

it("formats naira", () => expect(formatMinor(10_500_000, "NGN")).toBe("₦105,000.00"));
