// Party-facing message templates. All domain words come from the pinned profile's lexicon.
import type { ProfileConfig } from "../profiles/schema";
import { formatMinor } from "../util/money";

const fmtDate = (d: Date) =>
  new Intl.DateTimeFormat("en-NG", { dateStyle: "medium", timeStyle: "short", timeZone: "Africa/Lagos" }).format(d);

export const Messages = {
  funded: (p: ProfileConfig, depositKobo: number, feeKobo: number) =>
    `Kautions: your ${formatMinor(depositKobo, p.currency)} caution deposit is secured (fee ${formatMinor(feeKobo, p.currency)}). It is held by Kautions, not the ${p.lexicon.deposit_holder}.`,
  closingRecorded: (p: ProfileConfig, heldKobo: number, deadline: Date) =>
    `Kautions: ${p.lexicon.checkout_event} recorded. Your ${formatMinor(heldKobo, p.currency)} deposit is refunded automatically after ${fmtDate(deadline)} unless the ${p.lexicon.deposit_holder} files a claim.`,
  claimFiled: (p: ProfileConfig, releasedKobo: number, claimedKobo: number, deadline: Date, link: string) =>
    (releasedKobo > 0 ? `Kautions: ${formatMinor(releasedKobo, p.currency)} refunded immediately. ` : "Kautions: ") +
    `${formatMinor(claimedKobo, p.currency)} held under claim. Respond by ${fmtDate(deadline)}: ${link}`,
  claimFiledHolder: (p: ProfileConfig, claimedKobo: number) =>
    `Kautions: your claim for ${formatMinor(claimedKobo, p.currency)} was filed. The ${p.lexicon.deposit_payer} has been notified.`,
  claimAccepted: (p: ProfileConfig, claimedKobo: number) =>
    `Kautions: the ${p.lexicon.deposit_payer} accepted your claim. ${formatMinor(claimedKobo, p.currency)} is being paid out to you.`,
  claimContested: (p: ProfileConfig) =>
    `Kautions: the ${p.lexicon.deposit_payer} contested your claim. A Kautions mediator will review the evidence.`,
  silenceEscalated: (p: ProfileConfig) =>
    `Kautions: no response was received, so your claim goes to a Kautions mediator. No money moves until a mediator decides.`,
  windowExpiredRefund: (p: ProfileConfig, refundKobo: number) =>
    `Kautions: no claim was filed. Your full ${formatMinor(refundKobo, p.currency)} deposit is being refunded.`,
  adjudicated: (p: ProfileConfig, toHolder: number, toPayer: number) =>
    `Kautions: the mediator's decision is final. ${p.lexicon.deposit_holder}: ${formatMinor(toHolder, p.currency)}, ${p.lexicon.deposit_payer}: ${formatMinor(toPayer, p.currency)}. Payouts are on the way.`,
};
