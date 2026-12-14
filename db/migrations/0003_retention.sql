-- Data retention: when an escrow closed, what has been removed, and legal holds.

-- closed_at starts the retention clock. Set when an escrow reaches a terminal state.
ALTER TABLE escrows ADD COLUMN closed_at TIMESTAMPTZ;
UPDATE escrows SET closed_at = updated_at WHERE state IN ('ADJUDICATED_AND_SETTLED', 'REFUNDED_FULL', 'CANCELLED');

ALTER TABLE escrows ADD COLUMN evidence_purged_at TIMESTAMPTZ;
ALTER TABLE escrows ADD COLUMN pii_purged_at TIMESTAMPTZ;
-- A legal hold stops all retention removal for the escrow until released.
ALTER TABLE escrows ADD COLUMN retention_hold BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE escrows ADD COLUMN retention_hold_reason TEXT;
ALTER TABLE escrows ADD COLUMN retention_hold_at TIMESTAMPTZ;

-- A purged evidence file keeps its row (slot, size, SHA-256 fingerprint, capture time) as proof.
ALTER TABLE evidence_items ADD COLUMN purged_at TIMESTAMPTZ;

ALTER TABLE users ADD COLUMN anonymized_at TIMESTAMPTZ;

CREATE INDEX idx_escrows_retention ON escrows(closed_at)
  WHERE closed_at IS NOT NULL AND (evidence_purged_at IS NULL OR pii_purged_at IS NULL);
CREATE INDEX idx_outbox_done ON outbox_events(processed_at) WHERE status <> 'PENDING';
CREATE INDEX idx_idempotency_created ON idempotency_keys(created_at);
