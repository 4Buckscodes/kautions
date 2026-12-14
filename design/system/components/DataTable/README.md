# DataTable

DataTable lists records in columns: queues, ledger postings, audit trails.

**You provide:** `columns` (`key`, `label`, optional `align`, `width`, `mono`, `type` of `money` or `badge`, or a `render(row)` function) and `rows`; optionally `caption` (read by screen readers), `selected` (a row id or index) and `dense`.

**Use**
- Money columns use `type: "money"` with amounts in minor units; they align to the end and use tabular figures.
- Machine values (transaction types, account codes, hashes) use `mono`.
- Status columns use `type: "badge"` with `{ tone, label }`.
- The table scrolls sideways inside its frame on narrow screens; never shrink the text to fit.

**Don't**
- Put actions in every row; open the record instead.
