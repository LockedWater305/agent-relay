/**
 * Checkup (docs/decisions/a-checkup-that-stays-here.md), on a real database with every migration: what
 * it finds and what it leaves alone, that it asks first, runs once a day with a standing yes and also in
 * Lockdown, keeps kinds and ids only, forgets what was fixed and everything after 30 days, says what it
 * couldn't read, and reaches nothing outside. Then the numbers of AI use, the hints, and the level.
 * How the page looks and works in a real browser is probe-checkup.mjs.
 *
 * Run: npx tsx scripts/test-sweep-checkup.ts   (run by run-sweep-tests.mjs)
 */
import { PGlite } from "@electric-sql/pglite";
import assert from "node:assert/strict";
import { createCipheriv, createHash, randomBytes } from "node:crypto";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import vm from "node:vm";

for (const k of ["BETTER_AUTH_SECRET", "AUTH_SECRET", "BZ_RUNTIME", "BZ_DATA_DIR", "BZ_CHAT_BASE_URL", "BZ_DEFAULT_PLAN"]) delete process.env[k];
process.env.BZ_KEY_SEAL_SECRET = "a-secret-of-this-test-alone-0123456789";
// Nothing here may ask another server for anything. If something tries, it is counted and refused.
let outside = 0;
globalThis.fetch = (async () => { outside++; throw new Error("no network in a checkup"); }) as typeof fetch;

const { KEEP_DAYS, KEY_SHAPES, LOOKS, checkupRoute, checkupView, dailyCheck, look } = await import("../src/lib/buzzy/checkup");
const { MOST_HINTS, cheaperHints, monthStart, useReport } = await import("../src/lib/buzzy/aiUse");
const { setApproval } = await import("../src/lib/buzzy/approvals");
const { deleteAccountData } = await import("../src/lib/buzzy/portability");
const { sealSecret, sealState } = await import("../src/lib/buzzy/userKeys");
type Sql = import("../src/lib/db").Sql;
type View = import("../src/lib/buzzy/checkup").CheckupView;
type HintFacts = import("../src/lib/buzzy/aiUse").HintFacts;

let pass = 0, fail = 0;
const ok = async (name: string, fn: () => Promise<void> | void) => {
  try { await fn(); pass++; console.log(`  ok   ${name}`); }
  catch (e) { fail++; console.log(`  FAIL ${name}: ${(e as Error).message}`); }
};
const read = (p: string) => readFileSync(p, "utf8");

const db = new PGlite();
for (const f of readdirSync("migrations").filter((n) => n.endsWith(".sql")).sort()) {
  try { await db.exec(read(join("migrations", f))); }
  catch (e) { console.error(`migration ${f} failed: ${(e as Error).message}`); process.exit(1); }
}
const sqlOver = (run: (text: string, params: unknown[]) => Promise<unknown[]>): Sql => {
  const sql = ((strings: TemplateStringsArray, ...values: unknown[]) => {
    let text = "";
    strings.forEach((s, i) => { text += s + (i < values.length ? "$" + (i + 1) : ""); });
    return run(text, values);
  }) as unknown as Sql;
  (sql as unknown as { query: unknown }).query = (text: string, params?: unknown[]) => run(text, params ?? []);
  return sql;
};
const plain = (text: string, params: unknown[]) => db.query(text, params).then((r) => r.rows as unknown[]);
const sql = sqlOver(plain);
/** The same database, in which every statement that matches fails. */
const broken = (re: RegExp) => sqlOver((text, params) => (re.test(text) ? Promise.reject(new Error("gone for a moment")) : plain(text, params)));

let n = 0;
const someone = async () => {
  const id = `ck-${++n}`;
  await db.query(`INSERT INTO "user" (id, name, email, "emailVerified", "createdAt", "updatedAt") VALUES ($1, $1, $1 || '@checkup.test', true, now(), now())`, [id]);
  return id;
};
const mode = (u: string, m: string) => db.query("INSERT INTO buzzy_privacy_mode (user_id, mode) VALUES ($1, $2) ON CONFLICT (user_id) DO UPDATE SET mode = EXCLUDED.mode", [u, m]);
const answer = async (u: string, category: string, a: string) => { const r = await setApproval(sql, u, category, { answer: a }); assert.equal(r.status, 200, JSON.stringify(r.body)); };
const press = async (u: string, s = sql): Promise<View> => { const r = await checkupRoute(s, u, "POST", ""); assert.equal(r.status, 200, JSON.stringify(r.body)); return r.body as unknown as View; };
const page = async (u: string, s = sql): Promise<View> => { const r = await checkupRoute(s, u, "GET", ""); assert.equal(r.status, 200, JSON.stringify(r.body)); return r.body as unknown as View; };
const kinds = (v: View) => v.check!.findings.map((f) => f.kind);
const row = async (u: string) => (await db.query<Record<string, unknown>>("SELECT * FROM buzzy_checkups WHERE user_id = $1", [u])).rows[0];
const PRINTED = "beezilla-dev-key-seal-not-for-prod";
const sealWith = (raw: string, secret: string) => {
  const iv = randomBytes(12), c = createCipheriv("aes-256-gcm", createHash("sha256").update("bz-user-ai-key:" + raw, "utf8").digest(), iv);
  const ct = Buffer.concat([c.update(secret, "utf8"), c.final()]);
  return ["v1", iv.toString("base64url"), c.getAuthTag().toString("base64url"), ct.toString("base64url")].join(".");
};
const SECRET = "sk-" + "Zq9x7Kp2Lm4".repeat(3);     // made up
const addKey = (u: string, sealed: string, url = "https://ai.example/v1", model: string | null = null) =>
  db.query("INSERT INTO buzzy_user_ai_keys (user_id, base_url, model, key_sealed, key_hint) VALUES ($1, $2, $3, $4, 'pX4z') ON CONFLICT (user_id) DO UPDATE SET base_url = EXCLUDED.base_url, model = EXCLUDED.model, key_sealed = EXCLUDED.key_sealed", [u, url, model, sealed]);
const addLink = (u: string, board: string, title: string, days = 1) =>
  db.query("INSERT INTO buzzy_page_shares (id, user_id, board_id, token, title, snapshot, created_at) VALUES ($1, $2, $3, $1, $4, '{}'::jsonb, now() - make_interval(days => $5::int))", [`ps-${u}-${board}`, u, board, title, days]);
const addJob = (u: string, id: string, name: string, more: { prompt?: string; result?: string | null; enabled?: boolean; cadence?: string } = {}) =>
  db.query("INSERT INTO buzzy_scheduled_jobs (id, user_id, name, prompt, cadence, last_result, enabled) VALUES ($1, $2, $3, $4, $5, $6, $7)", [id, u, name, more.prompt ?? "Write the summary", more.cadence ?? "weekly", more.result ?? null, more.enabled ?? true]);

console.log("\nCheckup: what it finds\n");

await ok("an account with nothing to find: nothing is found, and it says when it looked", async () => {
  const u = await someone();
  const before = await page(u);
  assert.equal(before.check, null, "nobody asked yet");
  const v = await press(u);
  assert.deepEqual([kinds(v), v.check!.unread, v.check!.byItself], [[], 0, false]);
  assert.ok(Math.abs(Date.now() - new Date(v.check!.at).getTime()) < 60_000);
  assert.ok(v.looksAt.length >= 8 && v.notLookedAt.length > 40);
});

await ok("a saved AI key: behind a printed secret, not opening, or going out unencrypted", async () => {
  const u = await someone();
  await addKey(u, sealSecret(SECRET));
  assert.deepEqual(kinds(await press(u)), [], "sealed with this install's own secret, to an https address");
  await addKey(u, sealWith(PRINTED, SECRET));
  assert.equal(sealState(sealWith(PRINTED, SECRET)), "printed");
  let v = await press(u);
  assert.deepEqual(kinds(v), ["key_printed"]);
  assert.deepEqual([v.check!.findings[0]!.weight, v.check!.findings[0]!.go, v.check!.findings[0]!.things[0]!.name], ["fix", { to: "key" }, "The key that ends in pX4z"]);
  await addKey(u, sealWith("the secret of another install", SECRET));
  assert.deepEqual(kinds(await press(u)), ["key_shut"]);
  await addKey(u, "not even sealed");
  assert.deepEqual(kinds(await press(u)), ["key_shut"]);
  for (const [url, plainText] of [["http://ai.example/v1", true], ["http://192.168.1.20:11434/v1", true], ["no address", true], ["http://localhost:11434/v1", false], ["http://127.0.0.1:1234", false], ["http://[::1]:1234", false], ["https://10.0.0.4/v1", false]] as const) {
    await addKey(u, sealSecret(SECRET), url);
    v = await press(u);
    assert.deepEqual(kinds(v), plainText ? ["key_plain"] : [], url);
  }
});

await ok("a key locked with a printed secret, where this BeeZilla has no secret of its own: says who can set one", async () => {
  const u = await someone(), had = process.env.BZ_KEY_SEAL_SECRET;
  await addKey(u, sealWith(PRINTED, SECRET));
  delete process.env.BZ_KEY_SEAL_SECRET;
  try { assert.match((await press(u)).check!.findings[0]!.why, /Whoever runs it can set BZ_KEY_SEAL_SECRET/); }
  finally { process.env.BZ_KEY_SEAL_SECRET = had; }
});

await ok("something that looks like a key in a flow, a recipe, an agent's notes or a repeating job; never the key itself", async () => {
  const u = await someone();
  await db.query("INSERT INTO buzzy_graphs (id, user_id, title, spec) VALUES ('g-clean', $1, 'Clean flow', '{\"nodes\":[{\"prompt\":\"ask nicely\"}]}'), ('g-key', $1, 'Invoice flow', $2::jsonb)", [u, JSON.stringify({ nodes: [{ prompt: `use ${SECRET} please` }] })]);
  await db.query("INSERT INTO buzzy_board_recipes (id, user_id, name, graph) VALUES ('r-key', $1, $2, '{}'::jsonb)", [u, "Poster " + SECRET]);
  await db.query("INSERT INTO buzzy_agents (id, user_id, creature, name, color, instructions) VALUES ('a-key', $1, 'bunny', 'Bill', '#112233', $2)", [u, "The token is ghp_" + "a1B2".repeat(10)]);
  await addJob(u, "j-key", "Monday numbers", { prompt: "Sign in with AKIAABCDEFGHIJKLMNOP", enabled: false });
  const v = await press(u);
  assert.deepEqual(kinds(v), ["key_in_notes"], "a paused job isn't one that goes on the web");
  const f = v.check!.findings[0]!;
  assert.match(f.title, /in 4 places$/);
  assert.deepEqual(f.things.map((t) => t.name).sort(), ["Bill", "Invoice flow", "Monday numbers", "One with a key in its name"]);
  assert.ok(f.things.some((t) => t.go && t.go.to === "page" && t.go.href === "/buzzy/orchestrate?graph=g-key"));
  assert.ok(!JSON.stringify(v).includes("Zq9x7") && !JSON.stringify(v).includes("a1B2") && !JSON.stringify(v).includes("AKIA"), "no key in the answer");
});

await ok("the shapes are the same as the key box's own check, and Postgres reads them the same way", async () => {
  const js = read("public/buzzy/key-check.js");
  const list = vm.runInNewContext("[" + /new RegExp\("\(\?:\^\|\[\^A-Za-z0-9_-\]\)\(\?:" \+ \[([\s\S]*?)\]\.join\("\|"\)/.exec(js)![1] + "]") as string[];
  assert.equal(KEY_SHAPES, "(?:^|[^A-Za-z0-9_-])(?:" + list.join("|") + ")");
  const samples = [SECRET, `{"k":"${SECRET}"}`, "risk-" + "a".repeat(30), "sk-short", "AIza" + "b".repeat(35), "AKIAABCDEFGHIJKLMNOP", "AKIAABCDEFGHIJKLMNOPQ", "ASIAABCDEFGHIJKLMNOP.", "xoxb-" + "1".repeat(24),
    "sk_live_" + "c".repeat(20), "rk_test_" + "c".repeat(20), "github_pat_" + "d".repeat(34), "AQ." + "e".repeat(24), "AQx" + "e".repeat(24), "hello there", "", "a mask-" + "q".repeat(25), "new\nline gsk_" + "f".repeat(22),
    "npm_" + "g".repeat(32), "123456789:AA" + "h".repeat(32), "-----BEGIN " + "RSA PRIVATE KEY-----", "postgres://app:" + "i".repeat(10) + "@db.example.com", "key-" + "0a".repeat(16), "https://example.com/a?b=c"];
  let hits = 0;
  for (const s of samples) {
    const pg = (await db.query<{ hit: boolean }>("SELECT $1::text ~ $2::text AS hit", [s, KEY_SHAPES])).rows[0]!.hit;
    assert.equal(pg, new RegExp(KEY_SHAPES).test(s), JSON.stringify(s));
    if (pg) hits++;
  }
  assert.ok(hits >= 14 && hits < samples.length, `${hits} hits`);
});

await ok("what is open to others: links to boards and documents, shared boards, and how old", async () => {
  const u = await someone();
  await addLink(u, "s-1", "Summer party", 40);
  await addLink(u, "s-2", "Budget", 2);
  await addLink(u, "s-off", "Turned off");
  await db.query("UPDATE buzzy_page_shares SET revoked_at = now() WHERE id = $1", [`ps-${u}-s-off`]);
  await addLink(u, "s-paused", "Stopped by Lockdown");
  await db.query("UPDATE buzzy_page_shares SET paused_at = now() WHERE id = $1", [`ps-${u}-s-paused`]);
  await db.query("INSERT INTO buzzy_board_shares (id, user_id, board_id, audience, title, snapshot, made_in) VALUES ('bs-1', $1, 's-3', 'business', 'Team plan', '{}'::jsonb, 'advocate'), ('bs-2', $1, 's-4', 'world', '', '{}'::jsonb, 'open')", [u]);
  await db.query("INSERT INTO buzzy_documents (id, user_id, title) VALUES ('d-1', $1, 'Offer for the roof'), ('d-2', $1, 'Old offer')", [u]);
  await db.query(`INSERT INTO buzzy_share_links (id, user_id, doc_id, version, token, expires_at) VALUES ('sl-1', $1, 'd-1', 1, 't-1', now() + interval '3 days'),
    ('sl-1b', $1, 'd-1', 2, 't-1b', now() + interval '5 days'), ('sl-2', $1, 'd-2', 1, 't-2', now() - interval '1 day')`, [u]);
  const v = await press(u);
  assert.deepEqual(kinds(v), ["links", "documents", "boards"]);
  const [links, documents, boards] = v.check!.findings;
  assert.equal(links!.title, "2 boards are open to anyone with the link");
  const day = new Date(Date.now() - 40 * 86_400_000).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
  assert.ok(links!.why.endsWith(`The oldest has been open since ${day}.`), links!.why);
  assert.deepEqual(links!.things.map((t) => [t.name, t.go]), [["Summer party", { to: "link", id: "s-1" }], ["Budget", { to: "link", id: "s-2" }]]);
  assert.deepEqual([documents!.title, documents!.things[0]!.go], ["1 document is open to anyone with the link", { to: "document", id: "d-1" }]);
  assert.deepEqual(boards!.things.map((t) => t.name), ["Team plan", "A board without a name"]);
  assert.ok(v.check!.findings.every((f) => f.weight === "look"));
});

await ok("who can get in: the team, servers and linked computers, and the ones nobody used for a while", async () => {
  const u = await someone();
  await db.query(`INSERT INTO buzzy_team_members (id, owner_user_id, email, role, status, invited_at, accepted_at) VALUES
    ('tm-1', $1, 'kim@team.test', 'admin', 'active', now(), now()), ('tm-2', $1, 'lee@team.test', 'member', 'invited', now() - interval '20 days', NULL),
    ('tm-3', $1, 'new@team.test', 'member', 'invited', now() - interval '2 days', NULL), ('tm-4', $1, 'gone@team.test', 'member', 'revoked', now(), now())`, [u]);
  const grant = (id: string, name: string | null, status: string, used: string | null, made = "now()") => db.query(
    `INSERT INTO device_grants (id, user_code, device_code_hash, status, client_name, user_id, created_at, expires_at, credential_last_used_at) VALUES ($1, $1, $1, $2, $3, $4, ${made}, now() + interval '5 minutes', ${used ?? "NULL"})`, [id, status, name, u]);
  await grant("dg-1", "Office server", "redeemed", "now()");
  await grant("dg-2", null, "redeemed", "now() - interval '120 days'", "now() - interval '200 days'");
  await grant("dg-3", "Revoked one", "revoked", "now()");
  await grant("dg-4", "Asked for", "pending", null);
  await db.query("INSERT INTO buzzy_sync_devices (id, user_id, name, token_hash, created_at) VALUES ('sd-1', $1, 'Laptop', 'th-1', now() - interval '100 days')", [u]);
  const v = await press(u);
  assert.deepEqual(kinds(v), ["team", "servers", "computers"]);
  const [team, servers, computers] = v.check!.findings;
  assert.match(team!.title, /^3 other people/);
  assert.match(team!.why, /One of them was invited more than two weeks ago and hasn't joined\.$/);
  assert.match(servers!.title, /^2 servers/);
  assert.deepEqual(servers!.things.map((t) => [t.name, !!t.stale]), [["A server without a name", true], ["Office server", false]]);
  assert.match(servers!.why, /One of them hasn't been used for 90 days\.$/);
  assert.match(computers!.why, /This one hasn't been seen for 90 days\.$/);
  assert.match(computers!.things[0]!.note, /not used yet$/);
});

await ok("Open, riskier things without asking, and repeating jobs that can go on the web", async () => {
  const u = await someone();
  await mode(u, "open");
  await setApproval(sql, u, "hive_buy", { answer: "general", limitHoney: 500 });
  await setApproval(sql, u, "hive_work", { answer: "dont_ask" });
  await answer(u, "hive_look", "dont_ask");
  await answer(u, "hive_offer", "never");
  await addJob(u, "jw-1", "Weekly news", {});
  const v = await press(u);
  assert.deepEqual(kinds(v), ["open_mode", "standing_yes", "jobs_web"]);
  const yes = v.check!.findings[1]!;
  assert.deepEqual(yes.things.map((t) => [t.name, t.note]), [["Buy with honey", "risk 6 of 10, up to 500 honey a month"], ["Do work for others", "risk 8 of 10, no limit set"]]);
  await mode(u, "lockdown");
  assert.deepEqual(kinds(await press(u)), ["standing_yes"], "in Lockdown a repeating job runs without the web");
});

await ok("a weakness comes before what somebody chose, and somebody else's things are never in it", async () => {
  const a = await someone(), b = await someone();
  await addLink(a, "x-1", "Mine");
  await addLink(b, "x-2", "Not mine");
  await addKey(a, sealWith(PRINTED, SECRET));
  assert.deepEqual(kinds(await press(a)), ["key_printed", "links"]);
  assert.ok(!JSON.stringify(await press(a)).includes("Not mine"));
});

console.log("\nCheckup: asking first, and what is kept\n");

await ok("without a yes the opening of BeeZilla looks at nothing and writes nothing", async () => {
  const u = await someone();
  await addLink(u, "q-1", "Party");
  for (const a of ["ask", "never"]) {
    await answer(u, "security_check", a);
    assert.deepEqual(await dailyCheck(sql, u), { ran: false, tell: 0 });
    assert.equal(await row(u), undefined, a);
  }
});

await ok("with a standing yes: once a day, also with twenty tabs at once, and it is counted in Approvals", async () => {
  const u = await someone();
  await addLink(u, "q-2", "Party");
  await answer(u, "security_check", "general");
  const runs = await Promise.all(Array.from({ length: 20 }, () => dailyCheck(sql, u)));
  assert.equal(runs.filter((r) => r.ran).length, 1);
  const again = await dailyCheck(sql, u);
  assert.deepEqual(again, { ran: false, tell: 1 }, "it keeps saying so until it is looked at");
  assert.equal((await db.query<{ used_count: number }>("SELECT used_count FROM buzzy_approvals WHERE user_id = $1 AND category = 'security_check'", [u])).rows[0]!.used_count, 1);
  assert.equal((await page(u)).check!.byItself, true);
  assert.equal((await checkupRoute(sql, u, "POST", "seen")).status, 200);
  assert.equal((await dailyCheck(sql, u)).tell, 0);
  await db.query("UPDATE buzzy_checkups SET checked_at = checked_at - interval '23 hours', daily_at = daily_at - interval '23 hours' WHERE user_id = $1", [u]);
  assert.equal((await dailyCheck(sql, u)).ran, false, "23 hours is not a day");
  // The next day: nothing new, so nothing is said. Another link, another day: that is said.
  const tomorrow = () => db.query("UPDATE buzzy_checkups SET checked_at = checked_at - interval '25 hours', daily_at = daily_at - interval '25 hours' WHERE user_id = $1", [u]);
  await tomorrow();
  assert.deepEqual(await dailyCheck(sql, u), { ran: true, tell: 0 });
  await addLink(u, "q-3", "Another party");
  await tomorrow();
  const third = await dailyCheck(sql, u);
  assert.equal(third.ran, true);
  assert.ok(third.tell > 0);
});

await ok("somebody who just pressed Check now isn't checked again the same day", async () => {
  const u = await someone();
  await answer(u, "security_check", "general");
  await press(u);
  assert.deepEqual(await dailyCheck(sql, u), { ran: false, tell: 0 });
});

await ok("\"don't ask\" checks and says nothing about it", async () => {
  const u = await someone();
  await addLink(u, "q-4", "Party");
  await answer(u, "security_check", "dont_ask");
  assert.deepEqual(await dailyCheck(sql, u), { ran: true, tell: 0 });
  assert.deepEqual(kinds(await page(u)), ["links"]);
});

await ok("Lockdown: it still runs, by a press and by itself, because it sends nothing", async () => {
  const u = await someone();
  await addKey(u, sealWith(PRINTED, SECRET));
  await mode(u, "lockdown");
  assert.deepEqual(kinds(await press(u)), ["key_printed"]);
  await db.query("DELETE FROM buzzy_checkups WHERE user_id = $1", [u]);
  await answer(u, "security_check", "general");
  assert.deepEqual(await dailyCheck(sql, u), { ran: true, tell: 1 });
  assert.equal((await page(u)).lockdown, true);
});

await ok("what is kept is kinds and ids: no name, no address, no word and no key", async () => {
  const u = await someone();
  await addLink(u, "w-1", "Divorce papers");
  await db.query("INSERT INTO buzzy_graphs (id, user_id, title, spec) VALUES ('g-w', $1, 'Secret flow', $2::jsonb)", [u, JSON.stringify({ k: SECRET })]);
  await db.query("INSERT INTO buzzy_team_members (id, owner_user_id, email, status) VALUES ('tm-w', $1, 'kim@private.test', 'active')", [u]);
  await press(u);
  const r = await row(u);
  assert.deepEqual(r!.found, [{ kind: "key_in_notes", ids: ["flow:g-w"] }, { kind: "links", ids: ["w-1"] }, { kind: "team", ids: ["tm-w"] }]);
  assert.doesNotMatch(JSON.stringify(r), /Divorce|Secret flow|private\.test|Zq9x7/);
});

await ok("fixed is gone at the next look, from the page and from the record; new things wait for a new check", async () => {
  const u = await someone();
  await addLink(u, "f-1", "One");
  await addLink(u, "f-2", "Two");
  await press(u);
  await addLink(u, "f-3", "Three");
  await db.query("UPDATE buzzy_page_shares SET revoked_at = now() WHERE id = $1", [`ps-${u}-f-1`]);
  const v = await page(u);
  assert.deepEqual(v.check!.findings[0]!.things.map((t) => t.name), ["Two"]);
  assert.deepEqual((await row(u))!.found, [{ kind: "links", ids: ["f-2"] }]);
  await db.query("UPDATE buzzy_page_shares SET revoked_at = now() WHERE user_id = $1", [u]);
  assert.deepEqual(kinds(await page(u)), []);
  assert.deepEqual((await row(u))!.found, []);
});

await ok(`after ${KEEP_DAYS} days it isn't shown, and anybody's next check deletes it`, async () => {
  const u = await someone(), other = await someone();
  await addLink(u, "o-1", "Old");
  await press(u);
  await db.query("UPDATE buzzy_checkups SET checked_at = now() - interval '29 days' WHERE user_id = $1", [u]);
  assert.deepEqual(kinds(await page(u)), ["links"]);
  await db.query("UPDATE buzzy_checkups SET checked_at = now() - interval '30 days' WHERE user_id = $1", [u]);
  assert.equal((await page(u)).check, null);
  await press(other);
  assert.equal(await row(u), undefined);
  assert.ok(await row(other));
});

await ok("a part that can't be read is said, never counted as clean, and isn't taken as fixed", async () => {
  const u = await someone();
  await addLink(u, "u-1", "Party");
  await addKey(u, sealWith(PRINTED, SECRET));
  const v = await press(u, broken(/FROM buzzy_team_members/));
  assert.deepEqual([kinds(v), v.check!.unread], [["key_printed", "links"], 1]);
  const later = await page(u, broken(/FROM buzzy_page_shares/));
  assert.deepEqual(kinds(later), ["key_printed"]);
  assert.equal(later.check!.unread, 2, "the team from before, and the links now");
  assert.deepEqual(((await row(u))!.found as { kind: string }[]).map((k) => k.kind), ["key_printed", "links"], "the links are still in the record");
});

await ok("it changes nothing it looks at", async () => {
  const u = await someone();
  await addLink(u, "n-1", "Party");
  await addKey(u, sealWith(PRINTED, SECRET));
  await answer(u, "security_check", "general");
  const wrote: string[] = [];
  const watched = sqlOver((text, params) => { if (/^\s*(INSERT|UPDATE|DELETE|ALTER|DROP|CREATE)/i.test(text)) wrote.push(/(?:INTO|UPDATE|FROM)\s+(\w+)/i.exec(text)![1]!); return plain(text, params); });
  await dailyCheck(watched, u);
  await press(u, watched);
  await page(u, watched);
  await checkupRoute(watched, u, "POST", "cheaper", {});
  await checkupRoute(watched, u, "POST", "seen");
  assert.deepEqual([...new Set(wrote)].sort(), ["buzzy_approvals", "buzzy_checkups"]);
});

console.log("\nCheckup: where AI use goes\n");

const NOW = new Date("2027-03-16T12:00:00Z");
let turn = 0;
const call = (u: string, at: string, model: string | null, cost: number | null, out: number | null = 500, more: { status?: string; scope?: string } = {}) =>
  db.query("INSERT INTO bz_usage_ledger (user_id, turn_id, occurred_at, model, prompt_tokens, completion_tokens, cost_usd, status, scope) VALUES ($1, $2, $3, $4, 100, $5, $6, $7, $8)", [u, `t-${++turn}`, at, model, out, cost, more.status ?? "ok", more.scope ?? null]);
const use = (u: string, at: string, scope: string, units: number, cost: number | null, code: string | null = null, status = "ok") =>
  db.query("INSERT INTO bz_usage (user_id, scope, units, status, code, cost_usd, created_at) VALUES ($1, $2, $3, $4, $5, $6, $7)", [u, scope, units, status, code, cost, at]);

await ok("this month by model and kind, once each, with what has no known price", async () => {
  const u = await someone();
  await call(u, "2027-03-02T10:00:00Z", "acme/big", 0.5);
  await call(u, "2027-03-03T10:00:00Z", "acme/big", 0.25);
  await call(u, "2027-03-03T11:00:00Z", "acme/small", null);
  await call(u, "2027-02-28T23:59:59Z", "acme/big", 9);       // last month
  await call(u, "2027-03-20T10:00:00Z", "acme/big", 9);       // after "now"
  await use(u, "2027-03-04T10:00:00Z", "image", 1, 0.04);
  await use(u, "2027-03-04T11:00:00Z", "image", 1, 0.04);
  await use(u, "2027-03-04T12:00:00Z", "image", 0, 0, null, "refused");
  await use(u, "2027-03-05T10:00:00Z", "music", 180, null);
  await use(u, "2027-03-05T11:00:00Z", "music", 60, 1, null, "failed");
  await use(u, "2027-03-05T10:00:00Z", "inference", 1, null);              // the daily limit's row of an answer above
  await use(u, "2027-03-05T10:00:00Z", "inference", 1, 0.5, "ask_agent");  // already a call above
  await use(u, "2027-03-05T10:00:00Z", "inference", 1, 0.1);               // a video book's planning
  const r = await useReport(sql, u, NOW);
  assert.deepEqual([r.calls, Math.round(r.cents!), r.unpriced], [3, 93, 2]);
  assert.deepEqual(r.kinds.map((k) => [k.name, k.count, k.cents === null ? null : Math.round(k.cents), k.unpriced]),
    [["big", "2 calls", 75, 0], ["small", "1 call", null, 1], ["Pictures", "2 pictures", 8, 0], ["Music", "3 minutes", null, 1], ["Video books", "1 step", 10, 0]]);
  // Flows and search words are counted (test-sweep-usage-outside-turns.ts), so the page doesn't say they aren't.
  assert.match(r.leftOut, /^Not counted here yet: .*check of a new AI key/);
  assert.doesNotMatch(r.leftOut, /flow|upload/);
  assert.equal(r.line, "3 AI calls so far this month. The ones with a known price come to $0.93, and 2 have none.");
});

await ok("an ordinary month is the same part of the months before, not the whole of them", async () => {
  const u = await someone();
  await call(u, "2027-03-02T10:00:00Z", "m", 0.1);
  assert.match((await useReport(sql, u, NOW)).compare, /no earlier month/);
  for (let i = 0; i < 6; i++) await call(u, `2027-02-0${i + 1}T10:00:00Z`, "m", 0.1);
  for (let i = 0; i < 9; i++) await call(u, `2027-02-2${i % 8}T10:0${i}:00Z`, "m", 0.1);   // later in the month than today
  await call(u, "2027-01-31T10:00:00Z", "m", 0.1);                                          // a month that began late
  await call(u, "2026-11-02T10:00:00Z", "m", 0.1);                                          // too long ago
  const r = await useReport(sql, u, NOW);
  assert.deepEqual([r.usualCalls, r.months], [3, 2]);
  assert.equal(r.compare, "By this day you had 3 calls in an ordinary month (the average of 2).");
  assert.equal(monthStart(new Date("2027-01-31T23:00:00Z"), 3).toISOString(), "2026-10-01T00:00:00.000Z");
});

const facts = (more: Partial<HintFacts> = {}): HintFacts => ({ ownModel: "acme/big", models: [{ model: "acme/big", calls: 40, short: 25, shortPriced: 25, shortCents: 100 }], jobs: [], ...more });

await ok("a hint is only given for what the numbers show, and carries its number", async () => {
  const [h] = cheaperHints(facts());
  assert.equal(h!.text, "25 of 40 calls to big this month brought back a short answer (120 tokens or fewer). They cost $1.00. If a smaller model does for questions like those, you could name one with your key.");
  assert.deepEqual(h!.go, { to: "key" });
  const model = facts().models[0]!;
  assert.deepEqual(cheaperHints(facts({ ownModel: null })), [], "no model of their own to change");
  assert.deepEqual(cheaperHints(facts({ ownModel: "acme/other" })), []);
  assert.deepEqual(cheaperHints(facts({ models: [{ ...model, short: 9, shortPriced: 9 }] })), [], "too few");
  assert.deepEqual(cheaperHints(facts({ models: [{ ...model, shortCents: 20 }] })), [], "already cheap: under a cent each");
  assert.deepEqual(cheaperHints(facts({ models: [{ ...model, shortPriced: 0, shortCents: null }] })), [], "no price known, so nobody can call it dear");
  assert.match(cheaperHints(facts({ models: [{ ...model, shortPriced: 20 }] }))[0]!.text, /The 20 with a known price cost \$1\.00\./);

  const job = { name: "Weekly news", cadence: "weekly", failed: false, drafts: 0, approved: 0 };
  const only = (j: Partial<typeof job>) => cheaperHints({ ownModel: null, models: [], jobs: [{ ...job, ...j }] });
  assert.deepEqual(only({ drafts: 2 }), []);
  assert.deepEqual(only({ drafts: 8, approved: 1 }), [], "one of them was used");
  assert.match(only({ drafts: 8 })[0]!.text, /^"Weekly news" made 8 drafts in the last 90 days, and none of them was approved\. It runs every week\./);
  assert.match(only({ failed: true, drafts: 8 })[0]!.text, /^The last run failed for 1 of your 1 repeating job: "Weekly news"\. It tries again/);
  assert.equal(only({ failed: true, drafts: 8 }).length, 1, "one job, one hint");
  const all = cheaperHints({ ...facts(), jobs: [{ ...job, failed: true }, ...Array.from({ length: 6 }, (_, i) => ({ ...job, name: `Job ${i}`, drafts: 3 + i }))] });
  assert.equal(all.length, MOST_HINTS);
  assert.deepEqual(all.map((x) => x.id), ["short_answers", "job_failed", "drafts_waiting"]);
  for (const x of all) { assert.match(x.text, /\d/); assert.match(x.text, /could/); assert.doesNotMatch(x.text, /will save|cheaper for you|always|guarantee/i); }
});

await ok("the same from the database: failed runs, drafts nobody used, and never the words of an error", async () => {
  const u = await someone();
  await addKey(u, sealSecret(SECRET), "https://ai.example/v1", "acme/big");
  const now = new Date();
  for (let i = 0; i < 12; i++) await call(u, now.toISOString(), "acme/big", 0.05, 40);
  await call(u, now.toISOString(), "acme/big", 0.5, 4000);
  await call(u, now.toISOString(), "acme/big", 5, 3, { status: "error" });
  await addJob(u, "h-1", "Broken one", { result: "run failed: the bill of Mrs Smith", cadence: "daily" });
  await addJob(u, "h-2", "Unread one", { result: "draft created: x" });
  await addJob(u, "h-3", "Used one", { result: "draft created: x" });
  const draft = (id: string, source: string, data: object = {}, status = "Draft ready") => db.query("INSERT INTO buzzy_jobs (id, user_id, title, status, data) VALUES ($1, $2, 'x', $3, $4::jsonb)", [id, u, status, JSON.stringify({ source_schedule: source, approved: false, ...data })]);
  for (let i = 0; i < 4; i++) { await draft(`dr-${i}`, "h-2"); await draft(`du-${i}`, "h-3"); }
  await draft("du-ok", "h-3", { approved: true });
  const r = await checkupRoute(sql, u, "POST", "cheaper", {});
  const hints = r.body.hints as { id: string; text: string }[];
  assert.deepEqual([r.status, r.body.looked, hints.map((x) => x.id)], [200, true, ["short_answers", "job_failed", "drafts_waiting"]]);
  assert.match(hints[0]!.text, /^12 of 13 calls to big .* They cost \$0\.60\./);
  assert.match(hints[1]!.text, /1 of your 3 repeating jobs: "Broken one"/);
  assert.match(hints[2]!.text, /^"Unread one" made 4 drafts/);
  assert.doesNotMatch(JSON.stringify(r.body), /Mrs Smith/);
  await db.query("INSERT INTO buzzy_documents (id, user_id, job_id, title, accepted_version) VALUES ('d-h', $1, 'dr-0', 'x', 1)", [u]);
  assert.equal(((await checkupRoute(sql, u, "POST", "cheaper", {})).body.hints as unknown[]).length, 2, "accepted as a document counts as used");
});

await ok("a cheaper way is looked for at a press, or by itself only with a standing yes, also in Lockdown", async () => {
  const u = await someone();
  await addJob(u, "s-1", "Broken", { result: "run threw: x" });
  const ask = async (body: unknown) => (await checkupRoute(sql, u, "POST", "cheaper", body)).body;
  assert.deepEqual(await ask({ standing: true }), { ok: true, looked: false, hints: [] });
  assert.equal((await ask({})).looked, true);
  await answer(u, "cheaper_way", "general");
  await mode(u, "lockdown");
  assert.equal(((await ask({ standing: true })).hints as unknown[]).length, 1);
  await answer(u, "cheaper_way", "never");
  assert.equal((await ask({ standing: true })).looked, false);
});

console.log("\nCheckup: what BeeZilla may spend, and what it did\n");

await ok("the level, what background work used, and why there is no room now", async () => {
  const u = await someone();
  let b = (await page(u)).background!;
  assert.deepEqual([b.level, b.usedCents, b.room, b.used], [null, 0, { cents: 0, why: "no_level" }, "Background work used $0.00 this month. Nothing spends it yet."]);
  await db.query("INSERT INTO buzzy_setup (user_id, level) VALUES ($1, 7)", [u]);
  b = (await page(u)).background!;
  assert.deepEqual([b.line, b.room.why], ["You chose at most 7 percent of the AI use you pay for each month.", "small"]);
  assert.match(b.plan, /Free plan/);
  await db.query("INSERT INTO bz_entitlements (user_id, plan, plan_until) VALUES ($1, 'pro', now() + interval '3 days')", [u]);
  b = (await page(u)).background!;
  assert.equal(b.room.why, "value_unread", "what a plan costs isn't written down here, and it isn't guessed");
  assert.match(b.plan, /Your BeeZilla plan is Pro, paid through \w+ \d+\./);
  await db.query("UPDATE bz_entitlements SET plan_until = now() - interval '1 day' WHERE user_id = $1", [u]);
  assert.match((await page(u)).background!.plan, /Free plan/, "a plan that ran out");
  await addKey(u, sealSecret(SECRET));
  assert.equal((await page(u)).background!.room.why, "value_unread");
  const lastMonth = new Date(monthStart(new Date()).getTime() - 5 * 86_400_000).toISOString();
  await call(u, lastMonth, "m", 80);
  assert.equal((await page(u)).background!.room.why, "no_amount", "an own key, an ordinary month of $80, and no amount in dollars");
  await mode(u, "lockdown");
  assert.equal((await page(u)).background!.room.why, "lockdown");
});

await ok("background use is read from the ledger, and a call without a price makes it unreadable, not free", async () => {
  const u = await someone();
  await call(u, new Date().toISOString(), "m", 0.12, 10, { scope: "background" });
  let b = (await page(u)).background!;
  assert.equal(b.used, "Background work used $0.12 this month.");
  await call(u, new Date().toISOString(), "m", null, 10, { scope: "background" });
  b = (await page(u)).background!;
  assert.deepEqual([b.usedCents, b.used], [null, "What background work used this month couldn't be read."]);
});

await ok("lately: the last check, the Hive's notes and the memory tidy, newest first; nothing from the Hive in Lockdown", async () => {
  const u = await someone();
  assert.deepEqual((await page(u)).lately, []);
  await db.query("INSERT INTO buzzy_hive_installs (id, user_id, hive, kind) VALUES ('hi-1', $1, 'practice:x', 'person')", [u]);
  await db.query("INSERT INTO buzzy_hive_notes (user_id, install_id, line, created_at) VALUES ($1, 'hi-1', 'Looked in the Hive for logos.', now() - interval '1 hour')", [u]);
  await db.query("INSERT INTO buzzy_brain_tidy (user_id, tidied_at, moved) VALUES ($1, now() - interval '2 hours', 3)", [u]);
  const lines = (await press(u)).lately!.map((l) => l.line);
  assert.deepEqual(lines, ["Checked for weak spots, when you asked: nothing left to look at.", "Looked in the Hive for logos.", "Tidied your memory: put 3 things in a folder."]);
  await mode(u, "lockdown");
  assert.ok(!(await page(u)).lately!.some((l) => /Hive/.test(l.line)));
});

await ok("one part of the page that can't be read leaves the others", async () => {
  const u = await someone();
  const v = await checkupView(broken(/FROM bz_usage/), u);
  assert.deepEqual([v.use, v.background === null || v.background.usedCents === null, Array.isArray(v.lately)], [null, true, true]);
});

console.log("\nCheckup: the way in, and staying here\n");

await ok("the routes: signed in, the right method, and a broken database is one plain sentence", async () => {
  const u = await someone();
  for (const [who, method, rest, status, code] of [["", "GET", "", 401, "signed_out"], ["", "POST", "daily", 401, "signed_out"], [u, "PUT", "", 405, "method_not_allowed"], [u, "GET", "daily", 405, "method_not_allowed"],
    [u, "DELETE", "", 405, "method_not_allowed"], [u, "GET", "more", 404, "not_found"], [u, "POST", "a/b", 404, "not_found"]] as const) {
    const r = await checkupRoute(sql, who, method, rest);
    assert.deepEqual([r.status, r.body.code], [status, code], `${method} ${rest}`);
  }
  const r = await checkupRoute(broken(/buzzy_checkups/), u, "POST", "");
  assert.deepEqual([r.status, r.body.code], [503, "unavailable"]);
  assert.doesNotMatch(String(r.body.error), /gone for a moment/);
  const vite = read("vite.config.ts"), nitro = read("src/lib/buzzy/checkup.nitro.ts");
  for (const route of ["/api/buzzy/checkup", "/api/buzzy/checkup/**"]) assert.ok(vite.indexOf(`route: "${route}"`) > 0 && vite.indexOf(`route: "${route}"`) < vite.indexOf('route: "/api/buzzy/**"'), route);
  assert.match(nitro, /refuseOtherSite\(method, headers\)/);
  assert.match(read("src/lib/buzzy/pages.nitro.ts"), /"checkup"/);
});

await ok("the answer has every field the page reads, by the same name", async () => {
  const u = await someone();
  await addLink(u, "sh-1", "Party");
  await addJob(u, "sh-j", "Broken", { result: "run failed: x" });
  await call(u, new Date().toISOString(), "acme/big", 0.5);
  const v = await press(u), js = read("public/buzzy/checkup.js");
  const has = (o: object, letter: string, more: string[] = []) => {
    const asked = [...new Set([...js.matchAll(new RegExp(`(?<![\\w.$])${letter}\\.([a-zA-Z]+)`, "g"))].map((m) => m[1]!))].filter((k) => !more.includes(k));
    assert.ok(asked.length, letter);
    for (const k of asked) assert.ok(k in o, `${letter}.${k}`);
  };
  has(v, "data", ["ok"]);
  has(v.check!, "data\\.check");
  has(v.check!.findings[0]!, "f");
  has(v.use!, "u");
  has(v.use!.kinds[0]!, "k");
  has(v.background!, "b", ["type", "setAttribute", "addEventListener", "textContent"]);
  assert.deepEqual(Object.keys(v.answers).sort(), ["cheaper_way", "security_check"]);
  assert.deepEqual(Object.keys(v.lately![0]!).sort(), ["at", "line"]);
  assert.deepEqual(Object.keys(((await checkupRoute(sql, u, "POST", "cheaper", {})).body.hints as object[])[0]!).sort(), ["go", "id", "label", "text"]);
  // Every place a finding or a hint can lead to is one the page can open.
  const places = [...new Set([...read("src/lib/buzzy/aiUse.ts").matchAll(/export type Go = ([^;]*(?:;[^;]*)*?);\n/g)].flatMap((m) => [...m[1]!.matchAll(/"([a-z]+)"/g)].map((x) => x[1]!)))];
  assert.deepEqual(places.sort(), ["board", "document", "key", "link", "mode", "page", "team"]);
  for (const p of places) assert.ok(js.includes(`to.to === "${p}"`), p);
});

await ok("it reaches nothing outside: no request was made, and its code has nothing to make one with", () => {
  assert.equal(outside, 0);
  const files = ["checkup.ts", "aiUse.ts", "backgroundRoom.ts"].map((f) => read("src/lib/buzzy/" + f));
  for (const s of files) assert.doesNotMatch(s.replace(/\/\*[\s\S]*?\*\//g, ""), /\bfetch\s*\(|from "\.\/(llm|pricing|browser|website|search|hive[\w/]*|agentTalk|whiteboards)"|resolvesPublic|ownKeyFor|overrideFor|node:(net|http|https|dns)/);
});

await ok("its findings go nowhere else: only its own route reads them, and only its own page shows them", () => {
  const all = (d: string): string[] => readdirSync(d).flatMap((x) => { const p = join(d, x); return statSync(p).isDirectory() ? all(p) : [p]; });
  const src = all("src").filter((p) => /\.tsx?$/.test(p)).map((p) => p.split("\\").join("/"));
  assert.deepEqual(src.filter((p) => /from "\.\/checkup"|buzzy\/checkup"/.test(read(p))), ["src/lib/buzzy/checkup.nitro.ts"]);
  assert.deepEqual(src.filter((p) => /buzzy_checkups/.test(read(p))).sort(), ["src/lib/buzzy/checkup.ts", "src/lib/buzzy/portability.ts"]);
  const pages = all("public/buzzy").filter((p) => /\.(js|html)$/.test(p) && /api\/buzzy\/checkup/.test(read(p))).map((p) => p.split("\\").join("/")).sort();
  assert.deepEqual(pages, ["public/buzzy/checkup.js", "public/buzzy/nav.js"]);
  assert.doesNotMatch(read("public/buzzy/checkup.js"), /data-bz-card|draggable|x-beezilla-card/, "a weak spot is no card for the Idea Board");
});

await ok("the words: plain, no promise, no guarantee of safety", () => {
  const thing = { id: "x", name: "X", note: "open since May 1, 2026", go: { to: "team" as const } };
  for (const l of LOOKS) for (const count of [1, 3]) {
    const w = l.words(Array.from({ length: count }, () => ({ ...thing, stale: true })));
    for (const s of [w.title, w.why, w.label]) assert.doesNotMatch(s, /\balways\b|guarantee|anonymous|will save|100%|\bsecure\b|you are safe|undefined|null/i, `${l.id}: ${s}`);
    assert.ok(w.title.length < 90 && w.why.length < 330, l.id);
    assert.ok(count > 1 || !/^1 \w+ (are|have)\b/.test(w.title), w.title);
  }
});

await ok("it goes with the account, its export says when and how many but not which, and the rollback works", async () => {
  const u = await someone();
  await addLink(u, "del-1", "Party");
  await press(u);
  assert.equal((await deleteAccountData(sql, u)).buzzy_checkups, 1);
  assert.equal(await row(u), undefined);
  const src = read("src/lib/buzzy/portability.ts"), at = src.indexOf('csv("checkup.csv"'), part = src.slice(at, at + 600);
  assert.ok(at > 0);
  assert.match(part, /jsonb_array_length\(found\) AS kinds FROM buzzy_checkups/);
  // The statement itself, on a row of somebody's.
  const v = await someone();
  await addLink(v, "exp-1", "Party");
  await press(v);
  const text = /rows\(`([\s\S]*?)`/.exec(part)![1]!;
  assert.deepEqual((await db.query<Record<string, unknown>>(text, [v, "", 1])).rows.map((r) => [r.user_id, r.by_itself, r.kinds]), [[v, false, 1]]);
  assert.deepEqual((await db.query(text, [v, v, 1])).rows, []);
  await db.exec(read("migrations/0114_buzzy_checkups.sql"));   // twice is fine
  assert.ok(await row(v));
  await db.exec(read("migrations/rollback/0114_buzzy_checkups.down.sql"));
  assert.deepEqual((await look(sql, v)).unread, []);
  const gone = await db.query<{ t: string | null }>("SELECT to_regclass('buzzy_checkups')::text AS t");
  assert.equal(gone.rows[0]!.t, null);
});

console.log(`\ncheckup: ${pass} passed, ${fail} failed\n`);
process.exit(fail ? 1 : 0);
