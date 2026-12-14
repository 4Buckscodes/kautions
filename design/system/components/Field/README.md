# Field

Field is a labelled text input or text area, with a hint or an error beneath it.

**You provide:** `label`, optionally `value` and `onChange(value)`, `defaultValue`, `placeholder`, `hint`, `error`, `optional`, `multiline` with `rows`, `prefix` or `suffix` (a currency sign, a unit), `inputMode`, `type`.

**Use**
- The label is a question or a noun, never placeholder-only. Mark optional fields with `optional`; everything else is assumed required.
- Errors say what to do: "Write at least 10 characters. Both parties will read this."
- Amount fields use `prefix` with the currency sign and `inputMode="numeric"`, and show the limit in `hint`.

**Don't**
- Put instructions in the placeholder; they vanish as the reader types.
