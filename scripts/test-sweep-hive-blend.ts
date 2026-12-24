/**
 * What an install shows about its terms can't be used to tie two of its offers together
 * (src/lib/buzzy/hive/blend.ts).
 *
 *   - track records are ranges, and an average exactly on a line counts for the lower range;
 *   - a kind of work with too few installs is held back, and so is a price that stands out, with the
 *     prices that don't;
 *   - what is made vaguer stays true: days only go up, finished work only goes down, a shown rating is
 *     the real one;
 *   - a rating of "3 or below" is never hidden, whatever the crowd looks like;
 *   - everything shown is shown by at least ALIKE_MIN installs, in many crowds of many sizes, and by
 *     what they SHOW, not by what they have;
 *   - a detective who sees the offers of 1,000 made-up installs can't match them up, though the same
 *     detective matches nearly all of them when nothing is blended.
 *
 * Everything random here comes from a fixed seed: the same run every time.
 * Run: npx tsx scripts/test-sweep-hive-blend.ts
 */
import assert from "node:assert/strict";
import { blend, trackRecord, type Blended, type Terms } from "../src/lib/buzzy/hive/blend";
import { ALIKE_MIN, CROWD_MIN, DAYS, HONEY_STEPS } from "../src/lib/buzzy/hive/settings";
import { stepDown, stepUp } from "../src/lib/buzzy/hive/numbers";

let pass = 0, fail = 0;
function ok(name: string, run: () => void): void {
  try { run(); pass++; console.log(`  ok  ${name}`); }
  catch (e) { fail++; console.log(`FAIL  ${name}\n      ${e instanceof Error ? e.message : String(e)}`); }
}

/** Seeded numbers from 0 to 1 (mulberry32). */
function seeded(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const upTo = (r: () => number, n: number): number => Math.floor(r() * n);
const times = <T>(n: number, make: (i: number) => T): T[] => Array.from({ length: n }, (_, i) => make(i));

const terms = (honey: number, days: number, delivered = 0, stars = 0, starsCount = 0): Terms =>
  ({ honey, days, delivered, starsSum: Math.round(stars * starsCount), starsCount });
const NEW = (honey: number, days: number): Terms => terms(honey, days);
const POOR = "3 or below";
const shown = (b: Blended): Extract<Blended, { ok: true }> => { if (!b.ok) throw new Error(`held: ${JSON.stringify(b)}`); return b; };
const without = <T>(list: readonly T[], i: number): T[] => [...list.slice(0, i), ...list.slice(i + 1)];
/** What each install in a crowd shows. */
const everyone = (crowd: readonly Terms[], opts?: Parameters<typeof blend>[2]): Blended[] => crowd.map((t, i) => blend(t, without(crowd, i), opts));
const LEVEL: Record<string, number> = { "5 or more": 5, "20 or more": 20, "100 or more": 100 };

/** Seeded installs. `spread` 0: nearly all alike. 1: all over the place. */
function madeUp(r: () => number, spread: number): Terms {
  const honey = r() < spread ? upTo(r, 500) : [0, 5, 10, 20][upTo(r, 4)]!;
  const days = r() < spread ? 1 + upTo(r, 30) : [3, 7][upTo(r, 2)]!;
  const delivered = [upTo(r, 5), 5 + upTo(r, 15), 20 + upTo(r, 80), 100 + upTo(r, 400)][upTo(r, 4)]!;
  const starsCount = Math.floor(delivered * r());
  const typical = r() < 0.12 ? 1.5 + r() * 1.5 : 3 + r() * 2;
  return { honey, days, delivered, starsSum: Math.min(starsCount * 5, Math.max(starsCount, Math.round(typical * starsCount))), starsCount };
}

/** Groups of identical shown things. The poor-rating exception is counted apart. */
function groups(all: readonly Blended[]): { smallest: number; shownBy: Map<string, number[]>; exceptions: number } {
  const shownBy = new Map<string, number[]>();
  all.forEach((b, i) => { if (b.ok) { const k = JSON.stringify([b.honey, b.days, b.record]); shownBy.set(k, [...(shownBy.get(k) ?? []), i]); } });
  let smallest = Infinity, exceptions = 0;
  for (const who of shownBy.values()) {
    const first = shown(all[who[0]!]!);
    if (first.record?.rating === POOR && who.length < ALIKE_MIN) {
      assert.equal(first.record.delivered, "5 or more", "a poor rating that stands out shows the vaguest range");
      exceptions += who.length;
    } else smallest = Math.min(smallest, who.length);
  }
  return { smallest, shownBy, exceptions };
}

console.log("track records");
ok("finished work: new below 5, then 5, 20 and 100", () => {
  const words = [0, 4, 5, 19, 20, 99, 100, 5000].map((n) => trackRecord(terms(0, 1, n))?.delivered ?? null);
  assert.deepEqual(words, [null, null, "5 or more", "5 or more", "20 or more", "20 or more", "100 or more", "100 or more"]);
});
ok("rating: an average exactly on a line goes to the lower range", () => {
  const of = (starsSum: number, starsCount: number) => trackRecord({ delivered: 200, starsSum, starsCount })?.rating;
  assert.deepEqual([of(50, 10), of(46, 10), of(45, 10), of(41, 10), of(40, 10), of(31, 10), of(30, 10), of(10, 10)],
    ["above 4.5", "above 4.5", "above 4", "above 4", "above 3", "above 3", POOR, POOR]);
  assert.equal(of(451, 100), "above 4.5");
  assert.equal(of(301, 100), "above 3");
});
ok("no rating with fewer than 5 of them", () => {
  assert.equal(trackRecord({ delivered: 50, starsSum: 20, starsCount: 4 })?.rating, null);
  assert.equal(trackRecord({ delivered: 50, starsSum: 25, starsCount: 5 })?.rating, "above 4.5");
});

console.log("crowd and price");
ok(`fewer than ${CROWD_MIN} installs, mine counted: held`, () => {
  assert.deepEqual(blend(NEW(0, 7), times(CROWD_MIN - 2, () => NEW(0, 7))), { ok: false, held: "crowd" });
  assert.deepEqual(blend(NEW(0, 7), times(CROWD_MIN - 1, () => NEW(0, 7))), { ok: true, honey: 0, days: 7, record: null });
});
ok("a price that stands out is held, with the ones that don't", () => {
  const others = [...times(10, () => NEW(10, 7)), ...times(8, () => NEW(0, 7)), ...times(3, () => NEW(40, 7))];
  assert.deepEqual(blend(NEW(160, 7), others), { ok: false, held: "price", prices: [0, 10] });
  // Three others at 40: mine makes four, one short.
  assert.deepEqual(blend(NEW(40, 7), others), { ok: false, held: "price", prices: [0, 10] });
  assert.equal(shown(blend(NEW(40, 7), [...others, NEW(40, 7)])).honey, 40);
});
ok("every price it names really works, and no other does", () => {
  const r = seeded(11);
  let held = 0;
  for (let round = 0; round < 300; round++) {
    const others = times(19 + upTo(r, 40), () => madeUp(r, 0.4));
    const mine = madeUp(r, 0.4);
    const b = blend(mine, others);
    if (b.ok || b.held !== "price") continue;
    held++;
    assert.deepEqual(b.prices, HONEY_STEPS.filter((honey) => blend({ ...mine, honey }, others).ok));
    assert.ok(!b.prices.includes(stepDown(HONEY_STEPS, mine.honey)));
  }
  assert.ok(held > 50, `only ${held} were held, so this showed little`);
});
ok("prices and days off the steps: price down, days up", () => {
  const b = shown(blend(NEW(37, 5), times(30, () => NEW(20, 7))));
  assert.deepEqual([b.honey, b.days], [20, 7]);
});
ok("terms that can't be read: mine are refused, another's hide nobody", () => {
  for (const bad of [NEW(-1, 7), NEW(NaN, 7), NEW(0, 31), NEW(0, NaN)]) {
    assert.throws(() => blend(bad, times(30, () => NEW(0, 7))), RangeError);
    assert.deepEqual(blend(NEW(0, 7), [bad, ...times(CROWD_MIN - 2, () => NEW(0, 7))]), { ok: false, held: "crowd" });
  }
});

console.log("days");
ok("days that stand out move up to where the others are, never down", () => {
  const others = [...times(10, () => NEW(0, 7)), ...times(10, () => NEW(0, 30))];
  assert.equal(shown(blend(NEW(0, 1), others)).days, 7);
  assert.equal(shown(blend(NEW(0, 14), others)).days, 30);
  assert.deepEqual(blend(NEW(0, 30), times(20, () => NEW(0, 7))), { ok: false, held: "price", prices: [] });
});
ok("others with the same days who show something else don't count", () => {
  // Three at 3 days are too few, with or without me, to stay there: all four go to 7 together.
  const crowd = [...times(4, () => NEW(0, 3)), ...times(16, () => NEW(0, 7))];
  assert.deepEqual(everyone(crowd).map((b) => shown(b).days), times(20, () => 7));
  // Two small groups make one big enough, at the slower one's days.
  const two = [...times(3, () => NEW(0, 1)), ...times(3, () => NEW(0, 3)), ...times(14, () => NEW(0, 30))];
  assert.deepEqual(everyone(two).slice(0, 6).map((b) => shown(b).days), times(6, () => 3));
});

console.log("track records in a crowd");
const plain = (n: number): Terms[] => times(n, () => terms(0, 7, 6));   // "5 or more", no rating
ok("enough others with the same: shown as it is", () => {
  const b = shown(blend(terms(0, 7, 150, 4.8, 50), [...plain(16), ...times(ALIKE_MIN - 1, () => terms(0, 7, 200, 4.9, 60))]));
  assert.deepEqual(b.record, { delivered: "100 or more", rating: "above 4.5" });
});
ok("a rare rating goes first, then the range", () => {
  const unrated = times(5, () => terms(0, 7, 30));
  assert.deepEqual(shown(blend(terms(0, 7, 30, 4.8, 20), [...plain(16), ...unrated])).record, { delivered: "20 or more", rating: null });
  assert.deepEqual(shown(blend(terms(0, 7, 300, 4.8, 20), [...plain(16), ...unrated])).record, { delivered: "20 or more", rating: null });
  assert.deepEqual(shown(blend(terms(0, 7, 300, 4.8, 20), plain(20))).record, { delivered: "5 or more", rating: null });
  assert.equal(shown(blend(terms(0, 7, 300, 4.8, 20), times(20, () => NEW(0, 7)))).record, null);
});
ok("the only new one among the experienced doesn't stand out either", () => {
  const crowd = [NEW(0, 7), ...times(6, () => terms(0, 7, 150, 4.8, 50)), ...times(14, () => terms(0, 7, 30, 4.2, 20))];
  const all = everyone(crowd);
  assert.equal(shown(all[0]!).record, null);
  assert.ok(groups(all).smallest >= ALIKE_MIN, `a group of ${groups(all).smallest}`);
  assert.deepEqual(shown(all[20]!).record, { delivered: "20 or more", rating: "above 4" }, "the larger group keeps its record");
});
ok("a poor rating is shown even when it is the only one, with the vaguest range", () => {
  for (const [delivered, words] of [[7, "5 or more"], [60, "5 or more"], [400, "5 or more"]] as const) {
    assert.deepEqual(shown(blend(terms(0, 7, delivered, 2, 6), plain(30))).record, { delivered: words, rating: POOR });
  }
  assert.deepEqual(shown(blend(terms(0, 7, 400, 2, 6), [...plain(20), ...times(4, () => terms(0, 7, 30, 2.5, 6))])).record,
    { delivered: "20 or more", rating: POOR }, "five poor ones together keep the range all of them reach");
});
ok("poorly rated ones don't count as cover for the others", () => {
  // Four good ones and one poor one at this price: take the poor one out and four are left.
  const crowd = [...times(4, () => NEW(80, 7)), terms(80, 7, 50, 2, 10), ...times(20, () => NEW(0, 7))];
  const all = everyone(crowd);
  for (const b of all.slice(0, 5)) assert.deepEqual(b, { ok: false, held: "price", prices: [0] });
  assert.equal(shown(blend(NEW(80, 7), [...crowd.slice(1), NEW(80, 7)])).honey, 80);
});

console.log("many crowds");
ok("3,000 crowds: all shown by enough, all true, a poor rating never hidden", () => {
  const r = seeded(2024);
  let seen = 0, exceptions = 0, poor = 0, moved = 0, vaguer = 0;
  for (let round = 0; round < 3000; round++) {
    const spread = r();
    const crowd = times(CROWD_MIN + upTo(r, 41), () => madeUp(r, spread));
    const all = everyone(crowd);
    const g = groups(all);
    assert.ok(g.smallest >= ALIKE_MIN, `crowd ${round}: a group of ${g.smallest}`);
    exceptions += g.exceptions;
    // With the poor ones taken out by their rating, the terms alone still have enough behind them.
    const byTerms = new Map<string, number>();
    all.forEach((b) => { if (b.ok && b.record?.rating !== POOR) { const k = `${b.honey}/${b.days}`; byTerms.set(k, (byTerms.get(k) ?? 0) + 1); } });
    assert.ok(Math.min(Infinity, ...byTerms.values()) >= ALIKE_MIN);
    all.forEach((b, i) => {
      const t = crowd[i]!, real = trackRecord(t);
      if (!b.ok) return void assert.equal(b.held, "price");
      seen++;
      assert.equal(b.honey, stepDown(HONEY_STEPS, t.honey), "the price is its step and nothing else");
      assert.ok((DAYS as readonly number[]).includes(b.days) && b.days >= stepUp(DAYS, t.days), `days went from ${t.days} to ${b.days}`);
      if (b.days > stepUp(DAYS, t.days)) moved++;
      if (b.record) {
        assert.ok(t.delivered >= LEVEL[b.record.delivered]!, `${t.delivered} finished, shown as ${b.record.delivered}`);
        assert.ok(b.record.rating === null || b.record.rating === real?.rating, "a shown rating is the real one");
      }
      if (JSON.stringify(b.record) !== JSON.stringify(real)) vaguer++;
      if (real?.rating === POOR) { poor++; assert.equal(b.record?.rating, POOR, "a poor rating was hidden"); }
    });
  }
  console.log(`      ${seen} shown, ${moved} with more days, ${vaguer} with a vaguer record, ${poor} poorly rated, ${exceptions} of those in a group under ${ALIKE_MIN}`);
  assert.ok(seen > 20_000 && moved > 500 && vaguer > 500 && poor > 500 && exceptions > 100, "the crowds were too tame to show anything");
});
ok("the same answer whatever order the others are in, and nothing is changed on the way", () => {
  const r = seeded(5);
  for (let round = 0; round < 300; round++) {
    const others = times(19 + upTo(r, 40), () => madeUp(r, 0.3)), mine = madeUp(r, 0.3);
    const before = JSON.stringify([mine, others]);
    const first = blend(mine, others);
    const mixed = others.map((o) => [r(), o] as const).sort((a, b) => a[0] - b[0]).map(([, o]) => o);
    assert.deepEqual(blend(mine, mixed), first);
    assert.equal(JSON.stringify([mine, others]), before);
  }
});

console.log("the detective");
type Fields = ReadonlyArray<string | number | null>;
/**
 * Sees one offer of every install, and all second offers in a shuffled pile. For each first offer,
 * takes the second one that agrees on the most fields, the first in the pile when several do.
 * Answers with how often that was the same install, for each install.
 */
function detective(first: readonly Fields[], second: readonly Fields[], r: () => number): boolean[] {
  const pile = second.map((f, i) => ({ f, i, at: r() }));
  return first.map((mine, i) => {
    pile.forEach((p) => { p.at = r(); });
    let best = { score: -1, at: 0, i: -1 };
    for (const p of pile) {
      const score = p.f.reduce<number>((n, v, k) => n + (v === mine[k] ? 1 : 0), 0);
      if (score > best.score || (score === best.score && p.at < best.at)) best = { score, at: p.at, i: p.i };
    }
    return best.i === i;
  });
}
const share = (hits: readonly boolean[]): number => hits.filter(Boolean).length / Math.max(1, hits.length);
const percent = (n: number): string => `${(n * 100).toFixed(1)}%`;

const r = seeded(7402913);
const installs = times(1000, () => madeUp(r, 0.35));
const rawFields = (t: Terms): Fields => [t.honey, t.days, t.delivered, t.starsSum, t.starsCount];
const shownFields = (b: Extract<Blended, { ok: true }>): Fields => [b.honey, b.days, b.record?.delivered ?? null, b.record?.rating ?? null];

ok("without blending, the detective ties nearly all of them together", () => {
  const rate = share(detective(installs.map(rawFields), installs.map(rawFields), r));
  console.log(`      raw terms: ${percent(rate)} matched`);
  assert.ok(rate > 0.9, `only ${percent(rate)}: the made-up installs are too alike for the next test to mean anything`);
});
ok("steps and ranges alone leave some standing alone, so the crowd rules are needed", () => {
  const count = new Map<string, number>();
  for (const t of installs) {
    const k = JSON.stringify([stepDown(HONEY_STEPS, t.honey), stepUp(DAYS, t.days), trackRecord(t)]);
    count.set(k, (count.get(k) ?? 0) + 1);
  }
  const alone = [...count.values()].filter((n) => n === 1).length;
  console.log(`      steps only: ${alone} of 1,000 are the only one with what they show`);
  assert.ok(alone > 0);
});
ok(`blended, no better than guessing within a group of ${ALIKE_MIN}`, () => {
  const once = everyone(installs), twice = everyone(installs);
  const there = installs.map((_, i) => i).filter((i) => once[i]!.ok && twice[i]!.ok);
  const g = groups(once);
  assert.ok(there.length > 600, `only ${there.length} were shown`);
  assert.ok(g.smallest >= ALIKE_MIN, `a group of ${g.smallest}`);

  const hits = detective(there.map((i) => shownFields(shown(once[i]!))), there.map((i) => shownFields(shown(twice[i]!))), r);
  const small = new Set([...g.shownBy.values()].filter((who) => who.length < ALIKE_MIN).flat());
  const covered = hits.filter((_, k) => !small.has(there[k]!)), exposed = hits.filter((_, k) => small.has(there[k]!));
  // What the best possible guesser gets on average: one right in each group.
  const normal = [...g.shownBy.values()].filter((who) => who.length >= ALIKE_MIN);
  const best = normal.length / normal.flat().length;
  console.log(`      ${there.length} shown in ${g.shownBy.size} groups, smallest ${g.smallest}`);
  console.log(`      blended: ${percent(share(covered))} matched (the best guesser gets ${percent(best)} on average; one in ${ALIKE_MIN} is ${percent(1 / ALIKE_MIN)})`);
  console.log(`      poor-rating exception: ${exposed.length} installs in a group under ${ALIKE_MIN}, ${exposed.filter(Boolean).length} of them matched`);
  assert.equal(exposed.length, g.exceptions, "nobody but a poorly rated one is in a small group");
  assert.ok(best <= 1 / ALIKE_MIN);
  assert.ok(share(covered) <= 1 / ALIKE_MIN, `matched ${percent(share(covered))}`);
  assert.ok(share(hits) <= 1 / ALIKE_MIN, `matched ${percent(share(hits))} with the exceptions counted`);
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
