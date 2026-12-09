import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { claimScheduledDrafts, finishScheduledDraft } from "../src/lib/buzzy/schedule-claims.ts";

const personal = { userId: "owner", companyId: null, agentId: "lane-1" };
const migration = name => readFileSync(new URL("../migrations/" + name, import.meta.url), "utf8");

async function setup(t) {
  const db = new PGlite("memory://");
  t.after(() => db.close());
  // Pull only the real schema pieces this helper depends on.
  await db.exec(migration("0019_buzzy_jobs.sql"));
  await db.exec("CREATE TABLE buzzy_sessions (id TEXT PRIMARY KEY, user_id TEXT NOT NULL)");
  await db.exec(migration("0020_buzzy_companies.sql"));
  await db.exec(migration("0027_buzzy_scheduled_connections.sql"));
  await db.exec(migration("0060_buzzy_scheduler_occurrences.sql"));
  const sql = async (fragments, ...params) => {
    const query = fragments.reduce((out, fragment, i) => out + fragment + (i < params.length ? "$" + (i + 1) : ""), "");
    return (await db.query(query, params)).rows;
  };
  const add = (id, agent = "lane-1", cadence = "daily", user = "owner", company = null) => db.query(
    "INSERT INTO buzzy_scheduled_jobs (id,user_id,name,prompt,cadence,next_run_at,agent_id,company_id) VALUES ($1,$2,'Synthetic job','Synthetic prompt',$3,'2000-01-02 03:04:05.123456+00',$4,$5)",
    [id, user, cadence, agent, company],
  );
  const grant = (agent, user = "owner", company = null, enabled = true) => db.query(
    "INSERT INTO buzzy_scheduler_agent_grants (agent_id,user_id,company_id,enabled) VALUES ($1,$2,$3,$4)",
    [agent, user, company, enabled],
  );
  return { db, sql, add, grant };
}

test("six callers claim one occurrence once; disabled and not-due schedules are ignored", async t => {
  const { db, sql, add, grant } = await setup(t);
  await grant("lane-1");
  await add("single");
  await add("disabled");
  await add("future");
  await db.exec("UPDATE buzzy_scheduled_jobs SET enabled = false WHERE id = 'disabled'; UPDATE buzzy_scheduled_jobs SET next_run_at = now() + interval '2 days' WHERE id = 'future'");
  const claims = (await Promise.all(Array.from({ length: 6 }, () => claimScheduledDrafts(sql, personal, 1)))).flat();
  assert.equal(claims.length, 1);
  assert.equal(claims[0].schedule_id, "single");
  assert.match(claims[0].scheduled_for, /\.123456/);
  assert.equal((await claimScheduledDrafts(sql, personal)).length, 0);
});

test("expired lease keeps captured identity and draft ID; stale and duplicate finishes lose", async t => {
  const { db, sql, add, grant } = await setup(t);
  await grant("lane-1");
  await add("single");
  const [first] = await claimScheduledDrafts(sql, personal);
  await db.exec("UPDATE buzzy_schedule_occurrences SET lease_until = now() - interval '1 second'; UPDATE buzzy_scheduled_jobs SET agent_id = 'retargeted', prompt = 'new text' WHERE id = 'single'");
  await grant("retargeted");
  assert.deepEqual(await claimScheduledDrafts(sql, { ...personal, agentId: "retargeted" }), []);
  assert.deepEqual(await claimScheduledDrafts(sql, personal), []);
  await db.exec("UPDATE buzzy_scheduled_jobs SET agent_id = 'lane-1' WHERE id = 'single'");
  const [retry] = await claimScheduledDrafts(sql, personal);
  assert.equal(retry.draft_id, first.draft_id);
  assert.equal(retry.scheduled_for, first.scheduled_for);
  assert.equal(retry.agent_id, "lane-1");
  assert.equal(retry.prompt, "Synthetic prompt");
  assert.notEqual(retry.lease_token, first.lease_token);
  assert.equal(await finishScheduledDraft(sql, personal, first, "Stale output"), null);
  assert.equal(await finishScheduledDraft(sql, { ...personal, userId: "another-user" }, retry, "Wrong owner"), null);
  const finishes = await Promise.all(Array.from({ length: 6 }, () => finishScheduledDraft(sql, personal, retry, "Approved later")));
  assert.equal(finishes.filter(value => value === retry.draft_id).length, 1);
  const result = (await db.query("SELECT user_id, status, data FROM buzzy_jobs")).rows;
  assert.equal(result.length, 1);
  assert.equal(result[0].user_id, "owner");
  assert.equal(result[0].status, "Draft ready");
  assert.equal(result[0].data.approved, false);
  assert.equal(result[0].data.agent_id, "lane-1");
  assert.equal(result[0].data.draft, "Approved later");
});

test("six independent identities advance on their own daily, weekly or 30-day cadence", async t => {
  const { db, sql, add, grant } = await setup(t);
  const cadences = ["daily", "weekly", "monthly"];
  const scopes = Array.from({ length: 6 }, (_, i) => ({ ...personal, agentId: "lane-" + i }));
  for (let i = 0; i < 6; i++) {
    await grant(scopes[i].agentId);
    await add("job-" + i, scopes[i].agentId, cadences[i % 3]);
  }
  const batches = await Promise.all(scopes.map(scope => claimScheduledDrafts(sql, scope)));
  assert.ok(batches.every(batch => batch.length === 1));
  const claims = batches.flat();
  assert.equal(claims.length, 6);
  assert.equal(new Set(claims.map(c => c.agent_id)).size, 6);
  assert.equal(new Set(claims.map(c => c.draft_id)).size, 6);
  assert.equal((await Promise.all(claims.map((claim, i) => finishScheduledDraft(sql, scopes[i], claim, scopes[i].agentId)))).filter(Boolean).length, 6);
  const { rows } = await db.query("SELECT cadence, extract(day from next_run_at - updated_at)::int AS days FROM buzzy_scheduled_jobs");
  for (const row of rows) assert.equal(row.days, { daily: 1, weekly: 7, monthly: 30 }[row.cadence]);
});

test("write failure rolls back the completion fence and schedule advancement", async t => {
  const { db, sql, add, grant } = await setup(t);
  await grant("lane-1");
  await add("single");
  const [claim] = await claimScheduledDrafts(sql, personal);
  await db.query("INSERT INTO buzzy_jobs (id,user_id) VALUES ($1,'collision-fixture')", [claim.draft_id]);
  await assert.rejects(finishScheduledDraft(sql, personal, claim, "Will roll back"), /duplicate key/);
  const { rows: [state] } = await db.query("SELECT next_run_at::text, completed_at FROM buzzy_scheduled_jobs JOIN buzzy_schedule_occurrences ON buzzy_scheduled_jobs.id = schedule_id");
  assert.equal(state.next_run_at, claim.scheduled_for);
  assert.equal(state.completed_at, null);
  await db.query("DELETE FROM buzzy_jobs WHERE id = $1", [claim.draft_id]);
  assert.equal(await finishScheduledDraft(sql, personal, claim, "After removal"), claim.draft_id);
});

test("missing, unassigned, other-owner, wrong-tenant and foreign-tenant claims fail closed", async t => {
  const { db, sql, add, grant } = await setup(t);
  await db.exec("INSERT INTO buzzy_companies (id,user_id,name) VALUES ('own','owner','Own'),('foreign','other','Foreign')");
  await add("unassigned", null);
  await add("no-grant", "no-grant");
  await add("disabled", "disabled");
  await grant("disabled", "owner", null, false);
  await add("wrong-owner", "cross-owner", "daily", "other");
  await grant("cross-owner");
  await add("scoped", "lane-1", "daily", "owner", "own");
  await grant("lane-1", "owner", "own");
  await add("foreign-tenant", "foreign-agent", "daily", "owner", "foreign");
  await grant("foreign-agent", "owner", "foreign");

  await assert.rejects(claimScheduledDrafts(sql, { ...personal, agentId: null }), /exact agent/);
  await assert.rejects(claimScheduledDrafts(sql, { userId: "owner", agentId: "lane-1" }), /explicit tenant/);
  for (const scope of [personal, { ...personal, agentId: "no-grant" },
    { ...personal, agentId: "disabled" }, { ...personal, agentId: "cross-owner" },
    { ...personal, userId: "other", agentId: "cross-owner" },
    { ...personal, agentId: "foreign-agent", companyId: "foreign" }]) {
    assert.deepEqual(await claimScheduledDrafts(sql, scope), []);
  }

  const scope = { ...personal, companyId: "own" };
  const [claim] = await claimScheduledDrafts(sql, scope);
  assert.equal(claim.schedule_id, "scoped");
  assert.equal(await finishScheduledDraft(sql, personal, claim, "Tenant boundary"), null);
  assert.equal(await finishScheduledDraft(sql, { ...scope, agentId: "cross-owner" }, claim, "Agent boundary"), null);
  await db.exec("UPDATE buzzy_scheduler_agent_grants SET enabled = false WHERE agent_id = 'lane-1'");
  assert.equal(await finishScheduledDraft(sql, scope, claim, "Revoked"), null);
  assert.deepEqual((await db.query("SELECT id FROM buzzy_jobs")).rows, []);
  await db.exec("UPDATE buzzy_scheduler_agent_grants SET enabled = true WHERE agent_id = 'lane-1'");
  assert.equal(await finishScheduledDraft(sql, scope, claim, "Old worker after restoration"), null);
  const [restored] = await claimScheduledDrafts(sql, scope);
  assert.equal(restored.draft_id, claim.draft_id);
  assert.notEqual(restored.lease_token, claim.lease_token);
  assert.equal(await finishScheduledDraft(sql, scope, claim, "Old worker after fresh claim"), null);
  assert.equal(await finishScheduledDraft(sql, scope, restored, "Authorized fresh claim"), claim.draft_id);
  assert.equal((await db.query("SELECT user_id,company_id FROM buzzy_jobs")).rows[0].company_id, "own");
});

test("deleting and recreating the exact grant never revives its old live lease", async t => {
  const { db, sql, add, grant } = await setup(t);
  await grant("lane-1");
  await add("single");
  const [first] = await claimScheduledDrafts(sql, personal);
  await db.exec("DELETE FROM buzzy_scheduler_agent_grants WHERE agent_id = 'lane-1'");
  await grant("lane-1");
  assert.equal(await finishScheduledDraft(sql, personal, first, "Old lease"), null);
  const [fresh] = await claimScheduledDrafts(sql, personal);
  assert.equal(fresh.draft_id, first.draft_id);
  assert.notEqual(fresh.lease_token, first.lease_token);
  assert.equal(await finishScheduledDraft(sql, personal, fresh, "Fresh lease"), first.draft_id);
});

test("a schedule pause is soft and keeps an unexpired lease with the same grant", async t => {
  const { db, sql, add, grant } = await setup(t);
  await grant("lane-1");
  await add("single");
  const [claim] = await claimScheduledDrafts(sql, personal);
  await db.exec("UPDATE buzzy_scheduled_jobs SET enabled = false WHERE id = 'single'");
  assert.equal(await finishScheduledDraft(sql, personal, claim, "While paused"), null);
  assert.deepEqual(await claimScheduledDrafts(sql, personal), []);
  await db.exec("UPDATE buzzy_scheduler_agent_grants SET enabled = true WHERE agent_id = 'lane-1'");
  await db.exec("UPDATE buzzy_scheduled_jobs SET enabled = true WHERE id = 'single'");
  assert.equal(await finishScheduledDraft(sql, personal, claim, "Soft pause released"), claim.draft_id);
});

test("a cancelled occurrence cannot finish and a new due instant permits deliberate reassignment", async t => {
  const { db, sql, add, grant } = await setup(t);
  await grant("lane-1");
  await grant("lane-2");
  await add("single");
  const [original] = await claimScheduledDrafts(sql, personal);
  // Synthetic administrative transaction, not a callable authorization path.
  await db.transaction(async tx => {
    await tx.query("SELECT id FROM buzzy_scheduled_jobs WHERE id = 'single' AND user_id = 'owner' FOR UPDATE");
    await tx.query("UPDATE buzzy_schedule_occurrences SET cancelled_at=now() WHERE schedule_id='single' AND completed_at IS NULL");
    await tx.query("UPDATE buzzy_scheduled_jobs SET agent_id='lane-2', next_run_at=now() WHERE id='single'");
  });
  assert.equal(await finishScheduledDraft(sql, personal, original, "Old owner"), null);
  const scope = { ...personal, agentId: "lane-2" };
  const [replacement] = await claimScheduledDrafts(sql, scope);
  assert.notEqual(replacement.scheduled_for, original.scheduled_for);
  assert.notEqual(replacement.draft_id, original.draft_id);
  assert.equal(await finishScheduledDraft(sql, scope, replacement, "Reassigned"), replacement.draft_id);
  assert.equal((await db.query("SELECT count(*)::int AS count FROM buzzy_schedule_occurrences WHERE cancelled_at IS NOT NULL")).rows[0].count, 1);
});
