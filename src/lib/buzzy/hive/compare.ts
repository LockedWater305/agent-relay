/**
 * Which offer is best for the person who asked. Best for them: not free ones first, and not paid
 * ones first either.
 *
 * This file must not know what a sale brings BeeZilla. It reads nothing but the shapes in ./types,
 * and an offer that comes in here has no field that would say. scripts/test-sweep-hive-compare.ts
 * holds both true.
 *
 * Quality, speed and honey each get points, and what matters most to the person decides how much
 * each counts. All three always count for something, so an offer that is as good on every point and
 * better on one always comes first.
 */
import type { Matters, Pay, TrackRecord } from "./types";

/** `honey` is for the whole job. */
export interface Candidate { id: string; honey: number; days: number; record: TrackRecord | null }
export interface Wanted { days: number; pay: Pay; maxHoney: number | null; matters: Matters }
type Because = "over_budget" | "too_slow" | "not_free" | "not_honey";
export interface Ranked { ids: string[]; pick: string | null; why: string; left: Array<{ id: string; because: Because }> }

/**
 * The points for a rating. No rating (new, or it would have stood out) is a real "don't know": less
 * than somebody known to be decent, a lot more than somebody known to be poor.
 */
const RATING: Record<string, number> = { "above 4.5": 100, "above 4": 80, "above 3": 55, "3 or below": 0 };
const UNRATED = 45;
/** Finished work only decides between equal ratings: 3 points a step never reach the next rating. */
const FINISHED: Record<string, number> = { "5 or more": 1, "20 or more": 2, "100 or more": 3 };

const WEIGHTS: Record<Matters, { quality: number; speed: number; honey: number }> = {
  best: { quality: 6, speed: 1, honey: 1 },
  time: { quality: 2, speed: 6, honey: 1 },
  honey: { quality: 2, speed: 1, honey: 6 },
};
/** When the person named no limit, this much honey counts as a lot, so 5 honey isn't made to look like 500. */
const A_LOT = 100;

const isRated = (o: Candidate): boolean => typeof o.record?.rating === "string" && Object.hasOwn(RATING, o.record.rating);
const rating = (o: Candidate): number => (isRated(o) ? RATING[o.record!.rating!]! : UNRATED);
const finished = (o: Candidate): number => FINISHED[o.record?.delivered ?? ""] ?? 0;
const isPoor = (o: Candidate): boolean => rating(o) === 0;

function misfit(o: Candidate, want: Wanted): Because | null {
  if (want.pay === "free" && o.honey > 0) return "not_free";
  if (want.pay === "honey" && o.honey <= 0) return "not_honey";
  if (want.maxHoney !== null && o.honey > want.maxHoney) return "over_budget";
  return o.days > want.days ? "too_slow" : null;
}

export function rankOffers(offers: readonly Candidate[], want: Wanted): Ranked {
  const fits: Candidate[] = [];
  const left: Ranked["left"] = [];
  // Ids are random, so their order means nothing, and it doesn't change when somebody asks twice.
  for (const o of [...offers].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))) {
    const because = misfit(o, want);
    if (because) left.push({ id: o.id, because });
    else fits.push(o);
  }
  const most = Math.max(1, want.maxHoney ?? Math.max(A_LOT, ...fits.map((o) => o.honey)));
  const weight = WEIGHTS[want.matters];
  const points = new Map(fits.map((o) => [o.id,
    weight.quality * (rating(o) + 3 * finished(o))
    + weight.speed * 100 * (1 - o.days / Math.max(1, want.days))
    + weight.honey * 100 * (1 - o.honey / most)]));
  // Poorly rated ones come after all others, however fast or cheap. The sort keeps id order for equals.
  fits.sort((a, b) => Number(isPoor(a)) - Number(isPoor(b)) || points.get(b.id)! - points.get(a.id)!);

  const [pick, ...rest] = fits;
  if (!pick) return { ids: [], pick: null, why: whyNone(left), left };
  const why = whyPick(pick, rest, want.matters);
  if (!left.length) return { ids: fits.map((o) => o.id), pick: pick.id, why, left };
  // One that was left out may well be faster or better rated, so the sentence says what it compares.
  const said = rest.length ? `Among the offers that fit: ${why[0]!.toLowerCase()}${why.slice(1)}` : why.replace("so far", "that fits what you asked for");
  return { ids: fits.map((o) => o.id), pick: pick.id, why: said, left };
}

function whyNone(left: Ranked["left"]): string {
  const first = left[0]?.because;
  if (!first) return "No offers yet.";
  if (left.some((l) => l.because !== first)) return "None of the offers so far fits what you asked for.";
  return {
    over_budget: "Every offer so far costs more than you want to spend.",
    too_slow: "Every offer so far takes longer than you asked for.",
    not_free: "Every offer so far costs honey, and you asked for free.",
    not_honey: "Every offer so far is free, and you asked for one that costs honey.",
  }[first];
}

const COUNT = ["none", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];

/**
 * One sentence about the pick that is true of these offers. A record is what an install may SHOW, not
 * all there is to know about it, so the words are "shows a better rating" and not "is better".
 */
function whyPick(p: Candidate, rest: readonly Candidate[], matters: Matters): string {
  if (!rest.length) return isPoor(p) ? "The only one so far, and it's rated 3 or below." : "The only one so far.";
  if (isPoor(p)) return "Every one of these is rated 3 or below, so look closely before you say yes.";

  const rated = isRated(p);
  const betterRated = rest.some((o) => rating(o) > rating(p));
  const faster = rest.some((o) => o.days < p.days);
  /** Added to a sentence that praises speed or price, so it doesn't leave out the other half. */
  const though = betterRated ? ", though another one shows a better rating" : "";
  /** The first that holds, starting with what the person said matters most. */
  const firstOf = (quality: string | false, speed: string | false, honey: string | false): string | false =>
    (matters === "time" ? speed || quality || honey : matters === "honey" ? honey || quality || speed : quality || speed || honey);

  const cheaper = rest.filter((o) => o.honey < p.honey);
  if (cheaper.length) {
    const free = cheaper.every((o) => o.honey === 0) ? "free" : "cheaper";
    const them = `the ${free} one${cheaper.length > 1 ? "s" : ""}`;
    const quality =
      cheaper.every((o) => isRated(o) && rating(o) < rating(p)) && rated ? `it's rated higher than ${them}`
      : rated && cheaper.every((o) => rating(o) < rating(p)) ? `no ${free} offer shows a rating as good`
      : cheaper.every(isPoor) ? `every ${free} offer is rated 3 or below`
      : cheaper.every((o) => finished(o) < finished(p)) && `it shows more finished work than ${them}${though}`;
    const speed = cheaper.every((o) => o.days > p.days) && `it's faster than ${them}${though}`;
    // Nothing cheaper is as good on every point, or it would have been picked. So this is always true.
    const mixed = `every ${free} one is slower, ${rated ? "shows no rating as good" : "is rated 3 or below"} or shows less finished work`;
    return `Costs ${p.honey} honey, but ${firstOf(quality, speed, false) || mixed}.`;
  }

  const paid = p.honey === 0 ? rest.filter((o) => o.honey > 0) : [];
  if (paid.length) {
    const them = paid.length > 1 ? "the ones that cost honey" : "the one that costs honey";
    if (paid.some((o) => rating(o) > rating(p))) return "Free, though an offer that costs honey shows a better rating.";
    if (rated) {
      if (paid.every((o) => rating(o) === rating(p))) return `Free, and rated as well as ${them}.`;
      if (paid.every((o) => isRated(o) && rating(o) < rating(p))) return `Free, and rated higher than ${them}.`;
      return "Free, and no offer that costs honey shows a better rating.";
    }
    if (paid.every((o) => o.days > p.days)) return `Free, and faster than ${them}.`;
    if (paid.every((o) => o.days >= p.days)) return "Free, and no offer that costs honey is faster.";
    return "Free, though an offer that costs honey is faster.";
  }

  // From here on nothing costs less.
  const n = rest.length + 1;
  const of = (two: string, more: string): string => (n === 2 ? `${two} of the two` : `${more} of the ${COUNT[n] ?? n}`);
  const top = firstOf(
    rated && rest.every((o) => rating(o) < rating(p)) && `Shows ${of("the better rating", "the best rating")}.`,
    rest.every((o) => o.days > p.days) && `${of("The faster", "The fastest")}${though}.`,
    rest.every((o) => o.honey > p.honey) && `${of("The cheaper", "The cheapest")}${though}.`,
  );
  if (top) return top;

  const samePrice = rest.every((o) => o.honey === p.honey);
  if (!faster && !betterRated && rated) return samePrice ? "No other offer is faster or shows a better rating." : "No other offer is faster, costs less or shows a better rating.";
  if (!faster) return `No other offer is faster${samePrice ? "" : " or costs less"}, ${betterRated ? "though another one shows a better rating" : "though this one shows no rating yet"}.`;
  if (!samePrice) return `No other offer costs less, but ${betterRated ? "this one is neither the fastest nor the best rated" : "this one isn't the fastest"}.`;
  if (betterRated) return "Neither the fastest nor the best rated, but no other offer is both faster and better rated.";
  return rated ? "No other offer shows a better rating, though another one is faster."
    : "Not the fastest, but every faster one shows less finished work or is rated 3 or below.";
}
