# Seal

Seal shows the proof state of one captured photo or video: sealed, saved on the phone, uploading or rejected.

**You provide:** `state`, `hash` (the full sha256 hex), optionally `time` (already formatted) and `label` (a rejection reason).

**Use**
- Put a Seal under every piece of evidence, everywhere it appears: the host's recorder, the guest's claim screen, the mediator's stage.
- `queued` says "Saved on this phone": offline is a normal state, not an error.
- On rejection, the label says what to do: "Video is 74 s. The limit is 60 s." The hash is hidden because nothing was sealed.
- Inside `EvidenceCompare` the Seal switches to the stage colours on its own.

**Don't**
- Show a seal before the server has re-verified the hash. Until then the state is `uploading`.
