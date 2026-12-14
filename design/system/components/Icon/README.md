# Icon

Icon draws one of the 26 Kautions icons on a 24px grid with a 1.5 stroke, in the current text colour.

**You provide:** `name`, optionally `size` (default 20), `strokeWidth`, and `label` when the icon stands alone and means something.

**Use**
- Pair icons with words. Icon-only controls need an accessible name (`aria-label` on the button, or `label` on the icon).
- `seal` means verified evidence and echoes the Kautions mark. Use it only for sealed proof and the verified link, never as a generic "secure" decoration.
- `lock` means money held. `split` means a partial release. `scale` means mediation.
- Directional icons (`arrow-right`, `chevron-right`, `retake`) mirror automatically under `dir="rtl"`.
- Sizes: 14 in badges and seals, 18 in buttons, 20 in lists, 24 as a lead icon.

**Don't**
- Mix in icons from other sets at a different stroke weight. Need a new one? Draw it on the same grid and add it to the set.
- Use emoji in their place.
