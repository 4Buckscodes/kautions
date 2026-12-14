# Badge

Badge states the status of a case, claim or check in one or two words, with an icon.

**You provide:** `children` (the status words), `tone`, optionally `icon` (or `null` for none).

**Use**
- `positive` for verified and done ("Ledger balanced", "Audit chain verified"), `caution` for waiting or held ("Guest contested", "Due in 9h"), `danger` for breached or rejected ("Past SLA"), `neutral` for facts ("Senior mediator"), `action` for the brand's own stamp ("Verified link").
- Status tones carry an icon by default. Keep it: colour is never the only signal.

**Don't**
- Use a badge as a button, or put sentences in one.
- Show more than four badges in one row; move the rest into the case details.
