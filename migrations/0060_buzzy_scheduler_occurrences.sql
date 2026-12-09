-- Durable occurrence identity and a fenced lease for scheduled draft jobs.
-- Existing jobs remain unassigned until a scoped agent-aware entry point is wired.
ALTER TABLE buzzy_scheduled_jobs ADD COLUMN IF NOT EXISTS agent_id TEXT;

CREATE TABLE IF NOT EXISTS buzzy_schedule_occurrences (
  schedule_id  TEXT NOT NULL REFERENCES buzzy_scheduled_jobs(id) ON DELETE CASCADE,
  scheduled_for TIMESTAMPTZ NOT NULL,
  user_id      TEXT NOT NULL,
  company_id   TEXT,
  agent_id     TEXT,
  name         TEXT NOT NULL,
  prompt       TEXT NOT NULL,
  cadence      TEXT NOT NULL,
  lease_token  UUID NOT NULL,
  lease_until  TIMESTAMPTZ NOT NULL,
  draft_id     TEXT NOT NULL UNIQUE,
  completed_at TIMESTAMPTZ,
  PRIMARY KEY (schedule_id, scheduled_for)
);

-- No existing or shared board agents are implicitly granted scheduler access.
-- Provision only after the trusted dispatcher verifies real agent ownership.
-- A NULL company_id is explicit personal scope, never a tenant wildcard.
CREATE TABLE IF NOT EXISTS buzzy_scheduler_agent_grants (
  agent_id   TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL,
  company_id TEXT REFERENCES buzzy_companies(id) ON DELETE CASCADE,
  enabled    BOOLEAN NOT NULL DEFAULT false,
  CHECK (btrim(agent_id) <> '' AND btrim(user_id) <> '')
);
