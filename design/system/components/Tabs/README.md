# Tabs

Tabs switch between views of the same thing, such as the evidence areas of one case.

**You provide:** `items` (`value`, `label`, optional `marker` and `markerLabel`), optionally `value`, `onChange(value)` and `label` (the accessible name of the group).

**Use**
- Area tabs above `EvidenceCompare`. Mark the area a claim is about with `marker` and say why in `markerLabel` ("claimed area").
- Tabs scroll sideways on narrow screens; keep labels short and as the profile names them.
- Left and right arrow keys move between tabs, mirrored in right-to-left layouts.

**Don't**
- Use tabs for steps in a sequence (use `Timeline`) or for navigation between pages.
