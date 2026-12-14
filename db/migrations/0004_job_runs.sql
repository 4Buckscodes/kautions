-- Scheduled-job run history. Platform logs are short-lived, so every cron run leaves a row here.
-- A row is inserted as RUNNING when a job starts and closed as SUCCESS or FAILED. A crashed or
-- timed-out run stays RUNNING; readers treat old RUNNING rows as unknown. Rows are pruned by the
-- retention job after 90 days.
CREATE TABLE job_runs (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  job_name      VARCHAR(64) NOT NULL,
  trigger       VARCHAR(16) NOT NULL DEFAULT 'cron' CHECK (trigger IN ('cron', 'manual')),
  started_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  finished_at   TIMESTAMPTZ,
  status        VARCHAR(16) NOT NULL DEFAULT 'RUNNING' CHECK (status IN ('RUNNING', 'SUCCESS', 'FAILED')),
  summary_json  JSONB NOT NULL DEFAULT '{}'::jsonb,
  error         TEXT
);

CREATE INDEX idx_job_runs_job_started ON job_runs(job_name, started_at DESC);
