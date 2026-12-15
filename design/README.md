# Kautions design files

A copy of the two design artifacts, in sync with them as of 14 Dec 2026, 09:07 UTC, so the design work lives in the repo as well as on claude.ai. The artifacts stay the live versions: edit there, then refresh this copy. `docs/design-handoff.md` says what is finished and what is next.

| Folder | Copied from |
|---|---|
| `system/` | The Kautions design system, https://claude.ai/artifact/6kV7EsrownPBzeMKwtQT5L (its `project/` files) |
| `canvas/` | The design canvas, https://claude.ai/artifact/HWmXfRxMaj6HBQNpmYyEQF (its `project/` files) |

## system/

- `tokens.json` is the source of truth; `tokens.css` is compiled from it (CSS custom properties for the `light` and `dark` themes, and one class per type style).
- `components/bundle.js` defines `window.Kautions` (17 React 18 components written with `React.createElement`, no build step); `components/bundle.css` styles them; `components/index.d.ts` documents their props. `fonts.css` loads the checked-in OFL fonts locally for previews; it does not contact Google at runtime.
- `README.md` is the brand book; `components/<Name>/README.md` and `preview.html` are each component's guide and live example.
- `assets/Logos/kautions-mark.svg` is the mark, identical to `public/icon.svg`.
- `design-system.json` is the artifact's own index; it is only meaningful inside the artifact.

To see a preview outside claude.ai, serve the repository root, load React 18 and ReactDOM 18 (UMD), then `fonts.css`, `tokens.css`, `components/bundle.css` and `components/bundle.js`, then open the preview's markup with `data-theme="light"` or `"dark"` on `<html>`. The font stylesheet expects `/fonts/` to resolve to `public/fonts/` (Next’s static root); a standalone static harness can mount that folder at `/fonts/`.

## canvas/

Artboards in the canvas's own format (`.dc.html`). They need the canvas viewer's runtime (`support.js`), so they don't open as plain web pages; read them as specifications.

| File | Board | State |
|---|---|---|
| `Main.dc.html`, `Welcome.dc.html`, `Receipt.dc.html` | A, B, C: the first three directions | Explorations, original styling |
| `Guest.dc.html` | D: guest's first screen | Built on the design system |
| `Split.dc.html` | D2: claim filed, the split moment | Built on the design system |
| `Recorder.dc.html` | E: host check-in recorder | Built on the design system |
| `Console.dc.html` | F: mediator review console | Built on the design system; light/dark toggle, responsive to 390px |

`ds/kautions/` is the copy of the design system the canvas loads; `canvas.json` is the board layout.
