/**
 * What an install may show about its terms and its track record, so that nobody can tell two offers
 * of one install belong together.
 *
 * The rule: everything another install sees must be shown by at least `alikeMin` installs, exactly
 * the same. It is not enough that enough others HAVE the same terms: if four of them have to show
 * something else, the fifth stands there alone. So this works out what every install in the crowd
 * would show, from the same list and with the same rules, and answers with mine. Each install that
 * asks gets the same picture back, whatever order the list is in, and nothing is drawn at random
 * (a random choice could be asked again until it gives something away).
 *
 * What is made vaguer is only ever made vaguer, never untrue: more days than promised, a lower range
 * of finished work, no rating. Price is never changed beyond its step: a price that stands out is
 * held back, and the person hears which ones don't.
 *
 * One exception, on purpose: a rating of "3 or below" is always shown. See `describe`.
 */
import { ALIKE_MIN, CROWD_MIN, DAYS, HONEY_STEPS } from "./settings";
import type { TrackRecord } from "./types";
import { stepDown, stepUp } from "./numbers";

/** An install's own terms for one kind of work. `honey` is the price for one piece. */
export interface Terms { honey: number; days: number; delivered: number; starsSum: number; starsCount: number }

export type Blended =
  | { ok: true; honey: number; days: number; record: TrackRecord | null }
  /** Too few installs offer this kind of work. */
  | { ok: false; held: "crowd" }
  /** This price stands out. These don't, lowest first; none at all when the days stand out at every price. */
  | { ok: false; held: "price"; prices: number[] };

/** Ranges of finished work, from "new" up. A higher one is also true of every lower one. */
const DELIVERED = [
  { from: 0, words: "" },
  { from: 5, words: "5 or more" },
  { from: 20, words: "20 or more" },
  { from: 100, words: "100 or more" },
] as const;
const RATED_FROM = 5;
const POOR = "3 or below";

const levelOf = (delivered: number): number => {
  let level = 0;
  DELIVERED.forEach((d, i) => { if (delivered >= d.from) level = i; });
  return level;
};

/** Whole numbers only (no division), so an average exactly on a line always lands in the lower range. */
function ratingOf(sum: number, count: number): string | null {
  if (!(count >= RATED_FROM)) return null;
  if (sum * 2 > count * 9) return "above 4.5";
  if (sum > count * 4) return "above 4";
  if (sum > count * 3) return "above 3";
  return POOR;
}

const RATINGS = [POOR, "above 3", "above 4", "above 4.5"];
/** Is the first rating, as it was shown, higher than the second? Only when both have one. */
export const ratedHigher = (a: TrackRecord | null, b: TrackRecord | null): boolean =>
  !!a?.rating && !!b?.rating && RATINGS.indexOf(a.rating) > RATINGS.indexOf(b.rating);

/** The true track record, as ranges. Null: fewer than five pieces of finished work, so new. */
export function trackRecord(t: Pick<Terms, "delivered" | "starsSum" | "starsCount">): TrackRecord | null {
  const level = levelOf(t.delivered);
  return level ? { delivered: DELIVERED[level]!.words, rating: ratingOf(t.starsSum, t.starsCount) } : null;
}

/** One install in the crowd, already in steps and ranges. */
interface Row { honey: number; days: number; level: number; rating: string | null }

function rowOf(t: Terms): Row | null {
  // The slowest step can't stand for something slower: that would be a promise nobody made.
  if (!(t.honey >= 0) || !(t.days >= 0) || t.days > DAYS[DAYS.length - 1]!) return null;
  const record = trackRecord(t);
  return {
    honey: stepDown(HONEY_STEPS, t.honey), days: stepUp(DAYS, t.days),
    level: record ? levelOf(t.delivered) : 0, rating: record?.rating ?? null,
  };
}

/**
 * Which days each install with one price shows. From the fastest up, installs wait until enough of
 * them are together, and then all show the days of the last one. Whoever is left at the end can't be
 * shown at this price.
 *
 * Poorly rated installs come second and are never counted for the others. They will be recognisable
 * by their rating, so somebody who looks can take them out of the group; if the others needed them to
 * make up the number, too few would be left.
 */
function placeDays(rows: readonly Row[], alikeMin: number): Map<Row, number> {
  const shown = new Map<Row, number>();
  const there = new Map<number, number>();
  for (const poor of [false, true]) {
    let waiting: Row[] = [];
    for (const days of DAYS) {
      waiting.push(...rows.filter((r) => (r.rating === POOR) === poor && r.days === days));
      const before = there.get(days) ?? 0;
      if (!waiting.length || waiting.length + before < alikeMin) continue;
      for (const r of waiting) shown.set(r, days);
      there.set(days, before + waiting.length);
      waiting = [];
    }
  }
  return shown;
}

/** Installs that show the same record. Level 0 is "nothing to show". */
interface Alike { level: number; rating: string | null; rows: Row[] }

/** What `me` shows as its record, among the installs that show the same price and days. */
function describe(me: Row, group: readonly Row[], alikeMin: number): TrackRecord | null {
  if (me.rating === POOR) {
    // Being hard to recognise is worth a lot, but not a buyer who is told nothing about work that
    // went badly before. So the amount of finished work gets as vague as it can, and the rating
    // stays, even when that leaves this install in a small group or alone. Two of its offers may
    // then be tied together; that is the price, and it falls on the one the warning is about.
    let waiting: Row[] = [];
    for (let level = DELIVERED.length - 1; level > 1; level--) {
      waiting.push(...group.filter((r) => r.rating === POOR && r.level === level));
      if (waiting.length < alikeMin) continue;
      if (waiting.includes(me)) return { delivered: DELIVERED[level]!.words, rating: POOR };
      waiting = [];
    }
    return { delivered: DELIVERED[1]!.words, rating: POOR };
  }

  // placeDays saw to it that these are at least alikeMin by themselves.
  const rows = group.filter((r) => r.rating !== POOR);
  const alike: Alike[] = [];
  let waiting: Row[] = [];
  for (let level = DELIVERED.length - 1; level >= 0; level--) {
    const here = rows.filter((r) => r.level === level);
    for (const rating of new Set(here.map((r) => r.rating))) {
      const same = here.filter((r) => r.rating === rating);
      // The unrated wait with those whose rating is dropped: both read "no rating", so they are one group.
      if (rating !== null && same.length >= alikeMin) alike.push({ level, rating, rows: same });
      else waiting.push(...same);
    }
    if (waiting.length < alikeMin) continue;
    alike.push({ level, rating: null, rows: waiting });
    waiting = [];
  }
  if (waiting.length) {
    // A few are left, and "nothing to show" would mark them out just as well as a rare record would.
    // The smallest group (the vaguest, when two are as small) joins them, and all of them show what
    // is true of every one.
    const join = alike.reduce((a, b) => (
      b.rows.length - a.rows.length || b.level - a.level || (String(b.rating) < String(a.rating) ? -1 : 1)) < 0 ? b : a);
    join.rows = [...join.rows, ...waiting];
    join.level = Math.min(...join.rows.map((r) => r.level));
    join.rating = null;
  }
  const mine = alike.find((a) => a.rows.includes(me))!;
  return mine.level ? { delivered: DELIVERED[mine.level]!.words, rating: mine.rating } : null;
}

/**
 * What I may show. `others` are the other installs in the Hive that offer the same kind of work, with
 * their real terms (this runs on the server; none of it goes out). Mine is not among them.
 */
export function blend(mine: Terms, others: readonly Terms[], opts: { crowdMin?: number; alikeMin?: number } = {}): Blended {
  const crowdMin = opts.crowdMin ?? CROWD_MIN;
  const alikeMin = opts.alikeMin ?? ALIKE_MIN;
  const me = rowOf(mine);
  if (!me) throw new RangeError("Terms need a price of 0 or more and between 0 and 30 days.");
  // An install whose terms can't be read can't be shown either, so it hides nobody.
  const crowd = others.map(rowOf).filter((r): r is Row => r !== null);
  if (crowd.length + 1 < crowdMin) return { ok: false, held: "crowd" };

  const at = (honey: number): { me: Row; rows: Row[]; days: Map<Row, number> } => {
    const self = { ...me, honey };
    const rows = [self, ...crowd.filter((r) => r.honey === honey)];
    return { me: self, rows, days: placeDays(rows, alikeMin) };
  };
  const here = at(me.honey);
  const days = here.days.get(here.me);
  if (days === undefined) {
    const prices = HONEY_STEPS.filter((honey) => { const there = at(honey); return there.days.has(there.me); });
    return { ok: false, held: "price", prices };
  }
  const group = here.rows.filter((r) => here.days.get(r) === days);
  return { ok: true, honey: me.honey, days, record: describe(here.me, group, alikeMin) };
}
