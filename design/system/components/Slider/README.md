# Slider

Slider picks a value in a known range and shows it, formatted as money when a currency is given.

**You provide:** `label`, `min`, `max`, optionally `step`, `value`, `onChange(n)`, `currency` and `locale` (amounts in minor units), `showRange`.

**Use**
- The mediator's award between nothing and the amount held, beside a `SplitBar` that shows the result.
- Pair it with exact presets (Uphold, Split 50/50, Dismiss) as `Button`s, so common decisions need no dragging.

**Don't**
- Rely on the slider alone for precise amounts a party will dispute; offer a `Field` too.
