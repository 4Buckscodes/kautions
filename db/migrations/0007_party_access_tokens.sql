-- Random, revocable payer/holder capabilities. Legacy deterministic links are not migrated.
CREATE TABLE party_access_tokens (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  escrow_id UUID NOT NULL REFERENCES escrows(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id),
  token_hash VARCHAR(64) NOT NULL UNIQUE CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  purpose VARCHAR(32) NOT NULL DEFAULT 'party' CHECK (purpose = 'party'),
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  revoked_at TIMESTAMPTZ
);
CREATE INDEX idx_party_access_tokens_scope ON party_access_tokens(escrow_id, user_id, purpose);
CREATE INDEX idx_party_access_tokens_expiry ON party_access_tokens(expires_at);
