// npx tsx scripts/test-sweep-release-migrations.ts
// Migrations from 0104 on, the way the live database meets them: on rows people already have. Each
// runs, runs again without harm, changes no saved row, lets the server that is still up go on writing,
// and is taken back in the opposite order to exactly what was there before.
import { PGlite } from "@electric-sql/pglite";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";

const FROM = "0104";
const all = readdirSync("migrations").filter((f) => f.endsWith(".sql")).sort();
const fresh = all.filter((f) => f >= FROM);
const up = (f: string) => readFileSync(`migrations/${f}`, "utf8");
const downOf = (f: string) => `migrations/rollback/${f.replace(/\.sql$/, ".down.sql")}`;
let checks = 0;
const ok = async (name: string, fn: () => Promise<void> | void) => { await fn(); checks++; console.log("  ok  ", name); };

const db = new PGlite();
const rows = async <T = Record<string, unknown>>(text: string, params: unknown[] = []) => (await db.query<T>(text, params)).rows;
/** Everything the schema is made of: columns, checks and keys, indexes. */
const schema = async () => ({
  columns: await rows("SELECT table_name, column_name, data_type, is_nullable, column_default FROM information_schema.columns WHERE table_schema = 'public' ORDER BY 1, 2"),
  constraints: await rows("SELECT conrelid::regclass::text AS on_table, conname, pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE connamespace = 'public'::regnamespace ORDER BY 1, 2"),
  indexes: await rows("SELECT indexname, indexdef FROM pg_indexes WHERE schemaname = 'public' ORDER BY 1"),
});
/** What is in every table, by the columns it had to begin with. */
const columnsOf: Record<string, string[]> = {};
const contents = async () => {
  const out: Record<string, unknown[]> = {};
  for (const [table, columns] of Object.entries(columnsOf)) {
    const list = columns.map((c) => `"${c}"`).join(", ");
    const found = await rows<{ r: string }>(`SELECT row_to_json(t)::text AS r FROM (SELECT ${list} FROM "${table}") t ORDER BY 1`);
    if (found.length) out[table] = found.map((x) => x.r);
  }
  return out;
};

for (const f of all.filter((f) => f < FROM)) await db.exec(up(f));
// People who were there before: every mode and none, links on, off and paused with their mode, boards, a key.
const snapshot = JSON.stringify({ v: 1, title: "Bakery plan", cards: [{ kind: "note", title: "Flour — “strong”", body: "€4,50\n🧁" }], lines: [], messages: [] });
for (const [i, mode] of ["open", "open", "advocate", "lockdown", null].entries()) {
  const id = `person-${i}`;
  await db.query(`INSERT INTO "user" (id, name, email, "emailVerified") VALUES ($1, $2, $3, true)`, [id, `Person ${i} Ünal`, `${id}@example.test`]);
  if (mode) await db.query("INSERT INTO buzzy_privacy_mode (user_id, mode) VALUES ($1, $2)", [id, mode]);
  for (let s = 0; s < 40; s++) {
    await db.query("INSERT INTO buzzy_sessions (id, user_id, title) VALUES ($1, $2, $3)", [`s-${i}-${s}`, id, `Talk ${s}`]);
    await db.query("INSERT INTO buzzy_whiteboards (user_id, session_id, state, card_count) VALUES ($1, $2, $3::jsonb, 1)", [id, `s-${i}-${s}`, snapshot]);
    await db.query("INSERT INTO buzzy_page_shares (id, user_id, board_id, token, title, snapshot, bytes, revoked_at) VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8)",
      [`p-${i}-${s}`, id, `s-${i}-${s}`, `ps_${i}_${s}`, `Board ${s}`, s % 3 ? snapshot : "{}", s % 3 ? snapshot.length : 0, s % 3 ? null : "2026-12-01T10:00:00Z"]);
  }
  await db.query("INSERT INTO buzzy_user_ai_keys (user_id, base_url, model, key_sealed, key_hint) VALUES ($1, 'https://openrouter.ai/api/v1', 'm', 'v1.a.b.c', '1234')", [id]);
}
for (const { table_name, column_name } of await rows<{ table_name: string; column_name: string }>(
  "SELECT c.table_name, c.column_name FROM information_schema.columns c JOIN information_schema.tables t USING (table_schema, table_name) WHERE c.table_schema = 'public' AND t.table_type = 'BASE TABLE' ORDER BY 1, c.ordinal_position")) {
  (columnsOf[table_name] ??= []).push(column_name);
}
const before = { schema: await schema(), contents: await contents() };
assert.ok(Object.values(before.contents).flat().length > 600, "there is something to lose");

await ok(`${fresh.length} to run, each with a way back: ${fresh.map((f) => f.slice(0, 4)).join(", ")}`, () => {
  assert.ok(fresh.length >= 4);
  for (const f of fresh) assert.ok(existsSync(downOf(f)), `no ${downOf(f)}`);
});
await ok("they run in order, inside a transaction each, and no saved row changes", async () => {
  for (const f of fresh) await db.transaction(async (tx) => { await tx.exec(up(f)); });
  assert.deepEqual(await contents(), before.contents);
});
const after = await schema();
await ok("each runs a second time without harm, in any order", async () => {
  for (const f of [...fresh, ...fresh.toReversed()]) await db.exec(up(f));
  assert.deepEqual(await schema(), after);
  assert.deepEqual(await contents(), before.contents);
});
await ok("the server that is still up goes on: it adds, changes and ends links with the statements it knows", async () => {
  await db.query(`INSERT INTO buzzy_page_shares (id, user_id, board_id, token, title, search_blocked, snapshot, bytes)
    VALUES ('p-new', 'person-0', 'b-new', 'ps_new', 'New', true, $1::jsonb, 5)
    ON CONFLICT (user_id, board_id) WHERE revoked_at IS NULL DO UPDATE SET title = EXCLUDED.title, snapshot = EXCLUDED.snapshot, updated_at = now()`, [snapshot]);
  const [made] = await rows<{ made_in: string; paused_at: unknown }>("SELECT made_in, paused_at FROM buzzy_page_shares WHERE id = 'p-new'");
  assert.deepEqual(made, { made_in: "open", paused_at: null }, "made by the older server, so in Open");
  await db.query("DELETE FROM buzzy_page_shares WHERE id = 'p-new'");
});
await ok("taken back, newest first: the schema and every row are as they were; links the older server would misread are off", async () => {
  await db.query("UPDATE buzzy_page_shares SET paused_at = now() WHERE id = 'p-0-1'");
  await db.query("UPDATE buzzy_page_shares SET made_in = 'advocate' WHERE id = 'p-2-1'");
  await db.query("INSERT INTO buzzy_setup (user_id, step, level) VALUES ('person-0', 'mode', 7)");
  await db.query("INSERT INTO buzzy_approvals (user_id, category) VALUES ('person-0', 'find_help')");
  for (const f of fresh.toReversed()) await db.transaction(async (tx) => { await tx.exec(readFileSync(downOf(f), "utf8")); });
  assert.deepEqual(await schema(), before.schema);
  const off = await rows<{ id: string; off: boolean; empty: boolean }>("SELECT id, revoked_at IS NOT NULL AS off, snapshot = '{}'::jsonb AS empty FROM buzzy_page_shares WHERE id IN ('p-0-1', 'p-2-1') ORDER BY id");
  assert.deepEqual(off, [{ id: "p-0-1", off: true, empty: true }, { id: "p-2-1", off: true, empty: true }]);
  const now = await contents(), others = (list: unknown[]) => list.filter((r) => !/"id":"p-(?:0|2)-1"/.test(String(r)));
  assert.deepEqual({ ...now, buzzy_page_shares: others(now.buzzy_page_shares!) }, { ...before.contents, buzzy_page_shares: others(before.contents.buzzy_page_shares!) });
});
await ok("taken back twice does no harm, and they can run again after that", async () => {
  // A second run of 0111's way back has no column left to look at, and 0115's no table: these two say so,
  // and their transaction undoes itself. The schema below has to be untouched all the same.
  for (const f of fresh.toReversed()) await db.transaction(async (tx) => { await tx.exec(readFileSync(downOf(f), "utf8")); }).catch((e: Error) => {
    assert.match(e.message, f.startsWith("0115") ? /relation "buzzy_hive_trades" does not exist/ : /column "?(?:paused_at|made_in)"? does not exist/, `${f}: ${e.message}`);
  });
  assert.deepEqual(await schema(), before.schema);
  for (const f of fresh) await db.exec(up(f));
  assert.deepEqual(await schema(), after);
});
await db.close();
console.log(`${checks} release migration checks passed`);
