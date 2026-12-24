/**
 * One person's whole way through the Hive, over the same functions the routes call: a new account,
 * setup and the mode chosen in it, a need, its question, offers, a trade, the work, the end; the same
 * as the one who does the work. And what crosses it on the way:
 *   - Lockdown at every stage, on either side, for a moment or for days, and back again;
 *   - Lockdown or a taken-back approval in the middle of a step, before every one of its queries;
 *   - an approval that is given, used, runs out, starts again in a new month, and is taken back;
 *   - an account that is deleted in the middle of a trade.
 *
 * Run: npx tsx scripts/test-sweep-hive-journey.ts   (run by run-sweep-tests.mjs)
 */
import assert from "node:assert/strict";
import { listApprovals, setApproval } from "../src/lib/buzzy/approvals";
import { hiveOf, START_HONEY } from "../src/lib/buzzy/hive/settings";
import { setMode } from "../src/lib/buzzy/openBoards";
import { deleteAccountData } from "../src/lib/buzzy/portability";
import { firstVisitFacts, goesToSetup, setupRoute } from "../src/lib/buzzy/setup";
import { STEP_IDS } from "../src/lib/buzzy/setupSteps";
import { addsUp, freshDb, later, nothingLeftHanging, Person, sqlOver, steps, together, type Answer, type Row, type Run } from "./hive-kit";

const { db, run, sql } = await freshDb();
const { ok, end } = steps();
const DAY = 86_400;
const TABLES = ["posts", "offers", "asks", "purses", "honey", "notes", "installs"];
const rowsOf = async (user: string): Promise<number> => {
  let n = 0;
  for (const t of TABLES) n += (await run(`SELECT 1 FROM buzzy_hive_${t} WHERE user_id = $1`, [user])).length;
  return n + (await run("SELECT 1 FROM buzzy_hive_trades WHERE $1 IN (from_user_id, to_user_id)", [user])).length;
};
/** Through setup as the page does it, one step after the other, with a mode chosen on its own step. */
async function setUp(p: Person, mode: "advocate" | "lockdown"): Promise<void> {
  assert.equal(goesToSetup(await firstVisitFacts(sql, p.id)), true, "a new account isn't taken to setup");
  for (const step of STEP_IDS) {
    assert.equal((await setupRoute(sql, p.id, "PUT", { step })).status, 200, step);
    if (step === "mode") assert.equal((await setMode(sql, p.id, { mode })).status, 200);
  }
  const done = await setupRoute(sql, p.id, "PUT", { finished: true });
  assert.deepEqual([done.status, done.body.finished, done.body.mode], [200, true, { mode, saved: true }]);
  assert.equal(goesToSetup(await firstVisitFacts(sql, p.id)), false);
}

console.log("\nFrom a new account to a finished trade\n");

const eve = new Person(sql);
await ok("setup with Advocate, then a need, a question, a yes, offers, a trade, the work, and the honey", async () => {
  await setUp(eve, "advocate");
  assert.equal(await rowsOf(eve.id), 0, "setup alone put something in the Hive");
  const first = await eve.market();
  assert.deepEqual([first.locked, first.honey, first.needs.length, first.asks.length], [false, START_HONEY, 0, 0]);
  const n = await eve.post("needs", { text: "make me an infographic about bees", days: 7, pay: "honey", maxHoney: 80 });
  assert.deepEqual([n.need.state, n.ask.category], ["asking", "hive_seek"]);
  await eve.post(`question/${(await eve.call("GET", "question")).body.question.id}`, { answer: "ok" });
  const ask = await eve.until("a suggestion", (m) => m.asks.find((a) => a.category === "hive_buy"));
  const bought = await eve.post(`asks/${ask.id}`, { answer: "yes" });
  const t = await eve.until("the work", (m) => m.trades.find((x) => x.id === bought.trade.id && x.state === "delivered"));
  assert.ok(t.delivery && t.turn === "you");
  const done = await eve.post(`trades/${t.id}/accept`, { stars: 5 });
  assert.deepEqual([done.trade.state, done.honey], ["done", START_HONEY - t.honey]);
  const lines = (await eve.call("GET", "honey")).body.lines as Row[];
  assert.deepEqual(lines.map((l) => l.delta), [-t.honey, START_HONEY]);
  await addsUp(run, hiveOf(eve.id));
  await nothingLeftHanging(run, hiveOf(eve.id));
});

await ok("the same person makes something for somebody, and earns", async () => {
  await eve.skill({ skill: "logos", honey: 10, days: 7 });
  const ask = await eve.until("somebody who wants it", (m) => m.asks.find((a) => a.category === "hive_work"));
  const before = (await eve.market()).honey;
  await eve.post(`asks/${ask.id}`, { answer: "yes" });
  await eve.post(`trades/${ask.tradeId}/deliver`);
  const t = await eve.until("the end", (m) => m.trades.find((x) => x.id === ask.tradeId && x.state === "done"));
  assert.equal((await eve.market()).honey, before + t.split!.maker);
  assert.equal(t.split!.maker + t.split!.platform, t.honey);
  await addsUp(run, hiveOf(eve.id));
});

await ok("setup with Lockdown: the Hive is empty and says why, refuses everything, and keeps nothing at all", async () => {
  const p = new Person(sql);
  await setUp(p, "lockdown");
  const m = await p.market();
  assert.deepEqual([m.locked, m.honey, m.needs, m.asks, m.question], [true, 0, [], [], null]);
  for (const [path, body] of [["needs", { skill: "logos" }], ["skills", { skill: "logos", honey: 5 }], ["look", { skill: "logos" }]] as const) await p.refused(path, body, 403, "lockdown");
  assert.equal(await rowsOf(p.id), 0, "something of theirs is in the Hive");
  await p.mode("advocate");
  assert.equal((await p.market()).honey, START_HONEY);
});

console.log("\nLockdown at every stage, and back\n");

const STAGES = ["need asked", "need up", "offer suggested", "agreeing", "making", "delivered"] as const;
type Stage = (typeof STAGES)[number];
let hives = 0;
interface Two { hive: string; buyer: Person; maker: Person; trade: string | null }
async function upTo(stage: Stage): Promise<Two> {
  const o = together(`way-${++hives}`), buyer = new Person(sql, o), maker = new Person(sql, o);
  const s: Two = { hive: o.hive!, buyer, maker, trade: null };
  await maker.skill({ skill: "logos", honey: 20, days: 3 });
  const n = await buyer.post("needs", { skill: "logos", days: 7, maxHoney: 80 });
  if (stage === "need asked") return s;
  await buyer.post(`asks/${n.ask.id}`, { answer: "yes" });
  if (stage === "need up") return s;
  const ask = await buyer.until("a suggestion", (m) => m.asks[0]);
  if (stage === "offer suggested") return s;
  s.trade = (await buyer.post(`asks/${ask.id}`, { answer: "yes" })).trade.id;
  const work = await maker.until("a question", (m) => m.asks[0]);
  if (stage === "agreeing") return s;
  await maker.post(`asks/${work.id}`, { answer: "yes" });
  if (stage === "making") return s;
  await maker.post(`trades/${s.trade}/deliver`);
  return s;
}
/** Everything the Hive holds of one Hive, but for the moment somebody last looked. */
const all = async (hive: string): Promise<string> => JSON.stringify([
  ...(await Promise.all(["posts", "offers", "trades", "asks"].map((t) => run(`SELECT * FROM buzzy_hive_${t} WHERE hive = $1 ORDER BY id`, [hive])))),
  await run("SELECT p.install_id, p.balance, p.held FROM buzzy_hive_purses p JOIN buzzy_hive_installs i ON i.id = p.install_id WHERE i.hive = $1 ORDER BY 1", [hive]),
  await run("SELECT h.* FROM buzzy_hive_honey h JOIN buzzy_hive_installs i ON i.id = h.install_id WHERE i.hive = $1 ORDER BY h.id", [hive]),
]);

for (const who of ["buyer", "maker"] as const) for (const stage of STAGES) {
  await ok(`${who} goes into Lockdown at "${stage}": nothing moves, and afterwards an agreed trade goes on and nothing else came back`, async () => {
    const s = await upTo(stage), me = s[who], other = who === "buyer" ? s.maker : s.buyer;
    for (let again = 0; again < 2; again++) {
      await me.mode("lockdown");
      assert.deepEqual([(await run("SELECT 1 FROM buzzy_hive_posts WHERE user_id = $1 AND state IN ('asking', 'open')", [me.id])).length,
        (await run("SELECT 1 FROM buzzy_hive_asks WHERE user_id = $1 AND state = 'waiting'", [me.id])).length,
        (await run("SELECT 1 FROM buzzy_hive_offers f WHERE state = 'waiting' AND (user_id = $1 OR to_install = (SELECT id FROM buzzy_hive_installs WHERE user_id = $1))", [me.id])).length], [0, 0, 0]);
      // The other one looks first: a need that lost its trade is theirs, and may go up again.
      await other.market();
      const before = await all(s.hive);
      for (let i = 0; i < 2; i++) { assert.equal((await me.market()).locked, true); await other.market(); }
      if (s.trade) for (const p of [me, other]) for (const act of ["deliver", "accept", "return"]) {
        const a = await p.call("POST", `trades/${s.trade}/${act}`, { reason: "too_late" });
        assert.deepEqual([a.status, a.body.code], p === me ? [403, "lockdown"] : [409, "not_now"], `${act}: ${JSON.stringify(a.body)}`);
      }
      assert.equal(await all(s.hive), before, "something moved in Lockdown");
      await addsUp(run, s.hive);
      await me.mode("advocate");
    }
    const m = await me.market();
    assert.equal(m.needs.filter((x) => x.mine && ["asking", "open"].includes(x.state)).length + m.skills.filter((x) => x.state !== "stopped").length, 0, "something came back by itself");
    if (s.trade) {
      const state = (await run("SELECT state FROM buzzy_hive_trades WHERE id = $1", [s.trade]))[0]!.state;
      if (stage === "agreeing") assert.equal(state, "called_off");
      else {
        assert.equal(state, stage);
        if (stage === "making") await s.maker.post(`trades/${s.trade}/deliver`);
        assert.equal((await s.buyer.post(`trades/${s.trade}/accept`, { stars: 4 })).trade.state, "done");
      }
    }
    await addsUp(run, s.hive);
    await nothingLeftHanging(run, s.hive);
  });
}

await ok("weeks in Lockdown aren't held against anybody: the work can still be looked at, and still be made", async () => {
  for (const [stage, act] of [["delivered", "accept"], ["making", "deliver"]] as const) {
    const s = await upTo(stage), me = stage === "delivered" ? s.buyer : s.maker;
    await me.mode("lockdown");
    await later(run, s.hive, 20 * DAY);
    await s[stage === "delivered" ? "maker" : "buyer"].market();
    await me.mode("advocate");
    assert.equal((await me.market()).trades[0]!.state, stage, "sent back the moment they were there again");
    await me.post(`trades/${s.trade}/${act}`);
    await addsUp(run, s.hive);
  }
  // Out of Lockdown the same deadlines run as before.
  const s = await upTo("delivered");
  await s.buyer.mode("lockdown");
  await s.buyer.mode("advocate");
  await later(run, s.hive, 8 * DAY);
  await run("UPDATE buzzy_privacy_mode SET updated_at = updated_at - interval '8 days' WHERE user_id = $1", [s.buyer.id]);
  assert.equal((await s.buyer.market()).trades[0]!.state, "returned");
  await addsUp(run, s.hive);
});

/** Runs `act` once for each of its queries, and lets something else happen right before that query. */
async function inTheMiddle(make: () => Promise<{ hive: string; act: (over: ReturnType<typeof sqlOver>) => Promise<Answer>; cross: () => Promise<void>; check: (a: Answer, at: string) => Promise<void> }>): Promise<number> {
  let tried = 0;
  for (let at = 1; ; at++) {
    const s = await make();
    let n = 0, text = "";
    const crossing: Run = async (q, params) => { if (++n === at) { text = q; await s.cross(); } return run(q, params); };
    const a = await s.act(sqlOver(crossing));
    if (n < at) return tried;
    tried++;
    try { await s.check(a, text); await addsUp(run, s.hive); }
    catch (e) { (e as Error).stack = `[before query ${at}: ${text.replace(/\s+/g, " ").slice(0, 90)}…] ${(e as Error).stack}`; throw e; }
  }
}

await ok("Lockdown comes on in the middle of a step, before any of its queries: nothing of theirs goes out after that", async () => {
  const what: Record<string, () => Promise<{ s: Two; me: Person; rest: string; body?: unknown }>> = {
    "a need, approved before": async () => { const s = await upTo("need asked"); await s.buyer.approve("hive_seek", { answer: "dont_ask" }); return { s, me: s.buyer, rest: "needs", body: { skill: "logos" } }; },
    "yes to a need": async () => { const s = await upTo("need asked"); return { s, me: s.buyer, rest: `asks/${(await s.buyer.market()).asks[0]!.id}`, body: { answer: "yes" } }; },
    "a look that brings offers and buys": async () => { const s = await upTo("need up"); await s.buyer.approve("hive_buy", { answer: "general", limitHoney: 50 }); return { s, me: s.buyer, rest: "" }; },
    "yes to an offer": async () => { const s = await upTo("offer suggested"); return { s, me: s.buyer, rest: `asks/${(await s.buyer.market()).asks[0]!.id}`, body: { answer: "always" } }; },
    "the maker's yes": async () => { const s = await upTo("agreeing"); return { s, me: s.maker, rest: `asks/${(await s.maker.market()).asks[0]!.id}`, body: { answer: "yes" } }; },
    "handing over": async () => { const s = await upTo("making"); return { s, me: s.maker, rest: `trades/${s.trade}/deliver`, body: {} }; },
    "saying it's good": async () => { const s = await upTo("delivered"); return { s, me: s.buyer, rest: `trades/${s.trade}/accept`, body: { stars: 5 } }; },
  };
  let tried = 0;
  // Also with the mode alone, the moment before what is up has come down: every step looks for itself.
  for (const alone of [false, true]) for (const [name, make] of Object.entries(what)) {
    tried += await inTheMiddle(async () => {
      const { s, me, rest, body } = await make();
      let then: Row = {};
      const now = async (): Promise<Row> => (await run(`
        SELECT (SELECT count(*)::int FROM buzzy_hive_offers WHERE hive = $1) AS offers, (SELECT count(*)::int FROM buzzy_hive_trades WHERE hive = $1) AS trades,
               (SELECT coalesce(string_agg(state, ',' ORDER BY id), '') FROM buzzy_hive_trades WHERE hive = $1) AS states,
               (SELECT count(*)::int FROM buzzy_hive_honey h JOIN buzzy_hive_installs i ON i.id = h.install_id WHERE i.hive = $1) AS lines`, [s.hive]))[0]!;
      return {
        hive: s.hive,
        act: (over) => (rest ? me.call("POST", rest, body, over) : me.call("GET", "market", undefined, over)),
        cross: async () => {
          if (alone) await run("INSERT INTO buzzy_privacy_mode (user_id, mode) VALUES ($1, 'lockdown') ON CONFLICT (user_id) DO UPDATE SET mode = 'lockdown'", [me.id]);
          else await me.mode("lockdown");
          then = await now();
        },
        check: async (a) => {
          assert.ok(a.status < 500, `${name} broke: ${JSON.stringify(a.body)}`);
          // What was being agreed may have been called off by now. That is the one thing that still happens.
          const ended = (x: Row) => ({ ...x, states: String(x.states).replaceAll("called_off", "agreeing") });
          assert.deepEqual(ended(await now()), ended(then), `${name}: something moved after Lockdown came on`);
          const watching = (me === s.buyer ? s.maker : s.buyer).market();
          assert.deepEqual((await watching).needs.filter((x) => !x.mine), [], `${name}: somebody else reads it in Lockdown`);
          assert.equal((await me.market()).locked, true);
          assert.equal((await run("SELECT 1 FROM buzzy_hive_posts WHERE user_id = $1 AND state = 'open'", [me.id])).length, 0, `${name}: it is up in Lockdown`);
          assert.equal((await run("SELECT 1 FROM buzzy_hive_asks WHERE user_id = $1 AND state = 'waiting'", [me.id])).length, 0, `${name}: a question waits in Lockdown`);
          await me.mode("advocate");
          await later(run, s.hive, 60);
          for (const p of [me, s.buyer, s.maker]) await p.market();
          await nothingLeftHanging(run, s.hive);
        },
      };
    });
  }
  console.log(`         ${tried} places`);
  assert.ok(tried > 150, "too few places to mean anything");
});

console.log("\nApprovals along the way\n");

const used = async (p: Person, category: string): Promise<[number, number]> => {
  const [u] = await run("SELECT used_honey, used_count FROM buzzy_approvals WHERE user_id = $1 AND category = $2", [p.id, category]);
  return [u!.used_honey, u!.used_count];
};
await ok("given, used, full, a new month, and taken back", async () => {
  const s = await upTo("need asked"), p = s.buyer;
  await s.maker.approve("hive_work", { answer: "dont_ask" });
  await p.approve("hive_seek", { answer: "general" });
  await p.approve("hive_buy", { answer: "general", limitHoney: 40 });
  await p.post(`asks/${(await p.market()).asks[0]!.id}`, { answer: "no" });
  const need = () => p.need({ skill: "logos", days: 7, maxHoney: 80 });
  const bought = async () => (await p.market()).trades.length;
  await need(); await p.market();
  assert.deepEqual([await bought(), await used(p, "hive_buy")], [1, [20, 1]]);
  assert.ok((await p.market()).notes.some((n) => /^Agreed to buy logos/.test(n.line)), "not told afterwards");
  await need(); await p.market();
  assert.deepEqual([await bought(), await used(p, "hive_buy")], [2, [40, 2]]);
  // Full: from here on it asks, and a yes by hand doesn't touch the month.
  await need();
  const ask = await p.until("a question", (m) => m.asks[0]);
  assert.equal(ask.category, "hive_buy");
  assert.equal(await bought(), 2);
  await p.post(`asks/${ask.id}`, { answer: "yes" });
  assert.deepEqual([await bought(), await used(p, "hive_buy")], [3, [40, 2]]);
  // The month is over.
  await run("UPDATE buzzy_approvals SET used_month = used_month - interval '1 month' WHERE user_id = $1", [p.id]);
  const listed = ((await listApprovals(sql, p.id)).body.items as Row[]).find((i) => i.id === "hive_buy")!;
  assert.deepEqual([listed.limit.usedHoney, listed.limit.honey], [0, 40], "last month's use is still shown");
  await need(); await p.market();
  assert.deepEqual([await bought(), await used(p, "hive_buy")], [4, [20, 1]]);
  // Taken back: the next one is asked about, and what was agreed stays agreed.
  await p.approve("hive_buy", { answer: "ask" });
  await need();
  await p.until("a question", (m) => m.asks.find((a) => a.category === "hive_buy"));
  assert.equal(await bought(), 4);
  await addsUp(run, s.hive);
});

await ok("taken back in the middle of the look that would have bought, before any query: bought and counted, or asked, never both", async () => {
  let bought = 0, asked = 0;
  const tried = await inTheMiddle(async () => {
    const s = await upTo("need up"), p = s.buyer;
    await p.approve("hive_buy", { answer: "general", limitHoney: 50 });
    return {
      hive: s.hive, act: (over) => p.call("GET", "market", undefined, over),
      cross: async () => { assert.equal((await setApproval(sql, p.id, "hive_buy", { answer: "ask" })).status, 200); },
      check: async (a) => {
        const m = a.body as Row, [honey, count] = await used(p, "hive_buy");
        assert.equal(a.status, 200);
        if (m.trades.length) { bought++; assert.deepEqual([m.trades.length, m.asks.length, honey, count], [1, 0, 20, 1]); }
        else { asked++; assert.deepEqual([m.asks.map((x: Row) => x.category), honey, count], [["hive_buy"], 0, 0]); }
      },
    };
  });
  console.log(`         ${tried} places: ${asked} times asked, ${bought} times already on its way`);
  assert.ok(bought && asked);
});

await ok("\"always\" with a limit that can't be: nothing is bought on it, and nothing is agreed to", async () => {
  const s = await upTo("offer suggested"), ask = (await s.buyer.market()).asks[0]!;
  await s.buyer.refused(`asks/${ask.id}`, { answer: "always", limitHoney: 10_001 }, 400, "bad_request");
  assert.equal((await s.buyer.market()).asks[0]!.id, ask.id);
  const r = await s.buyer.post(`asks/${ask.id}`, { answer: "always", limitHoney: 10_000 });
  assert.equal(r.approval.limit.honey, 10_000);
});

console.log("\nThe record stays with who earned it\n");

await ok("a skill that is taken down and offered anew while a job is under way: the stars land on the new one", async () => {
  const s = await upTo("delivered"), old = (await s.maker.market()).skills[0]!;
  await s.maker.post(`skills/${old.id}/stop`);
  const fresh = await s.maker.skill({ skill: "logos", honey: 40, days: 3 });
  await s.buyer.post(`trades/${s.trade}/accept`, { stars: 1 });
  const [k] = await run("SELECT delivered, stars_sum, stars_count FROM buzzy_hive_posts WHERE id = $1", [fresh.id]);
  assert.deepEqual(k, { delivered: 1, stars_sum: 1, stars_count: 1 }, "one star was left behind with the old one");
  // Once more, now with nothing under way: it is carried over, not counted twice.
  await s.maker.post(`skills/${fresh.id}/stop`);
  const third = await s.maker.skill({ skill: "logos", honey: 40, days: 3 });
  assert.deepEqual((await run("SELECT delivered, stars_sum, stars_count FROM buzzy_hive_posts WHERE id = $1", [third.id]))[0], { delivered: 1, stars_sum: 1, stars_count: 1 });
});

console.log("\nAn account that is closed\n");

await ok("in the middle of a trade, at any stage: nothing of theirs is left, and somebody else's Hive is as it was", async () => {
  const other = new Person(sql);
  await other.need({ skill: "logos", days: 7 });
  await other.market();
  const theirs = await rowsOf(other.id);
  for (const stage of ["offers", "agreeing", "making", "delivered"] as const) {
    const p = new Person(sql, { pace: { showWithin: 0, gather: 0, work: stage === "agreeing" ? 60 : 0, moveEvery: 0 } });
    await p.approve("hive_seek", { answer: "general" });
    await p.need({ skill: "logos", days: 7, pay: "honey", maxHoney: 80 });
    const f = await p.until("an offer", (m) => m.offers[0]);
    if (stage !== "offers") await p.post(`offers/${f.id}/answer`, { answer: "yes" });
    if (stage === "making") await run("UPDATE buzzy_hive_trades SET next_at = now() WHERE to_user_id = $1", [p.id]);
    if (stage === "making" || stage === "delivered") await p.until(stage, (m) => m.trades.find((t) => t.state === stage));
    assert.ok((await rowsOf(p.id)) > 60);
    const receipt = await deleteAccountData(sql, p.id);
    assert.ok(receipt.buzzy_hive_installs === 61 && receipt.buzzy_approvals === 1, JSON.stringify(receipt));
    assert.equal(await rowsOf(p.id), 0, stage);
    assert.equal((await run("SELECT 1 FROM buzzy_hive_installs WHERE hive = $1", [hiveOf(p.id)])).length, 0);
  }
  assert.equal(await rowsOf(other.id), theirs);
  await addsUp(run, hiveOf(other.id));
});

await end(db);
