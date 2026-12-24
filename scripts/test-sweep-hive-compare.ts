/**
 * The offer BeeZilla suggests is the best one for the person, and the reason it gives is true
 * (src/lib/buzzy/hive/compare.ts).
 *
 *   - an offer that is as good on every point and better on one always comes first, whatever matters
 *     most to the person;
 *   - the order the offers arrive in changes nothing;
 *   - only what fits the person's days, honey and way of paying is ranked, and the rest says why not;
 *   - free beats paid when the rest is the same, and paid can still win when it is better;
 *   - a poorly rated one is never suggested while anything else fits;
 *   - every reason is checked against the offers by a second reading of the sentence, written here
 *     from the words alone and sharing no code with the file it checks;
 *   - work in return counts as what the person asks for it in honey: a swap, a price and "free" are
 *     compared by the same line, and turning a price into a swap worth as much changes no place;
 *   - the file can't know what a sale brings BeeZilla: no such import, no such word in its code.
 *
 * Run: npx tsx scripts/test-sweep-hive-compare.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { rankOffers, type Candidate, type Ranked, type Wanted } from "../src/lib/buzzy/hive/compare";
import { trackRecord } from "../src/lib/buzzy/hive/blend";
import type { TrackRecord } from "../src/lib/buzzy/hive/types";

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
const oneOf = <T>(r: () => number, list: readonly T[]): T => list[Math.floor(r() * list.length)]!;

const RATINGS = [null, "above 4.5", "above 4", "above 3", "3 or below"] as const;
const DELIVERED = ["5 or more", "20 or more", "100 or more"] as const;
const POOR = "3 or below";
/** Best first, as a person would say it. No rating sits between a decent and a poor one. */
const RATING_ORDER: ReadonlyArray<string | null> = ["above 4.5", "above 4", "above 3", null, POOR];
const place = (o: Candidate): number => { const i = RATING_ORDER.indexOf(o.record?.rating ?? null); assert.ok(i >= 0); return -i; };
const work = (o: Candidate): number => (o.record ? DELIVERED.indexOf(o.record.delivered as (typeof DELIVERED)[number]) + 1 : 0);

let last = 0;
const offer = (honey: number, days: number, record: TrackRecord | null = null, id = `of_${String(++last).padStart(4, "0")}`): Candidate => ({ id, honey, days, record });
const rec = (rating: string | null, delivered = "20 or more"): TrackRecord => ({ delivered, rating });
const want = (w: Partial<Wanted> = {}): Wanted => ({ days: 30, pay: "either", maxHoney: null, matters: "best", ...w });

/** A swap: work in return that this person asks this much honey for. */
const swap = (work: number, days: number, record: TrackRecord | null = null, id?: string): Candidate => ({ ...offer(0, days, record, id), work });
/** What an offer asks of the person, in honey or in work. */
const asks = (o: Candidate): number => o.honey + (o.work ?? 0);
const isSwap = (o: Candidate): boolean => o.work !== undefined;

/** A random need with random offers. Some sets are nearly all alike, so ties and near-ties come up too. */
function randomSet(r: () => number): { offers: Candidate[]; w: Wanted } {
  const honeys = r() < 0.3 ? [0] : r() < 0.4 ? [oneOf(r, [5, 20, 40])] : r() < 0.5 ? [0, 20] : [0, 5, 10, 20, 40, 80, 500];
  const days = r() < 0.3 ? [7] : r() < 0.5 ? [3, 7] : [1, 3, 7, 14, 30];
  const ratings = r() < 0.25 ? [null] : r() < 0.25 ? [POOR, null] : r() < 0.2 ? [POOR] : r() < 0.5 ? ["above 4.5", "above 4"] : RATINGS;
  // In some sets swaps are welcome, in some nothing else is, and now and then one comes that nobody asked for.
  const swaps = oneOf(r, [null, null, "also", "also", "only"] as const), share = swaps === "only" ? 0.9 : swaps ? 0.4 : r() < 0.03 ? 0.5 : 0;
  const offers = Array.from({ length: Math.floor(r() * 8) }, () => {
    const rating = oneOf(r, ratings);
    if (r() < share) return swap(oneOf(r, [5, 10, 20, 40, 80, 200]), oneOf(r, days), rating === null && r() < 0.5 ? null : rec(rating, oneOf(r, DELIVERED)), `of_${Math.floor(r() * 1e12).toString(16)}`);
    return offer(oneOf(r, honeys), oneOf(r, days), rating === null && r() < 0.5 ? null : rec(rating, oneOf(r, DELIVERED)), `of_${Math.floor(r() * 1e12).toString(16)}`);
  });
  const w = want({
    days: oneOf(r, [1, 3, 7, 14, 30, 30, 30]), matters: oneOf(r, ["best", "time", "honey"] as const),
    pay: oneOf(r, ["either", "either", "either", "free", "honey"] as const), maxHoney: oneOf(r, [null, null, 0, 10, 40, 500]), swap: swaps,
  });
  return { offers, w };
}

// ── the second reading of the sentence ───────────────────────────────────

type Facts = { p: Candidate; rest: Candidate[]; all: Candidate[] };
type Claim = [RegExp, (f: Facts, m: RegExpMatchArray) => boolean];
const NUMBERS = ["none", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];
const has = (o: Candidate): boolean => !!o.record?.rating;
const better = (a: Candidate, b: Candidate): boolean => place(a) > place(b) && has(a);
const free = (f: Facts): Candidate[] => f.rest.filter((o) => asks(o) === 0);
const costs = (f: Facts): Candidate[] => f.rest.filter((o) => asks(o) > 0);
const cheaper = (f: Facts): Candidate[] => f.rest.filter((o) => asks(o) < asks(f.p));
/** "the free one", "the cheaper ones": who that is, and whether one or more is right. */
function named(f: Facts, words: string): Candidate[] {
  const list = /free/.test(words) ? free(f) : /cheaper/.test(words) ? cheaper(f) : costs(f);
  if (/^the /.test(words)) assert.equal(/ones/.test(words), list.length > 1, `"${words}" for ${list.length}`);
  assert.ok(list.length, `"${words}", and there is none`);
  return list;
}
const sized = (f: Facts, word: string): boolean => word === NUMBERS[f.all.length];

/** One entry for each sentence there is. The end of a sentence that says "though" is read apart. */
const CLAIMS: Claim[] = [
  [/^The only one so far$/, (f) => !f.rest.length && place(f.p) > place(offer(0, 1, rec(POOR)))],
  [/^The only one so far, and it's rated 3 or below$/, (f) => !f.rest.length && f.p.record?.rating === POOR],
  [/^Every one of these is rated 3 or below, so look closely before you say yes$/, (f) => f.rest.length > 0 && f.all.every((o) => o.record?.rating === POOR)],
  [/^Costs (\d+) honey, but it's rated higher than (the (?:free|cheaper) ones?)$/, (f, m) => Number(m[1]) === asks(f.p) && has(f.p) && named(f, m[2]!).every((o) => has(o) && better(f.p, o)) && cheaper(f).length > 0],
  [/^Costs (\d+) honey, but no (free|cheaper) offer shows a rating as good$/, (f, m) => Number(m[1]) === asks(f.p) && has(f.p) && named(f, m[2]!).every((o) => better(f.p, o))],
  [/^Costs (\d+) honey, but every (free|cheaper) offer is rated 3 or below$/, (f, m) => Number(m[1]) === asks(f.p) && named(f, m[2]!).every((o) => o.record?.rating === POOR)],
  [/^Costs (\d+) honey, but it shows more finished work than (the (?:free|cheaper) ones?)$/, (f, m) => Number(m[1]) === asks(f.p) && named(f, m[2]!).every((o) => work(f.p) > work(o))],
  [/^Costs (\d+) honey, but it's faster than (the (?:free|cheaper) ones?)$/, (f, m) => Number(m[1]) === asks(f.p) && named(f, m[2]!).every((o) => f.p.days < o.days)],
  [/^Costs (\d+) honey, but every (free|cheaper) one is slower, shows no rating as good or shows less finished work$/, (f, m) => Number(m[1]) === asks(f.p) && has(f.p) && named(f, m[2]!).every((o) => o.days > f.p.days || better(f.p, o) || work(o) < work(f.p))],
  [/^Costs (\d+) honey, but every (free|cheaper) one is slower, is rated 3 or below or shows less finished work$/, (f, m) => Number(m[1]) === asks(f.p) && named(f, m[2]!).every((o) => o.days > f.p.days || o.record?.rating === POOR || work(o) < work(f.p))],
  [/^Free, though an offer that costs honey shows a better rating$/, (f) => asks(f.p) === 0 && costs(f).some((o) => better(o, f.p))],
  [/^Free, and rated as well as (the ones? that costs? honey)$/, (f, m) => asks(f.p) === 0 && has(f.p) && named(f, m[1]!).every((o) => o.record?.rating === f.p.record?.rating)],
  [/^Free, and rated higher than (the ones? that costs? honey)$/, (f, m) => asks(f.p) === 0 && named(f, m[1]!).every((o) => has(o) && better(f.p, o))],
  [/^Free, and no offer that costs honey shows a better rating$/, (f) => asks(f.p) === 0 && has(f.p) && costs(f).length > 0 && !costs(f).some((o) => better(o, f.p))],
  [/^Free, and faster than (the ones? that costs? honey)$/, (f, m) => asks(f.p) === 0 && named(f, m[1]!).every((o) => f.p.days < o.days)],
  [/^Free, and no offer that costs honey is faster$/, (f) => asks(f.p) === 0 && costs(f).length > 0 && !costs(f).some((o) => o.days < f.p.days)],
  [/^Free, though an offer that costs honey is faster$/, (f) => asks(f.p) === 0 && costs(f).some((o) => o.days < f.p.days)],
  [/^Shows the (better|best) rating of the (\w+)$/, (f, m) => sized(f, m[2]!) && (m[1] === "better") === (f.all.length === 2) && has(f.p) && f.rest.every((o) => better(f.p, o))],
  [/^The (faster|fastest) of the (\w+)$/, (f, m) => sized(f, m[2]!) && (m[1] === "faster") === (f.all.length === 2) && f.rest.every((o) => o.days > f.p.days)],
  [/^The (cheaper|cheapest) of the (\w+)$/, (f, m) => sized(f, m[2]!) && (m[1] === "cheaper") === (f.all.length === 2) && f.rest.every((o) => asks(o) > asks(f.p))],
  [/^No other offer is faster or shows a better rating$/, (f) => has(f.p) && !f.rest.some((o) => o.days < f.p.days || better(o, f.p))],
  [/^No other offer is faster, costs less or shows a better rating$/, (f) => has(f.p) && !f.rest.some((o) => o.days < f.p.days || asks(o) < asks(f.p) || better(o, f.p))],
  [/^No other offer is faster$/, (f) => !f.rest.some((o) => o.days < f.p.days)],
  [/^No other offer is faster or costs less$/, (f) => !f.rest.some((o) => o.days < f.p.days || asks(o) < asks(f.p))],
  [/^No other offer costs less, but this one is neither the fastest nor the best rated$/, (f) => !cheaper(f).length && f.rest.some((o) => o.days < f.p.days) && f.rest.some((o) => better(o, f.p))],
  [/^No other offer costs less, but this one isn't the fastest$/, (f) => !cheaper(f).length && f.rest.some((o) => o.days < f.p.days)],
  [/^Neither the fastest nor the best rated, but no other offer is both faster and better rated$/, (f) => f.rest.some((o) => o.days < f.p.days) && f.rest.some((o) => better(o, f.p)) && !f.rest.some((o) => o.days < f.p.days && better(o, f.p))],
  [/^No other offer shows a better rating$/, (f) => has(f.p) && !f.rest.some((o) => better(o, f.p))],
  [/^Not the fastest, but every faster one shows less finished work or is rated 3 or below$/, (f) => f.rest.some((o) => o.days < f.p.days) && f.rest.filter((o) => o.days < f.p.days).every((o) => work(o) < work(f.p) || o.record?.rating === POOR)],
];
const THOUGH: Claim[] = [
  [/, though another one shows a better rating$/, (f) => f.rest.some((o) => better(o, f.p))],
  [/, though another one is faster$/, (f) => f.rest.some((o) => o.days < f.p.days)],
  [/, though this one shows no rating yet$/, (f) => !has(f.p)],
];
const NONE: Array<[string, (offers: readonly Candidate[], w: Wanted) => boolean]> = [
  ["No offers yet.", (o) => !o.length],
  ["None of the offers so far fits what you asked for.", (o) => o.length > 1],
  ["Every offer so far costs more than you want to spend.", (o, w) => o.length > 0 && o.every((x) => w.maxHoney !== null && x.honey > w.maxHoney)],
  ["Every offer so far takes longer than you asked for.", (o, w) => o.length > 0 && o.every((x) => x.days > w.days)],
  ["Every offer so far costs honey, and you asked for free.", (o, w) => o.length > 0 && w.pay === "free" && o.every((x) => x.honey > 0)],
  ["Every offer so far is free, and you asked for one that costs honey.", (o, w) => o.length > 0 && w.pay === "honey" && o.every((x) => asks(x) === 0)],
  ["No offer so far is a swap, and you asked for one.", (o, w) => o.length > 0 && w.swap === "only" && !o.some(isSwap)],
  ["Every offer so far is a swap, and you didn't ask for one.", (o, w) => o.length > 0 && !w.swap && o.every(isSwap)],
];
const heard = new Set<string>();

/** Throws unless the sentence is one this test knows and everything it says is so. */
function checkWhy(offers: readonly Candidate[], w: Wanted, got: Ranked): void {
  const about = `"${got.why}" for ${JSON.stringify(offers.map((o) => [o.id, o.honey, o.days, o.record?.rating, o.record?.delivered]))}, pick ${got.pick}`;
  assert.match(got.why, /^[A-Z][^.]*(?:4\.5[^.]*)?\.$/, `one sentence: ${about}`);
  if (!got.pick) {
    const none = NONE.find(([s]) => s === got.why);
    if (!none?.[1](offers, w)) throw new Error(`not true: ${about}`);
    heard.add(none[0]);
    return;
  }
  const all = got.ids.map((id) => offers.find((o) => o.id === id)!);
  const p = offers.find((o) => o.id === got.pick)!;
  const f: Facts = { p, all, rest: all.filter((o) => o !== p) };
  let line = got.why.slice(0, -1);
  // Work is counted in what offers cost, and where that decides a sentence, the sentence says so.
  const counted = line.replace(/^Counting your work: (.)/, (_, c: string) => c.toUpperCase()).replace(/^(Among the offers that fit), counting your work:/, "$1:");
  assert.equal(counted !== line, all.some(isSwap) && /cheap|costs less/i.test(line), `says "counting your work" where it shouldn't, or doesn't where it should: ${about}`);
  line = counted;
  const own = line.match(/asks for work you'd take (\d+) honey for/i);
  assert.equal(!!own, isSwap(p) && f.rest.some((o) => asks(o) < asks(p)) && p.record?.rating !== POOR, `a swap reads as a price, or a price as a swap: ${about}`);
  if (own) { assert.equal(Number(own[1]), p.work, about); line = line.replace(own[0], `${own[0][0] === "A" ? "C" : "c"}osts ${own[1]} honey`); }
  const what = line.match(/(?:ones that cost|one that costs|offer that costs) (honey or work|honey|work)/);
  if (what) {
    const paid = costs(f);
    assert.equal(what[1], paid.every(isSwap) ? "work" : paid.some(isSwap) ? "honey or work" : "honey", about);
    line = line.replace(/(costs?) (?:honey or work|work)/, "$1 honey");
  }
  if (got.left.length) {
    // Some offers don't fit, so a claim about "the four" has to say which four.
    if (f.rest.length) { const s = line.replace(/^Among the offers that fit: /, ""); assert.notEqual(s, line, `doesn't say which offers it means: ${about}`); line = s[0]!.toUpperCase() + s.slice(1); }
    else { const s = line.replace(/that fits what you asked for/, "so far"); assert.notEqual(s, line, about); line = s; }
  } else assert.ok(!/fit/.test(line), about);
  if (!f.rest.length && !got.left.length) assert.equal(offers.length, 1, about);
  for (const [end, so] of THOUGH) {
    const m = line.match(end);
    if (!m || line.startsWith("Free, though")) continue;
    assert.ok(so(f, m), `the end isn't true: ${about}`);
    heard.add(String(end));
    line = line.slice(0, m.index);
  }
  const claims = CLAIMS.filter(([re]) => re.test(line));
  assert.equal(claims.length, 1, `a sentence this test doesn't know: ${about}`);
  assert.ok(claims[0]![1](f, line.match(claims[0]![0])!), `not true: ${about}`);
  heard.add(String(claims[0]![0]));
}

// ── the tests ────────────────────────────────────────────────────────────

console.log("over random sets");
const SETS = 20_000;
ok(`${SETS.toLocaleString("en")} sets: as good on every point and better on one always ranks higher`, () => {
  const r = seeded(1);
  let pairs = 0;
  for (let i = 0; i < SETS; i++) {
    const { offers, w } = randomSet(r);
    const at = new Map(rankOffers(offers, w).ids.map((id, k) => [id, k]));
    for (const a of offers) for (const b of offers) {
      if (!at.has(a.id) || !at.has(b.id)) continue;
      // Quality: the rating first, finished work between equal ratings.
      const q = place(a) - place(b) || work(a) - work(b);
      if (!(q >= 0 && a.days <= b.days && asks(a) <= asks(b) && (q > 0 || a.days < b.days || asks(a) < asks(b)))) continue;
      pairs++;
      assert.ok(at.get(a.id)! < at.get(b.id)!, `${JSON.stringify(a)} is behind ${JSON.stringify(b)} (${w.matters})`);
    }
  }
  assert.ok(pairs > SETS, `only ${pairs} pairs to compare`);
});
ok("the order they arrive in changes nothing", () => {
  const r = seeded(2);
  for (let i = 0; i < 5000; i++) {
    const { offers, w } = randomSet(r);
    const first = rankOffers(offers, w), before = JSON.stringify(offers);
    const mixed = offers.map((o) => [r(), o] as const).sort((a, b) => a[0] - b[0]).map(([, o]) => o);
    assert.deepEqual(rankOffers(mixed, w), first);
    assert.deepEqual(rankOffers([...offers].reverse(), w), first);
    assert.equal(JSON.stringify(offers), before, "the list it was given is left alone");
  }
});
ok("everything that fits is ranked, everything else is left out with a true reason", () => {
  const r = seeded(3);
  const seen = new Set<string>();
  for (let i = 0; i < 5000; i++) {
    const { offers, w } = randomSet(r);
    const got = rankOffers(offers, w);
    const fits = offers.filter((o) => o.days <= w.days && (w.maxHoney === null || o.honey <= w.maxHoney)
      && (isSwap(o) ? !!w.swap : w.swap !== "only" && (w.pay !== "free" || o.honey === 0) && (w.pay !== "honey" || o.honey > 0)));
    assert.deepEqual([...got.ids].sort(), fits.map((o) => o.id).sort());
    assert.equal(got.pick, got.ids[0] ?? null);
    assert.equal(got.ids.length + got.left.length, offers.length);
    for (const { id, because } of got.left) {
      const o = offers.find((x) => x.id === id)!;
      seen.add(because);
      assert.ok({ over_budget: w.maxHoney !== null && o.honey > w.maxHoney, too_slow: o.days > w.days, not_free: w.pay === "free" && o.honey > 0, not_honey: w.pay === "honey" && o.honey === 0,
        not_swap: w.swap === "only" && !isSwap(o), no_swap: !w.swap && isSwap(o) }[because], `${because} for ${JSON.stringify(o)}`);
    }
  }
  assert.equal(seen.size, 6, `only ${[...seen].join(", ")} came up`);
});
ok("never a poorly rated one while anything else fits", () => {
  const r = seeded(4);
  let had = 0;
  for (let i = 0; i < SETS; i++) {
    const { offers, w } = randomSet(r);
    const got = rankOffers(offers, w).ids.map((id) => offers.find((o) => o.id === id)!);
    const poor = got.map((o) => o.record?.rating === POOR);
    if (poor.includes(true) && poor.includes(false)) { had++; assert.ok(poor.lastIndexOf(false) < poor.indexOf(true), JSON.stringify(got)); }
  }
  assert.ok(had > 500);
});
ok("every reason is one plain sentence, and it is true", () => {
  const r = seeded(5);
  for (let i = 0; i < SETS * 3; i++) { const { offers, w } = randomSet(r); checkWhy(offers, w, rankOffers(offers, w)); }
  const never = [...CLAIMS, ...THOUGH].map(([re]) => String(re)).concat(NONE.map(([s]) => s)).filter((s) => !heard.has(s));
  assert.deepEqual(never, [], "sentences that never came up, so nothing checked them");
});

console.log("free and paid");
const pickOf = (offers: Candidate[], w: Wanted): [Candidate, string] => { const got = rankOffers(offers, w); checkWhy(offers, w, got); return [offers.find((o) => o.id === got.pick)!, got.why]; };
ok("the same quality and speed: free wins, whatever matters", () => {
  for (const matters of ["best", "time", "honey"] as const) {
    const free = offer(0, 7, rec("above 4.5"), "of_z");
    const [p, why] = pickOf([offer(20, 7, rec("above 4.5"), "of_a"), offer(5, 7, rec("above 4.5"), "of_b"), free], want({ matters }));
    assert.equal(p, free);
    assert.equal(why, "Free, and rated as well as the ones that cost honey.");
  }
});
ok("a better one that costs honey can win, and says what it costs", () => {
  const paid = offer(20, 7, rec("above 4.5"));
  const [p, why] = pickOf([offer(0, 7, rec("above 3")), offer(0, 7, rec("above 4")), paid], want());
  assert.equal(p, paid);
  assert.equal(why, "Costs 20 honey, but it's rated higher than the free ones.");
});
ok("what matters decides between a fast, a cheap and a good one", () => {
  const good = offer(40, 14, rec("above 4.5")), fast = offer(40, 1, rec("above 4")), cheap = offer(0, 14, rec("above 4"));
  const by = (matters: Wanted["matters"]) => pickOf([good, fast, cheap], want({ matters }))[0];
  assert.equal(by("best"), good);
  assert.equal(by("time"), fast);
  assert.equal(by("honey"), cheap);
});
ok("no rating counts as less than above 4 and more than 3 or below", () => {
  for (const unknown of [null, rec(null, "5 or more"), rec(null, "100 or more")]) {
    const [good, unrated, poor] = [offer(0, 7, rec("above 4", "5 or more")), offer(0, 7, unknown), offer(0, 7, rec(POOR, "100 or more"))];
    assert.deepEqual(rankOffers([poor, unrated, good], want()).ids, [good.id, unrated.id, poor.id]);
  }
});
ok("one offer, none, and none that fits", () => {
  assert.equal(pickOf([offer(5, 3)], want())[1], "The only one so far.");
  assert.equal(pickOf([offer(5, 3), offer(80, 3)], want({ maxHoney: 10 }))[1], "The only one that fits what you asked for.");
  assert.deepEqual(rankOffers([], want()), { ids: [], pick: null, why: "No offers yet.", left: [] });
  const none = rankOffers([offer(80, 3, null, "of_x")], want({ maxHoney: 10 }));
  assert.deepEqual(none, { ids: [], pick: null, why: "Every offer so far costs more than you want to spend.", left: [{ id: "of_x", because: "over_budget" }] });
});
ok("equal on every point: by id, and only then", () => {
  assert.deepEqual(rankOffers([offer(0, 3, null, "of_b"), offer(0, 3, null, "of_a"), offer(0, 1, null, "of_c")], want()).ids, ["of_c", "of_a", "of_b"]);
});

console.log("work in return");
ok("a price turned into a swap worth as much keeps its place, and so does everything else", () => {
  const r = seeded(6);
  let turned = 0;
  for (let i = 0; i < SETS; i++) {
    const { offers, w } = randomSet(r);
    // Everything fits, whether or not a limit on honey was named: a limit is on honey alone, and must not tell the two apart.
    const open: Wanted = { ...w, pay: "either", maxHoney: r() < 0.5 ? null : Math.max(20, ...offers.map(asks)), swap: "also" };
    const some = offers.map((o): Candidate => (o.honey > 0 && r() < 0.5 ? { ...o, honey: 0, work: o.honey } : o));
    turned += some.filter((o, k) => o !== offers[k]).length;
    assert.deepEqual(rankOffers(some, open).ids, rankOffers(offers, open).ids, JSON.stringify([offers, open]));
  }
  assert.ok(turned > SETS / 2, `too few to mean anything: ${turned}`);
});
ok("free beats a swap and a swap beats a dearer price, when the rest is the same", () => {
  const good = rec("above 4.5"), w = want({ swap: "also" });
  const [p, why] = pickOf([offer(0, 7, good, "of_c"), swap(20, 7, good, "of_a"), offer(40, 7, good, "of_b")], w);
  assert.deepEqual([p.id, why], ["of_c", "Free, and rated as well as the ones that cost honey or work."]);
  const [q, because] = pickOf([swap(20, 7, good, "of_a"), offer(40, 7, good, "of_b")], w);
  assert.deepEqual([q.id, because], ["of_a", "Counting your work: the cheaper of the two."]);
  const [d, dear] = pickOf([swap(40, 7, good, "of_a"), offer(0, 7, rec("above 3"), "of_b")], w);
  assert.deepEqual([d.id, dear], ["of_a", "Asks for work you'd take 40 honey for, but it's rated higher than the free one."]);
});
ok("only swaps, when only a swap was asked for, however little honey there is", () => {
  const w = want({ swap: "only", maxHoney: 0 });
  assert.deepEqual(rankOffers([offer(0, 1, null, "of_a"), swap(80, 7, null, "of_b")], w).ids, ["of_b"]);
});

console.log("what the file can know");
ok("it understands every range a track record can show", () => {
  // Each step up in the real numbers must rank higher; a word it didn't know would count as "no rating".
  const of = (delivered: number, stars: number, n: number) => trackRecord({ delivered, starsSum: stars * n, starsCount: n });
  const list = [of(200, 5, 10), of(50, 5, 10), of(6, 5, 6), of(200, 4.4, 10), of(200, 3.5, 10), of(200, 0, 0), of(50, 0, 0), of(6, 0, 0), of(0, 0, 0), of(200, 2, 10), of(50, 2, 10), of(6, 2, 6)];
  const offers = list.map((record, i) => offer(0, 7, record, `of_${String(99 - i)}`));
  assert.deepEqual(rankOffers(offers, want()).ids, offers.map((o) => o.id));
});
ok("no import but the shapes, and no word for BeeZilla's part of a sale", () => {
  const source = readFileSync(new URL("../src/lib/buzzy/hive/compare.ts", import.meta.url), "utf8");
  const code = source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/.*$/gm, "$1");
  const from = [...code.matchAll(/(?:\bfrom|\bimport|\bimport\s*\(|\brequire\s*\()\s*["'`]([^"'`]+)["'`]/g)].map((m) => m[1]);
  assert.deepEqual(from, ["./types"]);
  assert.doesNotMatch(code, /settings/i);
  assert.doesNotMatch(code, /cut|split|platform|maker/i);
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
