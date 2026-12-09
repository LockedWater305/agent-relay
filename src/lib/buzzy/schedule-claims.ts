/**
 * Review-only scheduler API. Nothing invokes it from the existing runner yet.
 * Leases fence draft writes, not model calls. An expired computation can rerun.
 */
type Sql = (fragments: TemplateStringsArray, ...params: any[]) => Promise<unknown[]>;

export interface ScheduledClaim {
  schedule_id: string;
  scheduled_for: string;
  user_id: string;
  company_id: string | null;
  agent_id: string | null;
  name: string;
  prompt: string;
  cadence: string;
  lease_token: string;
  draft_id: string;
}

/** One statement: lock available schedules, then acquire or reclaim each occurrence. */
export async function claimScheduledDrafts(sql: Sql, limit = 6, leaseSeconds = 900): Promise<ScheduledClaim[]> {
  if (!Number.isInteger(limit) || limit < 1 || limit > 6) throw new RangeError("Limit must be 1 to 6");
  if (!Number.isInteger(leaseSeconds) || leaseSeconds < 1 || leaseSeconds > 3600) throw new RangeError("Lease must be 1 to 3600 seconds");
  return (await sql`
    WITH eligible AS (
      SELECT s.id, s.next_run_at, s.user_id, s.company_id, s.agent_id, s.name, s.prompt, s.cadence
      FROM buzzy_scheduled_jobs s
      LEFT JOIN buzzy_schedule_occurrences o
        ON o.schedule_id = s.id AND o.scheduled_for = s.next_run_at
      WHERE s.enabled AND s.next_run_at <= now()
        AND (o.schedule_id IS NULL OR (o.completed_at IS NULL AND o.lease_until <= now()))
      ORDER BY s.next_run_at, s.id
      LIMIT ${limit}
      FOR UPDATE OF s SKIP LOCKED
    )
    INSERT INTO buzzy_schedule_occurrences AS o (
      schedule_id, scheduled_for, user_id, company_id, agent_id, name, prompt, cadence,
      lease_token, lease_until, draft_id
    )
    SELECT id, next_run_at, user_id, company_id, agent_id, name, prompt, cadence,
      gen_random_uuid(), now() + make_interval(secs => ${leaseSeconds}::double precision),
      'sched_' || gen_random_uuid()::text
    FROM eligible
    ON CONFLICT (schedule_id, scheduled_for) DO UPDATE
      SET lease_token = EXCLUDED.lease_token, lease_until = EXCLUDED.lease_until
    WHERE o.completed_at IS NULL AND o.lease_until <= now()
    RETURNING schedule_id, scheduled_for::text, user_id, company_id, agent_id, name, prompt,
      cadence, lease_token::text, draft_id
  `) as ScheduledClaim[];
}

/** Atomically fence completion, advance due date and write exactly one approval-only draft. */
export async function finishScheduledDraft(sql: Sql, claim: ScheduledClaim, draftText: string): Promise<string | null> {
  const rows = (await sql`
    WITH locked_schedule AS (
      SELECT id, next_run_at
      FROM buzzy_scheduled_jobs
      WHERE id = ${claim.schedule_id} AND user_id = ${claim.user_id}
        AND enabled AND next_run_at = ${claim.scheduled_for}::timestamptz
      FOR UPDATE
    ), completed AS (
      UPDATE buzzy_schedule_occurrences o SET completed_at = now()
      FROM locked_schedule s
      WHERE o.schedule_id = s.id AND o.scheduled_for = s.next_run_at
        AND o.lease_token = ${claim.lease_token}::uuid
        AND o.completed_at IS NULL AND o.lease_until > now()
      RETURNING o.*
    ), advanced AS (
      UPDATE buzzy_scheduled_jobs s
      SET next_run_at = now() + CASE s.cadence WHEN 'daily' THEN interval '1 day'
        WHEN 'monthly' THEN interval '30 days' ELSE interval '7 days' END,
        last_result = 'draft created: ' || o.draft_id, updated_at = now()
      FROM completed o WHERE s.id = o.schedule_id
      RETURNING s.id
    )
    INSERT INTO buzzy_jobs (id, user_id, template, title, status, company_id, data, updated_at)
    SELECT o.draft_id, o.user_id, NULL, left('Scheduled: ' || o.name, 80), 'Draft ready',
      o.company_id, jsonb_build_object('draft', ${draftText}::text, 'slots', '{}'::jsonb,
        'approved', false, 'scheduled', true, 'source_schedule', o.schedule_id,
        'scheduled_for', o.scheduled_for, 'agent_id', o.agent_id), now()
    FROM completed o INNER JOIN advanced a ON a.id = o.schedule_id
    RETURNING id
  `) as Array<{ id: string }>;
  return rows[0]?.id ?? null;
}
