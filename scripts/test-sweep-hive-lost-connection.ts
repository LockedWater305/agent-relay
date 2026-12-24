/**
 * The connection to the database is lost at one query, and the person tries again. Every action of a
 * trade is broken off at every one of its queries, once before the query arrives and once after it was
 * done but the answer never came back. After that: no honey is lost or paid twice, nothing is bought
 * twice, no question or trade is stuck for good, and what was started can be finished.
 *
 * Run: npx tsx scripts/test-sweep-hive-lost-connection.ts   (run by run-sweep-tests.mjs)
 */
import assert from "node:assert/strict";
import { setApproval } from "../src/lib/buzzy/approvals";
import { setMode } from "../src/lib/buzzy/openBoards";
import type { Sql } from "../src/lib/db";
import { addsUp, breaksAt, everyQuery, freshDb, later, logged, nothingLeftHanging, Person, steps, together, type Answer, type Row } from "./hive-kit";

const { db, run, sql } = await freshDb();
const { ok, end } = steps();

let hives = 0;
interface Scene { hive: string; buyer: Person; maker: Person; others: Person[] }
/** One who wants logos, one who makes them for 20 honey, and a second who does too. */
async function scene(): Promise<Scene> {
  const o = together(`lost-${++hives}`);
  const [buyer, maker, second] = [new Person(sql, o), new Person(sql, o), new Person(sql, o)];
  await maker.skill({ skill: "logos", honey: 20, days: 3 });
  await second.skill({ skill: "logos", honey: 40, days: 3 });
  return { hive: o.hive!, buyer, maker, others: [second] };
}
const WANT = { skill: "logos", days: 7, maxHoney: 80 };
async function offered(s: Scene): Promise<{ need: Row; offer: Row; ask: Row }> {
  const need = await s.buyer.need(WANT);
  const m = await s.buyer.until("both offers and a question", (x) => (x.offers.length === 2 && x.asks.length ? x : null));
  return { need, ask: m.asks[0]!, offer: m.offers.find((f) => f.id === m.asks[0]!.offerId)! };
}
/** Up to a step of a trade between these two. */
async function trade(s: Scene, upTo: "agreeing" | "making" | "delivered"): Promise<{ id: string; ask: Row }> {
  await s.buyer.need(WANT);
  const f = await s.buyer.until("an offer for 20", (x) => x.offers.find((y) => y.honey === 20));
  const id = (await s.buyer.post(`offers/${f.id}/answer`, { answer: "yes" })).trade.id as string;
  const ask = await s.maker.until("a question", (x) => x.asks.find((a) => a.tradeId === id));
  if (upTo !== "agreeing") await s.maker.post(`asks/${ask.id}`, { answer: "yes" });
  if (upTo === "delivered") await s.maker.post(`trades/${id}/deliver`);
  return { id, ask };
}

/** Everybody goes on as people do: says yes, hands over, looks at it. Until nothing is left to do. */
async function goOn(s: Scene): Promise<void> {
  const left = async () => (await run(`
    SELECT EXISTS (SELECT 1 FROM buzzy_hive_asks WHERE hive = $1 AND state = 'waiting') OR EXISTS (SELECT 1 FROM buzzy_hive_trades WHERE hive = $1 AND state IN ('agreeing', 'making', 'delivered'))
        OR EXISTS (SELECT 1 FROM buzzy_hive_posts WHERE hive = $1 AND kind = 'need' AND state IN ('asking', 'open')) AS more`, [s.hive]))[0]!.more as boolean;
  for (let round = 0; round < 15; round++) {
    for (const p of [s.buyer, s.maker, ...s.others]) {
      const m = await p.market();
      for (const a of m.asks) await p.call("POST", `asks/${a.id}`, { answer: "yes" });
      for (const t of m.trades) {
        if (t.state === "making" && t.side === "selling") await p.post(`trades/${t.id}/deliver`);
        if (t.state === "delivered" && t.side === "buying") await p.post(`trades/${t.id}/accept`, { stars: 5 });
      }
      if (round && !(await left())) return;
    }
  }
  throw new Error("it never gets finished");
}

interface Action { name: string; set: (s: Scene) => Promise<(sql: Sql) => Promise<Answer>>; check?: (s: Scene) => Promise<void> }
const trades = (s: Scene, state = "done") => run("SELECT honey, stars, state FROM buzzy_hive_trades WHERE hive = $1 AND state = $2", [s.hive, state]);
const once = async (s: Scene) => assert.equal((await trades(s)).length, 1, "not bought exactly once");

const post = (p: Person, rest: string, body: unknown) => (x: Sql) => p.call("POST", rest, body, x);
const look = (p: Person) => (x: Sql) => p.call("GET", "market", undefined, x);
const ACTIONS: Action[] = [
  { name: "the first look", set: async (s) => { const p = new Person(sql, together(s.hive.slice(5))); s.others.push(p); return look(p); }, check: async (s) => {
    const [r] = await run("SELECT balance FROM buzzy_hive_purses WHERE user_id = $1", [s.others[1]!.id]);
    assert.equal(r!.balance, 100);
  } },
  { name: "saying what you need", set: async (s) => post(s.buyer, "needs", WANT) },
  { name: "saying what you need, approved before", set: async (s) => { await s.buyer.approve("hive_seek", { answer: "general" }); return post(s.buyer, "needs", WANT); } },
  { name: "yes to a need", set: async (s) => { const r = await s.buyer.post("needs", WANT); return post(s.buyer, `asks/${r.ask.id}`, { answer: "yes" }); }, check: once },
  { name: "no to a need", set: async (s) => { const r = await s.buyer.post("needs", WANT); return post(s.buyer, `asks/${r.ask.id}`, { answer: "no" }); }, check: async (s) => assert.equal((await trades(s)).length, 0) },
  { name: "always to a need", set: async (s) => { const r = await s.buyer.post("needs", WANT); return post(s.buyer, `asks/${r.ask.id}`, { answer: "always" }); }, check: once },
  { name: "offering a skill", set: async (s) => post(s.buyer, "skills", { skill: "icons", honey: 10, days: 7 }) },
  { name: "yes to offering a skill", set: async (s) => { const r = await s.buyer.post("skills", { skill: "icons", honey: 10, days: 7 }); return post(s.buyer, `asks/${r.ask.id}`, { answer: "yes" }); }, check: async (s) => {
    assert.equal((await run("SELECT 1 FROM buzzy_hive_posts WHERE hive = $1 AND skill = 'icons' AND state = 'open'", [s.hive])).length, 1);
  } },
  { name: "a look around", set: async (s) => post(s.buyer, "look", { skill: "logos" }) },
  { name: "yes to a look around", set: async (s) => { const r = await s.buyer.post("look", { skill: "logos" }); return post(s.buyer, `asks/${r.ask.id}`, { answer: "yes" }); } },
  { name: "the look that brings offers and a question", set: async (s) => { await s.buyer.need(WANT); return look(s.buyer); }, check: once },
  { name: "yes to the suggested offer", set: async (s) => { const { ask } = await offered(s); return post(s.buyer, `asks/${ask.id}`, { answer: "yes" }); }, check: once },
  { name: "always to the suggested offer", set: async (s) => { const { ask } = await offered(s); return post(s.buyer, `asks/${ask.id}`, { answer: "always" }); }, check: once },
  { name: "yes to another offer", set: async (s) => { const { offer } = await offered(s); const m = await s.buyer.market(); return post(s.buyer, `offers/${m.offers.find((f) => f.id !== offer.id)!.id}/answer`, { answer: "yes" }); }, check: once },
  { name: "stopping a need", set: async (s) => { const { need } = await offered(s); return post(s.buyer, `needs/${need.id}/stop`, {}); }, check: async (s) => assert.equal((await trades(s)).length, 0) },
  { name: "stopping a skill", set: async (s) => { const k = (await s.maker.market()).skills[0]!; await offered(s); return post(s.maker, `skills/${k.id}/stop`, {}); }, check: once },
  { name: "the maker's yes", set: async (s) => { const { ask } = await trade(s, "agreeing"); return post(s.maker, `asks/${ask.id}`, { answer: "yes" }); }, check: once },
  { name: "the maker's no", set: async (s) => { const { ask } = await trade(s, "agreeing"); return post(s.maker, `asks/${ask.id}`, { answer: "no" }); }, check: async (s) => {
    assert.equal((await trades(s, "called_off")).length, 1);
    await once(s);
  } },
  { name: "handing over", set: async (s) => { const { id } = await trade(s, "making"); return post(s.maker, `trades/${id}/deliver`, {}); }, check: once },
  { name: "saying it's good", set: async (s) => { const { id } = await trade(s, "delivered"); return post(s.buyer, `trades/${id}/accept`, { stars: 4 }); }, check: async (s) => {
    const t = await trades(s);
    assert.deepEqual([t.length, t[0]!.stars], [1, 4], "the stars that were given first are the ones that count");
    const [k] = await run("SELECT delivered, stars_sum, stars_count FROM buzzy_hive_posts WHERE hive = $1 AND kind = 'skill' AND honey = 20", [s.hive]);
    assert.deepEqual(k, { delivered: 1, stars_sum: 4, stars_count: 1 }, "a finished job counts once");
  } },
  { name: "sending it back", set: async (s) => { const { id } = await trade(s, "delivered"); return post(s.buyer, `trades/${id}/return`, { reason: "not_good_enough" }); }, check: async (s) => {
    assert.deepEqual([(await trades(s, "returned")).length, (await trades(s)).length], [1, 0]);
  } },
  { name: "Lockdown on, for the buyer", set: async (s) => { await trade(s, "agreeing"); return async (x) => setMode(x, s.buyer.id, { mode: "lockdown" }) as Promise<Answer>; }, check: async (s) => assert.equal((await trades(s)).length, 0) },
  { name: "Lockdown on, for the maker with work under way", set: async (s) => { await trade(s, "making"); return async (x) => setMode(x, s.maker.id, { mode: "lockdown" }) as Promise<Answer>; }, check: once },
];

const report: string[] = [];
for (const a of ACTIONS) {
  await ok(a.name, async () => {
    let did = { queries: 0, tried: 0 };
    await logged(async () => {
      did = await everyQuery(async (at, how) => {
        const s = await scene(), act = await a.set(s), broken = breaksAt(run, at, how);
        await act(broken.sql).catch(() => null);
        await addsUp(run, s.hive);
        await act(sql); // whatever it says: what counts is what is there
        await addsUp(run, s.hive);
        for (const p of [s.buyer, s.maker]) if ((await p.market()).locked) await p.mode("advocate");
        await later(run, s.hive, 60);
        await goOn(s);
        await addsUp(run, s.hive);
        await nothingLeftHanging(run, s.hive);
        await a.check?.(s);
        return broken.asked;
      });
    });
    report.push(`${a.name}: ${did.queries} queries, broken off ${did.tried} times`);
  });
}

console.log("\nUnder a standing yes\n");
await ok("a purchase BeeZilla makes by itself is made once, never without counting it, and a failed try doesn't use up the month", async () => {
  await logged(async () => {
    await everyQuery(async (at, how) => {
      const s = await scene();
      await setApproval(sql, s.buyer.id, "hive_buy", { answer: "general", limitHoney: 100 });
      await setApproval(sql, s.maker.id, "hive_work", { answer: "dont_ask" });
      await s.buyer.need(WANT);
      const broken = breaksAt(run, at, how);
      await s.buyer.call("GET", "market", undefined, broken.sql);
      await later(run, s.hive, 60);
      for (let i = 0; i < 3; i++) { await s.buyer.market(); await s.maker.market(); }
      await addsUp(run, s.hive);
      const paid = await run("SELECT honey FROM buzzy_hive_trades WHERE hive = $1", [s.hive]);
      const [u] = await run("SELECT used_honey, used_count FROM buzzy_approvals WHERE user_id = $1 AND category = 'hive_buy'", [s.buyer.id]);
      if (!paid.length) {
        // The approval couldn't be read, so the person is asked instead. That is the safe way round.
        assert.deepEqual((await s.buyer.market()).asks.map((x) => x.category), ["hive_buy"], "neither bought nor asked");
        // Counted, and the answer to that very step got lost: nobody can tell, so it stays counted and
        // BeeZilla asks a little sooner. Nowhere else.
        const lost = how === "after" && /^UPDATE buzzy_approvals/.test(broken.asked[at - 1]!);
        assert.equal(u!.used_count, lost ? 1 : 0, "counted, and then asked all the same");
      } else {
        assert.equal(paid.length, 1, "two trades for one need");
        assert.deepEqual(u, { used_honey: paid[0]!.honey, used_count: 1 }, `${paid[0]!.honey} honey spent, but this was counted`);
      }
      return broken.asked;
    });
  });
});
console.log(`\n${report.map((r) => `         ${r}`).join("\n")}`);
await end(db);
