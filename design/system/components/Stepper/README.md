# Stepper

Stepper sets a small whole number with large minus and plus buttons.

**You provide:** `label`, optionally `value`, `onChange(n)`, `min`, `max` and `hint`.

**Use**
- Counts a person checks by hand: keycards handed over, guests, nights.
- Start from the profile's minimum, not a guess, so nobody confirms a number they didn't check.

**Don't**
- Use it for amounts of money or anything above about 20; use `Field` instead.
