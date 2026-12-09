-- DESIGN DRAFT ONLY. Do not copy under migrations or connect to an app route.
-- Only an authenticated server principal may select an owner, verified scope,
-- active account, exact credential identity/version, and approval event.
-- Database identifiers are bindings, NOT proof of those external authorities.
-- No prompts, reference files, receipts with provider payloads, or secrets.
CREATE SCHEMA beezilla_reference_approval_draft;
REVOKE ALL ON SCHEMA beezilla_reference_approval_draft FROM PUBLIC;
CREATE TABLE beezilla_reference_approval_draft.attempt (
  owner_id text NOT NULL CHECK (length(owner_id) BETWEEN 1 AND 256),
  attempt_id text NOT NULL CHECK (length(attempt_id) BETWEEN 1 AND 256),
  job_id text,
  session_id text,
  stance text NOT NULL CHECK (stance IN ('personal','company')),
  company_id text,
  fingerprint text NOT NULL CHECK (fingerprint ~ '^[a-f0-9]{64}$'),
  prepared_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  expires_at timestamptz NOT NULL,
  state text NOT NULL DEFAULT 'prepared' CHECK (state IN ('prepared','approved','revoked','claimed')),
  approval_event_id text,
  approved_at timestamptz,
  terminal_at timestamptz,
  PRIMARY KEY (owner_id, attempt_id),
  UNIQUE (owner_id, approval_event_id),
  CHECK (job_id IS NOT NULL OR session_id IS NOT NULL),
  CHECK ((stance = 'company') = (company_id IS NOT NULL)),
  -- Bounded by the original DB-clock preparation time, never refreshed at approval.
  CHECK (expires_at > prepared_at AND expires_at <= prepared_at + interval '15 minutes'),
  CHECK ((approval_event_id IS NULL) = (approved_at IS NULL)),
  CHECK (approval_event_id IS NULL OR length(approval_event_id) BETWEEN 1 AND 256),
  CHECK (approved_at IS NULL OR approved_at >= prepared_at AND approved_at < expires_at),
  CHECK (
    (state = 'prepared' AND approved_at IS NULL AND terminal_at IS NULL)
    OR (state = 'approved' AND approved_at IS NOT NULL AND terminal_at IS NULL)
    OR (state = 'revoked' AND terminal_at IS NOT NULL)
    OR (state = 'claimed' AND approved_at IS NOT NULL AND terminal_at >= approved_at AND terminal_at < expires_at)
  ),
  CHECK (terminal_at IS NULL OR terminal_at >= prepared_at)
);
REVOKE ALL ON beezilla_reference_approval_draft.attempt FROM PUBLIC;

-- Guard immutable binding and monotonic state even for a miswired trusted writer.
-- This owner-role draft is NOT a replacement for application owner authentication.
CREATE FUNCTION beezilla_reference_approval_draft.guard_attempt() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE instant timestamptz := clock_timestamp();
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'attempt ledger cannot be deleted by its writer';
  ELSIF TG_OP = 'INSERT' THEN
    IF NEW.state <> 'prepared' THEN RAISE EXCEPTION 'must start prepared'; END IF;
    NEW.prepared_at := instant;
    RETURN NEW;
  END IF;
  IF ROW(OLD.owner_id,OLD.attempt_id,OLD.job_id,OLD.session_id,OLD.stance,OLD.company_id,
         OLD.fingerprint,OLD.prepared_at,OLD.expires_at)
    IS DISTINCT FROM
     ROW(NEW.owner_id,NEW.attempt_id,NEW.job_id,NEW.session_id,NEW.stance,NEW.company_id,
         NEW.fingerprint,NEW.prepared_at,NEW.expires_at) THEN
    RAISE EXCEPTION 'immutable reference approval binding';
  END IF;
  IF (OLD.state = 'prepared' AND NEW.state = 'approved' AND instant < OLD.expires_at) THEN
    NEW.approved_at := instant;
  ELSIF (OLD.state IN ('prepared','approved') AND NEW.state = 'revoked') THEN
    NEW.terminal_at := instant;
  ELSIF (OLD.state = 'approved' AND NEW.state = 'claimed' AND instant < OLD.expires_at) THEN
    NEW.terminal_at := instant;
  ELSE
    RAISE EXCEPTION 'invalid reference approval transition';
  END IF;
  IF OLD.state <> 'prepared' OR NEW.state <> 'approved' THEN
    IF ROW(OLD.approval_event_id,OLD.approved_at)
       IS DISTINCT FROM ROW(NEW.approval_event_id,NEW.approved_at) THEN
      RAISE EXCEPTION 'immutable owner approval event';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER guard_attempt BEFORE INSERT OR UPDATE OR DELETE
ON beezilla_reference_approval_draft.attempt
FOR EACH ROW EXECUTE FUNCTION beezilla_reference_approval_draft.guard_attempt();

-- Planned claim, NOT a production function:
-- In one transaction, reverify the actual prepared bytes and authoritative scope
-- (using isolation/locking suitable for live PostgreSQL), rebuild the exact v3
-- fingerprint, and use a conditional UPDATE: state='approved' AND clock_timestamp()
-- < expires_at, exact owner+attempt+fingerprint+job/session+stance/company.
-- Nullable scope fields require IS NOT DISTINCT FROM. Only a committed transition
-- returns permission to send. A lost acknowledgement or a prior claimed row
-- means reconcile-only. No provider send inside a transaction, no lease reset,
-- and no retrying sends from a claimed state. A durable audited reconciliation
-- result would be kept separately, not used to unclaim or overwrite this record.
-- Do not grant a production role table-owner/DDL rights or direct table access.

-- Optional outcome ledger, inert with the rest of this draft. Only a trusted
-- reconciler may decide "accepted" after validating the actual provider outcome
-- against this attempt. Digest is SHA-256 of its canonical minimal evidence,
-- not a prompt, asset, credential, receipt body, or guessed provider receipt.
-- No production grants. The shape check is not authority or provider proof.
CREATE TABLE beezilla_reference_approval_draft.outcome (
  owner_id text NOT NULL,
  attempt_id text NOT NULL,
  fingerprint text NOT NULL CHECK (fingerprint ~ '^[a-f0-9]{64}$'),
  outcome text NOT NULL CHECK (outcome IN ('unknown','accepted')),
  evidence_digest text CHECK (evidence_digest ~ '^[a-f0-9]{64}$'),
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (owner_id, attempt_id, outcome),
  FOREIGN KEY (owner_id, attempt_id)
    REFERENCES beezilla_reference_approval_draft.attempt(owner_id, attempt_id),
  CHECK ((outcome = 'accepted') = (evidence_digest IS NOT NULL))
);
REVOKE ALL ON beezilla_reference_approval_draft.outcome FROM PUBLIC;

CREATE FUNCTION beezilla_reference_approval_draft.guard_outcome() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN RAISE EXCEPTION 'outcome ledger is append-only'; END IF;
  -- Serialize competing outcome inserts for the same attempt; never change it.
  PERFORM 1 FROM beezilla_reference_approval_draft.attempt AS a
    WHERE a.owner_id = NEW.owner_id AND a.attempt_id = NEW.attempt_id
      AND a.fingerprint = NEW.fingerprint AND a.state = 'claimed'
    FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'outcome requires exact claimed attempt'; END IF;
  IF NEW.outcome = 'unknown' AND EXISTS (
    SELECT 1 FROM beezilla_reference_approval_draft.outcome AS o
      WHERE o.owner_id = NEW.owner_id AND o.attempt_id = NEW.attempt_id
        AND o.outcome = 'accepted'
  ) THEN RAISE EXCEPTION 'accepted outcome cannot become unknown'; END IF;
  NEW.recorded_at := clock_timestamp();
  RETURN NEW;
END;
$$;
CREATE TRIGGER guard_outcome BEFORE INSERT OR UPDATE OR DELETE
ON beezilla_reference_approval_draft.outcome
FOR EACH ROW EXECUTE FUNCTION beezilla_reference_approval_draft.guard_outcome();
