import { log } from "../util/log";

/** Messaging boundary (Termii SMS + Meta WhatsApp Cloud API in production). */
export interface INotificationProvider {
  readonly name: string;
  sendSms(to: string, text: string): Promise<{ messageId: string }>;
  sendWhatsApp(to: string, text: string): Promise<{ messageId: string }>;
}

export type SentMessage = { channel: "sms" | "whatsapp"; to: string; text: string; at: Date };

/** Writes every message to stdout as a structured log line. Keeps an in-memory copy for tests/demo. */
export class ConsoleNotificationAdapter implements INotificationProvider {
  readonly name = "console";
  readonly sent: SentMessage[] = [];
  private seq = 0;

  private record(channel: "sms" | "whatsapp", to: string, text: string) {
    this.sent.push({ channel, to, text, at: new Date() });
    const messageId = `console_${channel}_${++this.seq}`;
    log.info("notification.sent", { channel, to, text, messageId });
    return { messageId };
  }
  async sendSms(to: string, text: string) {
    return this.record("sms", to, text);
  }
  async sendWhatsApp(to: string, text: string) {
    return this.record("whatsapp", to, text);
  }
}

/** Delivery cannot succeed however often it is retried (bad number, bad sender, no balance): the outbox dead-letters it at once. */
export class NotificationPermanentError extends Error {
  readonly permanent = true;
}
export const isPermanentNotificationError = (e: unknown): boolean => e instanceof NotificationPermanentError;
