# Timeline

Timeline shows where an escrow is in its life: what has happened, where it is now and what comes next.

**You provide:** `steps` (each with `label`, optional `detail`, and `state`: `done`, `current`, `upcoming` or `blocked`), optionally `orientation`.

**Use**
- `horizontal` across a case header on desktop; `vertical` on phones, where each step can carry a sentence.
- Give upcoming steps a date or a condition ("No claim? It returns automatically.") so the reader knows what happens if nobody acts.
- Exactly one `current` step. Its detail reads in the caution tone ("You are here", "Due in 9h").
- Each step announces its state to screen readers.

**Don't**
- List internal states (`CLAIM_WINDOW_OPEN`). Name steps as people would.
