// Kautions components: window.Kautions. Amounts are integers in the currency's minor unit (kobo for NGN).
import type { ReactNode, MouseEventHandler } from 'react';

export type IconName =
  | 'seal' | 'lock' | 'split' | 'scale' | 'camera' | 'clock' | 'alert' | 'check' | 'close' | 'plus' | 'minus'
  | 'arrow-right' | 'chevron-right' | 'offline' | 'retake' | 'home' | 'user' | 'key' | 'file' | 'hash' | 'eye'
  | 'message' | 'search' | 'globe' | 'sun' | 'moon';

export interface IconProps {
  /** One of the 26 names in the Kautions set. */
  name: IconName;
  /** Pixel size of the square. Default 20. */
  size?: number;
  /** Stroke width on the 24 grid. Default 1.5; badges and seals use 2. */
  strokeWidth?: number;
  /** Accessible name. Omit for decorative icons next to a text label. */
  label?: string;
  className?: string;
}

export interface ButtonProps {
  /** primary: the one main action (fill `action`). secondary: outlined. quiet: text only. danger: destructive. */
  variant?: 'primary' | 'secondary' | 'quiet' | 'danger';
  /** md: 44px tall (default). lg: 56px, for the main call to action on phone screens. */
  size?: 'md' | 'lg';
  /** Stretch to the container's width. */
  full?: boolean;
  icon?: IconName;
  iconAfter?: IconName;
  disabled?: boolean;
  type?: 'button' | 'submit' | 'reset';
  onClick?: MouseEventHandler<HTMLButtonElement>;
  /** Required when there are no children (icon-only button). */
  'aria-label'?: string;
  children?: ReactNode;
  className?: string;
}

export interface BadgeProps {
  /** neutral, positive, caution, danger or action. Status tones get an icon by default. */
  tone?: 'neutral' | 'positive' | 'caution' | 'danger' | 'action';
  /** Override the tone's icon; pass null for none. */
  icon?: IconName | null;
  children: ReactNode;
  className?: string;
}

export interface MoneyProps {
  /** Integer amount in the currency's minor unit (kobo, cents). */
  amount: number;
  /** ISO 4217 code. Default 'NGN'. */
  currency?: string;
  /** BCP 47 locale. Default 'en-NG'. */
  locale?: string;
  /** sm (hashes and tables), md (rows), lg (legends), xl (the hero amount). Default md. */
  size?: 'sm' | 'md' | 'lg' | 'xl';
  tone?: 'positive' | 'caution' | 'danger' | 'muted';
  /** auto hides .00 on whole amounts; always and never force it. Default auto. */
  fractions?: 'auto' | 'always' | 'never';
  /** Prefix positive amounts with +. */
  signed?: boolean;
  className?: string;
}

export interface SealProps {
  /** sealed: hash verified. queued: saved on the device, not uploaded. uploading. rejected. Default sealed. */
  state?: 'sealed' | 'queued' | 'uploading' | 'rejected';
  /** Full hex sha256. Shown as 4…4; the full value is in the tooltip. */
  hash?: string;
  /** Capture time, already formatted for the viewer's locale and zone. */
  time?: string;
  /** Replace the state word (for example a rejection reason). */
  label?: string;
  className?: string;
}

export interface SplitBarProps {
  /** Minor units on the start side. */
  leftAmount: number;
  /** Minor units on the end side. */
  rightAmount: number;
  leftLabel: string;
  rightLabel: string;
  /** returned (solid, positive), held (outlined, caution, lock), awarded (solid, holder). Defaults: returned / held. */
  leftTone?: 'returned' | 'held' | 'awarded';
  rightTone?: 'returned' | 'held' | 'awarded';
  currency?: string;
  locale?: string;
  /** Legend amount size. Default lg. */
  size?: 'md' | 'lg' | 'xl';
  /** Play the split once on mount (skipped under reduced motion). */
  animate?: boolean;
  className?: string;
}

export interface EvidenceSide {
  /** Image URL. Omit to show the placeholder. */
  src?: string;
  alt?: string;
  placeholder?: string;
  time?: string;
  hash?: string;
  state?: 'sealed' | 'queued' | 'uploading' | 'rejected';
  sealLabel?: string;
}

export interface EvidenceCompareProps {
  /** Area name from the profile's evidence slots, already translated. */
  area?: string;
  before: EvidenceSide;
  after: EvidenceSide;
  /** Show only the before panel, for a read-only opening record. */
  single?: boolean;
  /** Defaults 'Check-in' / 'Check-out'; pass the profile's lexicon. */
  beforeLabel?: string;
  afterLabel?: string;
  /** A pre-existing defect recorded at check-in that bears on this area. */
  note?: string;
  noteTitle?: string;
  className?: string;
}

export interface TimelineStep {
  label: string;
  detail?: string;
  state?: 'done' | 'current' | 'upcoming' | 'blocked';
}

export interface TimelineProps {
  steps: TimelineStep[];
  /** horizontal: a row of bars (desktop, case headers). vertical: dots and a rail (phones). Default horizontal. */
  orientation?: 'horizontal' | 'vertical';
  className?: string;
}

export interface AppBarProps {
  /** phone (default), overlay (on a photo: brand and slot get solid pills) or console (dark operator bar). */
  variant?: 'phone' | 'overlay' | 'console';
  /** Product area after the wordmark, console only. */
  product?: string;
  /** Slot on the end side. */
  children?: ReactNode;
  className?: string;
}

export interface BannerProps {
  tone?: 'neutral' | 'positive' | 'caution' | 'offline' | 'danger';
  title?: ReactNode;
  /** One or two sentences. */
  children?: ReactNode;
  icon?: IconName;
  /** A code, an amount or a button on the end side. */
  aside?: ReactNode;
  className?: string;
}

export interface CardProps {
  title?: ReactNode;
  aside?: ReactNode;
  tone?: 'default' | 'sunken' | 'dashed' | 'highlight';
  padding?: 'sm' | 'md' | 'lg';
  children?: ReactNode;
  className?: string;
}

export interface FieldProps {
  label: ReactNode;
  value?: string;
  /** Called with the new text. */
  onChange?: (value: string, event: Event) => void;
  defaultValue?: string;
  placeholder?: string;
  hint?: ReactNode;
  /** Replaces the hint and marks the field invalid. */
  error?: ReactNode;
  optional?: boolean;
  required?: boolean;
  multiline?: boolean;
  rows?: number;
  prefix?: ReactNode;
  suffix?: ReactNode;
  inputMode?: 'text' | 'numeric' | 'decimal' | 'tel' | 'email';
  type?: string;
  disabled?: boolean;
  id?: string;
  className?: string;
}

export interface SelectOption { value: string; label: ReactNode; disabled?: boolean; }
export interface SelectProps {
  label: ReactNode;
  options: SelectOption[];
  value?: string;
  defaultValue?: string;
  /** Called with the selected value (and the native event in the artifact bundle). */
  onChange?: (value: string, event?: Event) => void;
  hint?: ReactNode;
  /** Replaces the hint and marks the select invalid. */
  error?: ReactNode;
  optional?: boolean;
  required?: boolean;
  disabled?: boolean;
  name?: string;
  id?: string;
  className?: string;
}

export interface TabItem { value: string; label: ReactNode; marker?: boolean; markerLabel?: string; }
export interface TabsProps {
  items: TabItem[];
  value?: string;
  onChange?: (value: string) => void;
  /** Accessible name of the tab group. */
  label?: string;
  className?: string;
}

export interface StepperProps {
  label: string;
  value?: number;
  onChange?: (value: number) => void;
  min?: number;
  max?: number;
  hint?: ReactNode;
  className?: string;
}

export interface SliderProps {
  label: ReactNode;
  min: number;
  max: number;
  step?: number;
  value?: number;
  onChange?: (value: number) => void;
  /** Show the value as money; min, max and value are then minor units. */
  currency?: string;
  locale?: string;
  /** Show min and max under the track. Default true. */
  showRange?: boolean;
  className?: string;
}

export interface DataTableColumn {
  key: string;
  label: ReactNode;
  align?: 'start' | 'end';
  width?: string | number;
  /** Monospace, for codes and hashes. */
  mono?: boolean;
  /** money: minor units through Money. badge: a { tone, label } object through Badge. */
  type?: 'money' | 'badge';
  render?: (row: any) => ReactNode;
}
export interface DataTableProps {
  columns: DataTableColumn[];
  rows: Array<Record<string, any>>;
  caption?: string;
  /** Row id (row.id) or index to highlight. */
  selected?: string | number;
  dense?: boolean;
  currency?: string;
  locale?: string;
  className?: string;
}

export declare function AppBar(props: AppBarProps): JSX.Element;
export declare function Banner(props: BannerProps): JSX.Element;
export declare function Card(props: CardProps): JSX.Element;
export declare function Field(props: FieldProps): JSX.Element;
export declare function Select(props: SelectProps): JSX.Element;
export declare function Tabs(props: TabsProps): JSX.Element;
export declare function Stepper(props: StepperProps): JSX.Element;
export declare function Slider(props: SliderProps): JSX.Element;
export declare function DataTable(props: DataTableProps): JSX.Element;
export declare function Icon(props: IconProps): JSX.Element;
export declare function Button(props: ButtonProps): JSX.Element;
export declare function Badge(props: BadgeProps): JSX.Element;
export declare function Money(props: MoneyProps): JSX.Element;
export declare function Seal(props: SealProps): JSX.Element;
export declare function SplitBar(props: SplitBarProps): JSX.Element;
export declare function EvidenceCompare(props: EvidenceCompareProps): JSX.Element;
export declare function Timeline(props: TimelineProps): JSX.Element;
/** Format minor units with the currency's own decimals. */
export declare function formatMoney(minor: number, currency: string, locale: string, fractions?: 'auto' | 'always' | 'never'): string;
