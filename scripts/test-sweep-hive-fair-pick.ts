/**
 * Which offer is suggested, over the whole way from the table to the page: BeeZilla's part of a sale
 * has no say in it, what the person said matters most has, and free beats paid when all else is equal.
 *
 * For the first, the Hive's code is copied beside itself with the part set to 0, 10, 50 and 90 in 100,
 * and every copy looks at the same offers in the same database: only the split it shows may differ.
 *
 * Run: npx tsx scripts/test-sweep-hive-fair-pick.ts   (run by run-sweep-tests.mjs)
 */
import assert from "node:assert/strict";
import { cpSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { myInstall } from "../src/lib/buzzy/hive/store";
import type { Market } from "../src/lib/buzzy/hive/types";
import { marketView } from "../src/lib/buzzy/hive/views";
import { freshDb, Person, seeded, steps, together, type Row } from "./hive-kit";

const { db, run, sql } = await freshDb();
const { ok, end } = steps();
const r = seeded(7);
const pick = <T>(list: readonly T[]): T => list[Math.floor(r() * list.length)]!;
console.log("\nWho it is best for\n");

let hives = 0;
interface Maker { honey: number; days: number; delivered: number; stars: number }
/** One who asks, and offers from makers with these prices, days and records, already in. */
async function offered(makers: readonly Maker[], ask: Row, purse = 100): Promise<{ me: Person; need: Row; market: Market; byOffer: (id: string) => Promise<Maker> }> {
  const o = together(`fair-${++hives}`), me = new Person(sql, o), who = new Map<string, Maker>();
  for (const m of makers) {
    const p = new Person(sql, o), k = await p.skill({ skill: "logos", honey: m.honey, days: m.days });
    const rated = m.stars ? 10 : 0;
    await run("UPDATE buzzy_hive_posts SET delivered = $2, stars_count = $3, stars_sum = $4 WHERE id = $1", [k.id, m.delivered, rated, Math.round(m.stars * rated)]);
    who.set(k.id, m);
  }
  const mine = await myInstall(sql, me.id, o);
  await run("UPDATE buzzy_hive_purses SET balance = $2 WHERE install_id = $1", [mine.id, purse]);
  const need = await me.need({ skill: "logos", days: 30, maxHoney: 80, ...ask });
  const market = await me.until("every offer", (m) => (m.offers.length === makers.filter((x) => ask.pay !== "honey" || x.honey > 0).length ? m : null));
  return { me, need, market, byOffer: async (id) => who.get((await run("SELECT skill_id FROM buzzy_hive_offers WHERE id = $1", [id]))[0]!.skill_id)! };
}
const picked = async (makers: readonly Maker[], ask: Row): Promise<Maker> => { const x = await offered(makers, ask); return x.byOffer(x.market.ideas[0]!.pick); };

const HERE = join(process.cwd(), "src/lib/buzzy"), copies: string[] = [];
const clear = () => { for (const d of copies) rmSync(d, { recursive: true, force: true }); };
process.on("exit", clear);
/** The same code with another part for BeeZilla. */
async function withCut(percent: number): Promise<typeof marketView> {
  const dir = join(HERE, `hive-cut-${percent}-${process.pid}`);
  copies.push(dir);
  cpSync(join(HERE, "hive"), dir, { recursive: true });
  const file = join(dir, "settings.ts"), was = readFileSync(file, "utf8"), now = was.replace(/BEE_CUT_BP = \d+;/, `BEE_CUT_BP = ${percent * 100};`);
  assert.notEqual(was.match(/BEE_CUT_BP = \d+;/), null);
  writeFileSync(file, now);
  return ((await import(pathToFileURL(join(dir, "views.ts")).href)) as { marketView: typeof marketView }).marketView;
}

await ok("BeeZilla's part from 0 to 90 in 100: the same offer, the same order and the same reason, forty times over", async () => {
  try {
    const cuts = [0, 10, 50, 90], views = await Promise.all(cuts.map(withCut));
    let paid = 0, free = 0;
    for (let i = 0; i < 40; i++) {
      const makers = Array.from({ length: 5 }, (): Maker => ({ honey: pick([0, 0, 5, 10, 20, 40, 80]), days: pick([1, 3, 7, 14]), delivered: pick([0, 6, 30, 120]), stars: pick([0, 2.5, 3.6, 4.2, 4.8]) }));
      const { me, market } = await offered(makers, { matters: pick(["best", "time", "honey"]), pay: pick(["either", "either", "honey"]) });
      const mine = await myInstall(sql, me.id, me.o), seen = await Promise.all(views.map((v) => v(sql, mine, me.o)));
      if (!market.ideas.length) continue;
      for (const [n, m] of seen.entries()) {
        assert.deepEqual(m.ideas, market.ideas, `another pick at ${cuts[n]} in 100`);
        assert.deepEqual(m.offers.map((f) => ({ ...f, split: null })), market.offers.map((f) => ({ ...f, split: null })));
        for (const f of m.offers.filter((x) => x.honey > 0)) assert.deepEqual(f.split, { maker: f.honey - Math.floor((f.honey * cuts[n]!) / 100), platform: Math.floor((f.honey * cuts[n]!) / 100) }, "the part that is shown isn't the part that is taken");
      }
      if (market.offers.find((f) => f.id === market.ideas[0]!.pick)!.honey > 0) paid++; else free++;
    }
    console.log(`         ${paid} times one for honey was picked, ${free} times a free one`);
    assert.ok(paid > 5 && free > 3, "always the same kind, so this shows little");
  } finally { clear(); }
});

await ok("what matters most changes the pick: the best rated, the fastest, the cheapest", async () => {
  const best: Maker = { honey: 80, days: 14, delivered: 120, stars: 4.8 }, fast: Maker = { honey: 40, days: 1, delivered: 6, stars: 3.6 }, cheap: Maker = { honey: 5, days: 14, delivered: 6, stars: 3.6 };
  for (const [matters, wanted] of [["best", best], ["time", fast], ["honey", cheap]] as const) assert.deepEqual(await picked([best, fast, cheap], { matters }), wanted, matters);
});

await ok("free beats one for honey that is as good and as fast, whatever matters, and loses to a clearly better one", async () => {
  const paid: Maker = { honey: 5, days: 3, delivered: 30, stars: 4.2 }, free: Maker = { ...paid, honey: 0 };
  for (const matters of ["best", "time", "honey"]) for (const list of [[paid, free], [free, paid]]) assert.deepEqual(await picked(list, { matters }), free, matters);
  const better: Maker = { honey: 10, days: 3, delivered: 120, stars: 4.8 }, poor: Maker = { honey: 0, days: 3, delivered: 6, stars: 2.5 };
  assert.deepEqual(await picked([poor, better], { matters: "best" }), better);
  assert.deepEqual(await picked([poor, better], { matters: "honey" }), better, "a badly rated one is only picked when there is nothing else");
});

await ok("over the limit, or more than is in the purse: shown, and never suggested", async () => {
  const dear: Maker = { honey: 80, days: 1, delivered: 120, stars: 4.8 }, ok20: Maker = { honey: 20, days: 7, delivered: 6, stars: 3.6 };
  assert.deepEqual(await picked([dear, ok20], { maxHoney: 40 }), ok20);
  assert.equal((await offered([dear], { maxHoney: null }, 80)).market.ideas.length, 1);
  assert.deepEqual((await offered([dear], { maxHoney: null }, 79)).market.ideas, [], "suggested without the honey for it");
});

await end(db);
