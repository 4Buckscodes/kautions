# EvidenceCompare

EvidenceCompare places a check-in capture beside its check-out capture for one area, on a dark stage, with each Seal and any defect noted at check-in.

**You provide:** `before` and `after` (`src`, `time`, `hash`, `state`), optionally `area`, `beforeLabel` and `afterLabel` from the profile's lexicon, `note` (a pre-existing defect that bears on this area), and `single` to show only the opening record.

**Use**
- The stage is dark in every theme so photos are judged on a neutral surround.
- Pass the profile's lexicon for the labels: a car rental says "Pick-up" and "Return", not "Check-in" and "Check-out".
- Show the defect note whenever the check-in record mentions something in this area. It protects the payer from being charged for damage that was already there.
- One area at a time, with area tabs above it, rather than a long page of pairs. Set `single` for a payer’s read-only check-in copy before a claim exists.

**Don't**
- Crop, filter or compress the images differently on the two sides.
- Show a comparison without both Seals; a single opening record only needs its own Seal.
