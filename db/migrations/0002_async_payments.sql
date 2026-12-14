-- Asynchronous payment providers (charges and transfers that settle later via webhook).

-- The MVP-1 mock adapter truncated references, so both legs of a split payout could share one.
-- Make those legacy mock references unique; any duplicate real provider reference still fails here.
UPDATE transactions t SET pssp_tx_ref = t.pssp_tx_ref || ':' || t.id
 WHERE t.pssp_tx_ref LIKE 'mock%'
   AND (SELECT count(*) FROM transactions o WHERE o.pssp_tx_ref = t.pssp_tx_ref) > 1;

-- One provider reference can settle at most one transaction: a single card payment can never fund
-- two escrows, and a webhook always resolves to exactly one row.
CREATE UNIQUE INDEX uq_transactions_pssp_tx_ref ON transactions(pssp_tx_ref) WHERE pssp_tx_ref IS NOT NULL;

-- Payout re-dispatch after a provider-side failure uses a fresh provider reference per attempt.
ALTER TABLE transactions ADD COLUMN payout_attempt INTEGER NOT NULL DEFAULT 0 CHECK (payout_attempt >= 0);

CREATE INDEX idx_transactions_pending ON transactions(updated_at) WHERE status = 'PENDING';
