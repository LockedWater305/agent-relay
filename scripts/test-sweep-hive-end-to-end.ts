/**
 * The Hive from the page's side to the database and back: public/buzzy/hive-data.js, the only file the
 * screens use, against the real routes (src/lib/buzzy/hive, approvals) on a real database with every
 * migration. A field one side renames, or a request the other side refuses, shows here.
 *
 * Run: npx tsx scripts/test-sweep-hive-end-to-end.ts   (run by run-sweep-tests.mjs)
 */
import { PGlite } from "@electric-sql/pglite";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import vm from "node:vm";
import { approvalsRoute } from "../src/lib/buzzy/approvals";
import { hiveRoute } from "../src/lib/buzzy/hive/route";
import { setMode } from "../src/lib/buzzy/openBoards";
import type { Sql } from "../src/lib/db";

const db = new PGlite();
const dir = join(process.cwd(), "migrations");
for (const f of readdirSync(dir).filter((n) => n.endsWith(".sql")).sort()) await db.exec(readFileSync(join(dir, f), "utf8"));
const run = (text: string, params: unknown[]) => db.query(text, params).then((r) => r.rows as unknown[]);
const sql = ((strings: TemplateStringsArray, ...values: unknown[]) => {
  let text = "";
  strings.forEach((s, i) => { text += s + (i < values.length ? "$" + (i + 1) : ""); });
  return run(text, values);
}) as unknown as Sql;
(sql as unknown as { query: unknown }).query = (text: string, params?: unknown[]) => run(text, params ?? []);

const code = readFileSync(join(process.cwd(), "public/buzzy/hive-data.js"), "utf8");
const pace = { pace: { showWithin: 0, gather: 0, work: 0, moveEvery: 0 } };
const ACCOUNT = "hive-e2e";
const say = { mode: "advocate" };
const asked: string[] = [];

/** The wire: what the server would have answered this account. Everything on both sides of it is the real thing. */
async function wire(path: string, init: { method: string; body?: string }) {
  asked.push(init.method + " " + path);
  const body = init.body ? JSON.parse(init.body) : null;
  const inHive = path.startsWith("/api/buzzy/hive/") ? path.slice("/api/buzzy/hive/".length) : "";
  let r: { status: number; body: unknown };
  if (inHive) r = await hiveRoute(sql, ACCOUNT, init.method, inHive, body, pace);
  else r = await approvalsRoute(sql, ACCOUNT, init.method, path.slice("/api/buzzy/approvals".length).replace("/", ""), body);
  const sent = JSON.parse(JSON.stringify(r.body));
  return { ok: r.status < 400, status: r.status, json: async () => sent };
}
const win: any = { bzPrivacy: () => say.mode, dispatchEvent: () => true };
vm.runInNewContext(code, { window: win, fetch: wire, CustomEvent: class {}, encodeURIComponent });
const D = win.BeeZillaHiveData;

async function until(what: string, find: (m: any) => any): Promise<any> {
  for (let i = 0; i < 40; i++) {
    const m = await D.market();
    assert.equal(m.ok, true, JSON.stringify(m));
    const got = find(m);
    if (got) return got;
  }
  throw new Error("never: " + what);
}
let done = 0;
async function step(name: string, fn: () => Promise<void>) { await fn(); done++; console.log("  ok   " + name); }

await step("an empty Hive with 100 made-up honey, and kinds of work to pick from", async () => {
  const m = await D.market();
  assert.deepEqual([m.trial, m.honey, m.held, m.needs.length, m.offers.length], [true, 100, 0, 0, 0]);
  const c = await D.catalogue();
  assert.ok(c.skills.length >= 5 && c.skills.every((k: any) => k.id && k.name && k.field));
});

await step("the form's fields post a need, which waits for a yes and says exactly what would go out", async () => {
  const r = await D.need({ skill: "infographics", amount: 2, days: 7, pay: "either", maxHoney: 40 });
  assert.equal(r.ok, true, r.error);
  const m = await D.market(), ask = m.asks[0];
  assert.deepEqual([r.need.state, m.asks.length, ask.needId, ask.category, ask.risk, ask.canBeGeneral], ["asking", 1, r.need.id, "hive_seek", 5, true]);
  assert.ok(ask.line && ask.words && ask.name);
  const q = (await D.question()).question;
  assert.deepEqual([q.id, q.kind], [ask.id, "permission"]);
  assert.equal((await D.answerQuestion(q.id, "ok")).ok, true);
});

let bought: any;
await step("offers come in side by side, one is suggested, and a yes makes a trade", async () => {
  const seen = await until("a suggestion", (m) => m.ideas.length > 0 && m.ideas[0].offerIds.length > 1 && m);
  const idea = seen.ideas[0], offers = idea.offerIds.map((id: string) => seen.offers.find((f: any) => f.id === id));
  assert.ok(offers.every(Boolean) && idea.title && idea.why && idea.offerIds.includes(idea.pick));
  const paid = offers.find((f: any) => !f.free);
  assert.ok(paid && paid.title && paid.does && paid.days >= 1 && /^\d+$/.test(paid.who));
  assert.equal(paid.split.maker + paid.split.platform, paid.honey);
  const r = await D.answerOffer(paid.id, "always", 60);
  assert.equal(r.ok, true, r.error);
  bought = r.trade;
  assert.deepEqual([bought.selling, bought.honey, r.offer.state], [false, paid.honey, "yes"]);
  const buy = (await D.approvals()).items.find((a: any) => a.id === "hive_buy");
  assert.deepEqual([buy.answer, buy.limit.honey], ["general", 60]);
});

await step("the work comes, a look and a yes move the honey, and the lines say so", async () => {
  await until("the work", (m) => m.trades.find((t: any) => t.id === bought.id && t.state === "delivered" && t.turn === "you" && t.delivery));
  const before = await D.market();
  const r = await D.trade(bought.id, "accept", { stars: 5 });
  assert.deepEqual([r.ok, r.trade.state, r.trade.stars], [true, "done", 5]);
  const after = await D.market(), h = await D.honeyLines();
  assert.equal(before.held - after.held, bought.honey);
  assert.ok(h.lines.length >= 2 && h.lines.every((l: any) => l.why && l.at) && h.honey === after.honey);
});

await step("the other way round: a skill is offered, somebody says yes, and the work is handed over", async () => {
  const r = await D.skill({ skill: "logos", honey: 10, days: 5 });
  assert.equal(r.ok, true, r.error);
  const mine = (await D.market()).asks.find((a: any) => a.skillId === r.skill.id);
  assert.equal((await D.answerAsk(mine.id, "yes")).ok, true);
  const ask = await until("somebody who wants it", (m) => m.asks.find((a: any) => a.tradeId && a.category === "hive_work"));
  assert.equal(ask.risk, 8);
  assert.equal((await D.answerAsk(ask.id, "yes")).ok, true);
  const t = await until("my turn to make it", (m) => m.trades.find((x: any) => x.id === ask.tradeId && x.state === "making" && x.turn === "you"));
  assert.equal(t.selling, true);
  assert.equal((await D.trade(t.id, "deliver", {})).trade.state, "delivered");
  assert.equal((await D.stop("skills", r.skill.id)).skill.state, "stopped");
});

await step("work for work: the page's own calls take a swap from the form to its end", async () => {
  const s = await D.skill({ skill: "icons", honey: 10, days: 5, swaps: true });
  await D.answerAsk((await D.market()).asks.find((a: any) => a.skillId === s.skill.id).id, "yes");
  const n = await D.need({ skill: "slides", amount: 2, days: 7, pay: "swap", give: "icons" });
  assert.deepEqual([n.ok, n.need.pay, n.need.give.name], [true, "swap", "icons"], n.error);
  await D.answerAsk((await D.market()).asks.find((a: any) => a.needId === n.need.id).id, "yes");
  const o = await until("a swap", (m) => m.offers.find((f: any) => f.needId === n.need.id && f.counter.choices.length));
  assert.ok(!o.free && o.pay === "swap" && /icons?$/.test(o.swap.title) && o.swap.worth > 0);
  // A made-up maker answers at once here. Either way there is one deal in the end, at one amount.
  const less = o.counter.choices[0];
  assert.equal((await D.askForLess(o.id, less.value)).offer.counter.asked.words, less.words);
  const m = await until("their answer", (x) => ["yes", "no"].includes(x.offers.find((f: any) => f.id === o.id).counter.state) && x);
  const said = m.offers.find((f: any) => f.id === o.id), t = said.counter.state === "yes" ? m.trades.find((x: any) => !x.selling && x.swap && x.swap.make.title === less.words) : (await D.answerOffer(o.id, "yes")).trade;
  assert.equal(t.swap.make.title, said.counter.state === "yes" ? less.words : o.swap.title);
  await until("both agreed", (x) => x.trades.find((k: any) => k.id === t.id && k.state === "making" && k.canStop));
  const honey = (await D.market()).honey;
  assert.equal((await D.trade(t.id, "deliver", {})).ok, true);
  const look = await until("both parts", (x) => x.trades.find((k: any) => k.id === t.id && k.state === "delivered"));
  assert.ok(look.swap.get.delivery.pieces === 2 && look.turn === "you");
  assert.equal((await D.trade(t.id, "accept", { stars: 5 })).ok, true);
  await until("the end", (x) => x.trades.find((k: any) => k.id === t.id && k.state === "done"));
  assert.equal((await D.market()).honey, honey);
});

await step("every kind is listed with its risk, safest first, and an approval can be taken back", async () => {
  const items = (await D.approvals()).items;
  assert.equal(items.length, 18);
  assert.deepEqual([items[0].risk, items[17].risk], [1, 10]);
  assert.equal((await D.setApproval("hive_buy", { answer: "ask" })).item.answer, "ask");
  assert.equal((await D.setApproval("send_file", { answer: "general" })).code, "always_ask");
});

await step("Lockdown on another device: the server says so and nothing is shown. On this one: nothing is asked", async () => {
  await setMode(sql, ACCOUNT, { mode: "lockdown" });
  const m = await D.market();
  assert.deepEqual([m.locked, m.needs.length, m.offers.length, m.trades.length], [true, 0, 0, 0]);
  assert.equal((await D.need({ skill: "logos" })).code, "lockdown");
  assert.equal((await D.question()).question, null);
  assert.equal((await D.approvals()).paused, true);
  say.mode = "lockdown";
  const n = asked.length;
  await D.market();
  await D.answerOffer("x", "yes");
  await D.question();
  await D.catalogue();
  assert.equal(asked.length, n);
});
console.log("\nhive end to end: " + done + " passed");
await db.close();
