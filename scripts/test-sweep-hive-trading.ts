/**
 * Trading between installs, from start to finish (src/lib/buzzy/hive/), on a real database with
 * every migration, through the same function the routes call:
 *   - a person with a practice Hive of sixty made-up installs: a need, its offers, the suggestion,
 *     the yes, the trade, the work, the honey; and the other way round, somebody wants their skill;
 *   - several people's installs in one Hive, trading with each other;
 *   - nothing goes out without a yes, an approval covers what it says and no more, "never" is never;
 *   - every drop of made-up honey is accounted for, at every step and when steps are tried twice;
 *   - Lockdown: nothing goes out, nothing comes in, nothing moves, on either side;
 *   - what a person types never goes out, and words that look private go nowhere;
 *   - real trading is off, and the database refuses honey that isn't made up.
 *
 * Run: npx tsx scripts/test-sweep-hive-trading.ts   (run by run-sweep-tests.mjs)
 */
import { PGlite } from "@electric-sql/pglite";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { setApproval } from "../src/lib/buzzy/approvals";
import { hiveRoute } from "../src/lib/buzzy/hive/route";
import { HIVE_REAL_TRADING, hiveOf } from "../src/lib/buzzy/hive/settings";
import { myInstall, type HiveOptions } from "../src/lib/buzzy/hive/store";
import type { AskView, Market, NeedView, OfferView, SkillView, TradeView } from "../src/lib/buzzy/hive/types";
import { marketView } from "../src/lib/buzzy/hive/views";
import { setMode } from "../src/lib/buzzy/openBoards";
import { deleteAccountData } from "../src/lib/buzzy/portability";
import type { Sql } from "../src/lib/db";

let pass = 0;
let fail = 0;
const ok = async (name: string, fn: () => Promise<void> | void) => {
  try { await fn(); pass++; console.log(`  ok   ${name}`); }
  catch (e) { fail++; console.log(`  FAIL ${name}: ${(e as Error).stack?.split("\n").slice(0, 4).join("\n         ")}`); }
};

const db = new PGlite();
const dir = join(process.cwd(), "migrations");
for (const f of readdirSync(dir).filter((n) => n.endsWith(".sql")).sort()) {
  try { await db.exec(readFileSync(join(dir, f), "utf8")); }
  catch (e) { console.error(`migration ${f} failed: ${(e as Error).message}`); process.exit(1); }
}
const run = (text: string, params: unknown[]) => db.query(text, params).then((r) => r.rows as unknown[]);
const sql = ((strings: TemplateStringsArray, ...values: unknown[]) => {
  let text = "";
  strings.forEach((s, i) => { text += s + (i < values.length ? "$" + (i + 1) : ""); });
  return run(text, values);
}) as unknown as Sql;
(sql as unknown as { query: unknown }).query = (text: string, params?: unknown[]) => run(text, params ?? []);

// ── a person at a screen ─────────────────────────────────────────────────
const FAST = { showWithin: 0, gather: 0, work: 0, moveEvery: 0 };
const PRACTICE: HiveOptions = { pace: FAST };
let n = 0;
class Person {
  readonly id = `hive-${++n}`;
  constructor(readonly o: HiveOptions = PRACTICE) {}
  async call(method: string, rest: string, body?: unknown): Promise<{ status: number; body: Record<string, any> }> {
    return hiveRoute(sql, this.id, method, rest, body, this.o) as Promise<{ status: number; body: Record<string, any> }>;
  }
  async post(rest: string, body: unknown = {}): Promise<Record<string, any>> {
    const r = await this.call("POST", rest, body);
    assert.equal(r.status, 200, `POST ${rest}: ${JSON.stringify(r.body)}`);
    return r.body;
  }
  async refused(rest: string, body: unknown, status: number, code: string): Promise<Record<string, any>> {
    const r = await this.call("POST", rest, body);
    assert.deepEqual([r.status, r.body.code], [status, code], JSON.stringify(r.body));
    assert.equal(r.body.ok, false);
    assert.ok(typeof r.body.error === "string" && r.body.error.length > 5);
    return r.body;
  }
  async market(): Promise<Market> {
    const r = await this.call("GET", "market");
    assert.equal(r.status, 200, JSON.stringify(r.body));
    return r.body as unknown as Market;
  }
  /** Look until it's there. */
  async until<T>(what: string, find: (m: Market) => T | undefined | null | false, looks = 25): Promise<T> {
    let last: Market | null = null;
    for (let i = 0; i < looks; i++) { last = await this.market(); const found = find(last); if (found) return found; }
    throw new Error(`never: ${what} ${JSON.stringify(last).slice(0, 1500)}`);
  }
  async mode(mode: "advocate" | "lockdown") { assert.equal((await setMode(sql, this.id, { mode })).status, 200); }
  async approve(category: string, body: unknown) { const r = await setApproval(sql, this.id, category, body); assert.equal(r.status, 200, JSON.stringify(r.body)); }
}
/** What is in every purse, set aside, and in BeeZilla's part, is what everybody started with. */
async function everyDrop(hive: string): Promise<void> {
  const [r] = await run(`
    SELECT (SELECT coalesce(sum(p.balance + p.held), 0)::int FROM buzzy_hive_purses p JOIN buzzy_hive_installs i ON i.id = p.install_id WHERE i.hive = $1) AS purses,
           (SELECT coalesce(sum(p.held), 0)::int FROM buzzy_hive_purses p JOIN buzzy_hive_installs i ON i.id = p.install_id WHERE i.hive = $1) AS held,
           (SELECT coalesce(sum(honey), 0)::int FROM buzzy_hive_trades WHERE hive = $1 AND state IN ('making', 'delivered')) AS under_way,
           (SELECT coalesce(sum(bee_honey), 0)::int FROM buzzy_hive_trades WHERE hive = $1 AND state = 'done') AS bee,
           (SELECT coalesce(sum(h.delta), 0)::int FROM buzzy_hive_honey h JOIN buzzy_hive_installs i ON i.id = h.install_id WHERE i.hive = $1 AND h.why = 'start') AS started,
           (SELECT count(*)::int FROM buzzy_hive_purses p JOIN buzzy_hive_installs i ON i.id = p.install_id
             WHERE i.hive = $1 AND p.balance <> (SELECT coalesce(sum(delta), 0) FROM buzzy_hive_honey h WHERE h.install_id = p.install_id)) AS wrong`, [hive]) as any[];
  assert.equal(r.purses + r.bee, r.started, `a drop is missing or extra: ${JSON.stringify(r)}`);
  assert.equal(r.held, r.under_way, `set aside doesn't match the trades: ${JSON.stringify(r)}`);
  assert.equal(r.wrong, 0, "a purse doesn't match its own lines");
}

console.log("\nTrading in a practice Hive, with made-up installs\n");

const ada = new Person();
await ok("the first look: a full practice Hive, 100 made-up honey, nothing of anybody's", async () => {
  const m = await ada.market();
  assert.deepEqual([m.locked, m.trial, m.realTrading, m.honey, m.held], [false, true, false, 100, 0]);
  assert.deepEqual([m.needs, m.skills, m.offers, m.ideas, m.asks, m.trades], [[], [], [], [], [], []]);
  const [c] = await run("SELECT count(*)::int AS n FROM buzzy_hive_installs WHERE hive = $1 AND kind = 'made_up'", [hiveOf(ada.id)]) as any[];
  assert.equal(c.n, 60);
});

let need: NeedView;
await ok("a need waits for a yes, and until then nothing is up", async () => {
  const r = await ada.post("needs", { text: "I need five infographics for the spring launch of Harbour Lights", amount: 4, days: 7, maxHoney: 44 });
  need = r.need;
  const ask = r.ask as AskView;
  assert.equal(need.state, "asking");
  assert.deepEqual([ask.category, ask.risk, ask.canBeGeneral], ["hive_seek", 5, true]);
  assert.equal(ask.words, "Looking for infographics: 5 infographics, within 7 days. Free or for honey.", "it says more than it should, or less");
  assert.equal(need.maxHoney, 40);
  for (let i = 0; i < 3; i++) await ada.market();
  const m = await ada.market();
  assert.equal(m.offers.length, 0, "an offer came in for something that was never sent");
  assert.equal(m.asks.length, 1);
  assert.equal(m.question?.id, ask.id);
  assert.match(`${m.question!.line} ${m.question!.detail}`, /practice Hive.*made up/, "the question doesn't say it is practice");
  const kept = JSON.stringify(await run("SELECT * FROM buzzy_hive_posts WHERE user_id = $1", [ada.id])) + JSON.stringify(m);
  assert.ok(!/harbour|spring|launch/i.test(kept), "the person's own words were kept or shown");
});

let idea: Market["ideas"][number];
await ok("after the yes, free and paid offers come back, and one is suggested with a reason", async () => {
  const said = await ada.post(`asks/${(await ada.market()).asks[0]!.id}`, { answer: "yes" });
  assert.equal(said.need.state, "open");
  idea = await ada.until("a suggestion", (m) => m.ideas.find((i) => i.askId));
  const m = await ada.market();
  const offers = m.offers.filter((f) => f.needId === need.id);
  assert.ok(offers.length >= 2, `only ${offers.length} offers`);
  assert.ok(offers.every((f) => !f.mine && f.honey <= 40 && f.days <= 7 && f.state === "waiting"));
  assert.ok(offers.some((f) => f.honey === 0), "no free offer");
  assert.ok(offers.some((f) => f.honey > 0), "no offer for honey");
  for (const f of offers.filter((x) => x.honey > 0)) assert.equal(f.split!.maker + f.split!.platform, f.honey);
  assert.ok(idea.why.length > 10 && idea.offerIds[0] === idea.pick);
  assert.equal(new Set(offers.flatMap((f) => [f.who, f.install, f.id])).size, offers.length * 3, "two offers share a number");
});

let trade: TradeView;
await ok("a paid offer that wasn't suggested can be taken too: honey is set aside, the work comes, honey moves", async () => {
  const m = await ada.market();
  const paid = m.offers.filter((f) => f.needId === need.id && f.honey > 0 && f.id !== idea.pick)[0] ?? m.offers.find((f) => f.honey > 0)!;
  const r = await ada.post(`offers/${paid.id}/answer`, { answer: "yes" });
  trade = r.trade;
  assert.deepEqual([r.offer.state, trade.side, trade.state, trade.turn, trade.honey], ["yes", "buying", "agreeing", "them", paid.honey]);
  assert.notEqual(trade.who, paid.who, "the trade goes by the offer's number");
  assert.equal(r.honey, 100, "honey left before the maker agreed");
  const meanwhile = await marketView(sql, await myInstall(sql, ada.id), {});
  assert.equal(meanwhile.trades[0]!.state, "agreeing");
  assert.ok(!meanwhile.offers.some((f) => f.needId === need.id && f.state === "waiting"), "offers that can't be taken while the maker thinks are still shown with a yes");
  assert.equal((await ada.market()).asks.length, 0, "the question about the other offer still stands");
  await ada.until("set aside", (x) => x.held === paid.honey && x.honey === 100 - paid.honey);
  await everyDrop(hiveOf(ada.id));
  const there = await ada.until("the work", (x) => x.trades.find((t) => t.state === "delivered"));
  assert.deepEqual([there.turn, there.delivery!.pieces], ["you", 5]);
  const done = await ada.post(`trades/${trade.id}/accept`, { stars: 5 });
  assert.deepEqual([done.trade.state, done.trade.stars, done.honey], ["done", 5, 100 - paid.honey]);
  await ada.refused(`trades/${trade.id}/accept`, { stars: 5 }, 409, "not_now");
  await everyDrop(hiveOf(ada.id));
  const lines = (await ada.call("GET", "honey")).body.lines as any[];
  assert.deepEqual(lines.map((l) => [l.delta, l.after]), [[-paid.honey, 100 - paid.honey], [100, 100]]);
  assert.deepEqual(lines.map((l) => l.why), ["Paid for a trade", "To start with"], "honey that was paid still reads as set aside");
  const after = await ada.market();
  assert.equal(after.needs.find((x) => x.id === need.id)!.state, "closed");
  assert.ok(after.offers.filter((f) => f.needId === need.id && f.id !== paid.id).every((f) => f.state === "gone"));
});

await ok("sending work back brings all the honey back, once", async () => {
  const p = new Person();
  const r = await p.post("needs", { skill: "logos", pay: "honey", maxHoney: 80, days: 7 });
  await p.post(`asks/${r.ask.id}`, { answer: "yes" });
  const f = await p.until("a paid offer", (m) => m.offers.find((x) => x.honey > 0));
  await p.post(`offers/${f.id}/answer`, { answer: "yes" });
  const t = await p.until("the work", (m) => m.trades.find((x) => x.state === "delivered"));
  await p.refused(`trades/${t.id}/return`, { reason: "I spoke to Maria about it" }, 400, "bad_request");
  const back = await p.post(`trades/${t.id}/return`, { reason: "not_good_enough" });
  assert.deepEqual([back.trade.state, back.honey], ["returned", 100]);
  await p.refused(`trades/${t.id}/return`, { reason: "not_good_enough" }, 409, "not_now");
  await p.refused(`trades/${t.id}/accept`, {}, 409, "not_now");
  await everyDrop(hiveOf(p.id));
});

await ok("a skill: a yes to offer it, somebody made up wants it, a yes to do it, and honey is earned", async () => {
  const p = new Person();
  const r = await p.post("skills", { skill: "infographics", honey: 10, days: 7 });
  const skill = r.skill as SkillView;
  assert.deepEqual([skill.state, r.ask.category, r.ask.risk], ["asking", "hive_offer", 7]);
  assert.match(r.ask.words, /^Offers infographics: 10 honey for each infographic, within \d+ days\./);
  await p.market();
  assert.equal((await run("SELECT 1 FROM buzzy_hive_offers WHERE skill_id = $1", [skill.id])).length, 0);
  await p.post(`asks/${r.ask.id}`, { answer: "yes" });
  const work = await p.until("somebody who wants it", (m) => m.asks.find((a) => a.category === "hive_work"), 80);
  assert.equal(work.risk, 8);
  assert.match(work.line, /^A made-up buyer wants your infographics for \d+ trial honey\. Do it\?$/);
  assert.match(work.words, /trial honey.*made-up buyer/);
  const t0 = (await p.market()).trades.find((t) => t.id === work.tradeId)!;
  assert.deepEqual([t0.side, t0.state, t0.turn], ["selling", "agreeing", "you"]);
  const yes = await p.post(`asks/${work.id}`, { answer: "yes" });
  assert.deepEqual([yes.trade.state, yes.trade.turn], ["making", "you"]);
  for (let i = 0; i < 3; i++) await p.market();
  assert.equal((await p.market()).trades.find((t) => t.id === t0.id)!.state, "making", "work was handed over without the person");
  const over = await p.post(`trades/${t0.id}/deliver`);
  assert.equal(over.trade.state, "delivered");
  const done = await p.until("the honey", (m) => m.trades.find((t) => t.id === t0.id && t.state === "done"));
  const m = await p.market();
  assert.equal(m.honey, 100 + done.split!.maker);
  assert.ok(done.split!.platform > 0 && done.split!.platform < done.split!.maker);
  await everyDrop(hiveOf(p.id));
});

console.log("\nApprovals\n");

await ok("approved: the need goes up, the offer is taken and told afterwards, within the month's honey", async () => {
  const p = new Person();
  await p.approve("hive_seek", { answer: "general" });
  await p.approve("hive_buy", { answer: "general", limitHoney: 25 });
  const spent = async () => Number(((await run("SELECT used_honey FROM buzzy_approvals WHERE user_id = $1 AND category = 'hive_buy'", [p.id])) as any[])[0].used_honey);
  let bought = 0;
  for (let i = 0; i < 10; i++) {
    const r = await p.post("needs", { skill: "icons", pay: "honey", maxHoney: 20, days: 7 });
    assert.equal(r.ask, null);
    assert.equal(r.need.state, "open");
    const m = await p.until("taken or asked", (x) => (x.trades.length > bought || x.asks.length ? x : null));
    if (m.asks.length) {
      assert.equal(m.asks[0]!.category, "hive_buy");
      assert.ok((await spent()) + m.asks[0]!.honey > 25, "asked although the limit had room");
      break;
    }
    bought = m.trades.length;
    assert.ok((await spent()) <= 25);
    assert.ok(m.notes.some((x) => /Agreed to buy icons/.test(x.line)));
  }
  assert.ok(bought >= 1, "nothing was bought under the approval");
  assert.ok((await p.market()).asks.length === 1, "the limit never stopped it");
});

await ok("\"always\" on one question covers the next ones of that kind", async () => {
  const p = new Person();
  const one = await p.post("needs", { skill: "posters" });
  const r = await p.post(`asks/${one.ask.id}`, { answer: "always" });
  assert.deepEqual([r.approval.id, r.approval.answer], ["hive_seek", "general"]);
  const two = await p.post("needs", { skill: "sheets" });
  assert.equal(two.ask, null);
});

await ok("\"never\" is said when they ask themselves, and never asked about otherwise", async () => {
  const p = new Person();
  await p.approve("hive_buy", { answer: "never" });
  const r = await p.post("needs", { skill: "slides", days: 7, maxHoney: 80 });
  await p.post(`asks/${r.ask.id}`, { answer: "yes" });
  const i = await p.until("a suggestion", (m) => m.asks[0]);
  assert.equal(i.category, "hive_take_free", "suggested buying to somebody who said never");
  await p.approve("hive_seek", { answer: "never" });
  await p.refused("needs", { skill: "icons" }, 409, "never");
  assert.equal((await run("SELECT 1 FROM buzzy_hive_posts WHERE user_id = $1 AND skill = 'icons' AND install_id = (SELECT id FROM buzzy_hive_installs WHERE user_id = $1 AND kind = 'person')", [p.id])).length, 0);
});

await ok("a no is final for that offer, and the next best is suggested", async () => {
  const p = new Person();
  const r = await p.post("needs", { skill: "headlines", days: 7, maxHoney: 80 });
  await p.post(`asks/${r.ask.id}`, { answer: "yes" });
  const first = await p.until("a question", (m) => m.asks[0]);
  await p.post(`asks/${first.id}`, { answer: "no" });
  const second = await p.until("another", (m) => m.asks[0]);
  assert.notEqual(second.offerId, first.offerId);
  await p.refused(`asks/${first.id}`, { answer: "yes" }, 409, "already_answered");
});

console.log("\nSeveral people's installs in one Hive\n");

const TOGETHER: HiveOptions = { pace: FAST, hive: "test:together", madeUp: 0, crowdMin: 1, alikeMin: 1 };
const crew = Array.from({ length: 5 }, () => new Person(TOGETHER));
const [bo, cy, di, el, fay] = crew as [Person, Person, Person, Person, Person];
await ok("need, offers from three others, approval on both sides, trade, delivery, ledger", async () => {
  for (const [p, honey] of [[cy, 0], [di, 20], [el, 40]] as const) {
    const r = await p.post("skills", { skill: "logos", honey, days: 3 });
    await p.post(`asks/${r.ask.id}`, { answer: "yes" });
  }
  const r = await bo.post("needs", { skill: "logos", days: 7, maxHoney: 80 });
  await bo.post(`asks/${r.ask.id}`, { answer: "yes" });
  const m = await bo.until("three offers", (x) => (x.offers.length === 3 ? x : null));
  const paid = m.offers.find((f) => f.honey === 20)!;
  const took = await bo.post(`offers/${paid.id}/answer`, { answer: "yes" });
  assert.equal(took.trade.state, "agreeing");
  // Only the maker is asked, and nobody else hears of it.
  assert.equal((await cy.market()).asks.length + (await el.market()).asks.length + (await fay.market()).asks.length, 0);
  const work = await di.until("their question", (x) => x.asks[0]);
  assert.equal(work.category, "hive_work");
  await di.post(`asks/${work.id}`, { answer: "yes" });
  assert.deepEqual([(await bo.market()).honey, (await bo.market()).held], [80, 20]);
  await bo.refused(`trades/${took.trade.id}/deliver`, {}, 409, "not_now");
  await di.post(`trades/${took.trade.id}/deliver`);
  await di.refused(`trades/${took.trade.id}/accept`, { stars: 5 }, 409, "not_now");
  await bo.post(`trades/${took.trade.id}/accept`, { stars: 4 });
  assert.deepEqual([(await bo.market()).honey, (await bo.market()).held, (await di.market()).honey], [80, 0, 116]);
  await everyDrop("test:together");
});

await ok("nobody else can read, answer or finish what isn't theirs", async () => {
  const r = await bo.post("needs", { skill: "logos", days: 7, maxHoney: 80 });
  await fay.refused(`asks/${r.ask.id}`, { answer: "yes" }, 404, "not_found");
  await fay.refused(`needs/${r.need.id}/stop`, {}, 404, "not_found");
  await bo.post(`asks/${r.ask.id}`, { answer: "yes" });
  const f = await bo.until("an offer", (x) => x.offers.find((y) => y.state === "waiting"));
  await fay.refused(`offers/${f.id}/answer`, { answer: "yes" }, 404, "not_found");
  const t = (await bo.post(`offers/${f.id}/answer`, { answer: "yes" })).trade;
  for (const act of ["accept", "deliver"]) await fay.refused(`trades/${t.id}/${act}`, {}, 404, "not_found");
});

console.log("\nTwo at once\n");

await ok("ten yeses to three offers for one need make one trade, and honey is set aside once", async () => {
  const o: HiveOptions = { ...TOGETHER, hive: "test:race" };
  const [buyer, ...makers] = Array.from({ length: 4 }, () => new Person(o)) as [Person, ...Person[]];
  for (const p of makers) { await p.approve("hive_work", { answer: "dont_ask" }); const r = await p.post("skills", { skill: "icons", honey: 20, days: 3 }); await p.post(`asks/${r.ask.id}`, { answer: "yes" }); }
  const r = await buyer.post("needs", { skill: "icons", days: 7, maxHoney: 80 });
  await buyer.post(`asks/${r.ask.id}`, { answer: "yes" });
  const m = await buyer.until("three offers", (x) => (x.offers.length === 3 ? x : null));
  const answers = await Promise.all(Array.from({ length: 10 }, (_, i) => buyer.call("POST", `offers/${m.offers[i % 3]!.id}/answer`, { answer: "yes" })));
  assert.equal(answers.filter((a) => a.status === 200).length, 1, JSON.stringify(answers.map((a) => a.body.code ?? "ok")));
  const after = await buyer.market();
  assert.equal(after.trades.filter((t) => t.state !== "called_off").length, 1);
  assert.equal(after.honey + after.held, 100);
  assert.equal(after.held, 20);
  const id = after.trades[0]!.id;
  await buyer.until("the work", (x) => x.trades.find((t) => t.state === "delivered"));
  const ends = await Promise.all([...Array(5)].flatMap(() => [buyer.call("POST", `trades/${id}/accept`, { stars: 5 }), buyer.call("POST", `trades/${id}/return`, { reason: "too_late" })]));
  assert.equal(ends.filter((e) => e.status === 200).length, 1);
  await everyDrop("test:race");
});

console.log("\nWhen nobody does anything\n");

await ok("no answer, no look, no work: each ends by itself, and the honey goes back to the buyer", async () => {
  const o: HiveOptions = { ...TOGETHER, hive: "test:late" };
  const buyer = new Person(o), maker = new Person(o);
  const s = await maker.post("skills", { skill: "logos", honey: 40, days: 3 });
  await maker.post(`asks/${s.ask.id}`, { answer: "yes" });
  const agreeOn = async (upTo: "agreeing" | "making" | "delivered"): Promise<string> => {
    const r = await buyer.post("needs", { skill: "logos", days: 7, maxHoney: 80 });
    await buyer.post(`asks/${r.ask.id}`, { answer: "yes" });
    const f = await buyer.until("an offer", (x) => x.offers.find((y) => y.needId === r.need.id));
    const id = (await buyer.post(`offers/${f.id}/answer`, { answer: "yes" })).trade.id as string;
    if (upTo === "agreeing") return id;
    await maker.post(`asks/${(await maker.until("ask", (x) => x.asks[0])).id}`, { answer: "yes" });
    if (upTo === "delivered") await maker.post(`trades/${id}/deliver`);
    return id;
  };
  const after = async (id: string, days: number) => {
    await run("UPDATE buzzy_hive_trades SET created_at = created_at - make_interval(days => $2::int), updated_at = updated_at - make_interval(days => $2::int) WHERE id = $1", [id, days]);
    return (await buyer.market()).trades.find((t) => t.id === id)!;
  };
  const a = await agreeOn("agreeing");
  assert.equal((await after(a, 2)).state, "agreeing");
  assert.equal((await after(a, 2)).state, "called_off");
  assert.equal((await maker.market()).asks.length, 0, "still asked about a trade that ended");
  const b = await agreeOn("making");
  assert.equal((await after(b, 5)).state, "making");
  assert.equal((await after(b, 2)).state, "returned");
  const c = await agreeOn("delivered");
  assert.equal((await after(c, 6)).state, "delivered");
  assert.equal((await after(c, 2)).state, "returned");
  const m = await buyer.market();
  assert.deepEqual([m.honey, m.held, (await maker.market()).honey], [100, 0, 100]);
  await everyDrop("test:late");
});

await ok("a signal ends by itself after thirty days, with its offers and its question", async () => {
  const p = new Person();
  const r = await p.post("needs", { skill: "logos", days: 7 });
  await p.post(`asks/${r.ask.id}`, { answer: "yes" });
  const s = await p.post("skills", { skill: "icons", honey: 10, days: 7 });
  await p.post(`asks/${s.ask.id}`, { answer: "yes" });
  await p.until("a suggestion", (m) => m.asks[0]);
  await run("UPDATE buzzy_hive_posts SET ends_at = now() - interval '1 minute' WHERE id IN ($1, $2)", [r.need.id, s.skill.id]);
  const m = await p.market();
  // A buyer who ordered before the skill ran out still waits for an answer, and that one stays.
  assert.deepEqual([m.needs.find((x) => x.id === r.need.id)!.state, m.skills[0]!.state, m.asks.filter((a) => !a.tradeId).length], ["ended", "stopped", 0]);
  for (const a of m.asks) assert.ok(a.category === "hive_work" && m.trades.some((t) => t.id === a.tradeId && t.state === "agreeing"), `still asked: ${a.line}`);
  assert.ok(m.offers.filter((f) => f.needId === r.need.id).every((f) => f.state === "gone"));
});

console.log("\nWhen something breaks off halfway\n");

await ok("a first look that broke off leaves nobody without a purse, and no honey is lost", async () => {
  const p = new Person();
  await p.market();
  await run("DELETE FROM buzzy_hive_honey WHERE user_id = $1", [p.id]);
  await run("DELETE FROM buzzy_hive_purses WHERE user_id = $1", [p.id]);
  const m = await p.market();
  assert.equal(m.honey, 100);
  const [r] = await run("SELECT count(*)::int AS n FROM buzzy_hive_purses WHERE user_id = $1", [p.id]) as any[];
  assert.equal(r.n, 61);
  await everyDrop(hiveOf(p.id));
});

await ok("honey isn't paid into a purse that isn't there", async () => {
  const p = new Person();
  const r = await p.post("needs", { skill: "logos", pay: "honey", maxHoney: 80, days: 7 });
  await p.post(`asks/${r.ask.id}`, { answer: "yes" });
  const f = await p.until("an offer", (m) => m.offers.find((x) => x.honey > 0));
  const t = (await p.post(`offers/${f.id}/answer`, { answer: "yes" })).trade;
  await p.until("the work", (m) => m.trades.find((x) => x.state === "delivered"));
  for (const from of ["honey", "purses"]) await run(`DELETE FROM buzzy_hive_${from} WHERE install_id = (SELECT seller_install FROM buzzy_hive_trades WHERE id = $1)`, [t.id]);
  await p.refused(`trades/${t.id}/accept`, {}, 409, "not_now");
  assert.equal((await p.market()).held, f.honey);
  // The look just now gave the maker a purse, so it can go on.
  await p.post(`trades/${t.id}/accept`);
  await everyDrop(hiveOf(p.id));
});

await ok("a mode that can't be read stops everything and takes nothing down", async () => {
  const p = new Person();
  const r = await p.post("needs", { skill: "logos", days: 7 });
  const broken = ((strings: TemplateStringsArray, ...values: unknown[]) =>
    /FROM buzzy_privacy_mode WHERE user_id/.test(strings.join("?")) ? Promise.reject(new Error("gone for a moment")) : sql(strings, ...values)) as unknown as Sql;
  (broken as unknown as { query: unknown }).query = sql.query;
  const seen = await hiveRoute(broken, p.id, "GET", "market", null, PRACTICE);
  // Refused as in Lockdown, but not called Lockdown: nobody knows that it is on.
  for (const r2 of [seen, await hiveRoute(broken, p.id, "GET", "question", null, PRACTICE), await hiveRoute(broken, p.id, "POST", "needs", { skill: "logos" }, PRACTICE)]) {
    assert.deepEqual([r2.status, r2.body.ok, r2.body.code], [503, false, "mode_unread"]);
    assert.match(String(r2.body.error), /couldn't be read.*Try again/);
    assert.doesNotMatch(JSON.stringify(r2.body), /Lockdown/);
  }
  const m = await p.market();
  assert.deepEqual([m.locked, m.needs[0]!.state, m.asks[0]!.id], [false, "asking", r.ask.id]);
});

await ok("an answer that was given but not carried out is carried out later, and nothing is asked twice", async () => {
  const p = new Person();
  const yes = await p.post("needs", { skill: "logos", days: 7 });
  const no = await p.post("needs", { skill: "icons", days: 7 });
  const lost = await p.post("needs", { skill: "slides", days: 7 });
  await run("UPDATE buzzy_hive_asks SET state = 'yes' WHERE id = $1", [yes.ask.id]);
  await run("UPDATE buzzy_hive_asks SET state = 'no' WHERE id = $1", [no.ask.id]);
  await run("DELETE FROM buzzy_hive_asks WHERE id = $1", [lost.ask.id]);
  assert.ok((await p.market()).needs.every((x) => x.state === "asking"), "picked up while it could still be under way");
  await run("UPDATE buzzy_hive_posts SET updated_at = now() - interval '1 minute' WHERE user_id = $1 AND state = 'asking'", [p.id]);
  const m = await p.market();
  assert.deepEqual([yes, no, lost].map((r) => m.needs.find((x) => x.id === r.need.id)!.state), ["open", "stopped", "stopped"]);
});

await ok("a maker who was never asked, or whose answer got lost, isn't forgotten", async () => {
  const o: HiveOptions = { ...TOGETHER, hive: "test:lost" };
  const buyer = new Person(o), maker = new Person(o);
  const s = await maker.post("skills", { skill: "logos", honey: 10, days: 3 });
  await maker.post(`asks/${s.ask.id}`, { answer: "yes" });
  for (const [lose, ends] of [["DELETE FROM buzzy_hive_asks WHERE id = $1", "asked"], ["UPDATE buzzy_hive_asks SET state = 'yes' WHERE id = $1", "making"], ["UPDATE buzzy_hive_asks SET state = 'no' WHERE id = $1", "called_off"]] as const) {
    const r = await buyer.post("needs", { skill: "logos", days: 7 });
    await buyer.post(`asks/${r.ask.id}`, { answer: "yes" });
    const f = await buyer.until("an offer", (x) => x.offers.find((y) => y.needId === r.need.id));
    const id = (await buyer.post(`offers/${f.id}/answer`, { answer: "yes" })).trade.id;
    const ask = (await maker.until("a question", (x) => x.asks.find((a) => a.tradeId === id)));
    await run(lose, [ask.id]);
    await run("UPDATE buzzy_hive_trades SET updated_at = now() - interval '1 minute' WHERE id = $1", [id]);
    const m = await maker.market();
    const t = m.trades.find((x) => x.id === id)!;
    if (ends === "asked") {
      const again = m.asks.find((a) => a.tradeId === id)!;
      await maker.post(`asks/${again.id}`, { answer: "no" });
    } else assert.equal(t.state, ends);
  }
  await everyDrop("test:lost");
});

await ok("no question stays about something that is over", async () => {
  const p = new Person();
  const r = await p.post("needs", { skill: "logos", days: 7 });
  await p.post(`asks/${r.ask.id}`, { answer: "yes" });
  await p.until("a suggestion", (m) => m.asks[0]);
  await run("UPDATE buzzy_hive_posts SET state = 'stopped' WHERE id = $1", [r.need.id]);
  const m = await p.market();
  assert.deepEqual([m.asks, m.question], [[], null]);
});

await ok("twenty at once: five needs up, one skill of a kind", async () => {
  const p = new Person();
  await p.market();
  const needs = await Promise.all(Array.from({ length: 20 }, () => p.call("POST", "needs", { skill: "logos" })));
  assert.equal(needs.filter((x) => x.status === 200).length, 5);
  assert.ok(needs.filter((x) => x.status !== 200).every((x) => x.body.code === "too_many"));
  const skills = await Promise.all(Array.from({ length: 10 }, () => p.call("POST", "skills", { skill: "logos", honey: 10, days: 7 })));
  assert.equal(skills.filter((x) => x.status === 200).length, 1);
});

console.log("\nLockdown\n");

await ok("switched on: signals and questions are gone, nothing shows, and every write is refused", async () => {
  const p = new Person();
  const r = await p.post("needs", { skill: "research", days: 7 });
  await p.post(`asks/${r.ask.id}`, { answer: "yes" });
  await p.until("a question", (m) => m.asks[0]);
  await p.post("skills", { skill: "logos", honey: 10, days: 7 });
  await p.mode("lockdown");
  const [c] = await run(`SELECT (SELECT count(*)::int FROM buzzy_hive_posts WHERE user_id = $1 AND state IN ('asking','open')) AS up,
    (SELECT count(*)::int FROM buzzy_hive_asks WHERE user_id = $1 AND state = 'waiting') AS asks, (SELECT count(*)::int FROM buzzy_hive_offers WHERE user_id = $1 AND state = 'waiting') AS offers`, [p.id]) as any[];
  assert.deepEqual(c, { up: 0, asks: 0, offers: 0 });
  const before = JSON.stringify(await run("SELECT count(*)::int FROM buzzy_hive_posts", []));
  const m = await p.market();
  assert.equal(m.locked, true);
  assert.match(m.say!, /^Lockdown is on/);
  assert.deepEqual([m.needs, m.skills, m.offers, m.ideas, m.asks, m.question, m.trades, m.notes], [[], [], [], [], [], null, [], []]);
  for (const [path, body] of [["needs", { skill: "logos" }], ["skills", { skill: "logos", honey: 0 }], ["look", { skill: "logos" }]] as const) await p.refused(path, body, 403, "lockdown");
  assert.equal(JSON.stringify(await run("SELECT count(*)::int FROM buzzy_hive_posts", [])), before);
  await p.mode("advocate");
  const back = await p.market();
  assert.equal(back.needs.find((x) => x.id === r.need.id)!.state, "stopped", "a signal came back by itself");
});

await ok("an agreed trade pauses on both sides, nothing moves, and it goes on afterwards", async () => {
  const o: HiveOptions = { ...TOGETHER, hive: "test:pause" };
  const buyer = new Person(o), maker = new Person(o);
  const s = await maker.post("skills", { skill: "logos", honey: 40, days: 3 });
  await maker.post(`asks/${s.ask.id}`, { answer: "yes" });
  const r = await buyer.post("needs", { skill: "logos", days: 7, maxHoney: 80 });
  await buyer.post(`asks/${r.ask.id}`, { answer: "yes" });
  const f = await buyer.until("an offer", (x) => x.offers[0]);
  const t = (await buyer.post(`offers/${f.id}/answer`, { answer: "yes" })).trade;
  await maker.post(`asks/${(await maker.until("ask", (x) => x.asks[0])).id}`, { answer: "yes" });
  await maker.post(`trades/${t.id}/deliver`);
  await maker.mode("lockdown");
  const seen = (await buyer.market()).trades[0]!;
  assert.deepEqual([seen.state, seen.paused, seen.turn], ["delivered", true, null]);
  await buyer.refused(`trades/${t.id}/accept`, { stars: 5 }, 409, "not_now");
  await everyDrop("test:pause");
  await maker.mode("advocate");
  await buyer.post(`trades/${t.id}/accept`, { stars: 5 });
  assert.equal((await maker.market()).honey, 132);
  await everyDrop("test:pause");
});

await ok("somebody in Lockdown is not there for others: no offers from them, none to them", async () => {
  const o: HiveOptions = { ...TOGETHER, hive: "test:absent" };
  const buyer = new Person(o), maker = new Person(o);
  const s = await maker.post("skills", { skill: "logos", honey: 0, days: 3 });
  await maker.post(`asks/${s.ask.id}`, { answer: "yes" });
  // The mode alone, as if the clearing up had failed.
  await run("INSERT INTO buzzy_privacy_mode (user_id, mode) VALUES ($1, 'lockdown') ON CONFLICT (user_id) DO UPDATE SET mode = 'lockdown'", [maker.id]);
  const r = await buyer.post("needs", { skill: "logos", days: 7 });
  await buyer.post(`asks/${r.ask.id}`, { answer: "yes" });
  for (let i = 0; i < 3; i++) assert.equal((await buyer.market()).offers.length, 0);
});

console.log("\nWhat goes out\n");

await ok("words that look private, unclear or unknown go nowhere", async () => {
  const p = new Person();
  for (const text of ["I need a logo for my divorce lawyer", "infographics about my diabetes", "a poster for our church", "Necesito un logo para mi panadería de la esquina y también unas cosas más para la semana"]) {
    await p.refused("needs", { text }, 400, "private");
  }
  await p.refused("needs", { text: "somebody to walk the dog" }, 400, "unknown_skill");
  await p.refused("needs", { text: "a logo and a poster" }, 400, "unknown_skill");
  await p.refused("needs", { skill: "my secret plan" }, 400, "unknown_skill");
  assert.equal((await run("SELECT 1 FROM buzzy_hive_posts p JOIN buzzy_hive_installs i ON i.id = p.install_id WHERE p.user_id = $1 AND i.kind = 'person'", [p.id])).length, 0);
});

await ok("terms that would stand out are held back before anything is asked, with ones that don't", async () => {
  const p = new Person();
  const r = await p.refused("skills", { skill: "logos", honey: 320, days: 7 }, 409, "stands_out");
  assert.ok(r.prices.length > 0 && r.error.includes(String(r.prices[0])));
  const again = await p.post("skills", { skill: "logos", honey: r.prices[0], days: 7 });
  assert.equal(again.skill.state, "asking");
});

await ok("every price and speed the made-up crowd has can be offered, for every kind of work", async () => {
  const p = new Person();
  await p.market();
  const skills = ((await p.call("GET", "catalogue")).body.skills as any[]).map((s) => s.id);
  for (const skill of skills) for (const honey of [0, 5, 10, 20, 40, 80]) for (const days of [1, 3, 7]) {
    const r = await p.post("skills", { skill, honey, days });
    await run("DELETE FROM buzzy_hive_posts WHERE id = $1", [r.skill.id]);
  }
});

await ok("a look leaves no signal, needs its own yes, and what it finds can be taken", async () => {
  const p = new Person();
  const r = await p.post("look", { skill: "translation" });
  assert.deepEqual([r.found, r.ask.category, r.ask.risk], [null, "hive_look", 2]);
  const yes = await p.post(`asks/${r.ask.id}`, { answer: "yes" });
  const found = yes.found as OfferView[];
  assert.equal(found.length, 5);
  assert.equal((await run("SELECT 1 FROM buzzy_hive_posts p JOIN buzzy_hive_installs i ON i.id = p.install_id WHERE p.user_id = $1 AND i.kind = 'person'", [p.id])).length, 0);
  const t = (await p.post(`offers/${found.find((f) => f.honey <= 100)!.id}/answer`, { answer: "yes" })).trade;
  await p.until("the work", (m) => m.trades.find((x) => x.id === t.id && x.state === "delivered"));
});

console.log("\nPractice only\n");

await ok("real trading is off, and nothing outside the code can switch it on", async () => {
  assert.equal(HIVE_REAL_TRADING, false);
  const src = readFileSync("src/lib/buzzy/hive/settings.ts", "utf8");
  assert.match(src, /export const HIVE_REAL_TRADING: boolean = false;/);
  for (const f of readdirSync("src/lib/buzzy/hive")) {
    const code = readFileSync(join("src/lib/buzzy/hive", f), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
    assert.doesNotMatch(code, /process\.env|import\.meta\.env|ar_wallet|wallet["'/]|fetch\(/, `${f} reaches outside`);
  }
});

await ok("the database refuses honey or a trade that isn't made up", async () => {
  await assert.rejects(run("UPDATE buzzy_hive_trades SET made_up = false", []));
  await assert.rejects(run("UPDATE buzzy_hive_honey SET made_up = false", []));
  await assert.rejects(run("UPDATE buzzy_hive_purses SET balance = -1", []));
});

await ok("two accounts never meet: nothing in one practice Hive is in another", async () => {
  const [r] = await run(`SELECT count(*)::int AS n FROM buzzy_hive_installs WHERE hive LIKE 'practice:%' AND hive <> 'practice:' || user_id`, []) as any[];
  assert.equal(r.n, 0);
  const [t] = await run(`SELECT count(*)::int AS n FROM buzzy_hive_trades WHERE hive LIKE 'practice:%' AND from_user_id <> to_user_id`, []) as any[];
  assert.equal(t.n, 0);
});

await ok("a closed account leaves nothing behind", async () => {
  await deleteAccountData(sql, ada.id);
  for (const t of ["installs", "posts", "offers", "asks", "purses", "honey", "notes"]) {
    assert.equal((await run(`SELECT 1 FROM buzzy_hive_${t} WHERE user_id = $1`, [ada.id])).length, 0, t);
  }
});

console.log(`\n${pass} passed, ${fail} failed`);
await db.close();
process.exit(fail ? 1 : 0);
