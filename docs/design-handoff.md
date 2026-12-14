# Kautions UI/UX — handoff brief for the next agent

You are taking over a design effort for Kautions, a caution-deposit custody and dispute product (see `README.md` in this repo). Work so far lives in two private claude.ai artifacts owned by the user, plus this brief. A copy of both artifacts' files, taken 14 Dec 2026, is in `design/` (see `design/README.md`): use it to build the app, but treat the artifacts as the live versions and refresh the copy after changing them.

## The two artifacts

| What | Link | Slug | Last version written |
|---|---|---|---|
| Design canvas (all screens) | https://claude.ai/artifact/HWmXfRxMaj6HBQNpmYyEQF | `85ba3aca-a95c-4d40-9e53-762912ac9a88` | `1797226248-d6d2` |
| Design system "Kautions" | https://claude.ai/artifact/6kV7EsrownPBzeMKwtQT5L | `2e8fff50-3311-43f1-89ae-5358fc3b73ab` | `1797226040-8c9c` |

The user may have edited either artifact on its page since then. Before any change: `get_artifact` or `list_files` for the live version, and `read_file` every file you will change. Never write from memory.

## What exists

### Design system (16 components, global `window.Kautions`)
- `project/tokens.json`: source of truth. Two themes, `light` (first; operator console, dashboards, documents) and `dark` (guest and host phone apps). 32 colour tokens; identity colours come exactly from the repo's mark `public/icon.svg` (`forest #0b5d3b`, `gold #f2c14e`, `paper #f6f4ef`), plus `mint` and `night`. Semantic tokens: `ground`, `surface`, `surface-sunken`, `line`, `line-strong`, `ink`, `ink-muted`, `action`/`on-action`, `positive|caution|danger` (+ `-surface`), `fill-returned|fill-held|fill-awarded`, `stage*` (the evidence viewer, dark in every theme), `seal`. Spacing `space-1..12` + `target` 44px, radii `radius-sm..pill`, shadows, `duration-*`, `ease-standard`. 14 type styles: `display-lg/md/sm`, `title`, `body-lg/body/body-sm`, `label`, `caption`, `overline`, `figure-xl/lg/md` (Geist, tabular figures), `figure-sm` (Geist Mono, hashes only).
- `project/tokens.css`: compiled from tokens.json in the layout the type's `format.md` gives (line 1 `/* Kautions design system — generated from tokens.json */`). If you change tokens.json, regenerate tokens.css to match exactly.
- All 76 text/background pairs pass WCAG contrast (4.5:1 text, 3:1 marks) in both themes. Re-check after any colour change.
- `project/components/bundle.js` (plain `React.createElement`, React 18 UMD, no build), `bundle.css` (imports Geist from Google Fonts; logical properties for RTL), `index.d.ts` (props docs).
- Components: Button, Badge, Icon (24 icons, one grid, 1.5 stroke), Money (integer minor units → `Intl`, any currency), Seal, SplitBar, EvidenceCompare, Timeline, AppBar (carries the exact mark), Banner, Card, Field, Tabs, Stepper, Slider, DataTable. Each has `components/<Name>/README.md` and `preview.html`; `components/Cover/preview.html` is the cover.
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
| D2 · Claim filed | `Split.dc.html` | **Rebuilt on the system.** Not yet checked in the viewer. |
| E · Host check-in recorder | `Recorder.dc.html` | **Rebuilt on the system.** Not yet checked. Has an `offline` Tweak. |
| F · Mediator review console | `Console.dc.html` | **Still the old styling. Rebuild next.** |

The system is installed on the canvas: files copied to `project/ds/kautions/{tokens.json,tokens.css,components/bundle.css,components/bundle.js}` and a `designSystems` record in `project/canvas.json` (`namespace: "kautions"`, version `1797226040-8c9c`). Rebuilt artboards load, right after the `support.js` line: `ds/kautions/tokens.css`, `ds/kautions/components/bundle.css`, `ds/kautions/components/bundle.js`.

## Your tasks, in order

1. **Fix frame heights in `project/canvas.json`.** The boards' `h` no longer match the rebuilt roots: `Split.dc.html` root is 1640 (index says 1440), `Recorder.dc.html` root is 1840 (index says 1760). Read the live index, change only those `h` values, keep everything else, and make sure no frame overlaps another on the canvas (Guest at x0/y1720 h2000; Split x470/y1720; note `n1` at x940/y1720 w300; Recorder x1320/y1720; Console x0/y3800 w1440). Move frames to free space if they now overlap.
2. **Rebuild `Console.dc.html` on the system**, light theme (no `data-theme` wrapper, or `data-theme="light"`), as a PAGE (`expand: "fill"`, fluid root, `$preview` 1440 wide). Keep every behaviour of the current version: queue column, area tabs with the claimed area marked, check-in vs check-out evidence with seals and the pre-existing-defect note on the AC/TV area, host claim and guest response, case timeline, decision panel (SLA, Uphold / Split 50/50 / Dismiss presets, award slider, live split, decision code, rationale ≥ 10 chars, mediator select, ledger preview, confirm → settled state, reset). Map to components: `AppBar variant="console" product="Resolution"`, `Tabs`, `EvidenceCompare`, `Badge`, `Card`, `Timeline`, `Slider currency="NGN"`, `SplitBar left-tone="awarded" right-tone="returned"`, `Field multiline`, `DataTable` (money and badge columns), `Button`. The award must start undecided (the real app pre-fills "uphold", which nudges toward the host).
3. **Check how D2, E and F look** in the real viewer (the `anthropic-skills:artifact-emulator` skill: `emulator_type_files` → `type_files.py`, fetch `project/ds/` with `ds_files.py`, then `auto_look.py see --type-files … --project … --contract 0.2.47`; for one artboard, use a throwaway copy of the project whose `canvas.json` has `launch: {"view":"focused","file":"<board>"}`; `--click 'role=radio >> nth=0'` zooms to Fill). Fix real faults only.
4. **Report to the user** with links to each board, and the open questions below.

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
- Light theme for operators, dark for parties; evidence always on the dark stage.
- Money always as integer minor units through `Money`/`formatMoney`.
- "Silence never counts as yes" is a headline promise (it mirrors the repo's Silence Rule).
- Guest copy changed from "You get a sealed copy" to "Each photo is sealed", because the app doesn't yet show guests their check-in photos.

## Open questions for the user
- Keycard count starts at 2 in the recorder mock-up; the real form starts empty. 1, 2 or empty?
- The SMS link-check code (`K7·42Q`) and the live "47h 12m left" countdown are proposals; the app doesn't do either yet.
- Should guests get access to the sealed check-in photos (a product feature, not just copy)?
- Queue rows in the console are sample data.

## After the canvas: building it in the app (not started)
Next.js 15 / React 19 app. Party PWA at `src/app/e/[id]/` (`page.tsx`, `inspect/recorder.tsx`, `respond/`, `claim-form.tsx`), ops console at `src/app/ops/` (`escrows/[id]/page.tsx`, `adjudication-form.tsx`), styles in `src/app/globals.css`, shared bits in `src/components/ui`. Plan: port `tokens.css` and the components to TSX under `src/components/kautions/`, replace `globals.css`, take labels from the profile lexicon (`profiles/short_stay_ng/1.0.0.json`), keep the offline evidence queue logic, add Storybook or a visual-regression check. Run `npm run typecheck` and `npm test`. Develop on branch `claude/zealous-tesla-pxnxv7`; don't open a PR unless the user asks.
