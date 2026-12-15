-- Original payer/holder links were deterministic and permanent. Give every existing escrow a
-- random invitation generation and a finite, revocable grace period for already-delivered links.
-- New escrows are provisioned in the same transaction as creation; they never accept the old format.
CREATE TABLE party_invitations (
  escrow_id UUID NOT NULL REFERENCES escrows(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id),
  nonce VARCHAR(22) NOT NULL CHECK (nonce ~ '^[A-Za-z0-9_-]{22}$'),
  token_hash VARCHAR(64) CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  expires_at TIMESTAMPTZ NOT NULL,
  legacy_expires_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  revoked_at TIMESTAMPTZ,
  PRIMARY KEY (escrow_id, user_id)
);
CREATE INDEX idx_party_invitations_expiry ON party_invitations(expires_at);

-- The nonce is a random public generation identifier, not a bearer token. The signed bearer is
-- reconstructed from it and APP_SECRET; no raw token is stored. Migration cannot know APP_SECRET,
-- so token_hash is populated for new/rotated invitations by the app (and optional for backfilled rows).
INSERT INTO party_invitations (escrow_id, user_id, nonce, expires_at, legacy_expires_at)
SELECT e.id, p.user_id,
       rtrim(translate(encode(decode(replace(uuid_generate_v4()::text, '-', ''), 'hex'), 'base64'), '+/', '-_'), '='),
       date_trunc('second', now() + interval '30 days'),
       date_trunc('second', now() + interval '30 days')
FROM escrows e CROSS JOIN LATERAL (VALUES (e.payer_id), (e.holder_id)) AS p(user_id);
