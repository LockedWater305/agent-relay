/**
 * Somebody who watches the Hive without a break and tries to say which two things are one person's.
 * Beside test-sweep-hive-nobody-linked.ts, which reads what the answers say, this one looks at WHEN
 * things appear and disappear, at what a refused price tells ("stands_out"), and at what changes when
 * somebody comes or goes. The watcher is as good as can be: it knows every moment to the second, and
 * it knows how the Hive draws its random moments.
 *
 * The limit is the one the Hive holds itself to everywhere: whoever guesses is right one time in five
 * at most (ALIKE_MIN installs look the same), and the number is printed.
 *
 * "OPEN" lines are measured too: ways that work today, once real installs meet (which is off). They
 * don't fail the run. When one is closed, hold it to the limit.
 *
 * Run: npx tsx scripts/test-sweep-hive-side-clues.ts   (run by run-sweep-tests.mjs)
 */
import assert from "node:assert/strict";
import { CATALOGUE } from "../src/lib/buzzy/hive/catalogue";
import { ALIKE_MIN, CROWD_MIN, SIGNAL_DAYS } from "../src/lib/buzzy/hive/settings";
import type { HiveOptions } from "../src/lib/buzzy/hive/store";
import { FAST, freshDb, Person, seeded, steps, type Row } from "./hive-kit";

const { db, run, sql } = await freshDb();
const { ok, end } = steps();
const r = seeded(20261224);
const pick = <T>(list: readonly T[]): T => list[Math.floor(r() * list.length)]!;
const KINDS = CATALOGUE.map((k) => k.id), HOUR = 3600, DAY = 86_400, MOST = 1 / ALIKE_MIN;
const percent = (n: number): string => `${(n * 100).toFixed(1)}%`;
const says = (s: string) => console.log(`         ${s}`);
const open = (s: string) => console.log(`  OPEN ${s}`);

/** A Hive at the speed a real one would have: a signal shows up at a random moment within six hours. */
const slow = (hive: string): HiveOptions => ({ hive: `test:${hive}`, madeUp: 0, crowdMin: CROWD_MIN, alikeMin: ALIKE_MIN, pace: { ...FAST, showWithin: 6 * HOUR, moveEvery: DAY } });

console.log("\nWhen things appear and disappear\n");

interface Seen { by: string; came: number; gone: number; until: string; sitting: number }
/** The moments the Hive drew, over three days and thinned out over a month: the fewer others, the easier. */
const BUSY = 3 * DAY, seen: Seen[] = [];
const quiet = (): Seen[] => seen.map((s) => ({ ...s, came: s.came + s.sitting * 9, gone: s.gone + s.sitting * 9, sitting: s.sitting * 10 }));
await ok("120 people each put up two needs in one sitting, in the course of three days", async () => {
  const o = slow("days");
  for (let i = 0; i < 120; i++) {
    const p = new Person(sql, o), sitting = r() * BUSY;
    await p.approve("hive_seek", { answer: "general" });
    const a = Math.floor(r() * 12), ids: string[] = [];
    // The same terms for everybody, so there is nothing to go by but the time.
    for (const k of [a, (a + 1 + Math.floor(r() * 11)) % 12]) ids.push((await p.post("needs", { skill: KINDS[k], days: 7 })).need.id);
    const views = (await p.market()).needs;
    for (const [n, id] of ids.entries()) {
      const [x] = await run("SELECT extract(epoch FROM shown_at - created_at)::float8 AS came, extract(epoch FROM ends_at - created_at)::float8 AS gone FROM buzzy_hive_posts WHERE id = $1", [id]);
      const written = sitting + n * 90 * r();
      seen.push({ by: p.id, came: written + x!.came, gone: written + x!.gone, until: views.find((v) => v.id === id)!.until, sitting });
    }
  }
  assert.equal(seen.length, 240);
  assert.ok(seen.every((s) => s.gone - s.sitting < (SIGNAL_DAYS + 0.3) * DAY && s.gone - s.sitting >= SIGNAL_DAYS * DAY), "a signal stays up much shorter or longer than it says");
});

/**
 * For each one the partner that is likeliest: how close together the two moments of writing could be,
 * given when each was seen to come and go. `spread` is how far the Hive moves such a moment, at most.
 */
function named(clue: (a: Seen, b: Seen) => number, list = seen): number {
  let right = 0;
  for (const a of list) {
    let best = -Infinity, hits = 0, n = 0;
    for (const b of list) {
      if (a === b) continue;
      const s = clue(a, b);
      if (s > best) { best = s; hits = 0; n = 0; }
      if (s === best) { n++; if (a.by === b.by) hits++; }
    }
    right += hits / n;
  }
  return right / list.length;
}
/** How likely two moments that were each moved by up to `spread` were written together: a triangle. */
const together = (x: number, y: number, spread: number): number => Math.max(0, spread + 120 - Math.abs(x - y));
await ok("a watcher who sees them come can't pair them up", () => {
  const near = Math.max(named((a, b) => -Math.abs(a.came - b.came)), named((a, b) => together(a.came, b.came, 6 * HOUR)));
  says(`by when they came: right ${percent(near)} of the time (at most ${percent(MOST)})`);
  assert.ok(near <= MOST, percent(near));
});
await ok("a watcher who sees them go can't either", () => {
  const near = Math.max(named((a, b) => -Math.abs(a.gone - b.gone)), named((a, b) => together(a.gone, b.gone, 6 * HOUR)));
  says(`by when they went: right ${percent(near)} of the time (at most ${percent(MOST)})`);
  assert.ok(near <= MOST, percent(near));
});
await ok("nor one who puts coming, going and the day it says together", () => {
  const sum = (a: Seen, b: Seen) => Math.abs(a.came - b.came) + Math.abs(a.gone - b.gone);
  const all = Math.max(named((a, b) => -sum(a, b)), named((a, b) => -Math.min(Math.abs(a.came - b.came), Math.abs(a.gone - b.gone))),
    named((a, b) => together(a.came, b.came, 6 * HOUR) * together(a.gone, b.gone, 6 * HOUR) + (a.until === b.until ? 1e-9 : 0)));
  says(`by everything there is to see over time: right ${percent(all)} of the time, with 80 needs a day (at most ${percent(MOST)})`);
  assert.ok(all <= MOST, percent(all));
  open(`with a tenth of the needs (8 a day), the same watcher is right ${percent(Math.max(named((a, b) => -sum(a, b), quiet()), named((a, b) => together(a.came, b.came, 6 * HOUR), quiet())))} of the time: a quiet Hive needs longer random moments`);
});
await ok("the watcher is no fool: moments that aren't moved give everybody away", () => {
  const straight = named((a, b) => -Math.abs(a.sitting - b.sitting));
  assert.ok(straight > 0.95, percent(straight));
});

console.log("\nWhat a refused price tells\n");

await ok("a refusal says prices and nothing else, the same to everyone who asks, and leaves no trace", async () => {
  const o: HiveOptions = { ...slow("prices"), pace: FAST };
  const crowd = Array.from({ length: 30 }, (_, i) => ({ p: new Person(sql, o), honey: i < 14 ? 10 : i < 26 ? 20 : 40 }));
  await put(o.hive!, crowd.map(({ p, honey }) => ({ p, skills: [{ skill: "logos", honey, days: 3 }] })));
  const [x, y] = [new Person(sql, o), new Person(sql, o)];
  const no = await x.refused("skills", { skill: "logos", honey: 160, days: 3 }, 409, "stands_out");
  assert.deepEqual(Object.keys(no).sort(), ["code", "error", "ok", "prices"]);
  assert.deepEqual(no.prices, [10, 20, 40], "40: with four others there, one more makes five");
  assert.deepEqual(await y.refused("skills", { skill: "logos", honey: 500, days: 3 }, 409, "stands_out"), no);
  // Too few of a kind: not even how many there are.
  const few = await x.refused("skills", { skill: "icons", honey: 10, days: 3 }, 409, "stands_out");
  assert.deepEqual([few.prices, /\d/.test(few.error)], [[], false]);
  assert.equal((await run("SELECT 1 FROM buzzy_hive_posts WHERE user_id = ANY($1::text[])", [[x.id, y.id]])).length, 0);
});

interface Sold { skill: string; honey: number; days: number }
/** Skills straight into the table: through the route each would need a crowd that isn't there yet. */
async function put(hive: string, list: Array<{ p: Person; skills: Sold[] }>): Promise<void> {
  const rows = list.flatMap(({ p, skills }, i) => skills.map((s, k) => ({ ...s, u: p.id, i: `in_${hive}_${i}`, id: `sk_${hive}_${i}_${k}`, slot: k + 1 })));
  await run(`INSERT INTO buzzy_hive_installs (id, user_id, hive, kind) SELECT DISTINCT x.i, x.u, $2::text, 'person' FROM jsonb_to_recordset($1::jsonb) AS x(i text, u text)`, [JSON.stringify(rows), hive]);
  await run(`INSERT INTO buzzy_hive_posts (id, user_id, hive, install_id, kind, slot, skill, user_number, install_number, days, honey, state, shown_at, ends_at)
    SELECT x.id, x.u, $2::text, x.i, 'skill', x.slot, x.skill, '1', '2', x.days, x.honey, 'open', now(), now() + interval '30 days'
      FROM jsonb_to_recordset($1::jsonb) AS x(id text, u text, i text, slot int, skill text, days int, honey int)`, [JSON.stringify(rows), hive]);
}

await ok("asking prices over and over while people come and go: how often that ties two skills to one install", async () => {
  const o: HiveOptions = { ...slow("probe"), pace: { ...FAST, moveEvery: DAY } };
  const kinds = KINDS.slice(0, 5);
  const people = Array.from({ length: 80 }, () => {
    const price = pick([0, 5, 10, 20, 40]), days = pick([3, 3, 7]), a = Math.floor(r() * 5);
    return { p: new Person(sql, o), skills: [a, (a + 1 + Math.floor(r() * 4)) % 5].map((k) => ({ skill: kinds[k]!, honey: price, days })) };
  });
  await put(o.hive!, people);
  const spy = new Person(sql, o);
  /** A price nobody asks, so it is always refused, and the refusal names every price that would do. */
  const ask = async (): Promise<string[]> => {
    const out: string[] = [];
    for (const skill of kinds) for (const days of [3, 7]) out.push(JSON.stringify((await spy.refused("skills", { skill, honey: 500, days }, 409, "stands_out")).prices));
    return out;
  };
  let before = await ask(), tied = 0, wrong = 0;
  const leave = 24;
  for (let i = 0; i < leave; i++) {
    const gone = people[i]!;
    await gone.p.mode("lockdown");
    const after = await ask();
    const changed = [...new Set(kinds.filter((_, k) => after[k * 2] !== before[k * 2] || after[k * 2 + 1] !== before[k * 2 + 1]))];
    if (changed.length > 1) { if (changed.every((k) => gone.skills.some((s) => s.skill === k))) tied++; else wrong++; }
    before = after;
    await gone.p.mode("advocate");
    // They put the same up again, so the next one leaves the same crowd.
    await run("UPDATE buzzy_hive_posts SET state = 'open' WHERE user_id = $1", [gone.p.id]);
    before = await ask();
  }
  assert.equal(wrong, 0);
  says(`of ${leave} who went into Lockdown, ${tied} had both their skills given away by prices that weren't free any more: ${percent(tied / leave)} (at most ${percent(MOST)})`);
  assert.ok(tied / leave <= MOST, percent(tied / leave));
});

console.log("\nWhen somebody goes into Lockdown\n");

await ok("the needs, and the trades of one person: measured, and what remains is said", async () => {
  const o: HiveOptions = { ...slow("leave"), crowdMin: 1, alikeMin: 1, pace: FAST };
  const watcher = new Person(sql, o), askers = Array.from({ length: 12 }, () => new Person(sql, o));
  await watcher.skill({ skill: "logos", honey: 0, days: 3 });
  await watcher.skill({ skill: "icons", honey: 0, days: 3 });
  const owner = new Map<string, string>();
  for (const p of askers.slice(0, 9)) for (const skill of ["logos", "icons"]) owner.set((await p.need({ skill, days: 7 })).id, p.id);
  const others = (m: { needs: Row[] }) => new Set(m.needs.filter((n) => !n.mine).map((n) => n.id as string));
  let was = others(await watcher.market() as unknown as { needs: Row[] }), right = 0;
  assert.equal(was.size, 18);
  for (const p of askers.slice(0, 6)) {
    await p.mode("lockdown");
    const now = others(await watcher.market() as unknown as { needs: Row[] }), gone = [...was].filter((id) => !now.has(id));
    if (gone.length === 2 && owner.get(gone[0]!) === owner.get(gone[1]!)) right++;
    was = now;
  }
  open(`two needs that go down in the same moment are one person's: right ${right} of 6 times when nobody else leaves`);

  // Two trades with one buyer, under four different numbers, stop and start together.
  const [buyer, second] = askers.slice(9) as [Person, Person];
  for (const [p, skill] of [[buyer, "logos"], [buyer, "icons"], [second, "logos"]] as const) {
    const need = await p.need({ skill, days: 7 });
    const f = await p.until("an offer", (m) => m.offers.find((x) => x.needId === need.id));
    await p.post(`offers/${f.id}/answer`, { answer: "yes" });
    const a = await watcher.until("a question", (m) => m.asks.find((x) => x.tradeId));
    await watcher.post(`asks/${a.id}`, { answer: "yes" });
  }
  const running = (await watcher.market()).trades;
  assert.equal(new Set(running.flatMap((t) => [t.who, t.install])).size, 6, "two trades share a number");
  await buyer.mode("lockdown");
  const paused = (await watcher.market()).trades.filter((t) => t.paused);
  assert.ok(paused.length === 2 && paused.every((t) => t.turn === null), JSON.stringify(paused));
  open(`two trades that pause in the same moment are with one person: ${paused.length} of ${running.length} paused, both theirs`);
  assert.doesNotMatch(JSON.stringify(paused), /lock/i);
});

await end(db);
