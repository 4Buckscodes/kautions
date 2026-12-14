-- Named operator accounts for the /ops console (replaces the single shared password).
-- Only users with an operator role may hold a password; the seeded demo mediators never get one.

ALTER TABLE users ADD COLUMN password_hash TEXT;          -- "scrypt$N$r$p$salt$hash"; NULL = cannot sign in
ALTER TABLE users ADD COLUMN password_set_at TIMESTAMPTZ;
ALTER TABLE users ADD COLUMN failed_logins INTEGER NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN locked_until TIMESTAMPTZ;
ALTER TABLE users ADD COLUMN last_login_at TIMESTAMPTZ;

ALTER TABLE users ADD CONSTRAINT users_password_operators_only
  CHECK (password_hash IS NULL OR role IN ('OPERATOR', 'SENIOR_OPERATOR', 'ADMIN'));

-- Fast "does any operator have a password yet?" (decides the legacy fallback).
CREATE INDEX idx_users_with_password ON users(id) WHERE password_hash IS NOT NULL;
