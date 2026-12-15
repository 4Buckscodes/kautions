import { MockPaymentAdapter, type IPaymentProvider } from "./payment";
import { PaystackAdapter } from "./paystack";
import { TermiiAdapter } from "./termii";
import { log } from "../util/log";
import { ConsoleNotificationAdapter, type INotificationProvider } from "./notification";
import { MockKycAdapter, type IKycProvider } from "./kyc";

export type Adapters = { payment: IPaymentProvider; notification: INotificationProvider; kyc: IKycProvider };
const g = globalThis as unknown as { __kautionsAdapters?: Adapters };

function build(): Adapters {
  const pick = <T>(env: string, dflt: string, options: Record<string, () => T>): T => {
    const name = process.env[env] ?? dflt;
    const make = options[name];
    if (!make) throw new Error(`${env}=${name} is not implemented (available: ${Object.keys(options).join(", ")})`);
    return make();
  };
  return {
    payment: pick<IPaymentProvider>("PAYMENT_PROVIDER", "mock", {
      mock: () => {
        if (process.env.NODE_ENV === "production" && process.env.ALLOW_MOCK_PAYMENTS !== "true") {
          throw new Error("PAYMENT_PROVIDER=mock is refused in production (set PAYMENT_PROVIDER=paystack, or ALLOW_MOCK_PAYMENTS=true for a demo)");
        }
        return new MockPaymentAdapter();
      },
      paystack: () => {
        const secretKey = process.env.PAYSTACK_SECRET_KEY;
        if (!secretKey) throw new Error("PAYMENT_PROVIDER=paystack requires PAYSTACK_SECRET_KEY");
        return new PaystackAdapter({
          secretKey,
          webhookSecret: process.env.PAYSTACK_WEBHOOK_SECRET || undefined,
          baseUrl: process.env.PAYSTACK_BASE_URL || undefined,
        });
      },
    }),
    notification: pick<INotificationProvider>("NOTIFICATION_PROVIDER", "console", {
      console: () => {
        if (process.env.NODE_ENV === "production" && process.env.DEMO_MODE !== "true") {
          log.warn("notification.console_in_production", {
            message: "NOTIFICATION_PROVIDER=console in production without DEMO_MODE=true: real parties will NOT receive SMS. Set NOTIFICATION_PROVIDER=termii.",
          });
        }
        return new ConsoleNotificationAdapter();
      },
      termii: () => {
        const apiKey = process.env.TERMII_API_KEY;
        const senderId = process.env.TERMII_SENDER_ID;
        if (!apiKey) throw new Error("NOTIFICATION_PROVIDER=termii requires TERMII_API_KEY");
        if (!senderId) throw new Error("NOTIFICATION_PROVIDER=termii requires TERMII_SENDER_ID");
        return new TermiiAdapter({ apiKey, senderId, channel: process.env.TERMII_CHANNEL || undefined, baseUrl: process.env.TERMII_BASE_URL || undefined });
      },
    }),
    kyc: pick<IKycProvider>("KYC_PROVIDER", "mock", { mock: () => new MockKycAdapter() }),
  };
}

export function getAdapters(): Adapters {
  return (g.__kautionsAdapters ??= build());
}

export function setAdapters(a: Partial<Adapters>): void {
  g.__kautionsAdapters = { ...getAdapters(), ...a };
}

export type { IPaymentProvider, INotificationProvider, IKycProvider };
