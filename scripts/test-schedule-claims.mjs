import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { claimScheduledDrafts, finishScheduledDraft } from "../src/lib/buzzy/schedule-claims.ts";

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
  const add = (id, agent = "lane-1", cadence = "daily") => db.query(
    "INSERT INTO buzzy_scheduled_jobs (id,user_id,name,prompt,cadence,next_run_at,agent_id) VALUES ($1,'owner','Synthetic job','Synthetic prompt',$2,'2000-01-02 03:04:05.123456+00',$3)",
    [id, cadence, agent],
  );
  return { db, sql, add };
}

test("six callers claim one occurrence once; disabled and not-due schedules are ignored", async t => {
  const { db, sql, add } = await setup(t);
  await add("single");
  await add("disabled");
  await add("future");
  await db.exec("UPDATE buzzy_scheduled_jobs SET enabled = false WHERE id = 'disabled'; UPDATE buzzy_scheduled_jobs SET next_run_at = now() + interval '2 days' WHERE id = 'future'");
  const claims = (await Promise.all(Array.from({ length: 6 }, () => claimScheduledDrafts(sql, 1)))).flat();
  assert.equal(claims.length, 1);
  assert.equal(claims[0].schedule_id, "single");
  assert.match(claims[0].scheduled_for, /\.123456/);
  assert.equal((await claimScheduledDrafts(sql)).length, 0);
});

test("expired lease keeps captured identity and draft ID; stale and duplicate finishes lose", async t => {
  const { db, sql, add } = await setup(t);
  await add("single");
  const [first] = await claimScheduledDrafts(sql);
  await db.exec("UPDATE buzzy_schedule_occurrences SET lease_until = now() - interval '1 second'; UPDATE buzzy_scheduled_jobs SET agent_id = 'retargeted', prompt = 'new text' WHERE id = 'single'");
  const [retry] = await claimScheduledDrafts(sql);
  assert.equal(retry.draft_id, first.draft_id);
  assert.equal(retry.scheduled_for, first.scheduled_for);
  assert.equal(retry.agent_id, "lane-1");
  assert.equal(retry.prompt, "Synthetic prompt");
  assert.notEqual(retry.lease_token, first.lease_token);
  assert.equal(await finishScheduledDraft(sql, first, "Stale output"), null);
  assert.equal(await finishScheduledDraft(sql, { ...retry, user_id: "another-user" }, "Wrong owner"), null);
  const finishes = await Promise.all(Array.from({ length: 6 }, () => finishScheduledDraft(sql, retry, "Approved later")));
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
  const { db, sql, add } = await setup(t);
  const cadences = ["daily", "weekly", "monthly"];
  for (let i = 0; i < 6; i++) await add("job-" + i, "lane-" + i, cadences[i % 3]);
  const claims = await claimScheduledDrafts(sql);
  assert.equal(claims.length, 6);
  assert.equal(new Set(claims.map(c => c.agent_id)).size, 6);
  assert.equal(new Set(claims.map(c => c.draft_id)).size, 6);
  assert.equal((await Promise.all(claims.map(c => finishScheduledDraft(sql, c, c.agent_id)))).filter(Boolean).length, 6);
  const { rows } = await db.query("SELECT cadence, extract(day from next_run_at - updated_at)::int AS days FROM buzzy_scheduled_jobs");
  for (const row of rows) assert.equal(row.days, { daily: 1, weekly: 7, monthly: 30 }[row.cadence]);
});

test("write failure rolls back the completion fence and schedule advancement", async t => {
  const { db, sql, add } = await setup(t);
  await add("single");
  const [claim] = await claimScheduledDrafts(sql);
  await db.query("INSERT INTO buzzy_jobs (id,user_id) VALUES ($1,'collision-fixture')", [claim.draft_id]);
  await assert.rejects(finishScheduledDraft(sql, claim, "Will roll back"), /duplicate key/);
  const { rows: [state] } = await db.query("SELECT next_run_at::text, completed_at FROM buzzy_scheduled_jobs JOIN buzzy_schedule_occurrences ON buzzy_scheduled_jobs.id = schedule_id");
  assert.equal(state.next_run_at, claim.scheduled_for);
  assert.equal(state.completed_at, null);
  await db.query("DELETE FROM buzzy_jobs WHERE id = $1", [claim.draft_id]);
  assert.equal(await finishScheduledDraft(sql, claim, "After removal"), claim.draft_id);
});
