/**
 * Two things at the same moment in the Hive: ten presses of one button, a yes and a no together, a
 * stop, a deadline or Lockdown in the middle of a yes, two windows open, one monthly limit and two
 * purchases. Whichever wins, it happens once, both sides see the same, and every drop is there.
 *
 * Each pair is run again and again with a small random head start for one of them. On the embedded
 * database of CI the statements queue, so what crosses there is the steps between them; with a pool of
 * real connections (BZ_PG_POOL=8 with a stand-in) the statements themselves cross as well.
 *
 * Run: npx tsx scripts/test-sweep-hive-at-once.ts   (run by run-sweep-tests.mjs)
 */
import assert from "node:assert/strict";
import { move } from "../src/lib/buzzy/hive/move";
import { giveItBack, runOut } from "../src/lib/buzzy/hive/deals";
import { suggest } from "../src/lib/buzzy/hive/market";
import { myInstall, type PostRow } from "../src/lib/buzzy/hive/store";
import { addsUp, freshDb, later, nothingLeftHanging, Person, seeded, steps, together, type Answer, type Row } from "./hive-kit";

const { db, run, sql } = await freshDb();
const { ok, end } = steps();
const seed = Number(process.env.HIVE_SEED) || (Date.now() % 1_000_000);
const r = seeded(seed);
console.log(`\nAt the same moment (HIVE_SEED=${seed})\n`);
const ROUNDS = 25;

let hives = 0;
async function pair(honey = 20, makers = 1): Promise<{ hive: string; buyer: Person; makers: Person[]; maker: Person }> {
  const o = together(`once-${++hives}`), buyer = new Person(sql, o), list: Person[] = [];
  for (let i = 0; i < makers; i++) { const p = new Person(sql, o); await p.skill({ skill: "logos", honey, days: 3 }); list.push(p); }
  return { hive: o.hive!, buyer, makers: list, maker: list[0]! };
}
const WANT = { skill: "logos", days: 7, maxHoney: 80 };
async function trade(s: { buyer: Person; maker: Person }, upTo: "agreeing" | "making" | "delivered"): Promise<{ id: string; ask: Row; need: Row }> {
  const need = await s.buyer.need(WANT);
  const f = await s.buyer.until("an offer", (x) => x.offers.find((y) => y.needId === need.id && y.state === "waiting"));
  const id = (await s.buyer.post(`offers/${f.id}/answer`, { answer: "yes" })).trade.id as string;
  const ask = await s.maker.until("a question", (x) => x.asks.find((a) => a.tradeId === id));
  if (upTo !== "agreeing") await s.maker.post(`asks/${ask.id}`, { answer: "yes" });
  if (upTo === "delivered") await s.maker.post(`trades/${id}/deliver`);
  return { id, ask, need };
}
/** All of them now, each with a head start of its own, from nothing to a few database steps. */
async function atOnce<T>(...what: Array<() => Promise<T>>): Promise<T[]> {
  return Promise.all(what.map(async (f) => {
    const wait = r();
    if (wait > 0.4) { const until = performance.now() + wait * 6; while (performance.now() < until) await new Promise((go) => setImmediate(go)); }
    return f();
  }));
}
const won = (list: Answer[]): number => list.filter((a) => a.status === 200).length;
const noCrash = (list: Answer[]) => { for (const a of list) assert.ok(a.status < 500, `it broke: ${JSON.stringify(a.body)}`); };
const tradeRow = async (id: string): Promise<Row> => (await run("SELECT * FROM buzzy_hive_trades WHERE id = $1", [id]))[0]!;
async function settled(hive: string, all: Person[]): Promise<void> {
  await addsUp(run, hive);
  for (const p of all) await p.market();
  await addsUp(run, hive);
  await nothingLeftHanging(run, hive);
}
/** What came out, over all the rounds: a race where the same side always wins hasn't been tried. */
const outcomes = new Map<string, Map<string, number>>();
const came = (race: string, out: string) => { const m = outcomes.get(race) ?? new Map<string, number>(); m.set(out, (m.get(out) ?? 0) + 1); outcomes.set(race, m); };
const rounds = async (n: number, one: () => Promise<void>) => { for (let i = 0; i < n; i += 5) await Promise.all(Array.from({ length: 5 }, one)); };

await ok("two offers for one need are taken together: one trade", () => rounds(ROUNDS, async () => {
  const s = await pair(20, 2);
  await s.buyer.need(WANT);
  const m = await s.buyer.until("two offers", (x) => (x.offers.length === 2 ? x : null));
  const a = await atOnce(...m.offers.map((f) => () => s.buyer.call("POST", `offers/${f.id}/answer`, { answer: "yes" })));
  noCrash(a);
  assert.equal(won(a), 1, JSON.stringify(a.map((x) => x.body.code ?? "ok")));
  assert.equal((await run("SELECT 1 FROM buzzy_hive_trades WHERE hive = $1 AND state <> 'called_off'", [s.hive])).length, 1);
  await settled(s.hive, [s.buyer, ...s.makers]);
}));

for (const presses of [2, 10]) {
  await ok(`the same yes pressed ${presses} times: it counts once, on every question`, () => rounds(ROUNDS / (presses / 2), async () => {
    const s = await pair();
    const press = async (p: Person, rest: string, body: unknown) => {
      const a = await atOnce(...Array.from({ length: presses }, () => () => p.call("POST", rest, body)));
      noCrash(a);
      assert.equal(won(a), 1, `${rest}: ${JSON.stringify(a.map((x) => x.body.code ?? "ok"))}`);
    };
    const l = await s.buyer.post("look", { skill: "logos" });
    await press(s.buyer, `asks/${l.ask.id}`, { answer: "yes" });
    assert.equal((await run("SELECT 1 FROM buzzy_hive_offers WHERE hive = $1", [s.hive])).length, 1, "looked more than once");
    const n = await s.buyer.post("needs", WANT);
    await press(s.buyer, `asks/${n.ask.id}`, { answer: "yes" });
    const take = await s.buyer.until("a question", (x) => x.asks.find((a) => a.needId));
    await press(s.buyer, `asks/${take.id}`, { answer: "always" });
    const [u] = await run("SELECT used_count FROM buzzy_approvals WHERE user_id = $1 AND category = 'hive_buy'", [s.buyer.id]);
    assert.equal(u!.used_count, 1);
    const work = await s.maker.until("a question", (x) => x.asks[0]);
    await press(s.maker, `asks/${work.id}`, { answer: "yes" });
    await press(s.maker, `trades/${work.tradeId}/deliver`, {});
    await press(s.buyer, `trades/${work.tradeId}/accept`, { stars: 5 });
    const [k] = await run("SELECT delivered, stars_count FROM buzzy_hive_posts WHERE hive = $1 AND kind = 'skill'", [s.hive]);
    assert.deepEqual(k, { delivered: 1, stars_count: 1 });
    await settled(s.hive, [s.buyer, s.maker]);
  }));
}

await ok("yes and no at once: one of them counts, and what follows fits it", () => rounds(ROUNDS, async () => {
  const s = await pair(), t = await trade(s, "agreeing");
  const [yes, no] = await atOnce(...["yes", "no"].map((answer) => () => s.maker.call("POST", `asks/${t.ask.id}`, { answer })));
  noCrash([yes!, no!]);
  assert.equal(won([yes!, no!]), 1);
  assert.equal((await tradeRow(t.id)).state, yes!.status === 200 ? "making" : "called_off");
  came("yes, no", yes!.status === 200 ? "yes" : "no");
  await settled(s.hive, [s.buyer, s.maker]);
}));

await ok("stop and yes at once: a stopped need has no trade, a bought one can't be stopped", () => rounds(ROUNDS, async () => {
  const s = await pair(), need = await s.buyer.need(WANT);
  const ask = await s.buyer.until("a question", (x) => x.asks[0]);
  const [stop, yes] = await atOnce(() => s.buyer.call("POST", `needs/${need.id}/stop`), () => s.buyer.call("POST", `asks/${ask.id}`, { answer: "yes" }));
  noCrash([stop!, yes!]);
  const [n] = await run("SELECT state FROM buzzy_hive_posts WHERE id = $1", [need.id]);
  const made = (await run("SELECT 1 FROM buzzy_hive_trades WHERE need_id = $1", [need.id])).length;
  assert.deepEqual([n!.state, made], stop!.status === 200 ? ["stopped", 0] : ["closed", 1], JSON.stringify([stop!.body, yes!.body]));
  assert.equal(yes!.status === 200, made === 1, "the yes says something else than what happened");
  came("stop, yes", made ? "yes" : "stop");
  await settled(s.hive, [s.buyer, s.maker]);
}));

await ok("a skill that is stopped while somebody says yes to its offer: the trade is whole, or there is none", () => rounds(ROUNDS, async () => {
  const s = await pair();
  await s.buyer.need(WANT);
  const f = await s.buyer.until("an offer", (x) => x.offers[0]), k = (await s.maker.market()).skills[0]!;
  const [stop, yes] = await atOnce(() => s.maker.call("POST", `skills/${k.id}/stop`), () => s.buyer.call("POST", `offers/${f.id}/answer`, { answer: "yes" }));
  noCrash([stop!, yes!]);
  assert.equal(stop!.status, 200);
  assert.equal((await run("SELECT 1 FROM buzzy_hive_trades WHERE hive = $1", [s.hive])).length, yes!.status === 200 ? 1 : 0);
  came("stop a skill, yes", yes!.status === 200 ? "yes" : "stop");
  await settled(s.hive, [s.buyer, s.maker]);
}));

await ok("Lockdown and yes at once: afterwards nothing of theirs is up or waiting, and no honey moves", () => rounds(ROUNDS * 2, async () => {
  const s = await pair(), who = r() < 0.5 ? "buyer" as const : "maker" as const;
  const t = await trade(s, "agreeing");
  const [, yes] = await atOnce<Answer | void>(() => s[who].mode("lockdown"), () => s.maker.call("POST", `asks/${t.ask.id}`, { answer: "yes" }));
  noCrash([yes as Answer]);
  // Whoever looks in Lockdown clears up what slipped in between.
  assert.equal((await s[who].market()).locked, true);
  const now = await tradeRow(t.id);
  assert.ok(now.state === "making" || now.state === "called_off", now.state);
  assert.equal((yes as Answer).status === 200, now.state === "making", "the yes says something else than what happened");
  came("Lockdown, yes", now.state);
  assert.equal((await run("SELECT 1 FROM buzzy_hive_posts WHERE user_id = $1 AND state IN ('asking', 'open')", [s[who].id])).length, 0);
  assert.equal((await run("SELECT 1 FROM buzzy_hive_asks WHERE user_id = $1 AND state = 'waiting'", [s[who].id])).length, 0);
  const before = await run("SELECT max(id) AS last FROM buzzy_hive_honey");
  if (now.state === "making") await s.maker.call("POST", `trades/${t.id}/deliver`);
  assert.equal((await tradeRow(t.id)).state, now.state, "a step was taken in Lockdown");
  assert.equal((await run("SELECT 1 FROM buzzy_hive_honey h JOIN buzzy_hive_installs i ON i.id = h.install_id WHERE i.hive = $2 AND h.id > $1", [before[0]!.last, s.hive])).length, 0);
  await s[who].mode("advocate");
  await settled(s.hive, [s.buyer, s.maker]);
}));

await ok("good and send it back at once: the honey goes one way", () => rounds(ROUNDS, async () => {
  const s = await pair(), t = await trade(s, "delivered");
  const [good, back] = await atOnce(() => s.buyer.call("POST", `trades/${t.id}/accept`, { stars: 5 }), () => s.buyer.call("POST", `trades/${t.id}/return`, { reason: "too_late" }));
  noCrash([good!, back!]);
  assert.equal(won([good!, back!]), 1);
  assert.equal((await tradeRow(t.id)).state, good!.status === 200 ? "done" : "returned");
  came("good, back", good!.status === 200 ? "good" : "back");
  await settled(s.hive, [s.buyer, s.maker]);
}));

await ok("good twice with different stars: one of the two is kept, and it is the one that was answered", () => rounds(ROUNDS, async () => {
  const s = await pair(), t = await trade(s, "delivered");
  const a = await atOnce(...[1, 5].map((stars) => () => s.buyer.call("POST", `trades/${t.id}/accept`, { stars })));
  noCrash(a);
  assert.equal(won(a), 1);
  const kept = (await tradeRow(t.id)).stars;
  assert.equal(kept, a[0]!.status === 200 ? 1 : 5);
  const [k] = await run("SELECT delivered, stars_sum, stars_count FROM buzzy_hive_posts WHERE hive = $1 AND kind = 'skill'", [s.hive]);
  assert.deepEqual(k, { delivered: 1, stars_sum: kept, stars_count: 1 });
  came("1 star, 5 stars", String(kept));
  await settled(s.hive, [s.buyer, s.maker]);
}));

await ok("the deadline comes in the moment somebody says it's good: paid or given back, never both", () => rounds(ROUNDS, async () => {
  const s = await pair(), t = await trade(s, "delivered");
  await later(run, s.hive, 8 * 86_400);
  const [good] = await atOnce<Answer | void>(() => s.buyer.call("POST", `trades/${t.id}/accept`, { stars: 5 }), () => runOut(sql, s.hive), () => runOut(sql, s.hive));
  noCrash([good as Answer]);
  const now = await tradeRow(t.id);
  assert.equal(now.state, (good as Answer).status === 200 ? "done" : "returned");
  came("deadline, good", now.state);
  await settled(s.hive, [s.buyer, s.maker]);
}));

await ok("the deadline comes in the moment the maker says yes, or hands over", () => rounds(ROUNDS, async () => {
  const s = await pair(), a = await trade(s, "agreeing");
  await later(run, s.hive, 4 * 86_400);
  const [yes] = await atOnce<Answer | void>(() => s.maker.call("POST", `asks/${a.ask.id}`, { answer: "yes" }), () => runOut(sql, s.hive));
  noCrash([yes as Answer]);
  assert.equal((await tradeRow(a.id)).state, (yes as Answer).status === 200 ? "making" : "called_off");
  await settled(s.hive, [s.buyer, s.maker]);
  if ((yes as Answer).status !== 200) { came("deadline, maker", "called off"); return; }
  await later(run, s.hive, 7 * 86_400);
  const [over] = await atOnce<Answer | void>(() => s.maker.call("POST", `trades/${a.id}/deliver`), () => runOut(sql, s.hive));
  noCrash([over as Answer]);
  const now = (await tradeRow(a.id)).state;
  assert.ok(["delivered", "returned"].includes(now), now);
  came("deadline, maker", now);
  await settled(s.hive, [s.buyer, s.maker]);
}));

await ok("two windows look at once, eight times over: nothing is offered, asked or bought twice", () => rounds(ROUNDS, async () => {
  const s = await pair(20, 3);
  for (const p of s.makers) await p.approve("hive_work", { answer: "dont_ask" });
  await s.buyer.approve("hive_buy", { answer: "general", limitHoney: 100 });
  await s.buyer.need(WANT);
  const me = await myInstall(sql, s.buyer.id, s.buyer.o);
  await atOnce(...Array.from({ length: 8 }, () => async () => { await move(sql, me, s.buyer.o); }));
  await s.buyer.market();
  const trades = await run("SELECT honey FROM buzzy_hive_trades WHERE hive = $1", [s.hive]);
  assert.equal(trades.length, 1, `${trades.length} trades for one need`);
  const [u] = await run("SELECT used_honey, used_count FROM buzzy_approvals WHERE user_id = $1 AND category = 'hive_buy'", [s.buyer.id]);
  assert.deepEqual(u, { used_honey: 20, used_count: 1 }, "a step that lost the race wasn't handed back");
  assert.equal((await run("SELECT 1 FROM buzzy_hive_offers WHERE hive = $1", [s.hive])).length, 3);
  assert.equal((await run("SELECT 1 FROM buzzy_hive_notes WHERE user_id = $1", [s.buyer.id])).length, 1, "told more than once");
  await settled(s.hive, [s.buyer, ...s.makers]);
}));

await ok("one monthly limit and two purchases at once: room for one, so one is made and one is asked", () => rounds(ROUNDS, async () => {
  const s = await pair();
  await s.maker.approve("hive_work", { answer: "dont_ask" });
  await s.maker.skill({ skill: "icons", honey: 20, days: 3 });
  await s.buyer.need(WANT);
  await s.buyer.need({ ...WANT, skill: "icons" });
  await s.buyer.until("both asked about", (x) => x.asks.length === 2);
  await s.buyer.approve("hive_buy", { answer: "general", limitHoney: 30 });
  const me = await myInstall(sql, s.buyer.id, s.buyer.o), needs = await run("SELECT * FROM buzzy_hive_posts WHERE hive = $1 AND kind = 'need'", [s.hive]) as unknown as PostRow[];
  await Promise.all([...needs, ...needs].map((n) => suggest(sql, me, n, s.buyer.o)));
  const m = await s.buyer.market();
  assert.equal(m.trades.length, 1, "the limit was passed");
  assert.deepEqual(m.asks.map((a) => a.category), ["hive_buy"]);
  const [u] = await run("SELECT used_honey FROM buzzy_approvals WHERE user_id = $1 AND category = 'hive_buy'", [s.buyer.id]);
  assert.equal(u!.used_honey, 20);
  await settled(s.hive, [s.buyer, s.maker]);
}));

await ok("honey for one, and two makers say yes at once: one is made, the other ends, nothing is below nothing", () => rounds(ROUNDS, async () => {
  const s = await pair(80, 2);
  const one = await s.buyer.need(WANT), two = await s.buyer.need(WANT);
  const m = await s.buyer.until("offers", (x) => (x.offers.length === 4 ? x : null)), taken: string[] = [];
  for (const n of [one, two]) {
    const f = m.offers.find((x) => x.needId === n.id)!;
    taken.push((await s.buyer.post(`offers/${f.id}/answer`, { answer: "yes" })).trade.id);
  }
  const yes: Array<() => Promise<Answer>> = [];
  for (const p of s.makers) for (const a of (await p.market()).asks) yes.push(() => p.call("POST", `asks/${a.id}`, { answer: "yes" }));
  assert.equal(yes.length, 2);
  noCrash(await atOnce(...yes));
  assert.deepEqual((await Promise.all(taken.map(tradeRow))).map((t) => t.state).sort(), ["called_off", "making"]);
  await settled(s.hive, [s.buyer, ...s.makers]);
}));

await ok("two trades that cross, each with the other's purse, both end at once: nobody waits forever", () => rounds(ROUNDS, async () => {
  const o = together(`once-${++hives}`), a = new Person(sql, o), b = new Person(sql, o);
  await a.skill({ skill: "logos", honey: 20, days: 3 });
  await b.skill({ skill: "logos", honey: 40, days: 3 });
  const x = await trade({ buyer: a, maker: b }, "delivered"), y = await trade({ buyer: b, maker: a }, "delivered");
  const good = await atOnce(() => a.call("POST", `trades/${x.id}/accept`, { stars: 5 }), () => b.call("POST", `trades/${y.id}/accept`, { stars: 5 }));
  noCrash(good);
  assert.equal(won(good), 2);
  await settled(o.hive!, [a, b]);
}));

await ok("the way back can only be taken by the one it belongs to, also by the deadline's own door", async () => {
  const s = await pair(), t = await trade(s, "delivered");
  const maker = await myInstall(sql, s.maker.id, s.maker.o);
  assert.equal(await giveItBack(sql, maker, t.id, "too_late"), null);
});

for (const [race, m] of outcomes) console.log(`         ${race}: ${[...m].map(([k, v]) => `${v} × ${k}`).join(", ")}`);
await end(db);
