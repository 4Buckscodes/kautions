# Select

A native single-choice `<select>` inside the same Field box as text inputs. Use it for a short or long list when the platform picker is preferable to custom keyboard and touch behaviour.

**You provide:** `label`, `options` (`{ value, label, disabled? }`), optionally `value` and `onChange(value)`, `defaultValue`, `hint`, `error`, `optional`, `required`, `disabled`, `name`, `id` and `className`.

**Use**
- Keep the visible label; never use a placeholder as the only label. An empty option can be used for an undecided value.
- Errors replace the hint, mark the control invalid and are linked through `aria-describedby`.
- Use the native menu: Tab to focus, arrows to choose, Enter to confirm; focus is the same 2px action outline as Field.
- Keep option labels from the profile lexicon where they are party-facing. Do not hard-code role names.

**Don't**
- Hide the native arrow or replace the platform picker with custom menu markup.
- Use a select for a two-choice, immediately visible action; use buttons or radios instead.
