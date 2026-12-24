// One Idea Board shared with the owner's team or with everyone, on a real (embedded) database with
// every migration: docs/decisions/one-board-is-shared-on-its-own-yes.md. The rules on their own are in
// test-sweep-board-share-choices.ts; links are in test-page-share.ts.
// Run: npx tsx scripts/test-sweep-board-sharing.ts
import { PGlite } from "@electric-sql/pglite";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import JSZip from "jszip";
import { boardShareRoute, previewPage, readBoardPage } from "../src/lib/buzzy/boardShare";
import { setMode } from "../src/lib/buzzy/openBoards";
import { includesOf, MAX_LIVE_SHARES, pageShareRoute, publicHeaders, readPublicPage, snapshotOf } from "../src/lib/buzzy/pageShare";
import { buildExportBundle, deleteAccountData } from "../src/lib/buzzy/portability";
import type { ShareChoice, ShareKey } from "../src/lib/buzzy/boardShareRules";
import type { Sql } from "../src/lib/db";

const quiet = console.error;
const db = new PGlite();
for (const f of readdirSync("migrations").filter((n) => n.endsWith(".sql")).sort()) await db.exec(readFileSync("migrations/" + f, "utf8"));
const sql = ((strings: TemplateStringsArray, ...values: unknown[]) => {
  let text = "";
  strings.forEach((s, i) => { text += s + (i < values.length ? "$" + (i + 1) : ""); });
  return db.query(text, values).then((r) => r.rows);
}) as unknown as Sql;
(sql as unknown as { query: unknown }).query = (text: string, params?: unknown[]) => db.query(text, params ?? []).then((r) => r.rows);
/** The same database, but a statement that matches `what` fails. */
const failing = (what: RegExp) => ((strings: TemplateStringsArray, ...values: unknown[]) =>
  what.test(strings.join("?")) ? Promise.reject(new Error("simulated failure")) : (sql as unknown as (s: TemplateStringsArray, ...v: unknown[]) => unknown)(strings, ...values)) as unknown as Sql;

const step = async (name: string, fn: () => Promise<void>) => {
  try { await fn(); console.log("  ok   " + name); } catch (e) { console.log("  FAIL " + name); throw e; }
};
const person = (id: string, name: string) => db.query('INSERT INTO "user" (id, name, email, "emailVerified") VALUES ($1, $2, $3, true)', [id, name, id + "@private.example"]);
const board = async (id: string, user: string, words: string) => {
  await db.query("INSERT INTO buzzy_sessions (id, user_id, title) VALUES ($1, $2, $3)", [id, user, words + " plan"]);
  await write(id, user, words);
};
const write = (id: string, user: string, words: string) => db.query(
  "INSERT INTO buzzy_whiteboards (user_id, session_id, state, card_count) VALUES ($1, $2, $3::jsonb, 1) ON CONFLICT (user_id, session_id) DO UPDATE SET state = EXCLUDED.state",
  [user, id, JSON.stringify({ v: 2, cards: [
    { id: "c1", kind: "note", title: words, body: '<b>bold</b> "words"', url: "", x: 0, y: 0 },
    { id: "c2", kind: "image", title: "A photo", url: "/api/buzzy/assets/77", x: 0, y: 90 },
  ], links: [], view: { x: 0, y: 0, z: 1 } })]);
const member = (owner: string, user: string, status = "active") => db.query(
  "INSERT INTO buzzy_team_members (id, owner_user_id, member_user_id, email, role, status) VALUES ($1, $2, $3, $4, 'member', $5)",
  [`tm_${owner}_${user}`, owner, status === "active" ? user : null, user + "@private.example", status]);
const mode = async (user: string, m: string, env = {}) => assert.equal((await setMode(sql, user, { mode: m, confirm: true }, env)).status, 200);
type Env = Record<string, string | undefined>;
const ask = (user: string, method: string, rest: string, body?: unknown, query = "", env: Env = {}) =>
  boardShareRoute(sql, user, method, rest, new URLSearchParams(query), body, env);
const choices = async (user: string, id: string, env: Env = {}) => {
  const r = await ask(user, "GET", "", undefined, "board=" + id, env);
  assert.equal(r.status, 200);
  return Object.fromEntries((r.body.choices as ShareChoice[]).map((c) => [c.key, c])) as Record<ShareKey, ShareChoice>;
};
const yes = (user: string, id: string, audience: string, env: Env = {}) => ask(user, "POST", "", { board: id, audience, confirm: true }, "", env);
const see = (viewer: string | null, id: string, env: Env = {}) => readBoardPage(sql, viewer, id, env);
const count = async (user: string) => Number(((await db.query("SELECT count(*)::int AS n FROM buzzy_board_shares WHERE user_id = $1", [user])).rows[0] as { n: number }).n);
const WORLD = { BZ_SHARE_WORLD: "1" };
const NOWHERE = "bsh_" + "0".repeat(16);

await person("ana", "Ana Silva");
await person("ben", "Ben Okafor");
await person("cat", "Cat Li");
await person("dan", "dan@private.example");
await member("ana", "ben");
await board("s_ana", "ana", "Spring sale");
await board("s_two", "ana", "Another board");

await step("every cell: what may be shared, where, and what refuses", async () => {
  const cells = async (env: Env = {}) => {
    const c = await choices("ana", "s_ana", env);
    return (["link", "business", "world"] as const).map((k) => (c[k].available ? "yes" : c[k].code) + (c[k].on ? "+on" : ""));
  };
  assert.deepEqual(await cells(), ["yes", "yes", "not_open_yet"], "never chose a mode: Advocate");
  await mode("ana", "advocate");
  assert.deepEqual(await cells(), ["yes", "yes", "not_open_yet"]);
  assert.deepEqual(await cells(WORLD), ["yes", "yes", "yes"]);
  await mode("ana", "open");
  assert.deepEqual(await cells(WORLD), ["yes", "yes", "open_shows_all+on"]);
  await mode("ana", "lockdown");
  assert.deepEqual(await cells(WORLD), Array(3).fill("privacy_lockdown"));
  for (const a of ["business", "world"]) assert.equal((await yes("ana", "s_ana", a, WORLD)).body.code, "privacy_lockdown");
  await mode("ana", "advocate");
  assert.deepEqual(await cells({ BZ_RUNTIME: "local", ...WORLD }), Array(3).fill("not_available_here"));
  assert.equal((await yes("ana", "s_ana", "business", { BZ_RUNTIME: "local" })).body.code, "not_available_here");
  assert.equal((await yes("cat", "s_ana", "business")).status, 404, "someone else's board");
  assert.equal((await ask("cat", "GET", "", undefined, "board=s_ana")).status, 404);
  await board("s_cat", "cat", "Cat's own");
  assert.equal((await yes("cat", "s_cat", "business")).body.code, "no_team");
  assert.equal(await count("ana") + await count("cat"), 0, "none of this made anything");
});

await step("no confirm, no share; a link isn't made here", async () => {
  for (const body of [null, {}, { board: "s_ana", audience: "business" }, { board: "s_ana", audience: "business", confirm: "yes" }]) {
    assert.equal((await ask("ana", "POST", "", body)).body.code, "confirm_needed");
  }
  assert.equal((await yes("ana", "s_ana", "link")).body.code, "bad_audience");
  assert.equal((await yes("ana", "s_ana", "everyone")).body.code, "bad_audience");
  assert.equal((await yes("ana", "../x", "business")).status, 404);
  assert.equal(await count("ana"), 0);
});

let id = "";
await step("My business: the preview is the page the team reads, and only the team", async () => {
  const before = await previewPage(sql, "ana", "s_ana", "business", {});
  assert.equal(before.status, 200);
  assert.equal(await count("ana"), 0, "a preview shares nothing");
  const made = await yes("ana", "s_ana", "business");
  assert.equal(made.status, 201);
  id = String(made.body.id);
  assert.equal(made.body.url, "/buzzy/b/" + id);
  const read = await see("ben", id);
  assert.equal(read.status, 200);
  assert.equal(read.html, before.html, "what was previewed is what is served");
  assert.match(read.html, /Shared by Ana on /);
  assert.match(read.html, /Spring sale/);
  assert.match(read.html, /&lt;b&gt;bold&lt;\/b&gt;/, "a person's words are never markup");
  for (const never of ["private.example", "Silva", "/api/buzzy/", "ana\"", "s_ana"]) assert.ok(!read.html.includes(never), never);
  const h = publicHeaders(200, true);
  assert.equal(h["cache-control"], "private, no-store");
  assert.match(h["x-robots-tag"]!, /noindex/);
  assert.match(read.html, /<meta name="robots" content="noindex/);
  assert.equal((await see("ana", id)).status, 200, "the owner can see what they shared");

  const wrong = await see("cat", NOWHERE);
  assert.equal(wrong.status, 404);
  assert.deepEqual(await see("cat", id), wrong, "a stranger gets exactly what a wrong address gives");
  assert.deepEqual(await see("cat", "../../etc"), wrong);
  const out = await see(null, id);
  assert.equal(out.status, 401);
  assert.equal(out.html.replaceAll(id, ""), (await see(null, NOWHERE)).html.replaceAll(NOWHERE, ""), "signed out, a right address looks like a wrong one");
  assert.deepEqual(await see("ben", id, { BZ_RUNTIME: "local" }), wrong);

  const c = (await choices("ana", "s_ana")).business;
  assert.ok(c.on && c.available && c.since);
  assert.match(c.who, /one person today/);
});

await step("members find it in Shared with me; nobody else does", async () => {
  const list = (await ask("ben", "GET", "with-me")).body.boards as Record<string, unknown>[];
  assert.deepEqual(list.map((b) => [b.title, b.by, b.url]), [["Spring sale plan", "Ana", "/buzzy/b/" + id]]);
  assert.ok(!JSON.stringify(list).includes("@"));
  for (const u of ["ana", "cat"]) assert.deepEqual((await ask(u, "GET", "with-me")).body.boards, [], u);
  // Someone whose name is an address is never shown by it.
  await member("dan", "ben");
  await board("s_dan", "dan", "Dan's list");
  const d = await yes("dan", "s_dan", "business");
  assert.ok(!(await see("ben", String(d.body.id))).html.includes("private.example"));
  assert.equal(((await ask("ben", "GET", "with-me")).body.boards as { by: string }[])[0]!.by, "A BeeZilla member");
});

await step("later changes stay private until Update, which keeps the address", async () => {
  await write("s_ana", "ana", "Second thoughts");
  assert.ok(!(await see("ben", id)).html.includes("Second thoughts"));
  assert.equal((await choices("ana", "s_ana")).business.on, true);
  const up = await yes("ana", "s_ana", "business");
  assert.equal(up.status, 200);
  assert.equal(up.body.id, id);
  assert.ok((await see("ben", id)).html.includes("Second thoughts"));
  const row = (await db.query("SELECT snapshot FROM buzzy_board_shares WHERE id = $1", [id])).rows[0] as { snapshot: unknown };
  assert.deepEqual((await choices("ana", "s_ana")).business.includes, includesOf(snapshotOf(row.snapshot)!), "what the panel lists is what the copy holds");
});

await step("someone who leaves the team, or was only invited, gets nothing from that moment", async () => {
  await db.query("UPDATE buzzy_team_members SET status = 'revoked', member_user_id = NULL WHERE id = 'tm_ana_ben'");
  assert.deepEqual(await see("ben", id), await see("ben", NOWHERE));
  assert.ok(!JSON.stringify((await ask("ben", "GET", "with-me")).body.boards).includes(id));
  await db.query("UPDATE buzzy_team_members SET status = 'invited', member_user_id = 'ben' WHERE id = 'tm_ana_ben'");
  assert.equal((await see("ben", id)).status, 404);
  await db.query("UPDATE buzzy_team_members SET status = 'active' WHERE id = 'tm_ana_ben'");
  assert.equal((await see("ben", id)).status, 200);
});

await step("Lockdown stops everything at once, and it stays off until a new yes", async () => {
  const link = (await pageShareRoute(sql, "ana", "POST", "", new URLSearchParams(), { board: "s_ana", confirm: true }, {})).body.share as { url: string };
  const world = String((await yes("ana", "s_ana", "world", WORLD)).body.id);
  const open = async () => [(await readPublicPage(sql, link.url.slice("/buzzy/p/".length))).status, (await see("ben", id)).status, (await see("cat", world, WORLD)).status];
  assert.deepEqual(await open(), [200, 200, 200]);
  await mode("ana", "lockdown");
  assert.deepEqual(await open(), [410, 404, 404]);
  for (const m of ["advocate", "open", "advocate"]) {
    await mode("ana", m);
    assert.deepEqual(await open(), [410, 404, 404], "back in " + m);
  }
  const c = await choices("ana", "s_ana", WORLD);
  for (const k of ["link", "business", "world"] as const) {
    assert.ok(!c[k].on && c[k].available, k);
    assert.match(c[k].share!.stopped, /Lockdown stopped it/);
  }
  const kept = (await db.query("SELECT bytes FROM buzzy_board_shares WHERE id = $1", [id])).rows[0] as { bytes: number };
  assert.ok(kept.bytes > 100, "pausing deletes nothing");
  await yes("ana", "s_ana", "business");
  assert.deepEqual(await open(), [410, 200, 404], "a yes turns on that one, no other");
  await yes("ana", "s_ana", "world", WORLD);
  await pageShareRoute(sql, "ana", "POST", "", new URLSearchParams(), { board: "s_ana", confirm: true }, {});
  assert.deepEqual(await open(), [200, 200, 200]);
});

await step("if stopping them fails, they are closed all the same, on the way in and on the way out", async () => {
  console.error = () => {};
  try {
    const broken = failing(/WITH links AS/);
    assert.equal((await setMode(broken, "ana", { mode: "lockdown" }, {})).status, 200, "Lockdown is on even so");
    assert.equal((await see("ben", id)).status, 404, "and what wasn't stopped is closed by the mode");
    await assert.rejects(setMode(broken, "ana", { mode: "advocate" }, {}), /simulated/);
    await assert.rejects(setMode(broken, "ana", { mode: "open", confirm: true }, {}), /simulated/);
    assert.equal((await choices("ana", "s_ana")).business.code, "privacy_lockdown", "still in Lockdown");
    assert.equal((await see("ben", id)).status, 404);
    await mode("ana", "advocate");
    assert.equal((await see("ben", id)).status, 404, "once out, it is still off");
    // The mode row can't be written after the shares were stopped: they stay stopped.
    await yes("ana", "s_ana", "business");
    await assert.rejects(setMode(failing(/INSERT INTO buzzy_privacy_mode/), "ana", { mode: "lockdown" }, {}), /simulated/);
    assert.equal((await see("ben", id)).status, 404);
    // The page itself can't be read.
    assert.equal((await readBoardPage(failing(/FROM buzzy_board_shares/), "ben", id, {})).status, 503);
    // The mode can't be read: nothing is on, nothing can be shared.
    const r = await boardShareRoute(failing(/SELECT mode, open_since/), "ana", "GET", "", new URLSearchParams("board=s_ana"), null, {});
    assert.ok((r.body.choices as ShareChoice[]).every((c) => !c.on && c.code === "mode_unread"));
  } finally { console.error = quiet; }
  await yes("ana", "s_ana", "business");
  assert.equal((await see("ben", id)).status, 200);
});

await step("a yes given in Open covers Open only; one given in Advocate covers both", async () => {
  await mode("ana", "open");
  const two = String((await yes("ana", "s_two", "business")).body.id);
  assert.deepEqual([(await see("ben", two)).status, (await see("ben", id)).status], [200, 200]);
  await yes("ana", "s_ana", "business");
  await mode("ana", "advocate");
  assert.deepEqual([(await see("ben", two)).status, (await see("ben", id)).status], [404, 200], "an update made in Open doesn't narrow the older yes");
  assert.equal((await ask("ben", "GET", "with-me")).body.boards instanceof Array, true);
  assert.ok(!JSON.stringify((await ask("ben", "GET", "with-me")).body).includes(two), "nor is it listed");
  assert.match((await choices("ana", "s_two")).business.share!.stopped, /while you were in Open/);
  await yes("ana", "s_two", "business");
  assert.equal((await see("ben", two)).status, 200);
});

await step("The world: refused while it is off, whatever is sent; found by everyone signed in when on", async () => {
  const before = await count("ana");
  assert.equal((await yes("ana", "s_two", "world")).body.code, "not_open_yet");
  assert.equal((await yes("ana", "s_two", "world", { BZ_SHARE_WORLD: "true" })).body.code, "not_open_yet");
  assert.equal((await ask("cat", "GET", "world")).body.code, "not_open_yet");
  assert.equal((await previewPage(sql, "ana", "s_two", "world", {})).status, 409);
  assert.equal(await count("ana"), before);
  const world = String((await yes("ana", "s_two", "world", WORLD)).body.id);
  const list = (await ask("cat", "GET", "world", undefined, "", WORLD)).body.boards as { id: string; by: string }[];
  assert.ok(list.some((b) => b.id === world && b.by === "Ana"));
  assert.ok((await ask("cat", "GET", "with-me", undefined, "", WORLD)).body.world);
  assert.deepEqual((await ask("cat", "GET", "with-me")).body.world, []);
  assert.equal((await see("cat", world, WORLD)).status, 200);
  assert.equal((await see("cat", world)).status, 404, "switched off again, it closes");
  assert.equal((await see(null, world, WORLD)).status, 401);
  await mode("cat", "lockdown");
  assert.equal((await ask("cat", "GET", "world", undefined, "", WORLD)).status, 403);
  assert.equal((await see("cat", world, WORLD)).status, 404);
});

await step("Stop empties the copy; nobody can stop someone else's; there is a limit", async () => {
  assert.equal((await ask("cat", "DELETE", id)).body.revoked, false);
  assert.equal((await see("ben", id)).status, 200);
  assert.equal((await ask("ana", "DELETE", id)).body.revoked, true);
  assert.equal((await see("ben", id)).status, 404);
  const row = (await db.query("SELECT snapshot, bytes FROM buzzy_board_shares WHERE id = $1", [id])).rows[0] as { snapshot: unknown; bytes: number };
  assert.deepEqual([row.snapshot, row.bytes], [{}, 0]);
  assert.equal((await ask("ana", "DELETE", id)).body.revoked, false);
  assert.notEqual((await yes("ana", "s_ana", "business")).body.id, id, "shared again, it has a new address");
  assert.equal((await ask("ana", "PATCH", "")).status, 405);
  assert.equal((await ask("ana", "GET", "nonsense")).status, 404);
  await person("eve", "Eve");
  await member("eve", "ben");
  for (let i = 0; i <= MAX_LIVE_SHARES; i++) {
    await board("s_eve" + i, "eve", "Board " + i);
    assert.equal((await yes("eve", "s_eve" + i, "business")).status, i < MAX_LIVE_SHARES ? 201 : 429);
  }
  assert.equal((await yes("eve", "s_eve0", "business")).status, 200, "updating one at the limit works");
});

await step("the account's export holds what it shared, and deleting the account removes it", async () => {
  const zip = await JSZip.loadAsync(await new Response((await buildExportBundle(sql, "ana")).stream).arrayBuffer());
  const lines = (await zip.file("board_shares.jsonl")!.async("string")).trim().split("\n").map((l) => JSON.parse(l) as { board_id: string; audience: string });
  assert.ok(lines.some((l) => l.board_id === "s_two" && l.audience === "world"));
  assert.ok(lines.every((l) => l.board_id !== "s_dan"), "never anyone else's");
  const had = await count("ana");
  const left = (await db.query("SELECT id FROM buzzy_board_shares WHERE user_id = 'ana' AND revoked_at IS NULL")).rows as { id: string }[];
  assert.equal((await deleteAccountData(sql, "ana")).buzzy_board_shares, had);
  for (const l of left) assert.equal((await see("ben", l.id, WORLD)).status, 404);
  assert.ok(await count("dan"));
});

await step("the migration comes off and goes on again; links that would reopen are turned off first", async () => {
  await db.exec(`INSERT INTO buzzy_page_shares (id, user_id, board_id, token, snapshot, made_in, paused_at) VALUES
    ('r1', 'x', 'a', 't1', '{"v":1}', 'open', NULL), ('r2', 'x', 'b', 't2', '{"v":1}', 'open', now()), ('r3', 'x', 'c', 't3', '{"v":1}', 'advocate', NULL)`);
  await db.exec(readFileSync("migrations/rollback/0111_buzzy_board_sharing.down.sql", "utf8"));
  const rows = (await db.query("SELECT id, revoked_at IS NULL AS live FROM buzzy_page_shares WHERE user_id = 'x' ORDER BY id")).rows;
  assert.deepEqual(rows, [{ id: "r1", live: true }, { id: "r2", live: false }, { id: "r3", live: false }]);
  for (let i = 0; i < 2; i++) await db.exec(readFileSync("migrations/0111_buzzy_board_sharing.sql", "utf8"));
  assert.equal(((await db.query("SELECT made_in FROM buzzy_page_shares WHERE id = 'r1'")).rows[0] as { made_in: string }).made_in, "open");
});

await db.close();
console.log("board sharing: all steps passed");
process.exit(0);
