// npx tsx scripts/test-sweep-app-schedule.ts
// The app on a computer runs the person's scheduled jobs itself while it is open: each to a draft
// that waits for approval, as a Lockdown turn in Lockdown, none while no AI is connected, and what
// was missed for longer than a day waits for its next time instead of all running at once. The jobs
// are real rows over PGlite; the turn is handed in, and any address at all fails.
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "bz-app-schedule-"));
Object.assign(process.env, { BZ_RUNTIME: "local", BZ_DATA_DIR: dir, DATABASE_URL: "", BZ_CHAT_KEY: "their-key", BZ_CHAT_BASE_URL: "https://ai.example.test/v1" });
let fetched = 0;
globalThis.fetch = (async () => { fetched++; throw new Error("nothing may be called here"); }) as typeof fetch;
const { getSql, getPglite } = await import("../src/lib/db");
const { localScheduleRound, ensureLocalSchedule } = await import("../src/lib/buzzy/localSchedule");
type Turn = Parameters<typeof localScheduleRound>[1];
const sql = await getSql();
await sql`INSERT INTO "user" (id, name, email, "emailVerified") VALUES ('local_owner', 'Owner', 'owner@beezilla.local', true)`;

let asked: Array<{ message: string; privacy?: string }> = [];
const turn = (async (req: { message: string; privacy?: string }) => { asked.push(req); return { ok: true, reply: "The note." }; }) as unknown as Turn;
const job = async (id: string, late: string, enabled = true) => {
  await sql.query(`INSERT INTO buzzy_scheduled_jobs (id, user_id, name, prompt, cadence, enabled, next_run_at)
    VALUES ($1, 'local_owner', $1, $2, 'weekly', $3, now() - $4::interval)
    ON CONFLICT (id) DO UPDATE SET next_run_at = excluded.next_run_at, enabled = excluded.enabled, last_result = null`, [id, `Write ${id}`, enabled, late]);
};
const read = async (id: string) => (await sql<{ next_run_at: string; last_result: string | null; ahead: boolean }>`
  SELECT next_run_at, last_result, next_run_at > now() AS ahead FROM buzzy_scheduled_jobs WHERE id = ${id}`)[0]!;

try {
  await job("due", "20 minutes");
  await job("later", "-3 days");
  await job("paused", "20 minutes", false);
  await job("missed", "12 days");
  const before = await read("later");

  process.env.BZ_MANAGED_EXPIRED = "1";
  assert.deepEqual(await localScheduleRound(sql, turn), { ran: 0, missed: 0 });
  assert.equal((await read("due")).ahead, false, "with no AI connected a job is left as it is, to run when there is one");
  const { priceTable } = await import("../src/lib/buzzy/pricing");
  await priceTable();
  assert.equal(fetched, 0, "and nobody is asked for prices");
  delete process.env.BZ_MANAGED_EXPIRED;

  assert.deepEqual(await localScheduleRound(sql, turn), { ran: 1, missed: 1 });
  assert.equal(asked.length, 1);
  assert.match(asked[0]!.message, /^Write due\n/);
  assert.equal(asked[0]!.privacy, undefined);
  const due = await read("due"), missed = await read("missed");
  assert.ok(due.ahead && /^draft created: /.test(due.last_result ?? ""), due.last_result ?? "");
  assert.ok(missed.ahead && /not open at the time/.test(missed.last_result ?? ""), missed.last_result ?? "");
  assert.deepEqual(await read("later"), before);
  assert.equal((await read("paused")).ahead, false, "a paused job never runs");
  const drafts = await sql<{ status: string; data: Record<string, unknown> }>`SELECT status, data FROM buzzy_jobs WHERE user_id = 'local_owner'`;
  assert.equal(drafts.length, 1);
  assert.equal(drafts[0]!.data.scheduled, true, "a draft that waits for approval");
  assert.deepEqual(await localScheduleRound(sql, turn), { ran: 0, missed: 0 }, "once, not again");

  await sql`INSERT INTO buzzy_privacy_mode (user_id, mode) VALUES ('local_owner', 'lockdown')`;
  asked = [];
  await job("due", "20 minutes");
  assert.equal((await localScheduleRound(sql, turn)).ran, 1);
  assert.equal(asked[0]!.privacy, "lockdown");

  // The minute's look at the cloud asks nobody while no account is linked.
  const { ensureCloudPuller } = await import("../src/lib/buzzy/cloudSyncLocal");
  const later = globalThis.setTimeout, every = globalThis.setInterval;
  let first: (() => void) | null = null;
  globalThis.setTimeout = ((f: () => void) => { first = f; return { unref() {} }; }) as unknown as typeof setTimeout;
  globalThis.setInterval = (() => ({ unref() {} })) as unknown as typeof setInterval;
  ensureCloudPuller();
  globalThis.setTimeout = later;
  globalThis.setInterval = every;
  assert.ok(first);
  (first as () => void)();
  await new Promise((done) => setTimeout(done, 300));
  assert.equal(fetched, 0);

  // The app starts the clock with its first page; the website never does.
  const started: number[] = [];
  const real = globalThis.setInterval;
  globalThis.setInterval = ((_f: () => void, ms: number) => { started.push(ms); return { unref() {} }; }) as unknown as typeof setInterval;
  process.env.BZ_RUNTIME = "";
  ensureLocalSchedule();
  assert.deepEqual(started, []);
  process.env.BZ_RUNTIME = "local";
  ensureLocalSchedule();
  ensureLocalSchedule();
  assert.deepEqual(started, [60_000]);
  globalThis.setInterval = real;
  console.log("PASS: the app runs the person's scheduled jobs while it is open");
} finally {
  await (await getPglite()).close();
  rmSync(dir, { recursive: true, force: true });
}
process.exit(0);
