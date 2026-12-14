# Money

Money formats an amount from integer minor units with the currency's own decimals and the reader's locale.

**You provide:** `amount` in minor units (kobo for NGN), `currency` (ISO 4217, default NGN), `locale` (default en-NG), optionally `size`, `tone`, `fractions`, `signed`.

**Use**
- Always render amounts through `Money` (or `formatMoney` for strings in sentences). Never concatenate "₦" with a number, and never divide by 100 yourself: JPY has no minor unit and KWD has three.
- `xl` for the one amount a screen is about; `lg` in split legends and decisions; `md` in rows; `sm` in dense tables.
- Tone follows meaning: `positive` for money going back to the payer, `caution` for money held, `danger` for a shortfall, `muted` for fees.
- Amounts use Geist with tabular figures, so columns of numbers line up.

**Don't**
- Round amounts in copy that a party will hold you to. `fractions="auto"` only hides `.00`.
