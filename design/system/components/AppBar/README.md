# AppBar

AppBar is the top of every Kautions screen: the mark, the wordmark and an optional slot on the end side.

**You provide:** `variant` (`phone`, `overlay` or `console`), optionally `product` (console only, e.g. "Resolution") and `children` for the slot (a Badge, a search field, the signed-in person).

**Use**
- `phone` at the top of party screens. `overlay` when the bar sits on a property photo: brand and slot get solid pills so they read on any picture.
- `console` across the top of operator surfaces, on the dark stage colour in every theme.
- Put "Verified link" in the slot on any screen a party reached from an SMS.

**Don't**
- Draw the mark yourself or swap it for an icon. AppBar carries the exact mark.
