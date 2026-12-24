/**
 * Work for work, and asking for less once, from start to finish (src/lib/buzzy/hive/), on a real
 * database with every migration and through the function the routes call:
 *   - in a practice Hive: a skill, a need paid with it, the offers, both yeses, both parts, both looks;
 *   - the other way round: a made-up buyer wants a swap, or asks for less;
 *   - who hears what somebody would give in return: the one maker whose offer is taken, and nobody else;
 *   - somebody who delivers and gets nothing back, a stop, a no, silence and Lockdown, on both sides;
 *   - one question for less for each offer, always asked, and a no leaves the offer as it was;
 *   - never more than one open question between two sides about one need;
 *   - all of it when both sides press at the same moment (BZ_PG_POOL=8 makes those real races).
 *
 * Run: npx tsx scripts/test-sweep-hive-swaps.ts
 */
import { PGlite } from "@electric-sql/pglite";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { setApproval } from "../src/lib/buzzy/approvals";
import { hiveRoute } from "../src/lib/buzzy/hive/route";
import { hiveOf } from "../src/lib/buzzy/hive/settings";
import type { HiveOptions } from "../src/lib/buzzy/hive/store";
import type { AskView, Market, OfferView, TradeView } from "../src/lib/buzzy/hive/types";
import { setMode } from "../src/lib/buzzy/openBoards";
import type { Sql } from "../src/lib/db";

let pass = 0, fail = 0;
const ok = async (name: string, fn: () => Promise<void> | void) => {
  try { await fn(); pass++; console.log(`  ok   ${name}`); }
  catch (e) { fail++; console.log(`  FAIL ${name}: ${(e as Error).stack?.split("\n").slice(0, 5).join("\n         ")}`); }
};
const db = new PGlite();
const dir = join(process.cwd(), "migrations");
for (const f of readdirSync(dir).filter((n) => n.endsWith(".sql")).sort()) {
  try { await db.exec(readFileSync(join(dir, f), "utf8")); }
  catch (e) { console.error(`migration ${f} failed: ${(e as Error).message}`); process.exit(1); }
}
type Row = Record<string, any>;
const run = async (text: string, params: unknown[] = []): Promise<Row[]> => (await db.query(text, params)).rows as Row[];
const sql = ((strings: TemplateStringsArray, ...values: unknown[]) => {
  let text = "";
  strings.forEach((s, i) => { text += s + (i < values.length ? "$" + (i + 1) : ""); });
  return run(text, values);
}) as unknown as Sql;
(sql as unknown as { query: unknown }).query = (text: string, params?: unknown[]) => run(text, params ?? []);

const FAST = { showWithin: 0, gather: 0, work: 0, moveEvery: 0 };
let n = 0;
class Person {
  readonly id = `swap-${++n}`;
  constructor(readonly o: HiveOptions = { pace: FAST }) {}
  call(method: string, rest: string, body?: unknown): Promise<{ status: number; body: Row }> {
    return hiveRoute(sql, this.id, method, rest, body, this.o) as Promise<{ status: number; body: Row }>;
  }
  async post(rest: string, body: unknown = {}): Promise<Row> {
    const r = await this.call("POST", rest, body);
    assert.equal(r.status, 200, `POST ${rest}: ${JSON.stringify(r.body)}`);
    return r.body;
  }
  async refused(rest: string, body: unknown, status: number, code: string): Promise<Row> {
    const r = await this.call("POST", rest, body);
    assert.deepEqual([r.status, r.body.code], [status, code], JSON.stringify(r.body));
    return r.body;
  }
  async market(): Promise<Market> {
    const r = await this.call("GET", "market");
    assert.equal(r.status, 200, JSON.stringify(r.body));
    return r.body as unknown as Market;
  }
  async until<T>(what: string, find: (m: Market) => T | undefined | null | false, looks = 60): Promise<T> {
    let last: Market | null = null;
    for (let i = 0; i < looks; i++) { last = await this.market(); const found = find(last); if (found) return found; }
    throw new Error(`never: ${what} ${JSON.stringify(last).slice(0, 1200)}`);
  }
  async up(rest: "needs" | "skills", body: Row): Promise<Row> {
    const r = await this.post(rest, body);
    return r.ask ? this.post(`asks/${r.ask.id}`, { answer: "yes" }) : r;
  }
  async mode(mode: "advocate" | "lockdown") { assert.equal((await setMode(sql, this.id, { mode })).status, 200); }
  async approve(category: string, body: unknown) { const r = await setApproval(sql, this.id, category, body); assert.equal(r.status, 200, JSON.stringify(r.body)); }
  trade = async (id: string): Promise<TradeView> => (await this.market()).trades.find((t) => t.id === id)!;
}
/** The next made-up buyer who wants something. Only a few come in a day and some buy elsewhere, so days go by. */
async function buyer(p: Person): Promise<AskView> {
  for (let i = 0; i < 40; i++) {
    for (let k = 0; k < 6; k++) { const a = (await p.market()).asks.find((x) => x.tradeId); if (a) return a; }
    await run("UPDATE buzzy_hive_posts SET created_at = created_at - interval '2 days' WHERE user_id = $1 AND kind = 'need'", [p.id]);
  }
  throw new Error("no buyer came in eighty days");
}
async function everyDrop(hive: string): Promise<void> {
  const [r] = await run(`SELECT (SELECT coalesce(sum(p.balance + p.held), 0)::int FROM buzzy_hive_purses p JOIN buzzy_hive_installs i ON i.id = p.install_id WHERE i.hive = $1) AS purses,
      (SELECT coalesce(sum(p.held), 0)::int FROM buzzy_hive_purses p JOIN buzzy_hive_installs i ON i.id = p.install_id WHERE i.hive = $1) AS held,
      (SELECT coalesce(sum(honey), 0)::int FROM buzzy_hive_trades WHERE hive = $1 AND state IN ('making', 'delivered')) AS under_way,
      (SELECT coalesce(sum(bee_honey), 0)::int FROM buzzy_hive_trades WHERE hive = $1 AND state = 'done') AS bee,
      (SELECT count(*)::int * 100 FROM buzzy_hive_purses p JOIN buzzy_hive_installs i ON i.id = p.install_id WHERE i.hive = $1) AS started`, [hive]);
  assert.equal(r!.purses + r!.bee, r!.started, JSON.stringify(r));
  assert.equal(r!.held, r!.under_way, JSON.stringify(r));
}

console.log("\nA swap in a practice Hive\n");

const ada = new Person();
await ok("work can only be promised from a skill that is up and has a price", async () => {
  const bad = await ada.refused("needs", { skill: "infographics", amount: 5, pay: "swap", give: "logos" }, 409, "no_skill");
  assert.match(bad.error, /First offer that/);
  await ada.refused("needs", { skill: "infographics", pay: "swap" }, 400, "bad_request");
  await ada.up("skills", { skill: "icons", honey: 0, days: 7 });
  await ada.refused("needs", { skill: "infographics", pay: "swap", give: "icons" }, 409, "no_skill");
  await ada.refused("skills", { skill: "logos", honey: 0, days: 7, swaps: true }, 400, "bad_request");
  const s = await ada.post("skills", { skill: "logos", honey: 40, days: 7, swaps: true });
  assert.match(s.ask.words, /40 honey for each logo, or about as much work in return/);
  assert.equal(s.skill.swaps, true);
  await ada.post(`asks/${s.ask.id}`, { answer: "yes" });
  await ada.refused("needs", { skill: "logos", pay: "swap", give: "logos" }, 400, "bad_request");
  await ada.refused("needs", { skill: "infographics", pay: "free", give: "logos" }, 400, "bad_request");
  await ada.refused("needs", { skill: "infographics", pay: "swap", give: "my client's logo" }, 400, "bad_request");
  assert.equal((await ada.market()).needs.length, 0, "a refused need stayed behind");
});

let deal: TradeView;
await ok("the need says that work is given in return, and not which", async () => {
  const r = await ada.post("needs", { skill: "infographics", amount: 5, days: 7, pay: "swap", give: "logos" });
  assert.equal(r.ask.words, "Looking for infographics: 5 infographics, within 7 days. For work in return.");
  assert.deepEqual([r.need.pay, r.need.swap, r.need.maxHoney, r.need.give], ["swap", "only", null, { skill: "logos", skillName: "logos", on: true }]);
  await ada.post(`asks/${r.ask.id}`, { answer: "yes" });
  const m = await ada.until("swaps", (x) => (x.offers.some((f) => f.needId === r.need.id) && x.asks.some((a) => a.offerId) ? x : null));
  const offers = m.offers.filter((f) => f.needId === r.need.id);
  for (const f of offers) {
    assert.deepEqual([f.pay, f.honey, f.split, f.category, f.title], ["swap", 0, null, "hive_swap", "5 infographics"]);
    assert.ok(f.swap!.skill === "logos" && /^\d+ logos?$/.test(f.swap!.title) && f.swap!.worth % 40 === 0, JSON.stringify(f.swap));
  }
  const ask = m.asks.find((a) => a.offerId)!, pick = offers.find((f) => f.id === ask.offerId)!;
  assert.deepEqual([ask.category, ask.risk, ask.counter], ["hive_swap", 8, false]);
  assert.equal(ask.line, "Swap your logos for infographics with a made-up maker?");
  assert.ok(ask.words.includes(`You make ${pick.swap!.title}, within`) && ask.words.includes("You get 5 infographics, within") && /each keeps their own/.test(ask.words), ask.words);
  assert.equal(m.ideas[0]!.category, "hive_swap");
  deal = (await ada.post(`asks/${ask.id}`, { answer: "yes" })).trade;
  assert.deepEqual([deal.state, deal.turn, deal.honey, deal.swap!.make.title, deal.swap!.get.title], ["agreeing", "them", 0, pick.swap!.title, "5 infographics"]);
});
await ok("both hand in, both look, both say it's good: then each has the other's, and no honey moved", async () => {
  const making = await ada.until("their yes and their part", (m) => m.trades.find((t) => t.id === deal.id && t.state === "making" && t.swap!.get.state === "in"));
  assert.deepEqual([making.turn, making.swap!.make.state, making.canStop], ["you", "making", true]);
  assert.equal(making.swap!.get.delivery, null, "what came was shown before both parts were in");
  await ada.refused(`trades/${deal.id}/accept`, { stars: 5 }, 409, "not_now");
  const over = (await ada.post(`trades/${deal.id}/deliver`)).trade as TradeView;
  assert.deepEqual([over.state, over.turn, over.canStop], ["delivered", "you", false]);
  assert.equal(over.swap!.get.delivery!.pieces, 5);
  assert.match(over.swap!.get.delivery!.note, /practice/);
  await ada.refused(`trades/${deal.id}/deliver`, {}, 409, "not_now");
  await ada.post(`trades/${deal.id}/accept`, { stars: 4 });
  const done = await ada.until("their look", (m) => m.trades.find((t) => t.id === deal.id && t.state === "done"));
  assert.ok(done.swap!.get.stars === 4 && done.swap!.make.stars! >= 3 && done.why === null);
  assert.equal((await ada.market()).honey, 100);
  await everyDrop(hiveOf(ada.id));
  const [k] = await run("SELECT p.delivered, p.stars_count, t.give_amount FROM buzzy_hive_posts p JOIN buzzy_hive_trades t ON t.give_skill_id = p.id WHERE t.id = $1", [deal.id]);
  assert.deepEqual([k!.delivered, k!.stars_count], [k!.give_amount, 1], "the work in return isn't in their record");
});
await ok("with honey fine too, free, paid and swapped offers come side by side", async () => {
  await ada.up("needs", { skill: "slides", amount: 2, days: 7, pay: "either", maxHoney: 80, give: "logos" });
  const m = await ada.until("all three", (x) => (["free", "honey", "swap"].every((p) => x.offers.some((f) => f.skill === "slides" && f.pay === p)) ? x : null));
  const need = m.needs.find((x) => x.skill === "slides")!;
  assert.equal(need.words, "Looking for slide decks: 2 slide decks, within 7 days. Free, for honey or for work in return.");
  const all = m.offers.filter((f) => f.needId === need.id);
  assert.equal(new Set(all.flatMap((f) => [f.who, f.install])).size, all.length * 2, "two offers share a number");
  const idea = m.ideas.find((i) => i.needId === need.id)!;
  assert.equal(new Set(idea.offerIds).size, all.length);
});
await ok("somebody made up wants a swap for a skill that is open to it, and says so in the question", async () => {
  const p = new Person();
  await p.up("skills", { skill: "logos", honey: 20, days: 7, swaps: true });
  let seen: AskView | null = null;
  for (let i = 0; i < 40 && !seen; i++) {
    const a = await buyer(p);
    if (a.category === "hive_swap") seen = a;
    await p.post(`asks/${a.id}`, { answer: a.category === "hive_swap" ? "yes" : "no" });
  }
  assert.match(seen!.line, /^Swap your logos for .+ with a made-up maker\?$/);
  assert.match(seen!.words, /^You make \d+ logos?, within .+ You get \d+ /);
  const t = await p.trade(seen!.tradeId!);
  assert.deepEqual([t.side, t.state, t.turn], ["selling", "making", "you"]);
  await p.post(`trades/${t.id}/deliver`);
  await p.until("both parts", (m) => m.trades.find((x) => x.id === t.id && x.state === "delivered" && x.turn === "you"));
  await p.post(`trades/${t.id}/return`, { reason: "not_good_enough" });
  assert.deepEqual([(await p.trade(t.id)).state, (await p.market()).honey], ["returned", 100]);
});
await ok("somebody who doesn't take work in return is never asked to", async () => {
  const p = new Person();
  await p.up("skills", { skill: "logos", honey: 20, days: 7 });
  for (let i = 0; i < 12; i++) {
    const a = await buyer(p);
    assert.equal(a.category, "hive_work");
    await p.post(`asks/${a.id}`, { answer: "no" });
  }
});

console.log("\nTwo people, and what can go wrong between them\n");

const together = (hive: string, more: HiveOptions = {}): HiveOptions => ({ pace: FAST, hive: `test:${hive}`, madeUp: 0, crowdMin: 1, alikeMin: 1, ...more });
interface Pair { asker: Person; maker: Person; need: Row; offer: OfferView; o: HiveOptions }
/** Somebody who gives logos for infographics, and somebody who makes those and takes work in return. */
async function pair(hive: string): Promise<Pair> {
  const o = together(hive), asker = new Person(o), maker = new Person(o);
  await asker.up("skills", { skill: "logos", honey: 20, days: 7 });
  await maker.up("skills", { skill: "infographics", honey: 20, days: 3, swaps: true });
  const { need } = await asker.up("needs", { skill: "infographics", amount: 2, days: 7, pay: "swap", give: "logos" });
  const offer = await asker.until("an offer", (m) => m.offers.find((f) => f.needId === need.id && !f.mine));
  return { asker, maker, need, offer, o };
}
async function agreed(hive: string): Promise<Pair & { id: string }> {
  const p = await pair(hive), id = (await p.asker.post(`offers/${p.offer.id}/answer`, { answer: "yes" })).trade.id as string;
  await p.maker.post(`asks/${(await p.maker.until("the question", (m) => m.asks[0])).id}`, { answer: "yes" });
  return { ...p, id };
}
const later = (id: string, days: number) => run(`UPDATE buzzy_hive_trades SET created_at = created_at - make_interval(days => $2::int), updated_at = updated_at - make_interval(days => $2::int),
  agreed_at = agreed_at - make_interval(days => $2::int), both_in_at = both_in_at - make_interval(days => $2::int) WHERE id = $1`, [id, days]);

await ok("which work comes in return is told to one maker, after the yes, and to nobody else", async () => {
  const { asker, maker, offer, need } = await pair("hears"), other = new Person(asker.o);
  await other.up("skills", { skill: "infographics", honey: 20, days: 3, swaps: true });
  const before = [await maker.market(), await other.market()];
  for (const m of before) {
    const seen = m.needs.find((x) => x.id === need.id)!;
    assert.deepEqual([seen.pay, seen.swap, "give" in seen], ["swap", "only", false]);
    assert.doesNotMatch(JSON.stringify(m), /logo/i, "it says what would be given in return");
    const mine = m.offers.find((f) => f.mine)!;
    assert.deepEqual([mine.pay, mine.honey, mine.swap, mine.counter], ["swap", 0, null, null]);
  }
  const t = (await asker.post(`offers/${offer.id}/answer`, { answer: "yes" })).trade as TradeView;
  const told = await maker.until("the question", (m) => m.asks[0]);
  assert.equal(told.line, "Swap your infographics for logos with a made-up maker?");
  assert.doesNotMatch(JSON.stringify(await other.market()), /logo/i);
  const seen = await maker.trade(t.id);
  assert.deepEqual([seen.side, seen.swap!.make.title, seen.swap!.get.title], ["selling", "2 infographics", "2 logos"]);
});
await ok("one hands in and the other never does: it ends by itself, and nobody saw or kept anything", async () => {
  for (const first of ["asker", "maker"] as const) {
    const p = await agreed(`never-${first}`), did = p[first], other = first === "asker" ? p.maker : p.asker;
    await did.post(`trades/${p.id}/deliver`);
    const waits = await did.trade(p.id), owes = await other.trade(p.id);
    assert.deepEqual([waits.turn, waits.canStop, owes.turn], ["them", true, "you"]);
    assert.equal(owes.swap!.get.state, "in");
    assert.equal(owes.swap!.get.delivery ?? owes.delivery, null, "the other's part showed before both were in");
    // Handing in one part must not give the other one more time: 7 days for the logos, and 3 on top.
    await later(p.id, 9);
    assert.equal((await did.trade(p.id)).state, "making");
    await later(p.id, 2);
    const end = await did.trade(p.id);
    assert.deepEqual([end.state, end.why, end.swap!.get.delivery], ["returned", "Both parts weren't in, in time.", null]);
    await other.refused(`trades/${p.id}/deliver`, {}, 409, "not_now");
    await everyDrop(p.o.hive!);
  }
});
await ok("either side can stop until both parts are in, also after handing in, and not afterwards", async () => {
  const a = await agreed("stop");
  await a.maker.post(`trades/${a.id}/deliver`);
  await a.maker.post(`trades/${a.id}/stop`);
  assert.deepEqual([(await a.asker.trade(a.id)).state, (await a.asker.trade(a.id)).why], ["returned", "It was stopped before both parts were in."]);
  const b = await agreed("stop2");
  await b.asker.post(`trades/${b.id}/deliver`);
  await b.maker.post(`trades/${b.id}/deliver`);
  for (const p of [b.asker, b.maker]) await p.refused(`trades/${b.id}/stop`, {}, 409, "not_now");
  await b.maker.refused(`trades/${b.id}/return`, { reason: "because Maria said so" }, 400, "bad_request");
});
await ok("one says it's good and the other sends it back, or never looks: each keeps their own", async () => {
  const p = await agreed("half-good");
  for (const x of [p.asker, p.maker]) await x.post(`trades/${p.id}/deliver`);
  await p.asker.post(`trades/${p.id}/accept`, { stars: 5 });
  assert.deepEqual([(await p.asker.trade(p.id)).state, (await p.asker.trade(p.id)).turn, (await p.maker.trade(p.id)).turn], ["delivered", "them", "you"]);
  await p.asker.refused(`trades/${p.id}/return`, { reason: "too_late" }, 409, "not_now");
  await p.maker.post(`trades/${p.id}/return`, { reason: "not_what_was_asked" });
  const q = await agreed("silent");
  for (const x of [q.asker, q.maker]) await x.post(`trades/${q.id}/deliver`);
  await q.maker.post(`trades/${q.id}/accept`);
  await later(q.id, 8);
  for (const [x, why] of [[p, "It wasn't what was asked for."], [q, "Not both of you looked in time."]] as const) {
    const end = await x.asker.trade(x.id);
    assert.deepEqual([end.state, end.why, end.swap!.get.delivery], ["returned", why, null]);
    assert.equal((await run("SELECT sum(delivered)::int AS n FROM buzzy_hive_posts WHERE hive = $1", [x.o.hive]))[0]!.n, 0, "a swap that fell through counts as finished work");
  }
});
await ok("the maker says no: the need is open again, and nothing was made", async () => {
  const p = await pair("no"), t = (await p.asker.post(`offers/${p.offer.id}/answer`, { answer: "yes" })).trade;
  await p.maker.post(`asks/${(await p.maker.until("ask", (m) => m.asks[0])).id}`, { answer: "no" });
  const m = await p.asker.market();
  assert.deepEqual([m.trades.find((x) => x.id === t.id)!.state, m.needs[0]!.state], ["called_off", "open"]);
});
await ok("Lockdown on either side freezes both halves, says only \"paused\" to the other, and it goes on afterwards", async () => {
  for (const [who, name] of [["asker", "lock-a"], ["maker", "lock-m"]] as const) {
    const p = await agreed(name), locks = p[who], other = who === "asker" ? p.maker : p.asker;
    await locks.post(`trades/${p.id}/deliver`);
    const was = await other.trade(p.id);
    await locks.mode("lockdown");
    const seen = await other.trade(p.id);
    assert.deepEqual(seen, { ...was, paused: true, turn: null, canStop: false });
    assert.doesNotMatch(JSON.stringify(await other.market()).replace('"locked":false', ""), /lock/i);
    for (const step of ["deliver", "stop", "accept"]) await other.refused(`trades/${p.id}/${step}`, {}, 409, "not_now");
    await locks.refused(`trades/${p.id}/stop`, {}, 403, "lockdown");
    await later(p.id, 60);
    assert.equal((await other.trade(p.id)).state, "making", "a deadline ended it during Lockdown");
    // Off again: the sixty days in it aren't held against anybody, and there is a full ten to hand in.
    await locks.mode("advocate");
    assert.equal((await other.trade(p.id)).state, "making", "the time in Lockdown was counted");
    await other.post(`trades/${p.id}/deliver`);
    await locks.mode("lockdown");
    await other.refused(`trades/${p.id}/accept`, {}, 409, "not_now");
    await other.refused(`trades/${p.id}/return`, { reason: "too_late" }, 409, "not_now");
    await locks.mode("advocate");
    for (const x of [locks, other]) await x.post(`trades/${p.id}/accept`);
    assert.equal((await other.trade(p.id)).state, "done");
  }
});
await ok("a skill that is taken down changes nothing for what was offered, and brings no new swaps", async () => {
  const p = await pair("down"), skill = (await p.asker.market()).skills[0]!;
  await p.asker.post(`skills/${skill.id}/stop`);
  const m = await p.asker.market();
  assert.equal(m.needs[0]!.give!.on, false);
  await new Person(p.o).up("skills", { skill: "infographics", honey: 20, days: 3, swaps: true });
  assert.equal((await p.asker.market()).offers.filter((f) => f.needId === p.need.id).length, 1);
  assert.equal((await p.asker.post(`offers/${p.offer.id}/answer`, { answer: "yes" })).trade.state, "agreeing");
});
await ok("approved: both yeses and both parts go by themselves and are told; a look is still theirs. Never: never", async () => {
  const p = await pair("approved");
  await p.maker.approve("hive_swap", { answer: "general", limitCount: 1 });
  const t = (await p.asker.post(`offers/${p.offer.id}/answer`, { answer: "yes" })).trade as TradeView;
  assert.equal(t.state, "making");
  const m = await p.maker.until("their part", (x) => (x.trades[0]?.swap!.make.state === "in" ? x : null));
  assert.equal(m.notes[0]!.line, "Agreed to swap your infographics for logos with a made-up maker.");
  assert.equal(m.trades[0]!.swap!.get.state, "making", "the other person's part went in without them");
  await p.asker.post(`trades/${t.id}/deliver`);
  for (let i = 0; i < 3; i++) await p.maker.market();
  assert.deepEqual([(await p.maker.trade(t.id)).state, (await p.maker.trade(t.id)).turn], ["delivered", "you"]);
  // The one a month is used up, so the next one is asked.
  const { need } = await p.asker.up("needs", { skill: "infographics", days: 7, pay: "swap", give: "logos" });
  const f = await p.asker.until("an offer", (x) => x.offers.find((y) => y.needId === need.id));
  await p.asker.post(`offers/${f.id}/answer`, { answer: "yes" });
  assert.equal((await p.maker.until("a question", (x) => x.asks[0])).category, "hive_swap");
  const q = await pair("never");
  await q.maker.approve("hive_swap", { answer: "never" });
  assert.equal((await q.asker.post(`offers/${q.offer.id}/answer`, { answer: "yes" })).trade.state, "called_off");
  await q.asker.approve("hive_swap", { answer: "never" });
  for (const a of (await q.asker.market()).asks) await q.asker.post(`asks/${a.id}`, { answer: "no" });
  await q.asker.up("needs", { skill: "infographics", days: 7, pay: "swap", give: "logos" });
  for (let i = 0; i < 4; i++) assert.equal((await q.asker.market()).asks.length, 0, "suggested a swap to somebody who said never");
});

await ok("a skill that is offered anew keeps the record of a swap that ends after that", async () => {
  const p = await agreed("anew"), old = (await p.asker.market()).skills[0]!;
  await p.asker.post(`skills/${old.id}/stop`);
  await p.asker.up("skills", { skill: "logos", honey: 40, days: 7 });
  for (const x of [p.asker, p.maker]) await x.post(`trades/${p.id}/deliver`);
  await p.maker.post(`trades/${p.id}/accept`, { stars: 1 });
  await p.asker.post(`trades/${p.id}/accept`);
  const rows = await run("SELECT id, delivered, stars_sum FROM buzzy_hive_posts WHERE user_id = $1 AND kind = 'skill' ORDER BY created_at DESC", [p.asker.id]);
  assert.deepEqual(rows.map((r) => [r.delivered, r.stars_sum]), [[2, 1], [0, 0]], "one star was left behind with the old one");
});

console.log("\nAsking for less, once\n");

async function priced(hive: string, more: HiveOptions = {}): Promise<Pair> {
  const o = together(hive, more), asker = new Person(o), maker = new Person(o);
  await maker.up("skills", { skill: "infographics", honey: 20, days: 3 });
  const { need } = await asker.up("needs", { skill: "infographics", amount: 5, days: 7, maxHoney: 80, pay: "either" });
  await run("UPDATE buzzy_hive_posts SET max_honey = NULL WHERE id = $1", [need.id]);
  const offer = await asker.until("an offer", (m) => m.offers.find((f) => f.needId === need.id));
  return { asker, maker, need, offer, o };
}
await ok("a yes to less is a deal at once: the honey set aside and the split are the new ones", async () => {
  const p = await priced("less-yes");
  assert.deepEqual(p.offer.counter, { choices: [{ value: 50, words: "50 trial honey" }, { value: 25, words: "25 trial honey" }], asked: null, state: null });
  for (const to of [100, 49, 0, -50, "50", null]) await p.asker.refused(`offers/${p.offer.id}/answer`, { answer: "less", to }, 400, "bad_request");
  await p.maker.refused(`offers/${p.offer.id}/answer`, { answer: "less", to: 50 }, 404, "not_found");
  // An approval was for what they offered. This is less, so it's asked, and the approval isn't used up.
  await p.maker.approve("hive_work", { answer: "dont_ask", limitCount: 5 });
  const r = await p.asker.post(`offers/${p.offer.id}/answer`, { answer: "less", to: 50 });
  assert.deepEqual([r.offer.state, r.offer.honey, r.offer.counter.state, r.offer.counter.asked.words, r.offer.counter.choices], ["waiting", 100, "asked", "50 trial honey", []]);
  await p.asker.refused(`offers/${p.offer.id}/answer`, { answer: "less", to: 25 }, 409, "one_counter");
  const a = (await p.maker.market()).asks[0]!;
  assert.deepEqual([a.category, a.counter, a.canBeGeneral, a.honey], ["hive_work", true, false, 50]);
  assert.equal(a.line, "Somebody made up offers 50 trial honey, not 100 trial honey, for your infographics. All right?");
  assert.equal(a.words, "Yes is a deal: you make 5 infographics and get 40 trial honey when they're happy with it; BeeZilla keeps 10. No leaves your offer at 100 trial honey.");
  await p.maker.refused(`asks/${a.id}`, { answer: "always" }, 409, "always_ask");
  assert.equal(Number((await run("SELECT used_count FROM buzzy_approvals WHERE user_id = $1", [p.maker.id]))[0]!.used_count), 0);
  const t = (await p.maker.post(`asks/${a.id}`, { answer: "yes" })).trade as TradeView;
  assert.deepEqual([t.state, t.honey, t.split], ["making", 50, { maker: 40, platform: 10 }]);
  const m = await p.asker.market();
  assert.deepEqual([m.honey, m.held, m.needs[0]!.state], [50, 50, "closed"]);
  assert.equal(m.notes[0]!.line, "They said yes to 50 trial honey for 5 infographics.");
  await p.maker.post(`trades/${t.id}/deliver`);
  await p.asker.post(`trades/${t.id}/accept`);
  assert.equal((await p.maker.market()).honey, 140);
  await everyDrop(p.o.hive!);
});
await ok("a no leaves the offer as it was, for a plain yes or no, and it can't be asked again", async () => {
  const p = await priced("less-no");
  await p.asker.post(`offers/${p.offer.id}/answer`, { answer: "less", to: 25 });
  for (let i = 0; i < 3; i++) assert.equal((await p.asker.market()).asks.length, 0, "asked about the same offer while its maker thinks");
  await p.maker.post(`asks/${(await p.maker.market()).asks[0]!.id}`, { answer: "no" });
  const m = await p.asker.until("the offer again", (x) => (x.asks[0] ? x : null)), f = m.offers[0]!;
  assert.deepEqual([f.state, f.honey, f.counter!.state, f.counter!.choices.length], ["waiting", 100, "no", 0]);
  assert.equal(m.notes[0]!.line, "They said no to 25 trial honey for 5 infographics. Their offer of 100 trial honey still stands, yes or no.");
  await p.asker.refused(`offers/${f.id}/answer`, { answer: "less", to: 50 }, 409, "one_counter");
  assert.equal((await p.asker.post(`offers/${f.id}/answer`, { answer: "yes" })).trade.honey, 100);
});
await ok("taking it as it was while the maker thinks takes the question away; no answer in three days is a no", async () => {
  const p = await priced("less-take");
  await p.asker.post(`offers/${p.offer.id}/answer`, { answer: "less", to: 25 });
  const a = (await p.maker.market()).asks[0]!;
  await p.asker.post(`offers/${p.offer.id}/answer`, { answer: "yes" });
  await p.maker.refused(`asks/${a.id}`, { answer: "yes" }, 409, "already_answered");
  assert.deepEqual((await p.maker.market()).asks.map((x) => x.counter), [false]);
  const q = await priced("less-silent");
  await q.asker.post(`offers/${q.offer.id}/answer`, { answer: "less", to: 25 });
  await run("UPDATE buzzy_hive_offers SET counter_at = counter_at - interval '4 days' WHERE id = $1", [q.offer.id]);
  assert.equal((await q.asker.market()).offers[0]!.counter!.state, "no");
  assert.equal((await q.maker.market()).asks.length, 0);
});
await ok("not more honey than there is, not in Lockdown, and a maker who says never says no", async () => {
  const p = await priced("less-poor");
  await run("UPDATE buzzy_hive_purses SET balance = 30 WHERE user_id = $1", [p.asker.id]);
  await p.asker.refused(`offers/${p.offer.id}/answer`, { answer: "less", to: 50 }, 402, "not_enough_honey");
  await p.maker.approve("hive_work", { answer: "never" });
  assert.equal((await p.asker.post(`offers/${p.offer.id}/answer`, { answer: "less", to: 25 })).offer.counter.state, "no");
  const q = await priced("less-locked");
  await q.maker.mode("lockdown");
  await q.asker.refused(`offers/${q.offer.id}/answer`, { answer: "less", to: 25 }, 409, "already_answered");
});
await ok("fewer pieces in a swap goes the same way", async () => {
  const p = await pair("less-swap");
  assert.deepEqual([p.offer.swap!.title, p.offer.counter!.choices], ["2 logos", [{ value: 1, words: "1 logo" }]]);
  await p.asker.post(`offers/${p.offer.id}/answer`, { answer: "less", to: 1 });
  const a = (await p.maker.market()).asks[0]!;
  assert.deepEqual([a.category, a.line], ["hive_swap", "Somebody made up offers 1 logo, not 2 logos, for your infographics. All right?"]);
  const t = (await p.maker.post(`asks/${a.id}`, { answer: "yes" })).trade as TradeView;
  assert.deepEqual([t.state, t.swap!.get.title, t.swap!.make.title], ["making", "1 logo", "2 infographics"]);
});
await ok("a made-up maker takes less down to half, and a made-up buyer asks for less before taking it", async () => {
  // 80 down to 40 is half, 80 down to 20 isn't. Offers differ each time, so somebody else asks until one has that room.
  const room = async (): Promise<[Person, OfferView]> => {
    for (let i = 0; i < 20; i++) {
      const x = new Person();
      await x.up("needs", { skill: "logos", amount: 2, days: 7, pay: "honey", maxHoney: 80 });
      const f = (await x.until("offers", (m) => (m.offers.length ? m.offers : null))).find((k) => k.counter!.choices.length >= 2);
      if (f) return [x, f];
    }
    throw new Error("no offer with room");
  };
  const [p, f] = await room();
  const [near] = f.counter!.choices, far = f.counter!.choices.at(-1)!;
  await p.post(`offers/${f.id}/answer`, { answer: "less", to: near!.value });
  const t = await p.until("a deal", (m) => m.trades.find((x) => x.honey === near!.value));
  assert.equal(t.split!.maker + t.split!.platform, near!.value);
  const [q, g] = await room();
  await q.post(`offers/${g.id}/answer`, { answer: "less", to: g.counter!.choices.at(-1)!.value });
  assert.ok(far.value < near!.value);
  await q.until("a no", (m) => m.offers.find((x) => x.id === g.id && x.counter!.state === "no" && x.state === "waiting"));
  await everyDrop(hiveOf(p.id));

  const w = new Person({ pace: FAST, counters: 1 });
  await w.up("skills", { skill: "logos", honey: 20, days: 7 });
  const a = await w.until("somebody who asks for less", (m) => m.asks.find((x) => x.counter));
  await w.post(`asks/${a.id}`, { answer: "no" });
  const again = await w.until("the same buyer, at the price that was offered", (m) => m.asks.find((x) => x.tradeId));
  assert.ok(again.honey > a.honey && !again.counter);
});

console.log("\nOne question at a time, and both at once\n");

/** Between one maker and one need there is never more than one thing waiting for an answer. */
async function oneQuestion(hive: string): Promise<number> {
  const rows = await run(`SELECT f.need_id, f.from_install, count(*)::int AS n FROM buzzy_hive_asks a
      LEFT JOIN buzzy_hive_trades t ON t.id = a.trade_id JOIN buzzy_hive_offers f ON f.id = COALESCE(a.offer_id, t.offer_id)
     WHERE a.hive = $1 AND a.state = 'waiting' GROUP BY 1, 2`, [hive]);
  for (const r of rows) assert.equal(r.n, 1, `${r.n} open questions between one maker and one need`);
  const twice = await run("SELECT 1 FROM buzzy_hive_offers WHERE hive = $1 AND need_id IS NOT NULL GROUP BY need_id, from_install HAVING count(*) > 1", [hive]);
  assert.equal(twice.length, 0, "two offers from one maker for one need");
  return rows.length;
}
await ok("a busy Hive: one offer and one open question for each other side, at every step", async () => {
  const o = together("busy"), people = Array.from({ length: 6 }, () => new Person(o)), kinds = ["logos", "infographics", "icons"];
  for (const [i, p] of people.entries()) await p.up("skills", { skill: kinds[i % 3]!, honey: [10, 20][i % 2]!, days: 3, swaps: true });
  let seen = 0, x = 7;
  /** Seeded (mulberry32). What the Hive itself draws is random, so no two runs are the same. */
  const next = (k: number) => { x = (x + 0x6d2b79f5) | 0; let t = Math.imul(x ^ (x >>> 15), 1 | x); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) % k; };
  const counted = async () => {
    const [c] = await run("SELECT count(*) FILTER (WHERE give_skill IS NOT NULL AND state = 'done')::int AS swaps, count(*) FILTER (WHERE give_skill IS NULL AND state = 'done')::int AS sales FROM buzzy_hive_trades WHERE hive = $1", [o.hive]);
    const [l] = await run("SELECT count(*)::int AS n FROM buzzy_hive_offers WHERE hive = $1 AND counter_state IS NOT NULL", [o.hive]);
    return { swaps: c!.swaps as number, sales: c!.sales as number, less: l!.n as number };
  };
  let c = await counted();
  for (let round = 0; round < 40 || (round < 300 && !(c.swaps > 1 && c.sales > 1 && c.less > 1)); round++) {
    const p = people[next(6)]!, m = await p.market(), mine = kinds[people.indexOf(p) % 3]!, want = kinds.filter((k) => k !== mine)[next(2)]!;
    if (m.needs.filter((k) => k.mine && k.state === "open").length < 2) await p.up("needs", { skill: want, amount: 1 + next(3), days: 7, ...(next(2) ? { pay: "swap", give: mine } : { maxHoney: 80, give: mine }) });
    for (const a of m.asks) await p.call("POST", `asks/${a.id}`, { answer: next(3) ? "yes" : "no" });
    const f = m.offers.filter((k) => !k.mine && k.state === "waiting")[0];
    if (f) await p.call("POST", `offers/${f.id}/answer`, f.counter!.choices.length && next(4) ? { answer: "less", to: f.counter!.choices[0]!.value } : { answer: "yes" });
    for (const t of m.trades.filter((k) => k.turn === "you" && k.state !== "agreeing")) await p.call("POST", `trades/${t.id}/${t.state === "making" ? "deliver" : next(4) ? "accept" : "return"}`, { reason: "too_late" });
    seen += await oneQuestion(o.hive!);
    if (round % 10 === 9) c = await counted();
  }
  await everyDrop(o.hive!);
  console.log(`         ${seen} waiting questions looked at, ${c.swaps} swaps and ${c.sales} sales finished, ${c.less} asked for less`);
  assert.ok(seen > 40 && c.swaps > 1 && c.less > 1, "too little happened to mean anything");
});

const ROUNDS = 6;
/** Both at the very same moment, a few times over. */
async function race(what: string, make: (i: number) => Promise<{ steps: Array<() => Promise<{ status: number }>>; after: (won: number) => Promise<void> }>): Promise<void> {
  for (let i = 0; i < ROUNDS; i++) {
    const { steps, after } = await make(i), got = await Promise.all(steps.map((s) => s()));
    assert.ok(got.every((g) => g.status === 200 || g.status === 409), `${what}: ${JSON.stringify(got)}`);
    await after(got.filter((g) => g.status === 200).length);
  }
}
await ok("both hand in at once, several times over: both are in, once", () => race("hand in", async (i) => {
  const p = await agreed(`race-in-${i}`), go = (x: Person) => () => x.call("POST", `trades/${p.id}/deliver`);
  return { steps: [go(p.asker), go(p.maker), go(p.asker), go(p.maker)], after: async (won) => { assert.equal(won, 2); assert.equal((await p.asker.trade(p.id)).state, "delivered"); } };
}));
await ok("a yes and a no to what came, at once: done only when both said it's good, and each skill counts once", () => race("look", async (i) => {
  const p = await agreed(`race-look-${i}`);
  for (const x of [p.asker, p.maker]) await x.post(`trades/${p.id}/deliver`);
  const good = (x: Person) => () => x.call("POST", `trades/${p.id}/accept`, { stars: 5 }), back = () => p.maker.call("POST", `trades/${p.id}/return`, { reason: "too_late" });
  return {
    steps: i % 2 ? [good(p.asker), good(p.maker), good(p.asker), good(p.maker)] : [good(p.asker), good(p.maker), back, back],
    after: async () => {
      const [t] = await run("SELECT * FROM buzzy_hive_trades WHERE id = $1", [p.id]);
      assert.equal(t!.state === "done", t!.seller_half === "good" && t!.buyer_half === "good", JSON.stringify(t));
      assert.ok(["done", "returned"].includes(t!.state));
      const [d] = await run("SELECT sum(delivered)::int AS n FROM buzzy_hive_posts WHERE hive = $1", [p.o.hive]);
      assert.equal(d!.n, t!.state === "done" ? 4 : 0);
    },
  };
}));
await ok("a stop against the second part: it's over or it's in, never both", () => race("stop", async (i) => {
  const p = await agreed(`race-stop-${i}`);
  await p.maker.post(`trades/${p.id}/deliver`);
  return {
    steps: [() => p.maker.call("POST", `trades/${p.id}/stop`), () => p.asker.call("POST", `trades/${p.id}/deliver`)],
    after: async () => { const t = await p.asker.trade(p.id); assert.ok(t.state === "returned" ? t.why!.startsWith("It was stopped") : t.state === "delivered", JSON.stringify(t)); },
  };
}));
await ok("a yes to less and taking it as it was, at once: one trade, at one price, and every drop is there", () => race("less", async (i) => {
  const p = await priced(`race-less-${i}`);
  await p.maker.approve("hive_work", { answer: "dont_ask" });
  await p.asker.post(`offers/${p.offer.id}/answer`, { answer: "less", to: 50 });
  const a = (await p.maker.market()).asks[0]!;
  return {
    steps: [() => p.maker.call("POST", `asks/${a.id}`, { answer: "yes" }), () => p.asker.call("POST", `offers/${p.offer.id}/answer`, { answer: "yes" })],
    after: async () => {
      const t = await run("SELECT honey, state FROM buzzy_hive_trades WHERE hive = $1", [p.o.hive]);
      assert.equal(t.length, 1, JSON.stringify(t));
      assert.ok([50, 100].includes(t[0]!.honey) && t[0]!.state === "making", JSON.stringify(t));
      await everyDrop(p.o.hive!);
      await oneQuestion(p.o.hive!);
    },
  };
}));
await ok("ten questions for less at once: one goes out", async () => {
  const p = await priced("race-ten");
  const got = await Promise.all(Array.from({ length: 10 }, (_, i) => p.asker.call("POST", `offers/${p.offer.id}/answer`, { answer: "less", to: [50, 25][i % 2] })));
  assert.equal(got.filter((g) => g.status === 200).length, 1, JSON.stringify(got.map((g) => g.body.code ?? "ok")));
  assert.equal((await p.maker.market()).asks.length, 1);
});
await ok("Lockdown in the same moment as the last yes: it's done or it stands still, never half", () => race("lockdown", async (i) => {
  const p = await agreed(`race-lock-${i}`);
  for (const x of [p.asker, p.maker]) await x.post(`trades/${p.id}/deliver`);
  await p.asker.post(`trades/${p.id}/accept`);
  return {
    steps: [() => p.maker.call("POST", `trades/${p.id}/accept`), async () => { await p.asker.mode("lockdown"); return { status: 200 }; }],
    after: async () => {
      const [t] = await run("SELECT * FROM buzzy_hive_trades WHERE id = $1", [p.id]);
      assert.equal(t!.state === "done", t!.buyer_half === "good" && t!.seller_half === "good", JSON.stringify(t));
      await p.asker.mode("advocate");
    },
  };
}));

console.log(`\n${pass} passed, ${fail} failed`);
await db.close();
process.exit(fail ? 1 : 0);
