/**
 * Long random runs in the Hive, and after every single step the made-up honey adds up to the drop:
 * what is in the purses, set aside for open trades and BeeZilla's part is what was handed out; no
 * purse is below nothing or differs from its own lines; every trade paid what its state says, once.
 *
 * Three Hives at a time: two where several accounts trade with each other, one filled with made-up
 * installs. The steps are everything a page can do, in any order, by anyone, also what makes no
 * sense; pressed twice, several at once, with the database lost halfway, with approvals and Lockdown
 * going on and off, and with days passing in between. No refusal may be a crash.
 *
 * The run is drawn from HIVE_SEED, printed at the start and with what was done when it fails. The
 * Hive's own ids and choices stay random, so the same seed gives the same plan, not the same ids.
 *
 * Run: npx tsx scripts/test-sweep-hive-honey-adds-up.ts   (run by run-sweep-tests.mjs)
 */
import assert from "node:assert/strict";
import { hiveOf } from "../src/lib/buzzy/hive/settings";
import { addsUp, breaksAt, FAST, freshDb, later, logged, nothingLeftHanging, Person, seeded, steps, together, type Answer, type Row } from "./hive-kit";

const { db, run, sql } = await freshDb();
const { ok, end } = steps();
const seed = Number(process.env.HIVE_SEED) || (Date.now() % 1_000_000), STEPS = Number(process.env.HIVE_STEPS) || 500;
console.log(`\nRandom runs of ${STEPS} steps (HIVE_SEED=${seed})\n`);

const KINDS = ["logos", "icons", "slides"], PRICES = [0, 5, 10, 20, 40];
interface World { hive: string; people: Person[]; r: () => number; told: string[]; locked: Set<string>; count: Map<string, number> }
const pick = <T>(w: World, list: readonly T[]): T => list[Math.floor(w.r() * list.length)]!;

/** Something to press, most of the time something that is really there. */
async function press(w: World, p: Person): Promise<{ what: string; rest: string; body: unknown } | null> {
  const kind = pick(w, KINDS), roll = w.r();
  if (roll < 0.10) return { what: "need", rest: "needs", body: { skill: kind, amount: pick(w, [1, 1, 2, 4]), days: pick(w, [3, 7, 30]), maxHoney: pick(w, [null, 20, 80, 500]), pay: pick(w, ["either", "either", "honey", "free"]), matters: pick(w, ["best", "time", "honey"]) } };
  if (roll < 0.16) return { what: "skill", rest: "skills", body: { skill: kind, honey: pick(w, PRICES), days: pick(w, [1, 3, 7]) } };
  if (roll < 0.19) return { what: "look", rest: "look", body: { skill: kind } };
  // From the tables, so what is over or somebody else's gets pressed as well.
  const table = pick(w, ["asks", "asks", "asks", "asks", "offers", "offers", "trades", "trades", "trades", "trades", "trades", "posts"]);
  const mine = w.r() < 0.93, live = w.r() < 0.9;
  const where = table === "trades" ? "$2 IN (from_user_id, to_user_id)" : table === "offers" ? "to_install IN (SELECT id FROM buzzy_hive_installs WHERE user_id = $2 AND kind = 'person')" : "user_id = $2";
  const alive = table === "asks" || table === "offers" ? "state = 'waiting'" : table === "trades" ? "state IN ('agreeing', 'making', 'delivered')" : "state IN ('asking', 'open')";
  const rows = await run(`SELECT * FROM buzzy_hive_${table} WHERE hive = $1 AND ($3::boolean IS FALSE OR ${where}) AND ($4::boolean IS FALSE OR ${alive}) ORDER BY id LIMIT 50`, [w.hive, p.id, mine, live]);
  if (!rows.length) return null;
  const x = pick(w, rows), answer = pick(w, ["yes", "yes", "yes", "no", "always"]);
  if (table === "asks") return w.r() < 0.2 ? { what: "question", rest: `question/${x.id}`, body: { answer: pick(w, ["ok", "no", "later"]) } } : { what: `ask ${answer}`, rest: `asks/${x.id}`, body: { answer, limitHoney: pick(w, [undefined, 60]) } };
  if (table === "offers") return { what: `offer ${answer}`, rest: `offers/${x.id}/answer`, body: { answer } };
  if (table === "posts") return { what: "stop", rest: `${x.kind}s/${x.id}/stop`, body: {} };
  const act = x.state === "making" && w.r() < 0.8 ? "deliver" : x.state === "delivered" && w.r() < 0.8 ? pick(w, ["accept", "accept", "return"]) : pick(w, ["deliver", "accept", "return"]);
  return { what: act, rest: `trades/${x.id}/${act}`, body: act === "accept" ? { stars: pick(w, [null, 1, 4, 5]) } : { reason: pick(w, ["too_late", "not_good_enough"]) } };
}

async function step(w: World): Promise<void> {
  const p = pick(w, w.people), roll = w.r();
  const say = (s: string) => { w.told.push(`${p.id} ${s}`); };
  const count = (what: string, a: Answer) => {
    const k = `${what} ${a.status}`;
    w.count.set(k, (w.count.get(k) ?? 0) + 1);
    assert.ok(a.status < 500, `${what} broke: ${JSON.stringify(a.body)}`);
  };
  if (w.locked.has(p.id) && w.r() < 0.4) { say("back"); w.locked.delete(p.id); await p.mode("advocate"); return; }
  if (roll < 0.02) { const d = pick(w, [0.01, 0.01, 1, 1, 4, 11]); say(`${d} days pass`); await later(run, w.hive, d * 86_400); return; }
  if (roll < 0.035) { say("Lockdown"); w.locked.add(p.id); await p.mode("lockdown"); return; }
  if (roll < 0.07) {
    const c = pick(w, ["hive_buy", "hive_work", "hive_take_free", "hive_seek"]), a = pick(w, ["general", "dont_ask", "ask", "never", "general"]);
    const yes = a === "general" || a === "dont_ask";
    say(`approves ${c} ${a}`);
    await p.approve(c, { answer: a, ...(yes && c === "hive_buy" ? { limitHoney: pick(w, [20, 60, 200]) } : {}), ...(yes && c === "hive_work" ? { limitCount: pick(w, [1, 5]) } : {}) });
    return;
  }
  if (roll < 0.34) { say("looks"); count("market", await p.call("GET", "market")); return; }
  const x = await press(w, p);
  if (!x) return;
  say(`${x.what}: POST ${x.rest} ${JSON.stringify(x.body)}`);
  if (roll < 0.42) {
    // Lost somewhere on the way, and pressed again.
    const how = pick(w, ["before", "after"] as const), at = 1 + Math.floor(w.r() * 14);
    say(`  lost ${how} query ${at}`);
    await p.call("POST", x.rest, x.body, breaksAt(run, at, how).sql);
    await addsUp(run, w.hive);
    count(`${x.what} again`, await p.call("POST", x.rest, x.body));
  } else if (roll < 0.52) {
    // Pressed twice, while somebody else presses something and somebody looks.
    const q = pick(w, w.people), y = await press(w, q);
    say(`  twice, while ${q.id} ${y ? `POST ${y.rest} ${JSON.stringify(y.body)}` : "looks"}`);
    const all = await Promise.all([p.call("POST", x.rest, x.body), p.call("POST", x.rest, x.body), q.call("GET", "market"), y ? q.call("POST", y.rest, y.body) : q.call("GET", "honey")]);
    count(x.what, all[0]!); count(x.what, all[1]!); count("market", all[2]!); count(y?.what ?? "honey", all[3]!);
  } else count(x.what, await p.call("POST", x.rest, x.body));
}

/** Nobody spends more by approval in a month than was counted for it. */
async function withinLimits(w: World): Promise<void> {
  for (const u of await run(`
    SELECT a.user_id, a.used_honey, (SELECT coalesce(sum(bought.honey), 0)::int FROM (
        SELECT DISTINCT t.id, t.honey FROM buzzy_hive_trades t JOIN buzzy_hive_asks k ON k.offer_id = t.offer_id AND k.user_id = a.user_id AND k.category = 'hive_buy' AND k.state = 'yes' AND k.decided_by = 'approval') bought) AS spent
      FROM buzzy_approvals a WHERE a.category = 'hive_buy' AND a.user_id = ANY($1::text[])`, [w.people.map((p) => p.id)])) {
    assert.ok(u.spent <= u.used_honey, `more was spent under an approval than was counted: ${JSON.stringify(u)}`);
  }
}

async function go(name: string, hive: string, people: Person[], seedOf: number, n: number): Promise<World> {
  const w: World = { hive, people, r: seeded(seedOf), told: [], locked: new Set(), count: new Map() };
  for (let i = 0; i < n; i++) {
    try { await step(w); await addsUp(run, hive); if (i % 10 === 0) await withinLimits(w); }
    catch (e) { (e as Error).stack = `${name}, step ${i} of HIVE_SEED=${seed}: ${(e as Error).message}\n${w.told.slice(-14).join("\n")}\n${(e as Error).stack}`; throw e; }
  }
  // Everybody is back, and time passes: whatever was under way ends, and all honey is in a purse or BeeZilla's.
  for (const p of people) { await p.mode("advocate"); await p.approve("hive_work", { answer: "ask" }); await p.approve("hive_buy", { answer: "ask" }); await p.approve("hive_take_free", { answer: "ask" }); await p.approve("hive_seek", { answer: "ask" }); }
  for (let i = 0; i < 4; i++) { await later(run, hive, 40 * 86_400); for (const p of people) await p.market(); await addsUp(run, hive); }
  await nothingLeftHanging(run, hive);
  const own = await run(`SELECT coalesce(sum(p.held), 0)::int AS held FROM buzzy_hive_purses p JOIN buzzy_hive_installs i ON i.id = p.install_id WHERE i.hive = $1`, [hive]);
  assert.equal(own[0]!.held, 0, "honey is still set aside when everything is over");
  return w;
}

const shared = (i: number): { hive: string; people: Person[] } => {
  const o = together(`random-${i}`);
  return { hive: o.hive!, people: Array.from({ length: 4 }, () => new Person(sql, o)) };
};
const seen = new Map<string, number>(), states: Row[] = [];
async function runs(list: Array<Promise<World>>): Promise<void> {
  for (const w of await Promise.all(list)) {
    for (const [k, v] of w.count) seen.set(k, (seen.get(k) ?? 0) + v);
    states.push(...(await run("SELECT state, honey > 0 AS paid, count(*)::int AS n FROM buzzy_hive_trades WHERE hive = $1 GROUP BY 1, 2", [w.hive])));
  }
}
let log = "";
await ok("several accounts in one Hive, twice over", async () => {
  const [a, b] = [shared(1), shared(2)];
  log += "\n" + await logged(() => runs([go("first Hive", a.hive, a.people, seed, STEPS), go("second Hive", b.hive, b.people, seed + 1, STEPS)]));
});
await ok("a practice Hive with its made-up installs", async () => {
  const p = new Person(sql, { pace: FAST, madeUp: 60 });
  log += "\n" + await logged(() => runs([go("practice", hiveOf(p.id), [p], seed + 2, Math.round(STEPS * 0.6))]));
});
await ok("the run did something: trades ended in every way there is, with and without honey", () => {
  const by = (s: string, paid?: boolean) => states.filter((x) => x.state === s && (paid === undefined || x.paid === paid)).reduce((n, x) => n + x.n, 0);
  console.log(`         ${["done", "returned", "called_off"].map((s) => `${by(s)} ${s}`).join(", ")}; pressed: ${[...seen].sort().map(([k, v]) => `${k} ×${v}`).join(", ")}`);
  assert.ok(by("done", true) > 2 && by("done", false) > 0 && by("returned", true) > 0 && by("called_off") > 0, JSON.stringify(states));
});
await ok("the log names what broke, and nobody", () => {
  for (const line of log.split("\n").filter(Boolean)) assert.match(line, /^\[buzzy\] hive(?:, leaving)?: connection lost$/, line);
});
await end(db);
