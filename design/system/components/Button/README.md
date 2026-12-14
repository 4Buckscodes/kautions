# Button

Button triggers one action; `primary` marks the single most important action on a screen.

**You provide:** `children` (the verb phrase), optionally `variant`, `size`, `icon`, `iconAfter`, `full`, `disabled`, `onClick`. An icon-only button needs `aria-label`.

**Use**
- One `primary` per screen or panel. On phones the main call to action is `size="lg"` and `full`.
- Write the label as what happens, with the amount when money moves: "Lock ₦105,000 with Kautions", "Confirm and release payouts", not "Submit" or "OK".
- When an action is blocked, keep the button and say why in its label ("Photograph all 5 areas first"), rather than hiding it.
- `secondary` for the safe alternative beside a primary ("Accept claim" next to "Contest this claim"). `quiet` for navigation inside a card.
- `danger` only for actions that cannot be undone and take money or rights away.

**Don't**
- Put two primaries side by side, or use `danger` for "Cancel" that only closes a dialog.
- Make a button narrower or shorter than `target` (44px).
