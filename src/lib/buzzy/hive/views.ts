/**
 * What a page gets to see. Rows go in, and only what may be known comes out: about somebody else,
 * that is a kind of work, terms many others have too, and numbers made for that one thing.
 *
 * Lists are in the order of their random ids, never in the order things happened: the order alone
 * could tell which offers came in together.
 */
import type { Sql } from "@/lib/db";
import { CATEGORIES } from "../approvals";
import { blend, trackRecord } from "./blend";
import { kindOf } from "./catalogue";
import { splitOf } from "./deals";
import { madeWith } from "./madeWith";
import { askedFor, inWords, isCounter, lessThan, payOf, rankFor, sellersOf, takeCategory } from "./market";
import { HIVE_REAL_TRADING } from "./settings";
import { swapTurn } from "./swap";
import { purseOf, type Actor, type AskRow, type HiveOptions, type OfferRow, type PostRow, type TradeRow } from "./store";
import type { AskView, HoneyLine, IdeaView, Market, NeedView, NoteView, OfferView, PartView, QuestionView, SkillView, TradeView } from "./types";
import { askLine, counterLine, HONEY_WHY, lookWords, needWords, offerTitle, partWords, PRACTICE_ASK, PRACTICE_NOTE, recordWords, SAYS, skillWords, SWAP_KEPT, TRADE_WHY } from "./words";

const iso = (v: unknown): string => (v instanceof Date ? v : new Date(String(v))).toISOString();
/** A day, not a moment. */
const day = (v: unknown): string => iso(v).slice(0, 10);
const byId = <T extends { id: string }>(list: T[]): T[] => [...list].sort((a, b) => (a.id < b.id ? -1 : 1));

const categoryNamed = (id: string) => CATEGORIES.find((c) => c.id === id);

/** `giving`: the kinds of work this person has up, to say on their own need whether new swaps can come in. */
export function needView(p: PostRow, mine: boolean, offers = 0, giving?: ReadonlySet<string>): NeedView {
  const kind = kindOf(p.skill)!, give = mine && p.swap ? kindOf(p.give_skill) : null;
  const n = { amount: Number(p.amount), days: Number(p.days), pay: p.swap === "only" ? "swap" as const : p.pay, swap: p.swap ?? null, maxHoney: !mine || p.max_honey === null ? null : Number(p.max_honey) };
  return {
    id: p.id, who: p.user_number, install: p.install_number, mine, skill: kind.id, skillName: kind.name, words: needWords(kind, n), ...n,
    until: day(p.ends_at), state: p.state, ...(mine ? { matters: p.matters, offers, give: give ? { skill: give.id, skillName: give.name, on: giving?.has(give.id) ?? true } : null } : {}),
  };
}

export function skillView(p: PostRow, madeWith: string | null = null): SkillView {
  const kind = kindOf(p.skill)!;
  const record = trackRecord({ delivered: Number(p.delivered), starsSum: Number(p.stars_sum), starsCount: Number(p.stars_count) });
  const t = { honey: Number(p.honey), days: Number(p.days), record, swaps: !!p.swap_ok };
  return { id: p.id, mine: true, skill: kind.id, skillName: kind.name, words: skillWords(kind, t), ...t, until: day(p.ends_at), madeWith,
    // One that ran out reads as stopped: either way it is down, and the person can put it up again.
    state: p.state === "asking" || p.state === "open" ? p.state : "stopped" };
}

export function offerView(f: OfferRow, mine: boolean, tradeId: string | null): OfferView {
  const kind = kindOf(f.skill)!, give = kindOf(f.give_skill);
  const honey = Number(f.honey);
  const choice = (value: number) => ({ value, words: inWords(f, value) });
  return {
    id: f.id, needId: f.need_id, who: f.user_number, install: f.install_number, mine, category: mine ? "hive_offer" : takeCategory(f),
    skill: kind.id, title: offerTitle(kind, Number(f.amount)), does: `${kind.about}.`, honey, split: honey > 0 ? splitOf(honey) : null,
    record: f.record ?? null, days: Number(f.days), state: f.state, tradeId, auto: mine && f.auto,
    pay: payOf(f),
    // Not on somebody's own offer: what the other one would give is told with the question, after a yes.
    swap: !mine && give ? { skill: give.id, skillName: give.name, title: offerTitle(give, Number(f.give_amount)), days: Number(f.give_days), worth: Number(f.give_worth) } : null,
    counter: mine ? null : { choices: lessThan(f).map(choice), asked: f.counter_to ? choice(Number(f.counter_to)) : null, state: f.counter_state ?? null },
  };
}

export function tradeView(t: TradeRow & { paused?: boolean }, me: Actor): TradeView {
  const selling = t.seller_install === me.id;
  const kind = kindOf(t.skill)!;
  const honey = Number(t.honey);
  const seller = selling ? "you" as const : "them" as const;
  const buyer = selling ? "them" as const : "you" as const;
  const swap = t.give_skill ? partsOf(t, selling) : null;
  return {
    id: t.id, side: selling ? "selling" : "buying",
    who: selling ? t.buyer_user_number : t.seller_user_number, install: selling ? t.buyer_install_number : t.seller_install_number,
    skill: kind.id, title: offerTitle(kind, Number(t.amount)), honey,
    split: honey > 0 ? { maker: Number(t.maker_honey), platform: Number(t.bee_honey) } : null,
    state: t.state, paused: !!t.paused,
    turn: t.paused ? null : t.give_skill ? swapTurn({ state: t.state, seller: t.seller_half!, buyer: t.buyer_half! }, selling ? "seller" : "buyer") : t.state === "agreeing" || t.state === "making" ? seller : t.state === "delivered" ? buyer : null,
    days: Number(t.days), delivery: swap ? swap.get.delivery : t.delivery ?? null, why: t.why ? TRADE_WHY[t.why] ?? null : null, stars: swap ? swap.get.stars : t.stars === null ? null : Number(t.stars),
    swap, canStop: !!swap && t.state === "making" && !t.paused,
  };
}

/** Both parts of a swap, from where this person stands. What came shows once both parts are in, and until the end. */
function partsOf(t: TradeRow, selling: boolean): NonNullable<TradeView["swap"]> {
  const sellers = { skill: t.skill, amount: t.amount, days: t.days, half: t.seller_half, stars: t.stars };
  const buyers = { skill: t.give_skill!, amount: t.give_amount!, days: t.give_days!, half: t.buyer_half, stars: t.give_stars };
  const part = (p: typeof buyers): PartView => ({
    skill: p.skill, title: offerTitle(kindOf(p.skill)!, Number(p.amount)), days: Number(p.days), state: p.half ?? "making",
    stars: p.stars === null ? null : Number(p.stars), record: null, delivery: null,
  });
  const get = part(selling ? buyers : sellers);
  // The buyer read the maker's record on the offer. The maker hears the buyer's here.
  if (selling) get.record = t.give_record ?? null;
  if (t.state === "delivered" || t.state === "done") get.delivery = { title: get.title, pieces: Number(selling ? t.give_amount : t.amount), note: PRACTICE_NOTE };
  return { make: part(selling ? sellers : buyers), get };
}

/** What each waiting question is about, with the exact words that go out after a yes. */
export async function askViews(sql: Sql, me: Actor, asks: readonly AskRow[], o: HiveOptions): Promise<AskView[]> {
  const out: AskView[] = [];
  for (const a of asks) {
    const c = categoryNamed(a.category);
    if (!c) continue;
    const counter = isCounter(a);
    out.push({
      id: a.id, category: a.category, name: c.name, risk: c.risk, ...(await saysFor(sql, me, a, o)),
      honey: Number(a.honey), counter, canBeGeneral: c.canBeGeneral && !counter, needId: a.need_id, skillId: a.skill_id, offerId: a.offer_id, tradeId: a.trade_id, at: iso(a.created_at),
    });
  }
  return out;
}

/** The question, and what a yes to it means. A swap and "for less?" read their terms from the offer or the trade. */
async function saysFor(sql: Sql, me: Actor, a: AskRow, o: HiveOptions): Promise<{ line: string; words: string }> {
  const kind = kindOf(a.skill);
  if (isCounter(a)) {
    const f = (await sql<OfferRow>`SELECT * FROM buzzy_hive_offers WHERE id = ${a.offer_id}`)[0];
    if (!f || !kind) return { line: askLine(a.category, kind, 0), words: "" };
    const was = inWords(f, askedFor(f)), now = inWords(f, Number(f.counter_to)), title = offerTitle(kind, Number(f.amount));
    const s = splitOf(Number(f.counter_to));
    const deal = f.give_skill ? `${partWords("You make", title, Number(f.days))} ${partWords("You get", now, Number(f.give_days), f.give_record)} ${SWAP_KEPT}`
      : `You make ${title} and get ${s.maker} trial honey when they're happy with it; BeeZilla keeps ${s.platform}.`;
    return { line: counterLine(kind, was, now), words: `Yes is a deal: ${deal[0]!.toLowerCase()}${deal.slice(1)} No leaves your offer at ${was}.` };
  }
  if (a.category !== "hive_swap") return { line: askLine(a.category, kind, Number(a.honey)), words: await wordsFor(sql, me, a, o) };
  // The offer and the trade name the same things. On the trade I'm the one who makes `skill`, on the offer the one who gets it.
  const t = a.trade_id ? (await sql<TradeRow>`SELECT * FROM buzzy_hive_trades WHERE id = ${a.trade_id}`)[0] : null;
  const f = !a.trade_id && a.offer_id ? (await sql<OfferRow>`SELECT * FROM buzzy_hive_offers WHERE id = ${a.offer_id}`)[0] : null;
  const x = t ?? f, theirs = kindOf(x?.skill), give = kindOf(x?.give_skill);
  if (!x || !theirs || !give) return { line: askLine(a.category, kind, 0), words: "" };
  const maker = { kind: theirs, title: offerTitle(theirs, Number(x.amount)), days: Number(x.days) };
  const asker = { kind: give, title: offerTitle(give, Number(x.give_amount)), days: Number(x.give_days) };
  const [make, get, record] = t ? [maker, asker, t.give_record] : [asker, maker, f!.record];
  return {
    line: askLine(a.category, get.kind, 0, make.kind),
    words: `${partWords("You make", make.title, make.days)} ${partWords("You get", get.title, get.days, record)} ${SWAP_KEPT}`,
  };
}

async function wordsFor(sql: Sql, me: Actor, a: AskRow, o: HiveOptions): Promise<string> {
  const kind = kindOf(a.skill);
  if (!kind) return "";
  if (a.category === "hive_look") return lookWords(kind);
  if (a.need_id && a.category === "hive_seek") {
    const p = (await sql<PostRow>`SELECT * FROM buzzy_hive_posts WHERE id = ${a.need_id}`)[0];
    return p ? needView(p, true).words : "";
  }
  if (a.skill_id && a.category === "hive_offer") {
    const p = (await sql<PostRow>`SELECT * FROM buzzy_hive_posts WHERE id = ${a.skill_id}`)[0];
    if (!p) return "";
    // The terms as others will see them, which can be a little vaguer than the person's own.
    const others = (await sellersOf(sql, me.hive, p.skill)).filter((s) => s.actor.id !== me.id).map((s) => s.terms);
    const b = blend({ honey: Number(p.honey), days: Number(p.days), delivered: Number(p.delivered), starsSum: Number(p.stars_sum), starsCount: Number(p.stars_count) },
      others, { crowdMin: o.crowdMin, alikeMin: o.alikeMin });
    return b.ok ? skillWords(kind, { ...b, swaps: p.swap_ok }) : SAYS.crowd;
  }
  if (a.offer_id) {
    const f = (await sql<OfferRow>`SELECT * FROM buzzy_hive_offers WHERE id = ${a.offer_id}`)[0];
    if (!f) return "";
    const price = Number(f.honey) > 0 ? `${f.honey} trial honey is set aside when the made-up maker agrees, and paid when you're happy with it` : "It's free, and the maker is made up";
    return `${offerTitle(kind, Number(f.amount))}, within ${f.days} ${Number(f.days) === 1 ? "day" : "days"}.${recordWords(f.record)} ${price}.`;
  }
  if (a.trade_id) {
    const t = (await sql<TradeRow>`SELECT * FROM buzzy_hive_trades WHERE id = ${a.trade_id}`)[0];
    if (!t) return "";
    const pay = Number(t.honey) > 0 ? `You get ${t.maker_honey} trial honey when the made-up buyer is happy with it; BeeZilla keeps ${t.bee_honey}.` : "It's for free, and the buyer is made up.";
    return `${offerTitle(kind, Number(t.amount))}, within ${t.days} ${Number(t.days) === 1 ? "day" : "days"}. ${pay}`;
  }
  return "";
}

const UNDER_WAY: ReadonlySet<string> = new Set(["agreeing", "making", "delivered"]);
const PAUSED = `EXISTS (SELECT 1 FROM buzzy_privacy_mode pm WHERE pm.user_id IN (t.from_user_id, t.to_user_id) AND pm.mode = 'lockdown') AS paused`;

export async function readTrade(sql: Sql, me: Actor, id: string): Promise<TradeView | null> {
  const rows = await sql.query<TradeRow & { paused: boolean }>(
    `SELECT t.*, ${PAUSED} FROM buzzy_hive_trades t WHERE t.id = $1::text AND $2::text IN (t.seller_install, t.buyer_install)`, [id, me.id]);
  return rows[0] ? tradeView(rows[0], me) : null;
}

export async function readOffer(sql: Sql, me: Actor, id: string): Promise<OfferView | null> {
  const rows = await sql<OfferRow & { trade_id: string | null }>`
    SELECT f.*, t.id AS trade_id FROM buzzy_hive_offers f LEFT JOIN buzzy_hive_trades t ON t.offer_id = f.id
     WHERE f.id = ${id} AND (f.to_install = ${me.id} OR f.from_install = ${me.id})`;
  return rows[0] ? offerView(rows[0], rows[0].from_install === me.id, rows[0].trade_id) : null;
}

export const waitingAsks = (sql: Sql, me: Actor): Promise<AskRow[]> =>
  sql<AskRow & { later_until: unknown }>`SELECT * FROM buzzy_hive_asks WHERE install_id = ${me.id} AND state = 'waiting' ORDER BY created_at, id LIMIT 50`;

/** One question at a time, the one that has waited longest. "Later" keeps it away for a day. */
export async function questionFor(sql: Sql, me: Actor, o: HiveOptions): Promise<QuestionView | null> {
  const rows = await sql<AskRow>`
    SELECT * FROM buzzy_hive_asks WHERE install_id = ${me.id} AND state = 'waiting' AND (later_until IS NULL OR later_until <= now()) ORDER BY created_at, id LIMIT 1`;
  const [a] = await askViews(sql, me, rows, o);
  // What would go out is shown word for word in the window; here it is followed by what it is.
  return a ? { id: a.id, line: a.line, kind: "permission", detail: a.offerId || a.tradeId ? a.words : `${a.words} ${PRACTICE_ASK}`.trim(), offerId: a.offerId } : null;
}

export const emptyMarket = (say: string): Market => ({
  ok: true, locked: true, say, trial: true, realTrading: HIVE_REAL_TRADING, honey: 0, held: 0,
  needs: [], skills: [], offers: [], ideas: [], asks: [], question: null, trades: [], notes: [],
});

export async function marketView(sql: Sql, me: Actor, o: HiveOptions): Promise<Market> {
  const posts = await sql<PostRow>`
    SELECT * FROM buzzy_hive_posts WHERE install_id = ${me.id} AND (state IN ('asking', 'open') OR updated_at > now() - interval '30 days')
     ORDER BY (state IN ('asking', 'open')) DESC, created_at DESC LIMIT 60`;
  // Offers to me, once they have come in, and the ones made for me. While a maker thinks about the yes to
  // one of them the need is closed and the others can't be taken, so they wait out of sight: they are
  // shown again when that comes to nothing.
  const offers = await sql<OfferRow & { trade_id: string | null }>`
    SELECT f.*, t.id AS trade_id FROM buzzy_hive_offers f LEFT JOIN buzzy_hive_trades t ON t.offer_id = f.id
     WHERE ((f.to_install = ${me.id} AND f.shown_at <= now()) OR f.from_install = ${me.id}) AND (f.state = 'waiting' OR f.updated_at > now() - interval '30 days')
       AND NOT (f.state = 'waiting' AND f.need_id IS NOT NULL AND EXISTS (SELECT 1 FROM buzzy_hive_posts p WHERE p.id = f.need_id AND p.state = 'closed'))
     ORDER BY (f.state = 'waiting') DESC, f.created_at DESC LIMIT 200`;
  const mySkills = posts.filter((p) => p.kind === "skill" && p.state === "open").map((p) => p.skill);
  // What others look for, when it is something this person offers.
  const others = mySkills.length ? await sql<PostRow>`
    SELECT p.* FROM buzzy_hive_posts p WHERE p.hive = ${me.hive} AND p.kind = 'need' AND p.state = 'open' AND p.install_id <> ${me.id}
       AND p.shown_at <= now() AND p.ends_at > now() AND p.skill = ANY(${mySkills}::text[])
       AND NOT EXISTS (SELECT 1 FROM buzzy_privacy_mode m WHERE m.user_id = p.user_id AND m.mode = 'lockdown')
     ORDER BY p.id LIMIT 20` : [];
  const trades = await sql.query<TradeRow & { paused: boolean }>(
    `SELECT t.*, ${PAUSED} FROM buzzy_hive_trades t WHERE $1::text IN (t.seller_install, t.buyer_install)
      ORDER BY (t.state IN ('agreeing', 'making', 'delivered')) DESC, t.updated_at DESC LIMIT 60`, [me.id]);
  const waiting = await waitingAsks(sql, me), giving = new Set(mySkills);
  const purse = await purseOf(sql, me.id);

  const myNeeds = posts.filter((p) => p.kind === "need");
  const count = (id: string) => offers.filter((f) => f.need_id === id && f.to_install === me.id && f.state !== "gone").length;
  const ideas: IdeaView[] = [];
  for (const need of myNeeds.filter((p) => p.state === "open")) {
    const ranked = await rankFor(sql, need);
    const ask = waiting.find((a) => a.need_id === need.id && a.offer_id);
    // While a question about one offer waits, that one stays the suggestion, whatever comes in after it.
    const chosen = ranked.rows.find((r) => r.id === (ask?.offer_id ?? ranked.pick));
    if (!chosen) continue;
    ideas.push({
      id: need.id, needId: need.id, title: `Best offer for ${kindOf(need.skill)!.name}`,
      why: chosen.id === ranked.pick ? ranked.why : "Suggested when the first offers were in. Another one may suit you better now.",
      offerIds: [chosen.id, ...ranked.ids.filter((i) => i !== chosen.id)], pick: chosen.id, category: takeCategory(chosen), askId: ask?.id ?? null,
    });
  }
  const skills = posts.filter((p) => p.kind === "skill");
  const flows = await madeWith(sql, me.userId, skills.map((p) => p.id));
  const notes = await sql<{ id: number; line: string; created_at: unknown }>`
    SELECT id, line, created_at FROM buzzy_hive_notes WHERE install_id = ${me.id} ORDER BY id DESC LIMIT 20`;
  return {
    ok: true, locked: false, trial: true, realTrading: HIVE_REAL_TRADING, honey: purse.honey, held: purse.held,
    needs: [...myNeeds.map((p) => needView(p, true, count(p.id), giving)), ...others.map((p) => needView(p, false))],
    skills: skills.map((p) => skillView(p, flows.get(p.id) ?? null)),
    offers: byId(offers).map((f) => offerView(f, f.from_install === me.id, f.trade_id)),
    ideas, asks: await askViews(sql, me, waiting, o), question: await questionFor(sql, me, o),
    // What is under way first. Not the latest first: trades that move together would sit together.
    trades: [...byId(trades.filter((t) => UNDER_WAY.has(t.state))), ...byId(trades.filter((t) => !UNDER_WAY.has(t.state)))].map((t) => tradeView(t, me)),
    notes: notes.map((n): NoteView => ({ id: Number(n.id), at: iso(n.created_at), line: n.line })),
  };
}

export async function honeyLines(sql: Sql, me: Actor): Promise<HoneyLine[]> {
  // The line is written once, when the honey is set aside. Once the trade is done, that honey was paid.
  const rows = await sql<{ created_at: unknown; delta: number; why: string; trade_id: string | null; after: number }>`
    SELECT h.created_at, h.delta, CASE WHEN h.why = 'set_aside' AND t.state = 'done' THEN 'paid' ELSE h.why END AS why, h.trade_id, h.after
      FROM buzzy_hive_honey h LEFT JOIN buzzy_hive_trades t ON t.id = h.trade_id WHERE h.install_id = ${me.id} ORDER BY h.id DESC LIMIT 200`;
  return rows.map((r) => ({ at: iso(r.created_at), delta: Number(r.delta), why: HONEY_WHY[r.why] ?? r.why, tradeId: r.trade_id, after: Number(r.after) }));
}
