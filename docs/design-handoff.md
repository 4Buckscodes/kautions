# Kautions UI/UX — handoff brief for the next agent

You are taking over a design effort for Kautions, a caution-deposit custody and dispute product (see `README.md` in this repo). Work so far lives in two private claude.ai artifacts owned by the user, plus this brief. A copy of both artifacts' files is in `design/` (see `design/README.md`), in sync with the artifacts as of 14 Dec 2026, 09:07 UTC. Treat the artifacts as the live versions and refresh the copy after changing them. The design is built into the app (see "In the app" below).

## The two artifacts

| What | Link | Slug | Last version written |
|---|---|---|---|
| Design canvas (all screens) | https://claude.ai/artifact/HWmXfRxMaj6HBQNpmYyEQF | `85ba3aca-a95c-4d40-9e53-762912ac9a88` | `1797239235-2a4f` |
| Design system "Kautions" | https://claude.ai/artifact/6kV7EsrownPBzeMKwtQT5L | `2e8fff50-3311-43f1-89ae-5358fc3b73ab` | `1797239146-257a` |

The user may have edited either artifact on its page since then. Before any change: `get_artifact` or `list_files` for the live version, and `read_file` every file you will change. Never write from memory.

## What exists

### Design system (16 components, global `window.Kautions`)
- `project/tokens.json`: source of truth. Two themes, `light` (first; operator console, dashboards, documents) and `dark` (guest and host phone apps). 32 colour tokens; identity colours come exactly from the repo's mark `public/icon.svg` (`forest #0b5d3b`, `gold #f2c14e`, `paper #f6f4ef`), plus `mint` and `night`. Semantic tokens: `ground`, `surface`, `surface-sunken`, `line`, `line-strong`, `ink`, `ink-muted`, `action`/`on-action`, `positive|caution|danger` (+ `-surface`), `fill-returned|fill-held|fill-awarded`, `stage*` (the evidence viewer, dark in every theme), `seal`. Spacing `space-1..12` + `target` 44px, radii `radius-sm..pill`, shadows, `duration-*`, `ease-standard`. 14 type styles: `display-lg/md/sm`, `title`, `body-lg/body/body-sm`, `label`, `caption`, `overline`, `figure-xl/lg/md` (Geist, tabular figures), `figure-sm` (Geist Mono, hashes only).
- `project/tokens.css`: compiled from tokens.json in the layout the type's `format.md` gives (line 1 `/* Kautions design system — generated from tokens.json */`). If you change tokens.json, regenerate tokens.css to match exactly.
- All 76 text/background pairs pass WCAG contrast (4.5:1 text, 3:1 marks) in both themes. Re-check after any colour change.
- `project/components/bundle.js` (plain `React.createElement`, React 18 UMD, no build), `bundle.css` (logical properties for RTL), `index.d.ts` (props docs). The repository previews also load `fonts.css`, which uses the checked-in OFL Geist mirror without a Google request.
- Components: Button, Badge, Icon (26 icons, one grid, 1.5 stroke), Money (integer minor units → `Intl`, any currency), Seal, SplitBar, EvidenceCompare, Timeline, AppBar (carries the exact mark), Banner, Card, Field, Tabs, Stepper, Slider, DataTable. Each has `components/<Name>/README.md` and `preview.html`; `components/Cover/preview.html` is the cover.
- `project/README.md` is the brand book: principles, voice, colour, type, spacing, motion, imagery, icons, components, localisation, accessibility, loading.
- Logo upload: `assets/Logos/kautions-mark.svg` (blob `ae04a1067de2f7e4e04b4aa8ab46cd42`).
- Index `project/design-system.json`: write it LAST in any publish, re-read right before, update only `lastChange` and keys you touch.
- Rules for the type: read `SKILL.md`, `artifact-type/reference/format.md`, `craft.md` and `cover.md` (via `read_file` on the system slug) before editing.

### Canvas (artboards under `project/`)
| Board | File | Status |
|---|---|---|
| A · The Vault | `Main.dc.html` | Exploration, original styling. Keep as history. |
| B · The Host's Welcome | `Welcome.dc.html` | Exploration, keep. |
| C · The Sealed Receipt | `Receipt.dc.html` | Exploration, keep. |
| D · Guest first screen | `Guest.dc.html` | **Rebuilt on the system.** Checked in the real viewer: renders, no errors. |
| D2 · Claim filed | `Split.dc.html` | **Rebuilt on the system.** Root and frame 1640. Checked in the real viewer: renders, no errors. |
| E · Host check-in recorder | `Recorder.dc.html` | **Rebuilt on the system.** Root and frame 1840. Checked in the real viewer: renders, no errors. Has an `offline` Tweak. |
| F · Mediator review console | `Console.dc.html` | **Rebuilt on the system.** Light page with a sun/crescent toggle for dark, `expand: "fill"`, `$preview` 1440×1200, frame `h` 1200. Responsive from 1440 down to 390 (3-col → 2-col → stacked). Queue rows are selectable and drive the whole case view. All behaviours kept; the split shows only once an outcome is chosen. Checked in the real viewer: renders, no errors. |

The system is installed on the canvas: files copied to `project/ds/kautions/{tokens.json,tokens.css,components/bundle.css,components/bundle.js}` and a `designSystems` record in `project/canvas.json` (`namespace: "kautions"`, version `1797239146-257a`). Rebuilt artboards load, right after the `support.js` line: `ds/kautions/tokens.css`, `ds/kautions/components/bundle.css`, `ds/kautions/components/bundle.js`.

## Status: design workflow complete

1. Frame heights fixed (Split 1640, Recorder 1840, Console 1200 at y 3840; no overlaps).
2. Console (F) rebuilt on the system and published to the canvas.
3. D, D2, E and F checked in the real canvas viewer: all render with the system's components mounted and no errors.
4. The design system artifact carries the sun and moon icons (26 in all) and the evidence-label wrap fix; the canvas copy under `project/ds/kautions/` is re-copied from it.

## In the app

The approved screens are built into the Next.js app (branch `claude/zealous-tesla-pxnxv7`):

| Design | App |
|---|---|
| Tokens | `src/app/kautions-tokens.css` (identical to `design/system/tokens.css`) |
| Component styles | `src/app/kautions-components.css` (identical to `design/system/components/bundle.css`) |
| Components | `src/components/kautions.tsx` (typed React port of `bundle.js`: Icon, Mark, Money/`formatMoney`, Badge, Seal, SplitBar, Timeline, Banner, slot labels, `timeLeft`), `src/components/kautions-client.tsx` (SplitExplainer), `src/components/evidence-tabs.tsx` |
| D · Guest first screen | `src/app/e/[id]/page.tsx` (payer, state `CREATED`) |
| D2 · Claim filed | `src/app/e/[id]/page.tsx` (payer, `CLAIM_PENDING_RESPONSE`) and `src/app/e/[id]/respond/` |
| E · Host recorder | `src/app/e/[id]/inspect/` |
| F · Mediator console | `src/components/case-file.tsx`, `src/app/ops/escrows/[id]/` (queue column, adjudication form), `src/app/demo/[id]/mediate/` |

Keep them in step: a change to the system's `bundle.css` or `tokens.css` is copied over the two app files; a change to `bundle.js` is mirrored in `kautions.tsx`. `globals.css` declares the legacy colour names on `:root, [data-theme]` so they resolve per theme: declared on `:root` alone, dark screens inherit light values.

Implemented in the app and repository design copy: party-specific SMS link-check codes (also on the linked claim response page), an optional property photo on the guest’s first screen, and a read-only payer check-in record before a claim. General payer/holder invitations are random-generation, expiring and revocable; tenants/operators can rotate them, and pre-migration deterministic links have a finite grace period. The linked claim SMS uses a separate compact random payer-only URL, expires at the response deadline and can be revoked; it never upgrades to a general party link. Offline navigation shows a generic shell, never private party HTML. The demo’s licensed photo is bundled locally; production photos are allowlisted by exact HTTPS host. Subject creation validates an active profile reference.

## How the canvas mounts components (learned the hard way)

- `<x-import component-from-global-scope="Kautions.Button" variant="primary" size="lg" full="{{yes}}" icon="lock" on-click="{{fn}}">Label</x-import>`. Props are kebab-case attributes; numbers, booleans, arrays, objects and handlers go through `{{ }}` holes returned by `renderVals()`. Element content is `children`; nested x-imports and plain markup both work as children.
- `style` on an x-import keeps only position/size; wrap it in a `<div>` for layout.
- Dark screens: put `data-theme="dark"` on the root `<div>`; the CSS variables cascade.
- Use the type-style classes (`class="display-md"`, `title`, `body-sm`, `caption`, `overline` + `text-transform: uppercase`) and `var(--space-*)`, `var(--radius-*)` in markup rather than literal px.
- Props that expect a React node (`Card aside`, `Banner aside`) only take strings from markup; that renders plain text.
- `Tabs`, `Stepper`, `Slider` hold their own state when no handler is wired, so mock-ups stay interactive. `Field`, `Slider`, `Stepper`, `Tabs` call `onChange(value)` with the value, not the event.
- `EvidenceCompare` takes `before`/`after` objects (`time`, `hash`, `placeholder`, optional `src`); it has no picture-drop slots.
- Publish one file per call with `publish_files` (`mode: "patch"`, `base_version` = last result). Send `project/canvas.json` only when the layout changes, re-read right before.

## Updating the design system later
Edit files under `project/`, re-render previews (a local harness works: `npm i react@18.3.1 react-dom@18.3.1` in a scratch folder, inline the UMD builds, `tokens.css`, `bundle.css`, `bundle.js` into each `preview.html`, open in Playwright in both `data-theme`s, look at screenshots). Publish, index last. Then re-copy the four files onto the canvas with `copy_file` (from the system slug into `project/ds/kautions/...`) and update the canvas `designSystems` record's `version` and `copiedAt`.

## Decisions already made (don't relitigate)
- Merged direction D = A's vault structure + B's photo/host card. A, B, C stay as explorations.
- One family: Geist; Geist Mono only for hashes/IDs. Amounts in Geist with tabular figures (monospace money looked clunky).
- Light theme is the operator default, dark for parties; evidence always on the dark stage. The console carries a sun/crescent toggle so both themes can be demoed in one board (asked for on 14 Dec).
- Money always as integer minor units through `Money`/`formatMoney`.
- "Silence never counts as yes" is a headline promise (it mirrors the repo's Silence Rule).
- Guest copy says "Each photo is sealed"; the payer can now view a read-only check-in record after it is recorded. Check-out and claim evidence stay hidden until a claim exists.

## Open questions for the user
- Keycard count starts at 2 in the recorder mock-up; the real form starts empty. 1, 2 or empty?
- The link-check code is implemented as six party-specific HMAC-derived characters grouped `ABC·DEF`. The remaining proposal is a live, ticking countdown; the app currently renders remaining time on load.
- Guest access to sealed check-in photos is implemented, with draft and cross-escrow boundaries tested.
- Queue rows are sample data, but selecting one switches the whole case view (amounts, area, evidence hashes, timeline, SLA). Real queue wiring is still to come.
- The repository system now includes native `Select`, mirrored in the canvas copy and React app; the real console uses the signed-in operator and does not offer a mediator picker.
- `Icon` grew from 24 to 26 names (`sun`, `moon`) for the console's theme toggle. The repo copy has them; the claude.ai system artifact does not yet.

## App implementation (repository copy)
Next.js 15 / React 19 app. Party PWA at `src/app/e/[id]/` (`page.tsx`, `inspect/recorder.tsx`, `respond/`, `claim-form.tsx`), ops console at `src/app/ops/` (`escrows/[id]/page.tsx`, `adjudication-form.tsx`), styles in `src/app/globals.css`, shared bits in `src/components/ui`. The token and component styles are mirrored in `src/app/`, and the typed components live in `src/components/kautions.tsx`. Profile labels come from `profiles/short_stay_ng/1.0.0.json`. The offline evidence queue remains in place. Run `npm run typecheck`, `npm test` and the browser checks under `tests/e2e/`. The private claude.ai artifacts were not published from this checkout.
