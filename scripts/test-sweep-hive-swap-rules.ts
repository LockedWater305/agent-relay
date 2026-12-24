/**
 * Nobody can be cheated in a swap (src/lib/buzzy/hive/swap.ts), and the database does what the rules
 * say (swapDeals.ts, deals.ts).
 *
 *   - every state a swap can get into is walked, with every step either side can try in it;
 *   - in none of them has one side got the other's work and not the other way round;
 *   - from each of them each side gets out without the other one's help, and every deadline ends it;
 *   - in Lockdown, on either side, nothing moves;
 *   - then the same walk on a real database: the row is put in each state, each step is taken with
 *     the real statement, and what comes out is what the rules say, with not a drop of honey moved;
 *   - how much work is worth about as much, and what may be asked for instead.
 *
 * Run: npx tsx scripts/test-sweep-hive-swap-rules.ts
 */
import { PGlite } from "@electric-sql/pglite";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { agree, callOff, runOut } from "../src/lib/buzzy/hive/deals";
import { leaveHive } from "../src/lib/buzzy/hive/move";
import { AMOUNTS, HONEY_STEPS } from "../src/lib/buzzy/hive/settings";
import type { Actor } from "../src/lib/buzzy/hive/store";
import { fewerPieces, hasTheirs, lessHoney, swapFor, SWAP_START, swapStep, swapTurn, type Side, type SwapNow, type SwapStep } from "../src/lib/buzzy/hive/swap";
import { handIn, runOutSwaps, sayGood, sendBack, stopSwap } from "../src/lib/buzzy/hive/swapDeals";
import { TRADE_WHY } from "../src/lib/buzzy/hive/words";
import type { Sql } from "../src/lib/db";

let pass = 0, fail = 0;
const ok = async (name: string, fn: () => Promise<void> | void) => {
  try { await fn(); pass++; console.log(`  ok   ${name}`); }
  catch (e) { fail++; console.log(`  FAIL ${name}: ${(e as Error).stack?.split("\n").slice(0, 4).join("\n         ")}`); }
};

const SIDES: Side[] = ["seller", "buyer"];
const STEPS: SwapStep[] = [
  { do: "agree" }, { do: "decline" }, { do: "time_up" }, { do: "lockdown" },
  ...SIDES.flatMap((by): SwapStep[] => [{ do: "hand_in", by }, { do: "good", by }, { do: "send_back", by }, { do: "stop", by }]),
];
const key = (s: SwapNow) => `${s.state} ${s.seller} ${s.buyer} ${s.why}`;
const over = (s: SwapNow) => ["done", "returned", "called_off"].includes(s.state);
const all = new Map<string, SwapNow>([[key(SWAP_START), SWAP_START]]);
for (const s of all.values()) for (const step of STEPS) { const next = swapStep(s, step); if (next) all.set(key(next), next); }
const states = [...all.values()];

console.log("\nThe rules, walked from end to end\n");

await ok(`${states.length} states, and in none has one side got the other's work alone`, () => {
  assert.ok(states.length > 12, "too few states to mean anything");
  for (const s of states) {
    assert.equal(hasTheirs(s), s.seller === "good" && s.buyer === "good", key(s));
    if (over(s)) assert.equal(s.why === null, s.state === "done", `${key(s)}: an end without a reason`);
    if (s.why) assert.ok(TRADE_WHY[s.why], `${s.why} has no words`);
  }
  assert.ok(states.some(hasTheirs) && states.some((s) => s.state === "returned" && s.seller === "in" && s.buyer === "making"), "the honest end and the one-sided one both have to be in here");
});
await ok("one part is never called good, or even looked at, before both are in", () => {
  for (const s of states) if (s.seller === "good" || s.buyer === "good") assert.ok(s.seller !== "making" && s.buyer !== "making", key(s));
});
await ok("each side gets out by itself, whatever the other one does or doesn't", () => {
  for (const s of states.filter((x) => !over(x))) {
    assert.ok(over(swapStep(s, { do: "time_up" })!), `${key(s)}: no deadline ends it`);
    for (const me of SIDES) {
      const mine = STEPS.filter((x) => ("by" in x ? x.by === me : me === "seller" && x.do === "decline"));
      const out = mine.some((x) => { const n = swapStep(s, x); return n && over(n) && !hasTheirs(n); });
      // Said it's good already, or waiting for the maker's first yes: then the deadline is the way out.
      const waits = swapTurn(s, me) === "them" && s.state !== "making";
      assert.ok(out || waits, `${key(s)}: ${me} can't get out`);
    }
  }
});
await ok("no way round in circles: every step brings the end nearer", () => {
  const left = (s: SwapNow): number => (over(s) ? 0 : 1 + Math.max(...STEPS.map((x) => swapStep(s, x)).filter((n) => n !== null).map(left)));
  assert.equal(left(SWAP_START), 5);
});
await ok("in Lockdown only a swap nobody has agreed to yet ends; the rest stands still", () => {
  for (const s of states) for (const step of STEPS) {
    const n = swapStep(s, step, true);
    if (n) assert.ok(s.state === "agreeing" && ["decline", "lockdown"].includes(step.do) && n.state === "called_off", `${key(s)} ${JSON.stringify(step)}`);
  }
});
await ok("somebody whose turn it is can take a step, and nobody is told it's their turn for nothing", () => {
  for (const s of states) for (const me of SIDES) {
    const can = STEPS.some((x) => ("by" in x ? x.by === me && x.do !== "stop" : me === "seller" && (x.do === "agree" || x.do === "decline")) && swapStep(s, x));
    assert.equal(swapTurn(s, me) === "you", can, `${key(s)} for ${me}`);
    assert.equal(swapTurn(s, me) === null, over(s));
  }
});

console.log("\nHow much for how much\n");

await ok("5 infographics at 10 are about one logo at 40; too far apart is no offer", () => {
  assert.deepEqual(swapFor({ honey: 10, amount: 5 }, 40), { amount: 1, worth: 40 });
  assert.deepEqual(swapFor({ honey: 20, amount: 5 }, 10), { amount: 10, worth: 100 });
  assert.equal(swapFor({ honey: 5, amount: 1 }, 80), null);
  assert.equal(swapFor({ honey: 0, amount: 5 }, 10), null);
  assert.equal(swapFor({ honey: 10, amount: 5 }, 0), null);
});
await ok("for every price and amount: a usual step, never more than twice as much on one side, and none is nearer", () => {
  let some = 0;
  for (const honey of HONEY_STEPS) for (const amount of AMOUNTS) for (const give of HONEY_STEPS) {
    const f = swapFor({ honey, amount }, give), asked = honey * amount;
    if (!f) continue;
    some++;
    assert.ok((AMOUNTS as readonly number[]).includes(f.amount) && f.worth === f.amount * give);
    assert.ok(f.worth <= 2 * asked && asked <= 2 * f.worth, JSON.stringify({ honey, amount, give, f }));
    for (const a of AMOUNTS) assert.ok(Math.abs(a * give - asked) >= Math.abs(f.worth - asked));
  }
  assert.ok(some > 200);
});
await ok("asking for less: only less, only in the usual steps, the nearest first, and never nothing", () => {
  assert.deepEqual(lessHoney(100, 5), [50, 25]);
  assert.deepEqual(lessHoney(5, 1), []);
  assert.deepEqual(fewerPieces(5), [3, 2, 1]);
  assert.deepEqual(fewerPieces(1), []);
  for (const h of HONEY_STEPS) for (const a of AMOUNTS) for (const v of lessHoney(h * a, a)) assert.ok(v > 0 && v < h * a && (HONEY_STEPS as readonly number[]).includes(v / a));
});

console.log("\nThe same walk on a database\n");

const db = new PGlite();
const dir = join(process.cwd(), "migrations");
for (const f of readdirSync(dir).filter((n) => n.endsWith(".sql")).sort()) {
  try { await db.exec(readFileSync(join(dir, f), "utf8")); }
  catch (e) { console.error(`migration ${f} failed: ${(e as Error).message}`); process.exit(1); }
}
const run = async (text: string, params: unknown[] = []): Promise<Array<Record<string, any>>> => (await db.query(text, params)).rows as Array<Record<string, any>>;
const sql = ((strings: TemplateStringsArray, ...values: unknown[]) => {
  let text = "";
  strings.forEach((s, i) => { text += s + (i < values.length ? "$" + (i + 1) : ""); });
  return run(text, values);
}) as unknown as Sql;
(sql as unknown as { query: unknown }).query = (text: string, params?: unknown[]) => run(text, params ?? []);

const HIVE = "test:rules", who = { seller: "maker-x", buyer: "asker-x" };
const actor = (s: Side): Actor => ({ id: `in_${s}`, userId: who[s], hive: HIVE, kind: "person" });
for (const s of SIDES) {
  await run("INSERT INTO buzzy_hive_installs (id, user_id, hive, kind) VALUES ($1, $2, $3, 'person')", [actor(s).id, who[s], HIVE]);
  await run("INSERT INTO buzzy_hive_purses (install_id, user_id, balance) VALUES ($1, $2, 100)", [actor(s).id, who[s]]);
}
let n = 0;
async function put(s: SwapNow): Promise<string> {
  const id = `tr_${String(++n).padStart(24, "0")}`;
  await run(`INSERT INTO buzzy_hive_offers (id, user_id, hive, from_install, to_install, skill, user_number, install_number, state, give_skill, give_amount, give_days) VALUES ($1, $2, $3, 'in_seller', 'in_buyer', 'logos', '1', '2', 'yes', 'icons', 2, 7)`, [id, who.seller, HIVE]);
  await run(`INSERT INTO buzzy_hive_trades (id, hive, from_user_id, to_user_id, seller_install, buyer_install, offer_id, skill, honey, maker_honey, bee_honey, buyer_user_number, buyer_install_number, seller_user_number, seller_install_number,
      give_skill, give_amount, give_days, days, state, seller_half, buyer_half, why, agreed_at, both_in_at)
    VALUES ($1, $2, $3, $4, 'in_seller', 'in_buyer', $1, 'logos', 0, 0, 0, '1', '2', '3', '4', 'icons', 2, 7, 3, $5, $6, $7, $8, now(), now())`,
    [id, HIVE, who.seller, who.buyer, s.state, s.seller, s.buyer, s.why]);
  return id;
}
const FAST = { pace: { showWithin: 0, gather: 0, work: 0, moveEvery: 0 } };
const locks = (u: string) => run("INSERT INTO buzzy_privacy_mode (user_id, mode) VALUES ($1, 'lockdown') ON CONFLICT (user_id) DO UPDATE SET mode = 'lockdown'", [u]);
const unlocks = () => run("DELETE FROM buzzy_privacy_mode");
async function take(id: string, step: SwapStep, lockdownBy: Side): Promise<void> {
  switch (step.do) {
    case "agree": await agree(sql, actor("seller"), id, FAST); return;
    case "decline": await callOff(sql, id, "seller_said_no"); return;
    case "hand_in": await handIn(sql, actor(step.by), id, FAST); return;
    case "good": await sayGood(sql, actor(step.by), id, 5); return;
    case "send_back": await sendBack(sql, actor(step.by), id, "not_good_enough"); return;
    case "stop": await stopSwap(sql, actor(step.by), id); return;
    case "lockdown": await locks(who[lockdownBy]); await leaveHive(sql, who[lockdownBy]); return;
    case "time_up":
      await run("UPDATE buzzy_hive_trades SET created_at = created_at - interval '40 days', updated_at = updated_at - interval '40 days', agreed_at = agreed_at - interval '40 days', both_in_at = both_in_at - interval '40 days' WHERE id = $1", [id]);
      await runOut(sql, HIVE); await runOutSwaps(sql, HIVE);
  }
}
let checked = 0;
await ok("every state, every step, with nobody, the maker or the other one in Lockdown", async () => {
  for (const s of states) for (const step of STEPS) for (const frozen of [null, ...SIDES]) {
    const id = await put(s);
    if (frozen) await locks(who[frozen]);
    await take(id, step, frozen ?? "buyer");
    const [row] = await run("SELECT * FROM buzzy_hive_trades WHERE id = $1", [id]);
    const want = swapStep(s, step, !!frozen) ?? s;
    assert.deepEqual({ state: row!.state, seller: row!.seller_half, buyer: row!.buyer_half, why: row!.why }, want, `${key(s)}, ${JSON.stringify(step)}, Lockdown: ${frozen ?? "nobody"}`);
    await unlocks();
    await run("DELETE FROM buzzy_hive_trades");
    checked++;
  }
  assert.equal(checked, states.length * STEPS.length * 3);
});
await ok("the honey steps leave a swap alone, and no honey moved in all of that", async () => {
  const deals = await import("../src/lib/buzzy/hive/deals");
  for (const s of states) {
    const id = await put(s);
    assert.equal(await deals.deliver(sql, actor("seller"), id, FAST), null);
    assert.equal(await deals.accept(sql, actor("buyer"), id, 5), null);
    assert.equal(await deals.giveItBack(sql, actor("buyer"), id, "too_late"), null);
  }
  assert.deepEqual((await run("SELECT balance, held FROM buzzy_hive_purses")).map((p) => [p.balance, p.held]), [[100, 0], [100, 0]]);
  assert.equal((await run("SELECT 1 FROM buzzy_hive_honey")).length, 0);
});
await ok("somebody who isn't in it can do nothing to it", async () => {
  const id = await put({ ...SWAP_START, state: "making" }), outsider: Actor = { id: "in_x", userId: "x", hive: HIVE, kind: "person" };
  for (const done of [await handIn(sql, outsider, id, FAST), await stopSwap(sql, outsider, id), await sayGood(sql, outsider, id, 1), await sendBack(sql, outsider, id, "too_late")]) assert.equal(done, null);
});
await ok("the database refuses a swap with honey in it", async () => {
  const id = await put(SWAP_START);
  await assert.rejects(run("UPDATE buzzy_hive_trades SET honey = 5, maker_honey = 5 WHERE id = $1", [id]));
  await assert.rejects(run("UPDATE buzzy_hive_offers SET honey = 5 WHERE id = $1", [id]));
});
await ok("rolled back, a swap under way has ended and nothing reads as free work; forward again, twice", async () => {
  await run("DELETE FROM buzzy_hive_trades");
  const id = await put({ ...SWAP_START, state: "making", seller: "in" });
  await db.exec(readFileSync(join(dir, "rollback/0115_buzzy_hive_swaps.down.sql"), "utf8"));
  const [row] = await run("SELECT * FROM buzzy_hive_trades WHERE id = $1", [id]);
  assert.deepEqual([row!.state, "give_skill" in row!], ["returned", false]);
  for (let i = 0; i < 2; i++) await db.exec(readFileSync(join(dir, "0115_buzzy_hive_swaps.sql"), "utf8"));
  await put(SWAP_START);
});

console.log(`\n${checked} steps compared. ${pass} passed, ${fail} failed`);
await db.close();
process.exit(fail ? 1 : 0);
