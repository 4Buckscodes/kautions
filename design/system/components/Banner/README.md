# Banner

Banner states one condition that changes what the reader should do next, with an icon and a title.

**You provide:** `tone` (`neutral`, `positive`, `caution`, `offline`, `danger`), `title`, optionally `children` (one or two sentences), `icon`, and `aside` (a code, an amount or a button).

**Use**
- `offline` when the device has no connection: reassure and keep the flow going ("No signal? Keep going.").
- `neutral` with the SMS code in `aside` for the link check on the first screen a party sees.
- `caution` for a deadline or a recorded defect, `danger` for a breached SLA or a rejected upload.
- One banner per screen. Put it above the content it affects.

**Don't**
- Use a banner for marketing or tips, or stack several.
