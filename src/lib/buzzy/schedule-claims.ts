/**
 * Review-only scheduler API. Nothing invokes it from the existing runner yet.
 * Leases fence draft writes, not model calls. An expired computation can rerun.
 * Disabling a schedule is a soft pause: it suspends both operations; resuming it
 * can reuse an unexpired lease only if the grant generation is still current.
 * Disabling or replacing a grant is a hard revoke. Restoring the exact scope
 * permits a fresh claim and computation, never completion by the old worker.
 * Permanent reassignment needs a trusted owner action. In one transaction,
 * lock the schedule, validate the new agent's exact active owner/tenant grant,
 * mark the old open occurrence cancelled_at (retain its audit record), and
 * set the new agent and a distinct future due instant. No transition is exposed
 * here; retargeting alone cannot take over the old occurrence.
 */
type Sql = (fragments: TemplateStringsArray, ...params: any[]) => Promise<unknown[]>;

/**
 * Construct exclusively inside a trusted dispatcher from verified session/service
 * identity plus explicit agent authorization; never hydrate from request/model
 * fields or the returned claim. The helper also checks the persisted exact grant
 * on every operation; this structural type does not itself authenticate callers.
 */
export interface SchedulerDispatchScope {
  userId: string;
  agentId: string;
  companyId: string | null;
}

function requireScope(scope: SchedulerDispatchScope): void {
  const id = (value: unknown) => typeof value === "string" && value.trim().length > 0;
  if (!scope || !id(scope.userId) || !id(scope.agentId) ||
      !(scope.companyId === null || id(scope.companyId))) {
    throw new TypeError("An authenticated owner, explicit tenant scope and exact agent are required");
  }
}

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
export async function claimScheduledDrafts(sql: Sql, scope: SchedulerDispatchScope, limit = 6, leaseSeconds = 900): Promise<ScheduledClaim[]> {
  requireScope(scope);
  if (!Number.isInteger(limit) || limit < 1 || limit > 6) throw new RangeError("Limit must be 1 to 6");
  if (!Number.isInteger(leaseSeconds) || leaseSeconds < 1 || leaseSeconds > 3600) throw new RangeError("Lease must be 1 to 3600 seconds");
  return (await sql`
    WITH eligible AS (
      SELECT s.id, s.next_run_at, s.user_id, s.company_id, s.agent_id, s.name, s.prompt, s.cadence,
        g.auth_generation
      FROM buzzy_scheduled_jobs s
      JOIN buzzy_scheduler_agent_grants g
        ON g.agent_id = s.agent_id AND g.user_id = s.user_id
        AND g.company_id IS NOT DISTINCT FROM s.company_id AND g.enabled
      LEFT JOIN buzzy_schedule_occurrences o
        ON o.schedule_id = s.id AND o.scheduled_for = s.next_run_at
      WHERE s.enabled AND s.next_run_at <= now()
        AND s.user_id = ${scope.userId} AND s.agent_id = ${scope.agentId}
        AND s.company_id IS NOT DISTINCT FROM ${scope.companyId}::text
        AND (s.company_id IS NULL OR EXISTS (
          SELECT 1 FROM buzzy_companies c WHERE c.id = s.company_id AND c.user_id = s.user_id
        ))
        AND (o.schedule_id IS NULL OR (
          o.completed_at IS NULL AND o.cancelled_at IS NULL AND (o.lease_until <= now() OR o.grant_generation <> g.auth_generation)
          AND o.user_id = s.user_id AND o.agent_id = s.agent_id
          AND o.company_id IS NOT DISTINCT FROM s.company_id
        ))
      ORDER BY s.next_run_at, s.id
      LIMIT ${limit}
      FOR UPDATE OF s SKIP LOCKED FOR SHARE OF g
    )
    INSERT INTO buzzy_schedule_occurrences AS o (
      schedule_id, scheduled_for, user_id, company_id, agent_id, name, prompt, cadence,
      grant_generation, lease_token, lease_until, draft_id
    )
    SELECT id, next_run_at, user_id, company_id, agent_id, name, prompt, cadence,
      auth_generation, gen_random_uuid(), now() + make_interval(secs => ${leaseSeconds}::double precision),
      'sched_' || gen_random_uuid()::text
    FROM eligible
    ON CONFLICT (schedule_id, scheduled_for) DO UPDATE
      SET grant_generation = EXCLUDED.grant_generation,
        lease_token = EXCLUDED.lease_token, lease_until = EXCLUDED.lease_until
    WHERE o.completed_at IS NULL AND o.cancelled_at IS NULL
      AND (o.lease_until <= now() OR o.grant_generation <> EXCLUDED.grant_generation)
      AND o.user_id = EXCLUDED.user_id AND o.agent_id = EXCLUDED.agent_id
      AND o.company_id IS NOT DISTINCT FROM EXCLUDED.company_id
    RETURNING schedule_id, scheduled_for::text, user_id, company_id, agent_id, name, prompt,
      cadence, lease_token::text, draft_id
  `) as ScheduledClaim[];
}

/** Atomically fence completion, advance due date and write exactly one approval-only draft. */
export async function finishScheduledDraft(
  sql: Sql,
  scope: SchedulerDispatchScope,
  claim: Pick<ScheduledClaim, "schedule_id" | "scheduled_for" | "lease_token">,
  draftText: string,
): Promise<string | null> {
  requireScope(scope);
  const rows = (await sql`
    WITH locked_schedule AS (
      SELECT s.id, s.next_run_at, s.user_id, s.company_id, s.agent_id, g.auth_generation
      FROM buzzy_scheduled_jobs s
      JOIN buzzy_scheduler_agent_grants g
        ON g.agent_id = s.agent_id AND g.user_id = s.user_id
        AND g.company_id IS NOT DISTINCT FROM s.company_id AND g.enabled
      WHERE s.id = ${claim.schedule_id} AND s.user_id = ${scope.userId}
        AND s.agent_id = ${scope.agentId} AND s.company_id IS NOT DISTINCT FROM ${scope.companyId}::text
        AND s.enabled AND s.next_run_at = ${claim.scheduled_for}::timestamptz
        AND (s.company_id IS NULL OR EXISTS (
          SELECT 1 FROM buzzy_companies c WHERE c.id = s.company_id AND c.user_id = s.user_id
        ))
      FOR UPDATE OF s FOR SHARE OF g
    ), completed AS (
      UPDATE buzzy_schedule_occurrences o SET completed_at = now()
      FROM locked_schedule s
      WHERE o.schedule_id = s.id AND o.scheduled_for = s.next_run_at
        AND o.user_id = s.user_id AND o.agent_id = s.agent_id
        AND o.company_id IS NOT DISTINCT FROM s.company_id
        AND o.grant_generation = s.auth_generation
        AND o.lease_token = ${claim.lease_token}::uuid
        AND o.completed_at IS NULL AND o.cancelled_at IS NULL AND o.lease_until > now()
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
