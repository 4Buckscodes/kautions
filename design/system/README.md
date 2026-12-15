Kautions holds caution deposits between two parties who don't know each other, and proves what happened. Every surface has to earn trust from a stranger in a few seconds, and hold up when money is disputed. Build every screen from these tokens and components; do not restyle them per screen.

## Principles

- **Show money, don't describe it.** Put a `Money` or `SplitBar` before any sentence that explains where funds are. The amount is the headline; the paragraph is the footnote.
- **Say what happens if nobody acts.** Every screen with a deadline states the default outcome in plain words: "No claim? It returns automatically." "No reply? It goes to a mediator."
- **Proof you can point at.** Evidence always appears with its `Seal`. Integrity checks (audit chain, ledger balance) appear as `Badge`s, not hidden logs.
- **Neutral, never cold.** Kautions sides with neither party. Copy is warm to whoever is reading and fair about the other party.
- **One system, every vertical.** Components take their words from the profile's lexicon (`deposit_payer`, `deposit_holder`, `checkin_event`, `checkout_event`, `subject`), so a car rental or a rent deposit needs a new profile, not new screens.

## Voice and copy

- Sentence case everywhere: headings, buttons, badges. `overline` is uppercased by CSS only.
- Speak to the reader as "you" and name the other party by name, or by the lexicon word when there is no name: "[Host name] has made a claim", not "The holder has initiated a claim".
- Lead with the outcome for the reader: "Your ₦60,000 is already coming back." Then the reason.
- Use these verbs: lock, hold, seal, release, return, refund, claim, contest, decide. Avoid "escrow", "dispute", "adjudicate" and "custody" in party-facing copy; operators may see the technical terms.
- Buttons say what happens, with the amount when money moves: "Lock ₦105,000 with Kautions", "Confirm and release payouts". Never "Submit".
- Errors say what to do next: "This video is 74 s long. The limit is 60 s." Never blame the reader.
- No exclamation marks, no emoji, no "Oops".
- Real lines to reuse: "Caution deposits, held fairly." · "Silence never counts as yes." · "Photos can't be swapped." · "A neutral person decides."

## Themes

- Two themes, set with `data-theme` on `<html>`. `light` (the default) is for operator consoles, tenant dashboards, emails and documents. `dark` is for the guest and host phone apps, where the money feels held and photos read well.
- The evidence `stage` is dark in both themes. Photos are always judged on `stage`, never on `ground`.

## Colour

- `ground` is the page; `surface` holds cards and panels; `surface-sunken` holds inputs, wells and disabled controls. Separate them with `line` hairlines, not shadows.
- Text is `ink`, or `ink-muted` for secondary text, on `ground`, `surface` or `surface-sunken`. Both meet 4.5:1 in both themes.
- `action` fills the one primary button on a screen, with `on-action` text. It is `forest` green on light and `gold` on dark.
- Identity colours come straight from the Kautions mark: `forest` green (#0b5d3b), `gold` (#f2c14e), and `paper` cream (#f6f4ef). `mint` is used for positive states and `night` anchors the evidence stage.
- Money has its own fills: `fill-returned` (solid) for money going back, `fill-held` (outlined, on `caution-surface`) for money locked, `fill-awarded` (solid) for money going to the holder. Held and returned differ in shape and lightness, not hue alone.
- Status: `positive` (done, sealed, returned), `caution` (waiting, held, due soon), `danger` (rejected, breached, irreversible), each with its `-surface`. A status colour always comes with an icon or a word.
- On the stage use only the stage tokens: `on-stage`, `stage-muted`, `stage-raised`, `stage-line`, `stage-positive`, `stage-caution`, `stage-danger`.

## Type

- One family: Geist for everything, Geist Mono only for hashes, IDs and machine values (`figure-sm`). The app loads both through `next/font/google` at build time and self-hosts them; standalone previews can load the licensed files from `public/fonts/`. The token fallbacks are `Geist` / `Geist Mono`.
- Headlines: `display-lg` once per screen at most; `display-md` for phone screen titles; `display-sm` for console page titles. Tight tracking is built into the styles; don't add more.
- Body: `body` (15px) on phones, `body-sm` (13px) on operator surfaces, `body-lg` for a lead paragraph. Labels are `label`; helper text is `caption`.
- Amounts: `figure-xl`, `figure-lg` and `figure-md` are Geist with tabular figures, so columns line up. Render them through `Money`, which applies these sizes.
- Never set amounts, hashes or dates in a display face, and never fake bold with stroke.

## Space, shape and depth

- Spacing steps are `space-1` (4) to `space-12` (56). Phone screens use a `space-5` gutter and `space-4` card padding; desktop uses `space-6` padding and `space-8` between sections.
- Anything tappable is at least `target` (44px) in both directions. The main phone call to action is 56px tall.
- Radii: `radius-md` for buttons, inputs and photo wells; `radius-lg` for cards, panels and the stage (it matches the corner of the mark); `radius-xl` for hero cards and sheets; `radius-pill` for badges.
- Depth comes from `surface` against `ground` and `line` hairlines. Use `shadow-raised` only for things that float (popovers, sheets, a host card over a photo) and `shadow-overlay` only for dialogs.

## Motion

- Transitions use `duration-fast` (press, hover) or `duration-base` (panels, tabs) with `ease-standard`.
- One signature motion: the split, at `duration-slow`, when held money separates from returned money. It plays once per event and never loops. Nothing else animates for decoration.
- Respect `prefers-reduced-motion`: every component already does.

## Imagery

- Show the real property and the real evidence. No stock photography, illustrations of people or 3D renders in real subject data; the explicitly labelled demo may use a licensed illustrative photo.
- Property photos fill the top of the party apps edge to edge; the host's photo appears as a circle beside their name.
- Evidence images are never cropped differently between check-in and check-out, never filtered and never retouched.

## Iconography and the mark

- Use only the Kautions set in `Icon`: 26 icons on a 24px grid, 1.5 stroke, round caps and joins, drawn in the current text colour. Pair icons with words.
- `seal` (a shield with a check) is a functional verification icon. The Kautions brand mark is the geometric K. `lock` means money held, `split` a partial release, `scale` mediation.
- The primary and reversed logo lockups preserve the supplied geometric K and custom KAUTIONS wordmark. On paper, both side circles are forest green; on night/dark surfaces, both side circles are paper white. Gold remains on the diagonal arms, centre diamond and A accent. Use the supplied SVG lockups as given; never recolour, split or redraw them.
- No emoji anywhere in the product.

## Components

- `Button`: one `primary` per screen; labels say what happens.
- `Badge`: status in a word or two, always with an icon.
- `Money`: every amount, from integer minor units. Never format money by hand.
- `Seal`: under every piece of evidence, in every view.
- `SplitBar`: whenever held money is divided, and at the moment a claim is filed.
- `EvidenceCompare`: check-in beside check-out for one area, on the stage.
- `Timeline`: where an escrow is, and what happens next.
- `Icon`: the 26-icon set.
- `AppBar`: the top of every screen, carrying the exact mark. `overlay` on photos, `console` for operators.
- `Banner`: one condition that changes what the reader does next (offline, link check, breached SLA).
- `Card`: one topic per card; `highlight` for the single item that needs the reader next.
- `Field`: labelled text input with a hint or an error that says what to do.
- `Select`: native single-choice picker in the Field box, with the same label, hint and error.
- `Tabs`: views of the same thing, such as evidence areas; mark the claimed area.
- `Stepper`: small counts checked by hand, such as keycards.
- `Slider`: a value in a known range, such as the award, beside a `SplitBar`.
- `DataTable`: queues, ledgers and audit trails, with money and status columns.

## Loading the components

- Load `tokens.css`, then `components/bundle.css`, then `components/bundle.js`, after React 18. The bundle defines `window.Kautions` with every component above and `formatMoney`.
- On a Design canvas, mount them with `<x-import component-from-global-scope="Kautions.Button">`, passing numbers, arrays and handlers through `{{ }}` holes.
- Set the theme on an ancestor: `data-theme="dark"` on a wrapping element switches everything inside it.

## Built for more than one country

- Pass `currency` and `locale` from the tenant to every `Money`. Amounts are minor units; the component asks `Intl` how many decimals the currency has.
- Take every party-facing word from the profile's lexicon and a message catalogue, never from component code. Allow labels to grow 40% for French and Portuguese.
- Format dates and times with `Intl` in the escrow's time zone, and show deadlines as time left ("61h 48m left"), which needs no translation of a date.
- Components use logical properties (start/end, not left/right), and directional icons mirror under `dir="rtl"`. Keep your own layout logical too.
- Assume slow networks: no web fonts beyond Geist, no images in the interface besides real photos.

## Accessibility

- Text meets 4.5:1 on the grounds its token names, in both themes; marks, borders and focus rings meet 3:1.
- Focus is a 2px `action` outline with a 2px offset on every interactive element.
- Status never relies on colour alone: badges, seals, timeline steps and split segments each carry an icon, a word or a shape.
- Every photo has alt text naming the area and the moment ("Living room at check-in").
