import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { dueScheduledJobs, markScheduledRun, scheduleCadenceDays } from "../src/lib/buzzy/scheduled.ts";

for (const [cadence, days] of [["daily", 1], ["weekly", 7], ["monthly", 30]]) {
  test("persisted " + cadence + " cadence determines the next run", async () => {
    const rows = [{ id: "synthetic-job", user_id: "synthetic-user", company_id: null, name: "Test", prompt: "Test", cadence }];
    const calls = [];
    const sql = async (fragments, ...params) => {
      calls.push({ query: fragments.join("?"), params });
      return calls.length === 1 ? rows : [];
    };
    const [job] = await dueScheduledJobs(sql, 3);
    assert.match(calls[0].query, /SELECT id, user_id, company_id, name, prompt, cadence/);
    assert.deepEqual(calls[0].params, [3]);
    assert.equal(scheduleCadenceDays(cadence), days);
    await markScheduledRun(sql, job.id, "synthetic draft", job.cadence);
    assert.match(calls[1].query, /SET next_run_at = now\(\)/);
    assert.deepEqual(calls[1].params, [days, "synthetic draft", "synthetic-job"]);
  });
}

test("route source uses one cadence helper on creation and forwards stored cadence on all outcomes", () => {
  const route = readFileSync(new URL("../src/lib/buzzy/chat.nitro.ts", import.meta.url), "utf8");
  assert.match(route, /INSERT INTO buzzy_scheduled_jobs \(id, user_id, company_id, name, prompt, cadence, next_run_at\)\s*VALUES [^;]+scheduleCadenceDays\(cadence\)/);
  const advances = route.split("\n").filter(line => line.includes("await markScheduledRun(sql, job.id,"));
  assert.equal(advances.length, 3);
  for (const advance of advances) assert.match(advance, /, job\.cadence\);$/);
});
