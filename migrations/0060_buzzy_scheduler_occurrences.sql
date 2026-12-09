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
  grant_generation UUID NOT NULL,
  lease_token  UUID NOT NULL,
  lease_until  TIMESTAMPTZ NOT NULL,
  draft_id     TEXT NOT NULL UNIQUE,
  completed_at TIMESTAMPTZ,
  cancelled_at TIMESTAMPTZ,
  CHECK (completed_at IS NULL OR cancelled_at IS NULL),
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
  auth_generation UUID NOT NULL DEFAULT gen_random_uuid(),
  CHECK (btrim(agent_id) <> '' AND btrim(user_id) <> '')
);

-- Toggling enabled or changing the authorized identity is a hard revocation.
-- A restoration or delete/reinsert can never revive the old lease generation.
CREATE OR REPLACE FUNCTION buzzy_rotate_scheduler_auth_generation()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.auth_generation := gen_random_uuid();
  ELSIF ROW(NEW.agent_id, NEW.user_id, NEW.company_id, NEW.enabled)
      IS DISTINCT FROM ROW(OLD.agent_id, OLD.user_id, OLD.company_id, OLD.enabled) THEN
    NEW.auth_generation := gen_random_uuid();
  ELSE
    NEW.auth_generation := OLD.auth_generation;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS buzzy_scheduler_auth_generation ON buzzy_scheduler_agent_grants;
CREATE TRIGGER buzzy_scheduler_auth_generation
BEFORE INSERT OR UPDATE ON buzzy_scheduler_agent_grants
FOR EACH ROW EXECUTE FUNCTION buzzy_rotate_scheduler_auth_generation();
