-- Kautions Layer A core schema (MVP-1).
-- Sections 1-12 reproduce the build spec DDL. Everything marked "ADDITION" is beyond the spec and
-- exists to enforce the spec's own invariants at the database level (idempotency, immutable
-- double-entry ledger, tamper-evident audit chain, transactional outbox).

CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- 1. Vertical Profiles (Layer B definitions registry)
CREATE TABLE vertical_profiles (
  profile_id VARCHAR(64) NOT NULL,
  version VARCHAR(32) NOT NULL,
  config_json JSONB NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (profile_id, version)
);

-- 2. Tenants (API Integrators, B2B Platforms)
CREATE TABLE tenants (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  name VARCHAR(255) NOT NULL,
  api_key_hash VARCHAR(64) NOT NULL,
  webhook_url TEXT,
  webhook_secret VARCHAR(128),
  default_profile_id VARCHAR(64) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX uq_tenants_api_key_hash ON tenants(api_key_hash); -- ADDITION: key lookup

-- 3. Users (Holders, Payers, Mediators)
CREATE TABLE users (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  phone VARCHAR(32) NOT NULL UNIQUE,
  email VARCHAR(255) NOT NULL UNIQUE,
  full_name VARCHAR(255) NOT NULL,
  kyc_tier SMALLINT NOT NULL DEFAULT 1,
  bvn_nin_hash VARCHAR(64),
  bank_code VARCHAR(16),
  account_number VARCHAR(32),
  role VARCHAR(32) NOT NULL CHECK (role IN ('USER', 'OPERATOR', 'SENIOR_OPERATOR', 'ADMIN')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 4. Subjects of Deposit (Generic asset/contract target)
CREATE TABLE subjects_of_deposit (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  tenant_id UUID NOT NULL REFERENCES tenants(id),
  holder_id UUID NOT NULL REFERENCES users(id),
  profile_id VARCHAR(64) NOT NULL,
  external_ref VARCHAR(128) NOT NULL,
  title VARCHAR(255) NOT NULL,
  city VARCHAR(128) NOT NULL,
  attributes_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 5. Escrows
CREATE TABLE escrows (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  tenant_id UUID NOT NULL REFERENCES tenants(id),
  subject_id UUID NOT NULL REFERENCES subjects_of_deposit(id),
  payer_id UUID NOT NULL REFERENCES users(id),
  holder_id UUID NOT NULL REFERENCES users(id),
  profile_id VARCHAR(64) NOT NULL,
  profile_version VARCHAR(32) NOT NULL,
  amount_kobo BIGINT NOT NULL CHECK (amount_kobo > 0),
  fee_kobo BIGINT NOT NULL CHECK (fee_kobo >= 0),
  held_balance_kobo BIGINT NOT NULL CHECK (held_balance_kobo >= 0),
  currency VARCHAR(8) NOT NULL DEFAULT 'NGN',
  state VARCHAR(48) NOT NULL CHECK (state IN (
    'CREATED',
    'FUNDED',
    'ACTIVE_ENGAGEMENT',
    'CLAIM_WINDOW_OPEN',
    'CLAIM_PENDING_RESPONSE',
    'IN_MEDIATION',
    'ADJUDICATED_AND_SETTLED',
    'REFUNDED_FULL',
    'CANCELLED'
  )),
  pssp_ref VARCHAR(128),
  claim_deadline_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  FOREIGN KEY (profile_id, profile_version) REFERENCES vertical_profiles(profile_id, version),
  -- ADDITIONS
  CHECK (held_balance_kobo <= amount_kobo),
  CHECK (payer_id <> holder_id)
);

-- 6. Inspection Records
CREATE TABLE inspection_records (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  escrow_id UUID NOT NULL REFERENCES escrows(id),
  record_type VARCHAR(32) NOT NULL CHECK (record_type IN ('CHECK_IN', 'CHECK_OUT')),
  recorded_by UUID NOT NULL REFERENCES users(id),
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  client_ts TIMESTAMPTZ NOT NULL,
  server_ts TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (escrow_id, record_type) -- ADDITION: one opening + one closing inspection per escrow
);

-- 7. Evidence Items
CREATE TABLE evidence_items (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  escrow_id UUID NOT NULL REFERENCES escrows(id),
  inspection_id UUID REFERENCES inspection_records(id),
  uploader_id UUID NOT NULL REFERENCES users(id),
  slot_key VARCHAR(64) NOT NULL,
  media_url TEXT NOT NULL,
  sha256_hash VARCHAR(64) NOT NULL,
  captured_at TIMESTAMPTZ NOT NULL,
  uploaded_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  -- ADDITIONS: claim/counter-evidence linkage and media metadata
  claim_id UUID,
  content_type VARCHAR(128) NOT NULL DEFAULT 'application/octet-stream',
  byte_size BIGINT NOT NULL DEFAULT 0 CHECK (byte_size >= 0),
  CHECK (sha256_hash ~ '^[0-9a-f]{64}$')
);

-- 8. Claims
CREATE TABLE claims (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  escrow_id UUID NOT NULL REFERENCES escrows(id),
  filer_id UUID NOT NULL REFERENCES users(id),
  reason_code VARCHAR(64) NOT NULL,
  claimed_amount_kobo BIGINT NOT NULL CHECK (claimed_amount_kobo > 0),
  description TEXT NOT NULL,
  state VARCHAR(32) NOT NULL CHECK (state IN (
    'FILED',
    'ACCEPTED_BY_PAYER',
    'CONTESTED_BY_PAYER',
    'ESCALATED_SILENCE',
    'RESOLVED'
  )),
  response_deadline_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  -- ADDITIONS: payer response capture
  payer_response_text TEXT,
  responded_at TIMESTAMPTZ
);
ALTER TABLE evidence_items ADD CONSTRAINT fk_evidence_claim FOREIGN KEY (claim_id) REFERENCES claims(id);

-- 9. Disputes
CREATE TABLE disputes (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  claim_id UUID NOT NULL UNIQUE REFERENCES claims(id),
  mediator_id UUID REFERENCES users(id),
  decision VARCHAR(32) CHECK (decision IN (
    'SPLIT_CUSTOM',
    'UPHELD_CLAIMANT',
    'DISMISSED_CLAIMANT'
  )),
  awarded_holder_kobo BIGINT CHECK (awarded_holder_kobo >= 0),
  refunded_payer_kobo BIGINT CHECK (refunded_payer_kobo >= 0),
  rationale TEXT,
  resolved_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  -- ADDITIONS
  opened_reason VARCHAR(32) NOT NULL DEFAULT 'CONTESTED' CHECK (opened_reason IN ('CONTESTED', 'PAYER_SILENCE')),
  requires_senior BOOLEAN NOT NULL DEFAULT false
);

-- 10. Transactions (PSSP operations & movements)
CREATE TABLE transactions (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  escrow_id UUID NOT NULL REFERENCES escrows(id),
  tx_type VARCHAR(32) NOT NULL CHECK (tx_type IN (
    'COLLECTION',
    'FEE_DEDUCTION',
    'PARTIAL_RELEASE',
    'FULL_REFUND',
    'PAYOUT_HOLDER',
    'PAYOUT_PAYER'
  )),
  amount_kobo BIGINT NOT NULL CHECK (amount_kobo > 0),
  recipient_id UUID REFERENCES users(id),
  pssp_tx_ref VARCHAR(128),
  idempotency_key VARCHAR(128) NOT NULL UNIQUE,
  status VARCHAR(32) NOT NULL CHECK (status IN ('PENDING', 'SUCCESS', 'FAILED')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  -- ADDITIONS
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  failure_reason TEXT
);

-- 11. Ledger Entries (Immutable double-entry book)
CREATE TABLE ledger_entries (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  transaction_id UUID NOT NULL REFERENCES transactions(id),
  account_code VARCHAR(64) NOT NULL CHECK (account_code IN (
    'CASH_PSSP_CLEARING',
    'ESCROW_LIABILITY_DEPOSITS',
    'ESCROW_LIABILITY_CONTESTED',
    'REVENUE_CUSTODY_FEES',
    'SETTLEMENT_CLEARING_PAYER',
    'SETTLEMENT_CLEARING_HOLDER'
  )),
  direction VARCHAR(8) NOT NULL CHECK (direction IN ('DEBIT', 'CREDIT')),
  amount_kobo BIGINT NOT NULL CHECK (amount_kobo > 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 12. Audit Logs (Tamper-evident system log)
CREATE TABLE audit_logs (
  id BIGSERIAL PRIMARY KEY,
  escrow_id UUID NOT NULL REFERENCES escrows(id),
  actor_id UUID,
  action VARCHAR(64) NOT NULL,
  prev_state VARCHAR(64),
  new_state VARCHAR(64),
  payload_hash VARCHAR(64) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  -- ADDITIONS: hash chain (payload_hash = sha256(prev_hash || canonical entry))
  prev_hash VARCHAR(64),
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb
);

-- Performance & Integrity Indices (spec)
CREATE INDEX idx_escrows_lookup ON escrows(tenant_id, state);
CREATE INDEX idx_escrows_deadlines ON escrows(claim_deadline_at) WHERE state = 'CLAIM_WINDOW_OPEN';
CREATE INDEX idx_claims_deadlines ON claims(response_deadline_at) WHERE state = 'FILED';
CREATE INDEX idx_ledger_transaction ON ledger_entries(transaction_id);
CREATE INDEX idx_evidence_escrow ON evidence_items(escrow_id, slot_key);
-- ADDITIONS
CREATE INDEX idx_transactions_escrow ON transactions(escrow_id, tx_type);
CREATE INDEX idx_audit_escrow ON audit_logs(escrow_id, id);
CREATE INDEX idx_claims_escrow ON claims(escrow_id);

-- ============================================================================================
-- ADDITION: Idempotency-Key storage (spec section 7: "All mutating requests must accept and
-- enforce an Idempotency-Key HTTP header").
CREATE TABLE idempotency_keys (
  scope VARCHAR(64) NOT NULL,             -- tenant id, or 'ops' for the operator surface
  key VARCHAR(128) NOT NULL,
  method VARCHAR(8) NOT NULL,
  path TEXT NOT NULL,
  request_hash VARCHAR(64) NOT NULL,
  status VARCHAR(16) NOT NULL CHECK (status IN ('IN_PROGRESS', 'COMPLETED')),
  response_status INTEGER,
  response_body JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (scope, key)
);

-- ADDITION: Transactional outbox for webhooks, notifications and payout dispatch. Rows are written
-- in the same DB transaction as the state change; a worker delivers them. No external call ever
-- happens inside a database transaction.
CREATE TABLE outbox_events (
  id BIGSERIAL PRIMARY KEY,
  kind VARCHAR(16) NOT NULL CHECK (kind IN ('WEBHOOK', 'NOTIFICATION', 'PAYOUT')),
  tenant_id UUID REFERENCES tenants(id),
  escrow_id UUID REFERENCES escrows(id),
  event_type VARCHAR(64) NOT NULL,
  payload_json JSONB NOT NULL,
  status VARCHAR(16) NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'DONE', 'FAILED')),
  attempts INTEGER NOT NULL DEFAULT 0,
  next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  processed_at TIMESTAMPTZ
);
CREATE INDEX idx_outbox_pending ON outbox_events(next_attempt_at) WHERE status = 'PENDING';

-- ADDITION: the ledger and audit log are append-only.
CREATE FUNCTION kautions_forbid_mutation() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION '% is append-only (% rejected)', TG_TABLE_NAME, TG_OP USING ERRCODE = 'integrity_constraint_violation';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_ledger_append_only BEFORE UPDATE OR DELETE ON ledger_entries
  FOR EACH ROW EXECUTE FUNCTION kautions_forbid_mutation();
CREATE TRIGGER trg_audit_append_only BEFORE UPDATE OR DELETE ON audit_logs
  FOR EACH ROW EXECUTE FUNCTION kautions_forbid_mutation();

-- ADDITION: every transaction's ledger postings must balance (SUM(debit) == SUM(credit)).
-- Deferred to COMMIT so multi-row postings can be inserted in any order.
CREATE FUNCTION kautions_check_ledger_balance() RETURNS trigger AS $$
DECLARE
  d BIGINT;
  c BIGINT;
BEGIN
  SELECT COALESCE(SUM(amount_kobo) FILTER (WHERE direction = 'DEBIT'), 0),
         COALESCE(SUM(amount_kobo) FILTER (WHERE direction = 'CREDIT'), 0)
    INTO d, c
    FROM ledger_entries WHERE transaction_id = NEW.transaction_id;
  IF d <> c THEN
    RAISE EXCEPTION 'Unbalanced ledger postings for transaction %: debit % <> credit %', NEW.transaction_id, d, c
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

CREATE CONSTRAINT TRIGGER trg_ledger_balanced AFTER INSERT ON ledger_entries
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION kautions_check_ledger_balance();
