/**
 * Everything a request to the Hive and to Approvals can hold that it shouldn't: other types, numbers
 * that are huge, below nothing or none at all, other alphabets, a megabyte of text, SQL, the names of
 * JavaScript's own properties, ids of somebody else. Each gets a plain refusal, nothing is kept,
 * nothing breaks, and what the person typed is in no row, no answer and no line of the log.
 *
 * Run: npx tsx scripts/test-sweep-hive-bad-input.ts   (run by run-sweep-tests.mjs)
 */
import assert from "node:assert/strict";
import { approvalsRoute, CATEGORIES } from "../src/lib/buzzy/approvals";
import { freshId } from "../src/lib/buzzy/hive/numbers";
import { addsUp, freshDb, logged, Person, steps, together, type Answer, type Row } from "./hive-kit";

const { db, run, sql } = await freshDb();
const { ok, end } = steps();
console.log("\nWhat shouldn't be in a request\n");

const o = together("bad"), HIVE = o.hive!;
const me = new Person(sql, o), other = new Person(sql, o), third = new Person(sql, o);
await other.skill({ skill: "logos", honey: 20, days: 3 });
await me.skill({ skill: "logos", honey: 20, days: 3 });
const SECRET = "Zebulon Quartermaine 0612345678";
const ODD: unknown[] = [undefined, null, true, false, 0, -1, 1.5, Infinity, -Infinity, Number.NaN, 2 ** 31, 2 ** 53, "", " ", "5", "1e3", "\u0000", "\uD800", "\u202Elogos", "ｌｏｇｏｓ", "логотип", "🐝".repeat(50),
  "'; DROP TABLE buzzy_hive_posts; --", "$1", "%s", "../../etc/passwd", "__proto__", "constructor", "toString", "hasOwnProperty", SECRET, [], ["logos"], [[]], {}, { skill: "logos" }, { toString: "x" }, "x".repeat(1_000_000)];
const what = (v: unknown): string => { const s = typeof v === "string" ? JSON.stringify(v) : v === undefined ? "undefined" : Number.isNaN(v) ? "NaN" : JSON.stringify(v); return String(s).slice(0, 40); };

/** All there is in the Hive and the approvals, but for the moments. */
const kept = async (): Promise<string> => JSON.stringify(await Promise.all(["installs", "posts", "offers", "asks", "trades", "purses", "honey", "notes"].map((t) => run(`SELECT * FROM buzzy_hive_${t} ORDER BY 1`)).concat(run("SELECT * FROM buzzy_approvals ORDER BY 1, 2"))), (k, v) => (k === "moved_at" ? null : v));
let answers = 0;
function plainRefusal(a: Answer, where: string, codes: readonly string[]): void {
  answers++;
  assert.ok(a.status >= 400 && a.status < 500, `${where}: ${a.status} ${JSON.stringify(a.body).slice(0, 200)}`);
  assert.equal(a.body.ok, false, where);
  assert.ok(codes.includes(a.body.code), `${where}: ${a.body.code}`);
  const said = JSON.stringify(a.body);
  assert.ok(said.length < 500, `${where}: a long answer`);
  assert.doesNotMatch(said, /Zebulon|Quartermaine|0612345678|DROP TABLE|passwd|undefined|\[object|syntax|column|relation/i, where);
}
/** Runs it, and holds that nothing was kept and nothing was logged. */
async function leavesNothing(fn: () => Promise<void>): Promise<void> {
  const before = await kept();
  const log = await logged(fn);
  assert.equal(log, "", `in the log: ${log.slice(0, 300)}`);
  assert.equal(await kept(), before, "something was kept");
}
const isIn = (list: readonly unknown[]) => (v: unknown) => list.some((x) => Object.is(x, v));

await ok("needs, skills and looks: every field, with everything it shouldn't be", () => leavesNothing(async () => {
  // Nothing said is allowed where there is something to fall back on; the rest has to be refused.
  const fields: Array<[string, Row, string, (v: unknown) => boolean]> = [
    ["needs", { skill: "logos" }, "amount", isIn([undefined, null])], ["needs", { skill: "logos" }, "days", isIn([undefined, null])],
    ["needs", { skill: "logos" }, "pay", isIn([undefined, null])], ["needs", { skill: "logos" }, "matters", isIn([undefined, null])],
    ["needs", { skill: "logos" }, "maxHoney", isIn([undefined, null, 0])],
    ["skills", { skill: "icons" }, "honey", isIn([0])], ["skills", { skill: "icons", honey: 5 }, "days", isIn([undefined, null])],
  ];
  for (const [rest, body, key, fine] of fields) for (const v of ODD) {
    if (!fine(v)) plainRefusal(await me.call("POST", rest, { ...body, [key]: v }), `${rest} ${key}=${what(v)}`, ["bad_request"]);
  }
  for (const rest of ["needs", "skills", "look"]) for (const v of ODD) {
    plainRefusal(await me.call("POST", rest, { honey: 5, skill: v }), `${rest} skill=${what(v)}`, ["unknown_skill"]);
    // A sign that turns the writing round is no reason not to know a logo when one is asked for.
    if (v !== "\u202Elogos") plainRefusal(await me.call("POST", rest, { honey: 5, text: v }), `${rest} text=${what(v)}`, ["unknown_skill", "private"]);
    if (!(v && typeof v === "object" && "skill" in v)) plainRefusal(await me.call("POST", rest, v), `${rest} body=${what(v)}`, ["unknown_skill"]);
  }
}));

await ok("a need with nothing but a kind of work takes the usual amount and days, whatever else is in the request", async () => {
  const r = await me.post("needs", JSON.parse(JSON.stringify({ skill: "logos", mine: false, user_id: other.id, hive: "practice:x", state: "open", id: "nd_x", honey: 999, note: SECRET }).replace("}", ',"__proto__":{"amount":50},"constructor":{"prototype":{}}}')));
  assert.deepEqual([r.need.amount, r.need.days, r.need.pay, r.need.state], [1, 7, "either", "asking"]);
  await me.post(`needs/${r.need.id}/stop`);
});

await ok("a megabyte of text, also of the kind that makes a pattern search slow: answered in a second or two", () => leavesNothing(async () => {
  for (const text of ["logo ".repeat(200_000), "a".repeat(1_000_000), "info ".repeat(200_000), "\u0301".repeat(400_000), "ﷺ".repeat(60_000), "- ".repeat(500_000), "0 ".repeat(500_000)]) {
    const from = performance.now();
    plainRefusal(await me.call("POST", "needs", { text }), `a megabyte of ${what(text.slice(0, 5))}`, ["private", "unknown_skill"]);
    const took = performance.now() - from;
    assert.ok(took < 5000, `${what(text.slice(0, 5))} took ${Math.round(took)} ms`);
  }
}));

console.log("\nIds\n");

let theirs: Row = {};
await ok("somebody else's question, offer, trade, need or skill: the same answer as for one that never was", async () => {
  const need = await third.need({ skill: "logos", days: 7, maxHoney: 80 });
  const f = await third.until("an offer", (m) => m.offers.find((x) => x.needId === need.id));
  const t = (await third.post(`offers/${f.id}/answer`, { answer: "yes" })).trade;
  const n2 = await third.post("needs", { skill: "logos" });
  const f2 = await (async () => { const n = await third.need({ skill: "logos", days: 7 }); return third.until("another", (m) => m.offers.find((x) => x.needId === n.id)); })();
  const mine = await run("SELECT seller_install = (SELECT id FROM buzzy_hive_installs WHERE user_id = $2) AS me FROM buzzy_hive_trades WHERE id = $1", [t.id, me.id]);
  const outsider = mine[0]!.me ? other : me;
  // Whoever made an offer can read it, but not answer it.
  theirs = { asks: n2.ask.id, offers: f2.id, trades: t.id, needs: need.id, skills: (await other.market()).skills[0]!.id };
  await leavesNothing(async () => {
    const paths: Array<[string, string, unknown]> = [["asks", "", { answer: "yes" }], ["question", "", { answer: "ok" }], ["offers", "/answer", { answer: "yes" }], ["trades", "/deliver", {}], ["trades", "/accept", { stars: 5 }],
      ["trades", "/return", { reason: "too_late" }], ["needs", "/stop", {}], ["skills", "/stop", {}]];
    for (const [k, act, body] of paths) {
      const real = theirs[k === "question" ? "asks" : k], who = k === "skills" ? me : outsider;
      const got = await who.call("POST", `${k}/${real}${act}`, body), never = await who.call("POST", `${k}/${freshId(real.slice(0, 2))}${act}`, body);
      if (k === "question") { assert.deepEqual([got.status, got.body.code], [404, "not_found"], "question"); }
      assert.deepEqual(got, never, `${k}${act}: the answer says that it exists`);
      assert.equal(got.status, 404, `${k}${act}`);
      // And one kind of id on the other's door.
      for (const wrong of Object.values(theirs)) if (wrong !== real) assert.equal((await who.call("POST", `${k}/${wrong}${act}`, body)).status, 404, `${k}/${wrong}`);
    }
    for (const k of Object.keys(theirs)) assert.equal((await outsider.call("GET", `${k}/${theirs[k]}`)).status, 404, `GET ${k}`);
  });
});

await ok("a question of somebody else can't be put off either, and an answered one says that it was", async () => {
  const later = await me.call("POST", `question/${theirs.asks}`, { answer: "later" });
  const never = await me.call("POST", `question/${freshId("ak")}`, { answer: "later" });
  assert.deepEqual([later.status, later.body], [never.status, never.body]);
  assert.deepEqual([later.status, later.body.code], [404, "not_found"]);
  const n = await me.post("needs", { skill: "logos" });
  await me.post(`question/${n.ask.id}`, { answer: "no" });
  await me.refused(`question/${n.ask.id}`, { answer: "later" }, 409, "already_answered");
});

await ok("paths that aren't there, and ids that aren't ids", () => leavesNothing(async () => {
  const id = freshId("ak");
  for (const rest of ["", "/", "nothing", "market/x", `market/${id}`, "../approvals", "asks", "asks/'; DROP TABLE x", `asks/${id}/extra`, `asks/${id}/answer/more`, "asks/AK_000000000000000000000000", `asks/${"a".repeat(100_000)}`, "asks/ak_\u0000", "needs/__proto__/stop",
    `offers/${id}`, `trades/${id}/pay`, `trades/${id}/__proto__`, "constructor", "__proto__", "honey/x", "catalogue/x", "🐝", `needs/${id}/stop/stop`]) {
    for (const method of ["GET", "POST"]) plainRefusal(await me.call(method, rest, { answer: "yes" }), `${method} ${what(rest)}`, ["not_found"]);
  }
  for (const method of ["DELETE", "PATCH", "PUT", "post", ""]) plainRefusal(await me.call(method, "market"), `${method} market`, ["method_not_allowed"]);
}));

await ok("answers: every wrong one is refused, and the question still waits", async () => {
  const n = await me.post("needs", { skill: "logos" });
  await leavesNothing(async () => {
    for (const v of ODD) {
      plainRefusal(await me.call("POST", `asks/${n.ask.id}`, { answer: v }), `answer=${what(v)}`, ["bad_request"]);
      plainRefusal(await me.call("POST", `question/${n.ask.id}`, { answer: v }), `question=${what(v)}`, ["bad_request"]);
      plainRefusal(await me.call("POST", `asks/${n.ask.id}`, v), `body=${what(v)}`, ["bad_request"]);
      if (v !== undefined && v !== null) plainRefusal(await me.call("POST", `asks/${n.ask.id}`, { answer: "always", limitHoney: v }), `limitHoney=${what(v)}`, ["bad_request"]);
    }
  });
  assert.equal((await me.post(`asks/${n.ask.id}`, { answer: "no" })).need.state, "stopped");
});

await ok("a trade: no stars but 1 to 5, no reason but the three there are", async () => {
  const trade = (await run("SELECT id, seller_install FROM buzzy_hive_trades WHERE hive = $1 AND state = 'agreeing'", [HIVE]))[0]!;
  const maker = (await me.market()).trades.some((t) => t.id === trade.id) ? me : other;
  await maker.post(`asks/${(await maker.market()).asks.find((a) => a.tradeId === trade.id)!.id}`, { answer: "yes" });
  await maker.post(`trades/${trade.id}/deliver`, { note: SECRET, delivery: { title: SECRET } });
  await leavesNothing(async () => {
    for (const v of ODD) {
      if (v !== undefined && v !== null) plainRefusal(await third.call("POST", `trades/${trade.id}/accept`, { stars: v }), `stars=${what(v)}`, ["bad_request"]);
      plainRefusal(await third.call("POST", `trades/${trade.id}/return`, { reason: v }), `reason=${what(v)}`, ["bad_request"]);
      plainRefusal(await third.call("POST", `trades/${trade.id}/return`, v), `body=${what(v)}`, ["bad_request"]);
    }
  });
  assert.equal((await third.post(`trades/${trade.id}/accept`, { stars: 5, note: SECRET })).trade.stars, 5);
});

console.log("\nApprovals\n");

await ok("approvals: every wrong answer, limit and name is refused, and nothing is kept", () => leavesNothing(async () => {
  const put = (id: string, body: unknown, method = "PUT") => approvalsRoute(sql, me.id, method, id, body) as Promise<Answer>;
  for (const v of ODD) {
    for (const c of CATEGORIES) plainRefusal(await put(c.id, { answer: v }), `${c.id} answer=${what(v)}`, ["bad_request"]);
    plainRefusal(await put("hive_seek", v), `body=${what(v)}`, ["bad_request"]);
    if (v !== undefined && v !== null) {
      plainRefusal(await put("hive_buy", { answer: "general", limitHoney: v }), `limitHoney=${what(v)}`, ["bad_request"]);
      plainRefusal(await put("hive_work", { answer: "general", limitCount: v }), `limitCount=${what(v)}`, ["bad_request"]);
      plainRefusal(await put("hive_seek", { answer: "general", limitCount: v }), `no such limit=${what(v)}`, ["bad_request"]);
    }
    if (typeof v === "string" && v.trim() && !/^\/*$/.test(v)) plainRefusal(await put(v, { answer: "general" }), `name=${what(v)}`, ["not_found"]);
  }
  plainRefusal(await put("hive_buy", { answer: "general" }), "buying with no limit", ["bad_request"]);
  for (const method of ["DELETE", "PATCH", "GET"]) plainRefusal(await put("hive_seek", {}, method), method, ["method_not_allowed"]);
}));

await ok("after all of it: nobody's words are in any table, and the honey still adds up", async () => {
  const tables = await run("SELECT table_name AS t FROM information_schema.tables WHERE table_schema = 'public' AND table_name LIKE 'buzzy_%'");
  assert.ok(tables.length > 20);
  for (const { t } of tables) assert.equal((await run(`SELECT 1 FROM ${t} x WHERE x::text ~* 'zebulon|quartermaine|0612345678|drop table'`)).length, 0, t);
  await addsUp(run, HIVE);
  console.log(`         ${answers} refusals`);
});

await end(db);
