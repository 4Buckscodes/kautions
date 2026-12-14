# SplitBar

SplitBar shows where a held amount goes: two segments sized by amount, with the amounts and plain labels beneath.

**You provide:** `leftAmount`, `rightAmount` (minor units), `leftLabel`, `rightLabel`, optionally `leftTone` and `rightTone` (`returned`, `held`, `awarded`), `currency`, `locale`, `size`, `animate`.

**Use**
- The signature moment: when a claim is filed, show `returned` beside `held` with `animate`, so the payer sees their money leave the lock. Play it once per event.
- In mediation show `awarded` beside `returned` so both parties see the outcome before it is confirmed.
- `held` is outlined with a lock and `returned` is solid, so the two differ in shape and lightness, not hue alone.
- Labels speak to the reader: "back to you now", "held until decided", "to the host".

**Don't**
- Use it for more than two parts, or for anything other than money.
