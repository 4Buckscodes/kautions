-- Claim SMS capabilities are random bearer tokens. Only their SHA-256 digest is stored;
-- expiry follows the payer response deadline and revocation is effective immediately.
CREATE TABLE sms_claim_tokens (
  claim_id UUID PRIMARY KEY REFERENCES claims(id) ON DELETE CASCADE,
  token_hash VARCHAR(64) NOT NULL CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  revoked_at TIMESTAMPTZ
);
CREATE INDEX idx_sms_claim_tokens_expiry ON sms_claim_tokens(expires_at);
