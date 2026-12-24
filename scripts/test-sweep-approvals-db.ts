/**
 * What BeeZilla may do without asking (src/lib/buzzy/approvals.ts), on a real database with every
 * migration: a standing yes is counted as it is used, two steps at once can't both take the last
 * place, what didn't happen is handed back, saying yes again doesn't start the month over, Lockdown
 * pauses all of it, and when anything breaks BeeZilla asks.
 *
 * Run: npx tsx scripts/test-sweep-approvals-db.ts   (run by run-sweep-tests.mjs)
 */
import { PGlite } from "@electric-sql/pglite";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import {
  alwaysYes, approvalsRoute, decide, giveBack, listApprovals, setApproval, type Item,
} from "../src/lib/buzzy/approvals";
import type { Sql } from "../src/lib/db";

let pass = 0;
let fail = 0;
const ok = async (name: string, fn: () => Promise<void> | void) => {
  try { await fn(); pass++; console.log(`  ok   ${name}`); }
  catch (e) { fail++; console.log(`  FAIL ${name}: ${(e as Error).message}`); }
};

const db = new PGlite();
const dir = join(process.cwd(), "migrations");
for (const f of readdirSync(dir).filter((n) => n.endsWith(".sql")).sort()) {
  try { await db.exec(readFileSync(join(dir, f), "utf8")); }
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

let n = 0;
const someone = () => `ap-${++n}`;
const mode = (user: string, m: string) =>
  db.query(`INSERT INTO buzzy_privacy_mode (user_id, mode) VALUES ($1, $2) ON CONFLICT (user_id) DO UPDATE SET mode = EXCLUDED.mode`, [user, m]);
const used = async (user: string, category: string) =>
  (await db.query<{ used_honey: number; used_count: number }>(
    "SELECT used_honey, used_count FROM buzzy_approvals WHERE user_id = $1 AND category = $2", [user, category])).rows[0];
const set = async (user: string, category: string, body: unknown): Promise<Item> => {
  const r = await setApproval(sql, user, category, body);
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return r.body.item as Item;
};
const verdict = async (user: string, category: string, honey?: number) => (await decide(sql, user, category, { honey })).verdict;

console.log("\nApprovals: on a database\n");

await ok("nothing stored: asked, and nothing is written", async () => {
  const u = someone();
  assert.deepEqual(await decide(sql, u, "hive_look"), { verdict: "ask", tell: false });
  assert.equal(await verdict(u, "no_such_thing"), "ask");
  assert.equal(await used(u, "hive_look"), undefined);
});

await ok("a yes goes and is counted; only one of the two kinds is told afterwards", async () => {
  const u = someone();
  await set(u, "hive_look", { answer: "general" });
  await set(u, "hive_seek", { answer: "dont_ask" });
  const told = await decide(sql, u, "hive_look");
  assert.equal(told.verdict, "go_and_tell");
  assert.equal(told.tell, true);
  assert.match(told.month ?? "", /^\d{4}-\d{2}-01$/);
  const quiet = await decide(sql, u, "hive_seek");
  assert.equal(quiet.verdict, "go");
  assert.equal(quiet.tell, false);
  assert.deepEqual(await used(u, "hive_look"), { used_honey: 0, used_count: 1 });
  assert.equal(await verdict(someone(), "hive_look"), "ask", "somebody else's yes is not theirs");
});

await ok("never is no", async () => {
  const u = someone();
  await set(u, "hive_look", { answer: "never" });
  await set(u, "real_money", { answer: "never" });
  assert.equal(await verdict(u, "hive_look"), "no");
  assert.equal(await verdict(u, "real_money"), "no");
});

await ok("honey: up to the limit, and a step that doesn't fit is asked and not counted", async () => {
  const u = someone();
  await set(u, "hive_buy", { answer: "dont_ask", limitHoney: 50 });
  assert.equal(await verdict(u, "hive_buy", 30), "go");
  assert.equal(await verdict(u, "hive_buy", 21), "ask");
  assert.deepEqual(await used(u, "hive_buy"), { used_honey: 30, used_count: 1 });
  assert.equal(await verdict(u, "hive_buy", 20), "go");
  assert.equal(await verdict(u, "hive_buy", 1), "ask");
  assert.equal(await verdict(u, "hive_buy"), "ask", "no price said");
  assert.deepEqual(await used(u, "hive_buy"), { used_honey: 50, used_count: 2 });
});

await ok("twenty at once with honey for three: exactly three go", async () => {
  const u = someone();
  await set(u, "hive_buy", { answer: "general", limitHoney: 35 });
  const all = await Promise.all(Array.from({ length: 20 }, () => verdict(u, "hive_buy", 10)));
  assert.equal(all.filter((v) => v === "go_and_tell").length, 3);
  assert.equal(all.filter((v) => v === "ask").length, 17);
  assert.deepEqual(await used(u, "hive_buy"), { used_honey: 30, used_count: 3 });
});

await ok("twenty at once with a count of three: exactly three go", async () => {
  const u = someone();
  await set(u, "hive_work", { answer: "dont_ask", limitCount: 3 });
  const all = await Promise.all(Array.from({ length: 20 }, () => verdict(u, "hive_work", 10)));
  assert.equal(all.filter((v) => v === "go").length, 3);
  assert.equal(all.filter((v) => v === "ask").length, 17);
  assert.deepEqual(await used(u, "hive_work"), { used_honey: 0, used_count: 3 });
});

/** Runs something between what decide() read and what it counts: the worst moment there is. */
const interrupted = (between: () => Promise<unknown>): Sql => {
  let done = false;
  return sqlOver(async (text, params) => {
    if (!done && /^\s*UPDATE buzzy_approvals/i.test(text)) { done = true; await between(); }
    return plain(text, params);
  });
};

await ok("the last place goes to somebody else in between: asked", async () => {
  const u = someone();
  await set(u, "hive_work", { answer: "dont_ask", limitCount: 1 });
  const slow = interrupted(async () => assert.equal(await verdict(u, "hive_work"), "go"));
  assert.equal((await decide(slow, u, "hive_work")).verdict, "ask");
  assert.deepEqual(await used(u, "hive_work"), { used_honey: 0, used_count: 1 });
});

await ok("Lockdown, never or another answer in between: nothing goes and nothing is counted", async () => {
  const cases: [string, (u: string) => Promise<unknown>][] = [
    ["paused", (u) => mode(u, "lockdown")],
    ["no", (u) => set(u, "hive_look", { answer: "never" })],
    ["ask", (u) => set(u, "hive_look", { answer: "ask" })],
    ["ask", (u) => set(u, "hive_look", { answer: "general" })],
  ];
  for (const [want, change] of cases) {
    const u = someone();
    await set(u, "hive_look", { answer: "dont_ask" });
    assert.equal((await decide(interrupted(() => change(u)), u, "hive_look")).verdict, want);
    assert.equal((await used(u, "hive_look"))?.used_count, 0);
  }
});

await ok("handing back: the place is free again, and never below nothing", async () => {
  const u = someone();
  await set(u, "hive_buy", { answer: "dont_ask", limitHoney: 20 });
  const d = await decide(sql, u, "hive_buy", { honey: 20 });
  assert.equal(await verdict(u, "hive_buy", 20), "ask");
  assert.equal(await giveBack(sql, u, "hive_buy", { honey: 20, month: d.month }), true);
  assert.deepEqual(await used(u, "hive_buy"), { used_honey: 0, used_count: 0 });
  assert.equal(await giveBack(sql, u, "hive_buy", { honey: 20 }), true);
  assert.deepEqual(await used(u, "hive_buy"), { used_honey: 0, used_count: 0 });
  assert.equal(await verdict(u, "hive_buy", 20), "go");
  assert.equal(await giveBack(sql, u, "hive_look"), false, "nothing stored");
  assert.equal(await giveBack(sql, u, "no_such_thing"), false);
});

await ok("a new month starts from nothing, and last month's step is not handed back to it", async () => {
  const u = someone();
  await set(u, "hive_buy", { answer: "dont_ask", limitHoney: 50 });
  await db.query("UPDATE buzzy_approvals SET used_month = DATE '2020-01-01', used_honey = 50, used_count = 7 WHERE user_id = $1", [u]);
  assert.equal(await giveBack(sql, u, "hive_buy", { honey: 10 }), false);
  assert.deepEqual(await used(u, "hive_buy"), { used_honey: 50, used_count: 7 });
  const item = (await listApprovals(sql, u)).body.items as Item[];
  assert.deepEqual(item.find((i) => i.id === "hive_buy")?.limit, { honey: 50, count: null, usedHoney: 0, usedCount: 0 });
  assert.equal(await verdict(u, "hive_buy", 40), "go");
  assert.deepEqual(await used(u, "hive_buy"), { used_honey: 40, used_count: 1 });
  assert.equal(await giveBack(sql, u, "hive_buy", { honey: 40, month: "2020-01-01" }), false);
  assert.deepEqual(await used(u, "hive_buy"), { used_honey: 40, used_count: 1 });
});

await ok("a new month and twenty at once: still exactly three", async () => {
  const u = someone();
  await set(u, "hive_work", { answer: "dont_ask", limitCount: 3 });
  await db.query("UPDATE buzzy_approvals SET used_month = DATE '2020-01-01', used_count = 3 WHERE user_id = $1", [u]);
  const all = await Promise.all(Array.from({ length: 20 }, () => verdict(u, "hive_work")));
  assert.equal(all.filter((v) => v === "go").length, 3);
});

await ok("saying yes again, or no and then yes, doesn't start the month over", async () => {
  const u = someone();
  await set(u, "hive_buy", { answer: "general", limitHoney: 50 });
  assert.equal(await verdict(u, "hive_buy", 45), "go_and_tell");
  await set(u, "hive_buy", { answer: "general", limitHoney: 50 });
  assert.equal(await verdict(u, "hive_buy", 10), "ask");
  const off = await set(u, "hive_buy", { answer: "ask" });
  assert.equal(off.answer, "ask");
  assert.equal(await verdict(u, "hive_buy", 1), "ask");
  const again = await set(u, "hive_buy", { answer: "dont_ask", limitHoney: 50 });
  assert.deepEqual(again.limit, { honey: 50, count: null, usedHoney: 45, usedCount: 1 });
  assert.equal(await verdict(u, "hive_buy", 6), "ask");
  await set(u, "hive_buy", { answer: "dont_ask", limitHoney: 60 });
  assert.equal(await verdict(u, "hive_buy", 15), "go", "a higher limit leaves the difference");
  await set(u, "hive_buy", { answer: "dont_ask", limitHoney: 10 });
  assert.equal(await verdict(u, "hive_buy", 1), "ask", "a lower one than what is used");
});

await ok("Lockdown: everything is paused, the answers stay, and they work again after it", async () => {
  const u = someone();
  await set(u, "hive_look", { answer: "dont_ask" });
  await mode(u, "lockdown");
  for (const c of ["hive_look", "hive_buy", "real_money", "no_such_thing"]) assert.equal(await verdict(u, c, 1), "paused", c);
  assert.equal((await used(u, "hive_look"))?.used_count, 0);
  const list = await listApprovals(sql, u);
  assert.equal(list.status, 200);
  assert.equal(list.body.paused, true);
  const items = list.body.items as Item[];
  assert.equal(items.length, 18);
  assert.deepEqual(items.filter((i) => !i.paused).map((i) => i.id), ["cheaper_way", "security_check"], "the two that send nothing anywhere");
  assert.deepEqual(items.filter((i) => i.staysHere).map((i) => i.id), ["cheaper_way", "security_check"]);
  assert.equal(await verdict(u, "security_check"), "ask", "going on in Lockdown is no yes");
  await set(u, "security_check", { answer: "general" });
  assert.equal(await verdict(u, "security_check"), "go_and_tell");
  assert.equal((await used(u, "security_check"))?.used_count, 1);
  assert.equal(items.find((i) => i.id === "hive_look")?.answer, "dont_ask");
  assert.equal(list.body.unread, false);
  // A mode that can't be read pauses everything as well, and says that it is that.
  const broken = ((strings: TemplateStringsArray, ...values: unknown[]) =>
    /FROM buzzy_privacy_mode/.test(strings.join("?")) ? Promise.reject(new Error("gone for a moment")) : sql(strings, ...values)) as unknown as Sql;
  (broken as unknown as { query: unknown }).query = sql.query;
  const gone = await listApprovals(broken, u);
  assert.deepEqual([gone.body.paused, gone.body.unread], [true, true]);
  const changed = await set(u, "hive_seek", { answer: "general" });
  assert.equal(changed.paused, true);
  assert.equal(await verdict(u, "hive_seek"), "paused");
  await mode(u, "advocate");
  assert.equal(await verdict(u, "hive_look"), "go");
  assert.equal(await verdict(u, "hive_seek"), "go_and_tell");
});

await ok("an always-asked kind can't be given a yes, not even by a row that says so", async () => {
  const u = someone();
  for (const c of ["security_fix", "cloud_push", "share_board", "send_file", "open_mode", "real_money", "anything_private"]) {
    for (const answer of ["general", "dont_ask"]) {
      const r = await setApproval(sql, u, c, { answer });
      assert.equal(r.status, 409, c);
      assert.equal(r.body.code, "always_ask");
    }
    const always = await alwaysYes(sql, u, c, { honey: 1 });
    assert.ok("refused" in always && always.refused === "always_ask", c);
    assert.equal(await used(u, c), undefined, "nothing was written");
    await db.query("INSERT INTO buzzy_approvals (user_id, category, answer) VALUES ($1, $2, 'dont_ask')", [u, c]);
    assert.equal(await verdict(u, c), "ask", c);
    assert.equal((await used(u, c))?.used_count, 0);
  }
  for (const i of (await listApprovals(sql, u)).body.items as Item[]) assert.equal(i.answer, "ask", i.id);
});

await ok("a yes to buying with no amount stored is asked, and shown as asked", async () => {
  const u = someone();
  await db.query("INSERT INTO buzzy_approvals (user_id, category, answer) VALUES ($1, 'hive_buy', 'dont_ask')", [u]);
  assert.equal(await verdict(u, "hive_buy", 0), "ask");
  assert.equal(((await listApprovals(sql, u)).body.items as Item[]).find((i) => i.id === "hive_buy")?.answer, "ask");
});

await ok("what can't be set is refused, and changes nothing", async () => {
  const u = someone();
  const bad: [string, unknown, number, string][] = [
    ["no_such_thing", { answer: "ask" }, 404, "not_found"],
    ["hive_look", null, 400, "bad_request"],
    ["hive_look", [], 400, "bad_request"],
    ["hive_look", { answer: "yes" }, 400, "bad_request"],
    ["hive_look", { answer: "general", limitHoney: 5 }, 400, "bad_request"],
    ["hive_look", { answer: "general", limitCount: 5 }, 400, "bad_request"],
    ["hive_work", { answer: "general", limitHoney: 5 }, 400, "bad_request"],
    ...[undefined, null, 0, -1, 1.5, "50", 10_001].map((limitHoney) =>
      ["hive_buy", { answer: "general", limitHoney }, 400, "bad_request"] as [string, unknown, number, string]),
    ...[0, -1, 1.5, "5", 1_001].map((limitCount) =>
      ["hive_work", { answer: "dont_ask", limitCount }, 400, "bad_request"] as [string, unknown, number, string]),
  ];
  for (const [id, body, status, code] of bad) {
    const r = await setApproval(sql, u, id, body);
    assert.equal(r.status, status, `${id} ${JSON.stringify(body)}`);
    assert.equal(r.body.ok, false);
    assert.equal(r.body.code, code);
    assert.match(String(r.body.error), /^[A-Z].+\.$/);
  }
  assert.equal((await db.query("SELECT 1 FROM buzzy_approvals WHERE user_id = $1", [u])).rows.length, 0);
  assert.equal((await set(u, "hive_work", { answer: "general" })).limit?.count, null);
  assert.equal((await set(u, "hive_buy", { answer: "general", limitHoney: 10_000 })).limit?.honey, 10_000);
});

await ok("always, said to one question", async () => {
  const u = someone();
  const item = async (category: string, step: { honey?: number; limitHoney?: number }) => {
    const r = await alwaysYes(sql, u, category, step);
    assert.ok(!("refused" in r), JSON.stringify(r));
    return r as Item;
  };
  assert.equal((await item("hive_look", {})).answer, "general");
  assert.equal((await item("hive_buy", { honey: 5 })).limit?.honey, 50, "at least 50");
  assert.equal((await item("hive_buy", { honey: 40 })).limit?.honey, 200, "five times this price");
  assert.equal((await item("hive_buy", { honey: 5 })).limit?.honey, 200, "not lowered by naming none");
  assert.equal((await item("hive_buy", { honey: 5, limitHoney: 30 })).limit?.honey, 30, "the one that is named");
  assert.equal((await item("hive_buy", { honey: 9_000 })).limit?.honey, 10_000, "never over the most there is");
  for (const step of [{}, { honey: -1 }, { honey: 5, limitHoney: 0 }, { honey: 5, limitHoney: 10_001 }]) {
    const r = await alwaysYes(sql, u, "hive_buy", step);
    assert.ok("refused" in r && r.refused === "bad_request", JSON.stringify(step));
  }
  // A limit somebody set isn't lifted by it, and the way it is told stays.
  await set(u, "hive_work", { answer: "dont_ask", limitCount: 2 });
  const work = await item("hive_work", {});
  assert.equal(work.limit?.count, 2);
  assert.equal(work.answer, "dont_ask");
  // After a never, only what was said now counts.
  await set(u, "hive_buy", { answer: "never" });
  const after = await item("hive_buy", { honey: 5 });
  assert.equal(after.limit?.honey, 50);
  assert.equal(after.answer, "general");
});

await ok("the list: every category, the safest first, in the shape the page reads", async () => {
  const u = someone();
  await set(u, "hive_buy", { answer: "general", limitHoney: 50 });
  await decide(sql, u, "hive_buy", { honey: 20 });
  const r = await approvalsRoute(sql, u, "GET", "", null);
  assert.equal(r.status, 200);
  assert.deepEqual(Object.keys(r.body).sort(), ["items", "ok", "paused", "unread"]);
  assert.equal(r.body.paused, false);
  const items = JSON.parse(JSON.stringify(r.body.items)) as Item[];
  assert.equal(items.length, 18);
  assert.equal(items[0]!.id, "cheaper_way");
  for (let i = 1; i < items.length; i++) {
    const [a, b] = [items[i - 1]!, items[i]!];
    assert.ok(a.risk < b.risk || (a.risk === b.risk && a.name < b.name), `${a.id} before ${b.id}`);
  }
  for (const i of items) {
    assert.deepEqual(Object.keys(i).sort(),
      ["answer", "canBeGeneral", "decidedAt", "does", "here", "id", "lastUsedAt", "limit", "name", "paused", "risk", "staysHere", "yesOrNo"]);
    assert.equal(i.limit !== null, ["hive_buy", "hive_work", "hive_swap"].includes(i.id), i.id);
  }
  const buy = items.find((i) => i.id === "hive_buy")!;
  assert.equal(buy.answer, "general");
  assert.deepEqual(buy.limit, { honey: 50, count: null, usedHoney: 20, usedCount: 1 });
  assert.match(buy.decidedAt ?? "", /^\d{4}-\d\d-\d\dT.+Z$/);
  assert.match(buy.lastUsedAt ?? "", /^\d{4}-\d\d-\d\dT.+Z$/);
  const look = items.find((i) => i.id === "hive_look")!;
  assert.deepEqual([look.answer, look.limit, look.decidedAt, look.lastUsedAt], ["ask", null, null, null]);
});

await ok("the routes", async () => {
  const u = someone();
  const at = async (method: string, rest: string, body: unknown = null) => (await approvalsRoute(sql, u, method, rest, body)).status;
  assert.equal(await at("PUT", "hive_look", { answer: "general" }), 200);
  assert.equal(await at("POST", "hive_look/", { answer: "dont_ask" }), 200);
  assert.equal(await verdict(u, "hive_look"), "go");
  assert.equal(await at("PUT", "", { answer: "general" }), 405);
  assert.equal(await at("GET", "hive_look"), 405);
  assert.equal(await at("DELETE", "hive_look"), 405);
  assert.equal(await at("PUT", "no_such_thing", { answer: "ask" }), 404);
  assert.equal(await at("GET", "hive_look/more"), 404);
  assert.equal(await at("PUT", "hive_look"), 400);
  assert.equal(await at("PUT", "real_money", { answer: "general" }), 409);
});

await ok("when the database breaks at any point: never a go", async () => {
  const u = someone();
  await set(u, "hive_look", { answer: "dont_ask" });
  const breakAt = (what: RegExp) => sqlOver(async (text, params) => {
    if (what.test(text)) throw new Error("the database is away");
    return plain(text, params);
  });
  for (const what of [/^\s*SELECT[\s\S]*FROM buzzy_approvals/i, /^\s*UPDATE buzzy_approvals/i]) {
    assert.deepEqual(await decide(breakAt(what), u, "hive_look"), { verdict: "ask", tell: false });
  }
  // The mode itself can't be read: that counts as Lockdown.
  assert.equal((await decide(breakAt(/^\s*SELECT[\s\S]*FROM buzzy_privacy_mode/i), u, "hive_look")).verdict, "paused");
  assert.equal((await used(u, "hive_look"))?.used_count, 0);
  assert.equal(await giveBack(breakAt(/./), u, "hive_look"), false);
  const quiet = console.error;
  console.error = () => {};
  try {
    for (const [method, rest] of [["GET", ""], ["PUT", "hive_look"]] as const) {
      const r = await approvalsRoute(breakAt(/buzzy_approvals/), u, method, rest, { answer: "general" });
      assert.equal(r.status, 503);
      assert.doesNotMatch(JSON.stringify(r.body), /database|away/);
    }
  } finally { console.error = quiet; }
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
