/**
 * Kautions design-system components (design/system), ported to typed React.
 * Class names match src/app/kautions-components.css, which is the design system's own stylesheet.
 * Server-safe: only React's ID hook is used; stateful pieces live in kautions-client.tsx.
 */
import { useId, type ReactNode } from "react";

const cx = (...parts: (string | false | null | undefined)[]) => parts.filter(Boolean).join(" ");

const ICONS = {
  seal: ["M12 3l7 3v5c0 4.5-3 8-7 10-4-2-7-5.5-7-10V6z", "M9 12l2 2 4-4"],
  lock: ["M5 11h14v9.5H5z", "M8 11V8a4 4 0 0 1 8 0v3"],
  split: ["M3.5 12H10", "M10 12l5-6h5.5", "M10 12l5 6h5.5"],
  scale: ["M12 4v16", "M7 20h10", "M5 8h14", "M5 8l-3 6.5h6z", "M19 8l-3 6.5h6z"],
  camera: ["M3.5 8h4L9 5.5h6L16.5 8h4v11.5h-17z", "M9 13.5a3 3 0 1 0 6 0a3 3 0 1 0-6 0"],
  clock: ["M4 12a8 8 0 1 0 16 0a8 8 0 1 0-16 0", "M12 8v4l2.5 2"],
  alert: ["M12 4l9 16H3z", "M12 10v4", "M12 17.25v.01"],
  check: ["M5 12.5l4.5 4.5L19 7.5"],
  close: ["M6 6l12 12", "M18 6L6 18"],
  plus: ["M12 5v14", "M5 12h14"],
  minus: ["M5 12h14"],
  "arrow-right": ["M5 12h14", "M13 6l6 6-6 6"],
  "chevron-right": ["M9.5 5.5l6.5 6.5-6.5 6.5"],
  offline: ["M7 18.5h9.5a4 4 0 0 0 1-7.9A5.5 5.5 0 0 0 6.6 9.6 4.5 4.5 0 0 0 7 18.5z", "M3.5 3.5l17 17"],
  retake: ["M20 11a8 8 0 1 0-2.3 6", "M20 5v6h-6"],
  home: ["M4 11l8-7 8 7", "M6 9.5V20h12V9.5", "M10 20v-5h4v5"],
  user: ["M8.5 8a3.5 3.5 0 1 0 7 0a3.5 3.5 0 1 0-7 0", "M5 20a7 7 0 0 1 14 0"],
  key: ["M4 15a4 4 0 1 0 8 0a4 4 0 1 0-8 0", "M11 12l8.5-8.5", "M16 7l2.5 2.5"],
  file: ["M7 3h7l4 4v14H7z", "M14 3v4h4", "M10 13h5", "M10 17h5"],
  hash: ["M9.5 4L7.5 20", "M16.5 4l-2 16", "M5 9h15", "M4 15h15"],
  eye: ["M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z", "M9.5 12a2.5 2.5 0 1 0 5 0a2.5 2.5 0 1 0-5 0"],
  message: ["M4 5h16v11H9.5L4 20z"],
  search: ["M4.5 11a6.5 6.5 0 1 0 13 0a6.5 6.5 0 1 0-13 0", "M16 16l4 4"],
  globe: ["M4 12a8 8 0 1 0 16 0a8 8 0 1 0-16 0", "M4 12h16", "M12 4c2.4 2.3 3.5 5 3.5 8s-1.1 5.7-3.5 8c-2.4-2.3-3.5-5-3.5-8s1.1-5.7 3.5-8z"],
  sun: ["M8 12a4 4 0 1 0 8 0a4 4 0 1 0-8 0", "M12 2.5v2", "M12 19.5v2", "M2.5 12h2", "M19.5 12h2", "M5.3 5.3l1.4 1.4", "M17.3 17.3l1.4 1.4", "M18.7 5.3l-1.4 1.4", "M6.7 17.3l-1.4 1.4"],
  moon: ["M20.5 13.2A8.5 8.5 0 1 1 10.8 3.5a7 7 0 0 0 9.7 9.7z"],
} as const;
export type IconName = keyof typeof ICONS;
const DIRECTIONAL: Partial<Record<IconName, true>> = { "arrow-right": true, "chevron-right": true, retake: true };

export function Icon({ name, size = 20, strokeWidth = 1.5, label, className }: { name: IconName; size?: number; strokeWidth?: number; label?: string; className?: string }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      focusable="false"
      className={cx("k-icon", DIRECTIONAL[name] && "k-icon--dir", className)}
      {...(label ? { role: "img", "aria-label": label } : { "aria-hidden": true })}
    >
      {ICONS[name].map((d) => (
        <path key={d} d={d} />
      ))}
    </svg>
  );
}

/** The Kautions geometric K app mark. Its colours remain fixed across themes. */
export function Mark({ size = 22 }: { size?: number }) {
  return <img src="/icon.svg" width={size} height={size} alt="" aria-hidden="true" className="k-mark" />;
}

export function AppBar({ variant = "phone", product, children, className }: { variant?: "phone" | "overlay" | "console"; product?: string; children?: ReactNode; className?: string }) {
  return (
    <div className={cx("k-appbar", `k-appbar--${variant}`, className)}>
      <div className="k-appbar__brand">
        <Mark size={variant === "console" ? 24 : 22} />
        <span className="k-appbar__word">Kautions</span>
        {product && <span className="k-appbar__product">{product}</span>}
      </div>
      {children && <div className="k-appbar__slot">{children}</div>}
    </div>
  );
}

/** Minor units in, the currency's own decimals and the locale's format out; `.00` hidden on whole amounts. */
export function formatMoney(minor: number, currency = "NGN", locale = "en-NG", fractions: "auto" | "always" | "never" = "auto"): string {
  const digits = new Intl.NumberFormat(locale, { style: "currency", currency }).resolvedOptions().maximumFractionDigits ?? 2;
  const major = minor / 10 ** digits;
  const frac = fractions === "always" ? digits : fractions === "never" ? 0 : Number.isInteger(major) ? 0 : digits;
  return new Intl.NumberFormat(locale, { style: "currency", currency, minimumFractionDigits: frac, maximumFractionDigits: frac }).format(major);
}

export function Money({ amount, currency = "NGN", size = "md", tone, signed, className }: { amount: number; currency?: string; size?: "sm" | "md" | "lg" | "xl"; tone?: "positive" | "caution" | "danger" | "muted"; signed?: boolean; className?: string }) {
  const text = formatMoney(amount, currency);
  return <span className={cx("k-money", `k-money--${size}`, tone && `k-money--${tone}`, className)}>{signed && amount > 0 ? `+${text}` : text}</span>;
}

export type Tone = "neutral" | "positive" | "caution" | "danger" | "action";
const TONE_ICON: Partial<Record<Tone, IconName>> = { positive: "check", caution: "clock", danger: "alert" };

export function Badge({ tone = "neutral", icon, children }: { tone?: Tone; icon?: IconName | null; children: ReactNode }) {
  const i = icon === null ? null : (icon ?? TONE_ICON[tone]);
  return (
    <span className={cx("k-badge", `k-badge--${tone}`)}>
      {i && <Icon name={i} size={14} strokeWidth={2} />}
      {children}
    </span>
  );
}

const SEAL: Record<string, [IconName, string]> = {
  sealed: ["seal", "Sealed"],
  queued: ["clock", "Saved on this phone"],
  uploading: ["clock", "Uploading"],
  rejected: ["alert", "Rejected"],
};
const shortHash = (h: string) => (h.length > 12 ? `${h.slice(0, 4)}…${h.slice(-4)}` : h);

export function Seal({ state = "sealed", hash, time, label }: { state?: "sealed" | "queued" | "uploading" | "rejected"; hash?: string; time?: string; label?: string }) {
  const [icon, word] = SEAL[state]!;
  return (
    <span className={cx("k-seal", `k-seal--${state}`)} title={hash ? `sha256 ${hash}` : undefined}>
      <Icon name={icon} size={14} strokeWidth={2} />
      <span className="k-seal__word">{label ?? word}</span>
      {hash && state !== "rejected" && <span className="k-seal__hash">{shortHash(hash)}</span>}
      {time && <span className="k-seal__time">{time}</span>}
    </span>
  );
}

type SplitTone = "returned" | "held" | "awarded";
export function SplitBar({ leftAmount, rightAmount, leftLabel, rightLabel, leftTone = "returned", rightTone = "held", currency = "NGN", size = "lg", animate }: { leftAmount: number; rightAmount: number; leftLabel: string; rightLabel: string; leftTone?: SplitTone; rightTone?: SplitTone; currency?: string; size?: "md" | "lg" | "xl"; animate?: boolean }) {
  const none = leftAmount + rightAmount === 0;
  return (
    <div className={cx("k-split", animate && "k-split--animate")}>
      <div className="k-split__bar" role="img" aria-label={`${leftLabel} ${formatMoney(leftAmount, currency)}, ${rightLabel} ${formatMoney(rightAmount, currency)}`}>
        <div className={`k-split__seg k-split__seg--${leftTone}`} style={{ flexGrow: none ? 1 : leftAmount }} />
        <div className={`k-split__seg k-split__seg--${rightTone}`} style={{ flexGrow: none ? 1 : rightAmount }}>
          {rightTone === "held" && <Icon name="lock" size={16} />}
        </div>
      </div>
      <div className="k-split__legend">
        <div className="k-split__item">
          <Money amount={leftAmount} currency={currency} size={size} className={`k-split__amt--${leftTone}`} />
          <span className="k-split__label">{leftLabel}</span>
        </div>
        <div className="k-split__item k-split__item--end">
          <Money amount={rightAmount} currency={currency} size={size} className={`k-split__amt--${rightTone}`} />
          <span className="k-split__label">{rightLabel}</span>
        </div>
      </div>
    </div>
  );
}

export type Step = { label: ReactNode; detail?: ReactNode; state: "done" | "current" | "upcoming" | "blocked" };
const STATE_WORD = { done: "Completed: ", current: "Current step: ", upcoming: "Upcoming: ", blocked: "Blocked: " };

export function Timeline({ steps, orientation = "vertical" }: { steps: Step[]; orientation?: "vertical" | "horizontal" }) {
  return (
    <ol className={cx("k-timeline", `k-timeline--${orientation}`)}>
      {steps.map((s, i) => (
        <li key={i} className={`k-timeline__step k-timeline__step--${s.state}`} aria-current={s.state === "current" ? "step" : undefined}>
          <span className="k-timeline__mark" aria-hidden />
          <div className="k-timeline__text">
            <span className="k-sr">{STATE_WORD[s.state]}</span>
            <span className="k-timeline__label">{s.label}</span>
            {s.detail && <span className="k-timeline__detail">{s.detail}</span>}
          </div>
        </li>
      ))}
    </ol>
  );
}

const BANNER_ICON: Record<string, IconName> = { neutral: "seal", positive: "check", caution: "alert", danger: "alert", offline: "offline" };
export function Banner({ tone = "neutral", icon, title, aside, children }: { tone?: "neutral" | "positive" | "caution" | "danger" | "offline"; icon?: IconName; title?: ReactNode; aside?: ReactNode; children?: ReactNode }) {
  return (
    <div className={cx("k-banner", `k-banner--${tone}`)} role={tone === "danger" ? "alert" : "status"}>
      <Icon name={icon ?? BANNER_ICON[tone]!} size={20} />
      <div className="k-banner__text">
        {title && <div className="k-banner__title">{title}</div>}
        {children && <div className="k-banner__body">{children}</div>}
      </div>
      {aside && <div className="k-banner__aside">{aside}</div>}
    </div>
  );
}

export type SelectOption = { value: string; label: ReactNode; disabled?: boolean };
export type SelectProps = {
  label: ReactNode;
  options: SelectOption[];
  value?: string;
  defaultValue?: string;
  onChange?: (value: string) => void;
  hint?: ReactNode;
  error?: ReactNode;
  optional?: boolean;
  required?: boolean;
  disabled?: boolean;
  name?: string;
  id?: string;
  className?: string;
};

/** Native select inside the same accessible Field box as text inputs. */
export function Select({ label, options, value, defaultValue, onChange, hint, error, optional, required, disabled, name, id, className }: SelectProps) {
  const auto = useId();
  const controlId = id ?? auto;
  const hintId = `${controlId}-hint`;
  return (
    <div className={cx("k-field", "k-select", !!error && "k-field--error", className)}>
      <label className="k-field__label" htmlFor={controlId}>
        {label}{optional && <span className="k-field__opt">Optional</span>}
      </label>
      <div className="k-field__box">
        <select id={controlId} name={name} className="k-field__control k-select__control" value={value} defaultValue={defaultValue} required={required} disabled={disabled}
          aria-invalid={error ? true : undefined} aria-describedby={hint || error ? hintId : undefined} onChange={onChange ? (e) => onChange(e.target.value) : undefined}>
          {options.map((o) => <option key={o.value} value={o.value} disabled={o.disabled}>{o.label}</option>)}
        </select>
      </div>
      {(error || hint) && <div id={hintId} className="k-field__hint">{error && <Icon name="alert" size={14} strokeWidth={2} />}<span>{error || hint}</span></div>}
    </div>
  );
}

/** One of the profile's evidence areas, in words people use. Unknown slots fall back to sentence case. */
const SLOT_LABELS: Record<string, string> = {
  living_room: "Living room",
  bedrooms: "Bedrooms",
  bathrooms: "Bathrooms",
  kitchen_appliances: "Kitchen appliances",
  ac_tv_electronics: "AC, TV & electronics",
  counter_evidence: "Your photos",
  quote: "Repair quote",
};
const SLOT_HINTS: Record<string, string> = {
  living_room: "Wide shot from the door.",
  bedrooms: "Every bed, wardrobe and the floor.",
  bathrooms: "Basin, shower, toilet and mirrors.",
  kitchen_appliances: "Cooker, fridge, microwave, kettle.",
  ac_tv_electronics: "Each unit, screen on if you can.",
};
export const slotLabel = (key: string) => SLOT_LABELS[key] ?? key.charAt(0).toUpperCase() + key.slice(1).replace(/_/g, " ");
export const slotHint = (key: string) => SLOT_HINTS[key];

/** Time left until a deadline, as people read it: "47h 12m left", "past due". */
export function timeLeft(deadline: string | Date, now = Date.now()): string {
  const ms = new Date(deadline).getTime() - now;
  if (ms <= 0) return "past due";
  const h = Math.floor(ms / 3_600_000);
  const m = Math.floor((ms % 3_600_000) / 60_000);
  return h > 0 ? `${h}h ${m}m left` : `${m}m left`;
}
