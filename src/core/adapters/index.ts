import { MockPaymentAdapter, type IPaymentProvider } from "./payment";
import { ConsoleNotificationAdapter, type INotificationProvider } from "./notification";
import { MockKycAdapter, type IKycProvider } from "./kyc";

export type Adapters = { payment: IPaymentProvider; notification: INotificationProvider; kyc: IKycProvider };
const g = globalThis as unknown as { __kautionsAdapters?: Adapters };

function build(): Adapters {
  const pick = <T>(env: string, dflt: string, options: Record<string, () => T>): T => {
    const name = process.env[env] ?? dflt;
    const make = options[name];
    if (!make) throw new Error(`${env}=${name} is not implemented in MVP-1 (available: ${Object.keys(options).join(", ")})`);
    return make();
  };
  return {
    payment: pick<IPaymentProvider>("PAYMENT_PROVIDER", "mock", { mock: () => new MockPaymentAdapter() }),
    notification: pick<INotificationProvider>("NOTIFICATION_PROVIDER", "console", { console: () => new ConsoleNotificationAdapter() }),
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
