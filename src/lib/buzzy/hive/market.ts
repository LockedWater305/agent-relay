/**
 * What an install does in a Hive: say what it needs, say what it's good at, look once, get offers,
 * and answer the questions that come with each of those.
 *
 * Nothing reaches the Hive without a yes. raise() is the one door: it asks approvals.ts whether a
 * standing yes covers the step, and otherwise leaves one waiting question. What is then done with
 * the answer is in carryOut(), the same way whether the person or an approval said yes.
 */
import type { Sql } from "@/lib/db";
import { alwaysYes, categoryOf, decide, giveBack, MAX_LIMIT_HONEY } from "../approvals";
import { blend, type Blended, type Terms } from "./blend";
import { kindOf, matchSkill, type SkillKind } from "./catalogue";
import { rankOffers, type Ranked } from "./compare";
import { agree, callOff, takeOffer } from "./deals";
import { keepMadeWith, myFlows } from "./madeWith";
import { freshId, oneTimeNumber, stepUp } from "./numbers";
import { fewerPieces, lessHoney, swapFor } from "./swap";
import { ALIKE_MIN, AMOUNTS, DAYS, HONEY_STEPS, MAX_NEW_A_DAY, MAX_OPEN_NEEDS, MAX_OPEN_SKILLS, SIGNAL_DAYS } from "./settings";
import {
  installOf, isAmount, isDays, isHoney, isTaken, note, notLocked, paceOf, purseOf,
  type Actor, type AskRow, type HiveOptions, type OfferRow, type PostRow, type TradeRow,
} from "./store";
import { counterAnswer, doneLine, offerTitle, SAYS, skillWords, trialHoney } from "./words";

export class Refusal extends Error {
  constructor(readonly status: number, readonly code: string, message: string, readonly extra: Record<string, unknown> = {}) { super(message); }
}
export const refuse = {
  bad: () => new Refusal(400, "bad_request", SAYS.bad),
  lockdown: () => new Refusal(403, "lockdown", SAYS.lockdown),
  notFound: () => new Refusal(404, "not_found", SAYS.notFound),
  answered: () => new Refusal(409, "already_answered", SAYS.answered),
  notNow: () => new Refusal(409, "not_now", SAYS.notNow),
  never: () => new Refusal(409, "never", SAYS.never),
  always: () => new Refusal(409, "always_ask", SAYS.always),
  honey: () => new Refusal(402, "not_enough_honey", SAYS.honey),
};

// ── the one door ─────────────────────────────────────────────────────────

interface Subject {
  subject: string; skill: string; honey?: number;
  /** In a swap: the kind this person makes. Only for the sentence that tells them. */
  mine?: string | null;
  /** Asked each time: an approval covers what was offered, and this is something else. */
  eachTime?: boolean;
  needId?: string; skillId?: string; offerId?: string; tradeId?: string;
}
export interface Raised {
  verdict: "go" | "ask" | "no" | "paused"; ask: AskRow | null;
  /** After a go: it didn't happen, so it isn't counted. */
  undo: () => Promise<void>;
  /** After a go: it did happen, so the person is told, when that is what they chose. */
  tell: () => Promise<void>;
}

/** May this step be taken? A made-up install has nobody to ask, so it goes ahead. */
export async function raise(sql: Sql, me: Actor, category: string, s: Subject): Promise<Raised> {
  const nothing = async () => {};
  if (me.kind !== "person") return { verdict: "go", ask: null, undo: nothing, tell: nothing };
  const honey = s.honey ?? 0;
  const d = await decide(sql, me.userId, category, { honey });
  if (d.verdict === "no" || d.verdict === "paused") return { verdict: d.verdict, ask: null, undo: nothing, tell: nothing };
  const undo = async () => { await giveBack(sql, me.userId, category, { honey, month: d.month }); };
  if (d.verdict !== "ask" && s.eachTime) await undo();
  const covered = d.verdict !== "ask" && !s.eachTime;
  const id = freshId("ak");
  const rows = await sql.query<AskRow>(
    `INSERT INTO buzzy_hive_asks (id, user_id, hive, install_id, category, subject, honey, skill, need_id, skill_id, offer_id, trade_id,
            state, decided_by, decided_at)
     SELECT $1::text, $2::text, $3::text, $4::text, $5::text, $6::text, $7::int, $8::text, $9::text, $10::text, $11::text, $12::text,
            $13::text, $14::text, CASE WHEN $14::text IS NULL THEN NULL ELSE now() END
      WHERE ${notLocked("$2::text")}
        -- What it is about must still be there: nobody is asked about something that was just stopped.
        AND ($9::text IS NULL OR EXISTS (SELECT 1 FROM buzzy_hive_posts p WHERE p.id = $9::text AND p.state IN ('asking', 'open')))
        AND ($10::text IS NULL OR EXISTS (SELECT 1 FROM buzzy_hive_posts p WHERE p.id = $10::text AND p.state IN ('asking', 'open')))
        AND ($11::text IS NULL OR EXISTS (SELECT 1 FROM buzzy_hive_offers f WHERE f.id = $11::text AND f.state = 'waiting'))
        AND ($12::text IS NULL OR EXISTS (SELECT 1 FROM buzzy_hive_trades t WHERE t.id = $12::text AND t.state = 'agreeing'))
     ON CONFLICT DO NOTHING RETURNING *`,
    [id, me.userId, me.hive, me.id, category, s.subject, honey, s.skill, s.needId ?? null, s.skillId ?? null,
      s.offerId ?? null, s.tradeId ?? null, covered ? "yes" : "waiting", covered ? "approval" : null]).catch(async (e) => {
    // Broken off, so nothing is done now. It must not use up the month either, or leave a yes behind.
    if (covered) { await sql`DELETE FROM buzzy_hive_asks WHERE id = ${id}`; await undo(); }
    throw e;
  });
  if (!covered) return { verdict: "ask", ask: rows[0] ?? null, undo: nothing, tell: nothing };
  if (!rows.length) { await undo(); return { verdict: "paused", ask: null, undo: nothing, tell: nothing }; }
  const tell = d.tell ? () => note(sql, me, doneLine(category, kindOf(s.skill), honey, kindOf(s.mine))) : nothing;
  return { verdict: "go", ask: null, undo, tell };
}

/** For a step the person asked for themselves: a "never" or Lockdown is said, not swallowed. */
function orSay(r: Raised): Raised {
  if (r.verdict === "no") throw refuse.never();
  if (r.verdict === "paused") throw refuse.lockdown();
  return r;
}

// ── what a request says ──────────────────────────────────────────────────

const objectOf = (body: unknown): Record<string, unknown> =>
  (body && typeof body === "object" && !Array.isArray(body) ? body : {}) as Record<string, unknown>;

function skillOf(b: Record<string, unknown>): SkillKind {
  const m = matchSkill({ skill: b.skill, text: b.text });
  if (m.ok) return m.skill;
  throw m.code === "private" ? new Refusal(400, "private", SAYS.private) : new Refusal(400, "unknown_skill", SAYS.unknown);
}

function field<T>(v: unknown, good: (v: unknown) => v is T, otherwise: T): T {
  if (v === undefined || v === null) return otherwise;
  if (!good(v)) throw refuse.bad();
  return v;
}
const oneOf = <T extends string>(...list: T[]) => (v: unknown): v is T => list.includes(v as T);

/** How many are up at once is held by the table itself (freeSlot). */
async function roomFor(sql: Sql, me: Actor): Promise<void> {
  const rows = await sql<{ today: number }>`
    SELECT ((SELECT count(*) FROM buzzy_hive_posts WHERE install_id = ${me.id} AND created_at > now() - interval '1 day')
            + (SELECT count(*) FROM buzzy_hive_asks WHERE install_id = ${me.id} AND category = 'hive_look' AND created_at > now() - interval '1 day'))::int AS today`;
  if (Number(rows[0]?.today ?? 0) >= MAX_NEW_A_DAY) throw new Refusal(409, "too_many", SAYS.tooManyToday);
}

const MOST = { need: MAX_OPEN_NEEDS, skill: MAX_OPEN_SKILLS };
/** The first of an install's places that isn't taken. No row when all are. $1 is the install. */
const freeSlot = (kind: "need" | "skill"): string =>
  `(SELECT s FROM generate_series(1, ${MOST[kind]}) AS s WHERE NOT EXISTS (
      SELECT 1 FROM buzzy_hive_posts u WHERE u.install_id = $1::text AND u.kind = '${kind}' AND u.slot = s AND u.state IN ('asking', 'open')) ORDER BY s LIMIT 1)`;

/** Puts a need or a skill in a free place. Two at once that pick the same place: one tries the next. */
async function inFreeSlot(insert: () => Promise<PostRow[]>): Promise<PostRow> {
  for (let i = 0; i <= MAX_OPEN_NEEDS; i++) {
    try {
      const row = (await insert())[0];
      if (row) return row;
      break;
    } catch (e) { if (!isTaken(e)) throw e; }
  }
  throw new Refusal(409, "too_many", SAYS.tooMany);
}

// ── needs and skills ─────────────────────────────────────────────────────

export interface NeedInput { skill: string; amount: number; days: number; pay: PostRow["pay"]; maxHoney: number | null; matters: PostRow["matters"]; swap?: PostRow["swap"]; give?: string | null }

export async function insertNeed(sql: Sql, me: Actor, n: NeedInput): Promise<PostRow> {
  return inFreeSlot(() => sql.query<PostRow>(
    `INSERT INTO buzzy_hive_posts (id, user_id, hive, install_id, kind, slot, skill, user_number, install_number, amount, days, pay, max_honey, matters, swap, give_skill, ends_at)
     SELECT $2::text, $3::text, $4::text, $1::text, 'need', f.s, $5::text, $6::text, $7::text, $8::int, $9::int, $10::text, $11::int, $12::text, $14::text, $15::text,
            now() + make_interval(days => $13::int) FROM ${freeSlot("need")} AS f RETURNING *`,
    [me.id, freshId("nd"), me.userId, me.hive, n.skill, oneTimeNumber(), oneTimeNumber(), n.amount, n.days, n.pay, n.maxHoney, n.matters, SIGNAL_DAYS, n.swap ?? null, n.swap ? n.give : null]));
}

/**
 * Up it goes, at a random moment, unless it was stopped or Lockdown came on. Its days count from that
 * moment too: counted from the yes, two that were said yes to together would also end together.
 */
export async function openPost(sql: Sql, id: string, o: HiveOptions): Promise<PostRow | null> {
  const rows = await sql.query<PostRow>(
    `UPDATE buzzy_hive_posts SET state = 'open', updated_at = now(), shown_at = x.at, ends_at = x.at + make_interval(days => $3::int)
       FROM (SELECT now() + make_interval(secs => $2::float8 * random()) AS at) x
      WHERE id = $1::text AND state = 'asking' AND ${notLocked("buzzy_hive_posts.user_id")} RETURNING buzzy_hive_posts.*`, [id, paceOf(o).showWithin, SIGNAL_DAYS]);
  return rows[0] ?? null;
}

export const readPost = async (sql: Sql, me: Actor, id: string): Promise<PostRow | null> =>
  (await sql<PostRow>`SELECT * FROM buzzy_hive_posts WHERE id = ${id} AND install_id = ${me.id}`)[0] ?? null;

/** Take a need or a skill down, with everything that hangs on it and hasn't been agreed. */
export async function stopPost(sql: Sql, me: Actor, kind: "need" | "skill", id: string, as: "stopped" | "ended" = "stopped"): Promise<PostRow> {
  const rows = await sql<PostRow>`
    UPDATE buzzy_hive_posts SET state = ${as}, updated_at = now()
     WHERE id = ${id} AND install_id = ${me.id} AND kind = ${kind} AND state IN ('asking', 'open') RETURNING *`;
  if (!rows[0]) {
    if ((await readPost(sql, me, id))?.kind === kind) throw refuse.notNow();
    throw refuse.notFound();
  }
  await sql`UPDATE buzzy_hive_asks SET state = 'gone', decided_at = now() WHERE state = 'waiting' AND trade_id IS NULL AND (need_id = ${id} OR skill_id = ${id})`;
  await sql`UPDATE buzzy_hive_offers SET state = 'gone', updated_at = now() WHERE state = 'waiting' AND (need_id = ${id} OR skill_id = ${id})`;
  return rows[0];
}

export async function addNeed(sql: Sql, me: Actor, body: unknown, o: HiveOptions): Promise<{ need: PostRow; ask: AskRow | null }> {
  const b = objectOf(body);
  const skill = skillOf(b);
  const wants = field(b.pay, oneOf("either", "free", "honey", "swap"), "either");
  const pay = wants === "swap" ? "either" : wants;
  const most = b.maxHoney === undefined || b.maxHoney === null ? null : field(b.maxHoney, isHoney, 0);
  const input: NeedInput = {
    skill: skill.id, pay, matters: field(b.matters, oneOf("best", "time", "honey"), "best"),
    // In steps, so an unusual number doesn't give anyone away.
    amount: stepUp(AMOUNTS, field(b.amount, isAmount, 1)), days: stepUp(DAYS, field(b.days, isDays, 7)),
    // "Up to" is only ever rounded down: nobody is made to say they'd pay more than they said.
    maxHoney: pay === "free" || wants === "swap" || most === null ? null : Math.max(...HONEY_STEPS.filter((h) => h <= most)),
  };
  if (input.maxHoney === 0) {
    // "Up to 3 honey" comes down to nothing: that is asking for free ones, and it says so.
    if (pay === "honey") throw refuse.bad();
    input.pay = "free";
    input.maxHoney = null;
  }
  if (wants === "swap" || (b.give !== undefined && b.give !== null)) {
    if (wants === "free" || wants === "honey") throw refuse.bad();
    input.swap = wants === "swap" ? "only" : "also";
    input.give = await swapSkill(sql, me, skill.id, b.give, o);
  }
  await roomFor(sql, me);
  const need = await insertNeed(sql, me, input);
  try {
    const r = orSay(await raise(sql, me, "hive_seek", { subject: `need:${need.id}`, skill: skill.id, needId: need.id }));
    if (r.verdict !== "go") return { need, ask: r.ask };
    const up = await openPost(sql, need.id, o);
    if (!up) { await r.undo(); throw refuse.lockdown(); }
    await r.tell();
    return { need: up, ask: null };
  } catch (e) {
    await sql`DELETE FROM buzzy_hive_posts WHERE id = ${need.id} AND state = 'asking'`;
    throw e;
  }
}

/** Which of their own skills somebody would give in return: one that is up, has a price, and doesn't stand out. */
async function swapSkill(sql: Sql, me: Actor, wanted: string, give: unknown, o: HiveOptions): Promise<string> {
  const kind = kindOf(give);
  if (!kind) throw refuse.bad();
  if (kind.id === wanted) throw new Refusal(400, "bad_request", SAYS.sameSwap);
  const mine = (await sql<PostRow>`SELECT * FROM buzzy_hive_posts WHERE install_id = ${me.id} AND kind = 'skill' AND skill = ${kind.id} AND state = 'open'`)[0];
  if (!mine || !(Number(mine.honey) > 0)) throw new Refusal(409, "no_skill", SAYS.noSwapSkill);
  // Told to one maker, and it must still be something many others offer too.
  if (!blend(termsOf(mine), (await sellersOf(sql, me.hive, kind.id)).filter((s) => s.actor.id !== me.id).map((s) => s.terms), { crowdMin: o.crowdMin, alikeMin: o.alikeMin }).ok) {
    throw new Refusal(409, "stands_out", SAYS.crowd, { prices: [] });
  }
  return kind.id;
}
const termsOf = (p: PostRow): Terms => ({
  honey: Number(p.honey), days: Number(p.days), delivered: Number(p.delivered), starsSum: Number(p.stars_sum), starsCount: Number(p.stars_count),
});

/** `swaps`: also takes work in return. Made-up installs do for whatever they ask honey for. */
export interface Seller { actor: Actor; skillId: string | null; terms: Terms; auto: boolean; swaps: boolean }

/** Everyone who offers this kind of work here and isn't in Lockdown, with their real terms. */
export async function sellersOf(sql: Sql, hive: string, skill: string): Promise<Seller[]> {
  const rows = await sql.query<{ id: string; user_id: string; kind: Actor["kind"]; skill_id: string | null; terms: Terms; swap_ok: boolean }>(
    `SELECT i.id, i.user_id, i.kind, NULL::text AS skill_id, s.t AS terms, TRUE AS swap_ok
       FROM buzzy_hive_installs i CROSS JOIN LATERAL jsonb_array_elements(i.skills) AS s(t)
      WHERE i.hive = $1::text AND i.kind = 'made_up' AND s.t->>'skill' = $2::text AND ${notLocked("i.user_id")}
     UNION ALL
     SELECT i.id, i.user_id, i.kind, p.id, jsonb_build_object('honey', p.honey, 'days', p.days, 'delivered', p.delivered,
            'starsSum', p.stars_sum, 'starsCount', p.stars_count), p.swap_ok
       FROM buzzy_hive_posts p JOIN buzzy_hive_installs i ON i.id = p.install_id
      WHERE p.hive = $1::text AND p.kind = 'skill' AND p.skill = $2::text AND p.state = 'open' AND p.shown_at <= now()
        AND p.ends_at > now() AND ${notLocked("p.user_id")}`, [hive, skill]);
  return rows.map((r) => ({
    actor: { id: r.id, userId: r.user_id, hive, kind: r.kind }, skillId: r.skill_id, auto: r.kind === "person", swaps: r.swap_ok && Number(r.terms.honey) > 0,
    terms: {
      honey: Number(r.terms.honey), days: Number(r.terms.days), delivered: Number(r.terms.delivered),
      starsSum: Number(r.terms.starsSum), starsCount: Number(r.terms.starsCount),
    },
  }));
}

/** What one seller may show, worked out against everyone else who offers the same. */
export function shownBy(seller: Seller, all: readonly Seller[], o: HiveOptions): Blended {
  return blend(seller.terms, all.filter((s) => s.actor.id !== seller.actor.id).map((s) => s.terms), { crowdMin: o.crowdMin, alikeMin: o.alikeMin });
}

const lastSkill = async (sql: Sql, me: Actor, skill: string): Promise<PostRow | undefined> => (await sql<PostRow>`
  SELECT * FROM buzzy_hive_posts WHERE install_id = ${me.id} AND kind = 'skill' AND skill = ${skill} ORDER BY created_at DESC LIMIT 1`)[0];

/** Do they take work in return? A price is needed then, because it says how much work is fair. */
function swapsOf(b: Record<string, unknown>): boolean {
  const swaps = field(b.swaps, (v): v is boolean => typeof v === "boolean", false);
  if (swaps && b.honey === 0) throw new Refusal(400, "bad_request", SAYS.freeSwap);
  return swaps;
}

/** The person's own terms and what others would see of them. Said before anything is asked: terms that nobody else has would tie this person's offers together. */
async function termsShown(sql: Sql, me: Actor, skill: string, honey: number, days: number, before: PostRow | undefined, swaps: boolean, o: HiveOptions): Promise<{ terms: Terms; shown: Extract<Blended, { ok: true }> }> {
  const terms: Terms = {
    honey, days, delivered: Number(before?.delivered ?? 0), starsSum: Number(before?.stars_sum ?? 0), starsCount: Number(before?.stars_count ?? 0),
  };
  const others = (await sellersOf(sql, me.hive, skill)).filter((s) => s.actor.id !== me.id);
  const shown = blend(terms, others.map((s) => s.terms), { crowdMin: o.crowdMin, alikeMin: o.alikeMin });
  if (!shown.ok) {
    throw shown.held === "crowd" ? new Refusal(409, "stands_out", SAYS.crowd, { prices: [] })
      : new Refusal(409, "stands_out", SAYS.price(shown.prices), { prices: shown.prices });
  }
  if (swaps) {
    const self: Seller = { actor: me, skillId: null, terms: { ...terms, honey: shown.honey }, auto: true, swaps: true };
    if (!swapping([...others, self], o).some((s) => s.seller === self)) throw new Refusal(409, "stands_out", SAYS.swapCrowd, { prices: [] });
  }
  return { terms, shown };
}

/** The words an offer would go out with, while it is still being filled in. Nothing is kept and nobody is asked. */
export async function skillPreview(sql: Sql, me: Actor, body: unknown, o: HiveOptions): Promise<string> {
  const b = objectOf(body);
  const kind = skillOf(b);
  if (!isHoney(b.honey)) throw refuse.bad();
  const swaps = swapsOf(b);
  const { shown } = await termsShown(sql, me, kind.id, b.honey, stepUp(DAYS, field(b.days, isDays, 7)), await lastSkill(sql, me, kind.id), swaps, o);
  return skillWords(kind, { ...shown, swaps });
}

/** A price and a time to start the form with: what most others ask, so it doesn't stand out. */
export async function usualTerms(sql: Sql, me: Actor, skill: string, o: HiveOptions): Promise<{ honey: number; days: number }> {
  const others = (await sellersOf(sql, me.hive, skill)).filter((s) => s.actor.id !== me.id);
  const steps = HONEY_STEPS.map((honey) => ({ honey, n: others.filter((s) => s.terms.honey === honey).length })).filter((s) => s.honey > 0 && s.n > 0).sort((a, b) => b.n - a.n);
  for (const { honey } of steps) {
    if (blend({ honey, days: 7, delivered: 0, starsSum: 0, starsCount: 0 }, others.map((s) => s.terms), { crowdMin: o.crowdMin, alikeMin: o.alikeMin }).ok) return { honey, days: 7 };
  }
  return { honey: 0, days: 7 };
}

export async function addSkill(sql: Sql, me: Actor, body: unknown, o: HiveOptions): Promise<{ skill: PostRow; ask: AskRow | null }> {
  const b = objectOf(body);
  const kind = skillOf(b);
  if (!isHoney(b.honey)) throw refuse.bad();
  const swaps = swapsOf(b);
  const days = stepUp(DAYS, field(b.days, isDays, 7));
  await roomFor(sql, me);
  const before = await lastSkill(sql, me, kind.id);
  if (before && (before.state === "open" || before.state === "asking")) throw new Refusal(409, "too_many", SAYS.tooMany);
  // Looked up among their own, private ones left out, before anything is kept.
  const flow = b.madeWith === undefined || b.madeWith === null || b.madeWith === "" ? null : b.madeWith;
  if (flow !== null && !(await myFlows(sql, me.userId)).some((f) => f.id === flow)) throw new Refusal(400, "bad_request", SAYS.flowGone);
  const { terms, shown } = await termsShown(sql, me, kind.id, b.honey, days, before, swaps, o);
  const post = await inFreeSlot(() => sql.query<PostRow>(
    `INSERT INTO buzzy_hive_posts (id, user_id, hive, install_id, kind, slot, skill, user_number, install_number, days, honey, delivered, stars_sum, stars_count, swap_ok, ends_at)
     SELECT $2::text, $3::text, $4::text, $1::text, 'skill', f.s, $5::text, $6::text, $7::text, $8::int, $9::int, $10::int, $11::int, $12::int, $14::boolean,
            now() + make_interval(days => $13::int) FROM ${freeSlot("skill")} AS f RETURNING *`,
    [me.id, freshId("sk"), me.userId, me.hive, kind.id, oneTimeNumber(), oneTimeNumber(), days, shown.honey, terms.delivered, terms.starsSum, terms.starsCount, SIGNAL_DAYS, swaps]));
  try {
    if (typeof flow === "string") await keepMadeWith(sql, me.userId, post.id, flow);
    const r = orSay(await raise(sql, me, "hive_offer", { subject: `skill:${post.id}`, skill: kind.id, skillId: post.id }));
    if (r.verdict !== "go") return { skill: post, ask: r.ask };
    const up = await openPost(sql, post.id, o);
    if (!up) { await r.undo(); throw refuse.lockdown(); }
    await r.tell();
    return { skill: up, ask: null };
  } catch (e) {
    await sql`DELETE FROM buzzy_hive_posts WHERE id = ${post.id} AND state = 'asking'`;
    throw e;
  }
}

// ── offers ───────────────────────────────────────────────────────────────

type Shown = Extract<Blended, { ok: true }>;

/**
 * Who may offer a swap for this kind of work, with what they show. They show the same as in an offer
 * for honey, or the two could be laid side by side. And enough others who swap must show exactly
 * that, or taking work in return would itself point at somebody. The one who asked isn't one of them:
 * they know which offer they'd have made themselves. A poor rating is shown even so (blend.ts).
 */
export function swapping(all: readonly Seller[], o: HiveOptions, asker?: string): Array<{ seller: Seller; shown: Shown }> {
  const could = all.filter((s) => s.swaps && s.actor.id !== asker).map((seller) => ({ seller, shown: shownBy(seller, all, o) }))
    .filter((x): x is { seller: Seller; shown: Shown } => x.shown.ok);
  const key = (s: Shown) => JSON.stringify([s.honey, s.days, s.record]);
  const many = new Map<string, number>();
  for (const x of could) many.set(key(x.shown), (many.get(key(x.shown)) ?? 0) + 1);
  return could.filter((x) => x.shown.record?.rating === "3 or below" || many.get(key(x.shown))! >= (o.alikeMin ?? ALIKE_MIN));
}

/** What the one who asked would make in return, as the maker will hear it. Null when it isn't on offer now, or would stand out. */
export interface Giving { skill: string; skillId: string | null; shown: Shown }
export async function givingOf(sql: Sql, need: PostRow, o: HiveOptions): Promise<Giving | null> {
  if (!need.swap || !need.give_skill) return null;
  const all = await sellersOf(sql, need.hive, need.give_skill), me = all.find((s) => s.actor.id === need.install_id);
  const shown = me ? shownBy(me, all, o) : null;
  return me && shown?.ok && shown.honey > 0 ? { skill: need.give_skill, skillId: me.skillId, shown } : null;
}

/** One offer, with numbers of its own. Never two from one install for one need. */
export async function makeOffer(
  sql: Sql, seller: Seller, shown: Shown, to: string,
  job: { needId: string | null; skill: string; amount: number }, waitSeconds: number, o: HiveOptions, giving?: Giving,
): Promise<OfferRow | null> {
  const fair = giving ? swapFor({ honey: shown.honey, amount: job.amount }, giving.shown.honey) : null;
  if (giving && !fair) return null;
  const rows = await sql.query<OfferRow>(
    `INSERT INTO buzzy_hive_offers (id, user_id, hive, need_id, skill_id, from_install, to_install, skill, user_number, install_number,
            amount, honey, days, record, auto, shown_at, give_skill, give_skill_id, give_amount, give_worth, give_days, give_record)
     SELECT $1::text, $2::text, $3::text, $4::text, $5::text, $6::text, $7::text, $8::text, $9::text, $10::text, $11::int, $12::int, $13::int,
            $14::jsonb, $15::boolean, now() + make_interval(secs => $16::float8 * random()),
            $18::text, $19::text, $20::int, $21::int, $22::int, $23::jsonb
      WHERE ${notLocked("$2::text, (SELECT b.user_id FROM buzzy_hive_installs b WHERE b.id = $7::text)")} AND $6::text <> $7::text
        AND ($5::text IS NULL OR EXISTS (SELECT 1 FROM buzzy_hive_posts k WHERE k.id = $5::text AND k.state = 'open'))
        AND ($4::text IS NULL OR EXISTS (SELECT 1 FROM buzzy_hive_posts n WHERE n.id = $4::text AND n.state = 'open'))
        AND ($17::int IS NULL OR $17::int > (SELECT count(*) FROM buzzy_hive_offers b
              WHERE b.from_install = $6::text AND b.skill = $8::text AND b.created_at > now() - interval '30 days'))
     ON CONFLICT DO NOTHING RETURNING *`,
    [freshId("of"), seller.actor.userId, seller.actor.hive, job.needId, seller.skillId, seller.actor.id, to, job.skill, oneTimeNumber(), oneTimeNumber(),
      job.amount, giving ? 0 : shown.honey * job.amount, shown.days, shown.record ? JSON.stringify(shown.record) : null, seller.auto, waitSeconds, o.sameKind ?? null,
      giving?.skill ?? null, giving?.skillId ?? null, fair?.amount ?? null, fair?.worth ?? null, giving?.shown.days ?? null,
      giving?.shown.record ? JSON.stringify(giving.shown.record) : null]);
  return rows[0] ?? null;
}

const LOOK_FINDS = 5;

/** One look, under a number nobody sees again. It leaves offers with the one who looked, and nothing in the Hive. */
export async function lookNow(sql: Sql, me: Actor, skill: string, o: HiveOptions): Promise<OfferRow[]> {
  const all = await sellersOf(sql, me.hive, skill);
  const could = all.filter((s) => s.actor.id !== me.id)
    .map((s) => ({ s, shown: shownBy(s, all, o), at: Math.random() }))
    .filter((x): x is typeof x & { shown: Shown } => x.shown.ok)
    // A different handful each time, so the same few aren't always the ones to be found.
    .sort((a, b) => a.at - b.at).slice(0, LOOK_FINDS);
  const out: OfferRow[] = [];
  for (const { s, shown } of could) {
    const made = await makeOffer(sql, s, shown, me.id, { needId: null, skill, amount: 1 }, 0, o);
    if (made) out.push(made);
  }
  return out;
}

export async function look(sql: Sql, me: Actor, body: unknown, o: HiveOptions): Promise<{ ask: AskRow | null; found: OfferRow[] | null }> {
  const kind = skillOf(objectOf(body));
  await roomFor(sql, me);
  const r = orSay(await raise(sql, me, "hive_look", { subject: `look:${kind.id}`, skill: kind.id }));
  if (r.verdict === "go") {
    const found = await lookNow(sql, me, kind.id, o);
    await r.tell();
    return { ask: null, found };
  }
  if (r.ask) return { ask: r.ask, found: null };
  const same = await sql<AskRow>`SELECT * FROM buzzy_hive_asks WHERE install_id = ${me.id} AND subject = ${`look:${kind.id}`} AND state = 'waiting'`;
  return { ask: same[0] ?? null, found: null };
}

/** The three ways an offer is paid. A swap has no honey in it and is still not free. */
export const payOf = (f: { honey: number; give_skill: string | null }): "free" | "honey" | "swap" =>
  (f.give_skill ? "swap" : Number(f.honey) > 0 ? "honey" : "free");
const TAKE = { free: "hive_take_free", honey: "hive_buy", swap: "hive_swap" } as const;
export const takeCategory = (f: { honey: number; give_skill: string | null }): string => TAKE[payOf(f)];

/** The offers for one need, best first for this person. `never`: the ways of paying that may not be suggested. */
export async function rankFor(sql: Sql, need: PostRow, never: ReadonlySet<string> = new Set()): Promise<Ranked & { rows: OfferRow[] }> {
  // An offer from somebody who is in Lockdown now can't be taken, so it isn't suggested either.
  const rows = await sql.query<OfferRow>(
    `SELECT f.* FROM buzzy_hive_offers f WHERE f.need_id = $1::text AND f.state = 'waiting' AND f.shown_at <= now() AND ${notLocked("f.user_id")}`, [need.id]);
  const purse = await purseOf(sql, need.install_id);
  const could = rows.filter((r) => !never.has(payOf(r)));
  const ranked = rankOffers(could.map((r) => ({ id: r.id, honey: Number(r.honey), days: Number(r.days), record: r.record, ...(r.give_skill ? { work: Number(r.give_worth) } : {}) })), {
    days: Number(need.days), pay: need.pay, matters: need.matters, swap: need.swap,
    maxHoney: Math.min(need.max_honey === null ? Infinity : Number(need.max_honey), purse.honey),
  });
  return { ...ranked, rows };
}

/** When enough offers are in: suggest the best one, or take it when that is approved. */
export async function suggest(sql: Sql, me: Actor, need: PostRow, o: HiveOptions): Promise<void> {
  const never = new Set<string>();
  // Three times at most: a "never" for one way of paying still leaves the others to suggest.
  for (let i = 0; i < 3; i++) {
    const ranked = await rankFor(sql, need, never);
    // One open question at a time: while a maker thinks about less, nothing else is put to this person.
    if (ranked.rows.some((r) => r.counter_state === "asked")) return;
    const best = ranked.rows.find((r) => r.id === ranked.pick);
    if (!best) return;
    const r = await raise(sql, me, takeCategory(best), { subject: `take:${need.id}`, skill: need.skill, mine: best.give_skill, honey: Number(best.honey), needId: need.id, offerId: best.id });
    if (r.verdict === "no") { never.add(payOf(best)); continue; }
    if (r.verdict !== "go") return;
    const bought = await buy(sql, me, best.id, o).catch(async (e) => {
      // Broken off: it only counts when the trade is there after all.
      if (!(await sql`SELECT 1 FROM buzzy_hive_trades WHERE offer_id = ${best.id}`).length) await r.undo();
      throw e;
    });
    if (bought) await r.tell(); else await r.undo();
    return;
  }
}

/** Take it, and let the maker answer: at once when that is approved, or as their question. */
export async function buy(sql: Sql, me: Actor, offerId: string, o: HiveOptions): Promise<TradeRow | null> {
  const took = await takeOffer(sql, me, offerId, o);
  if (!("trade" in took)) return null;
  const t = took.trade;
  if (t.need_id) {
    await sql`UPDATE buzzy_hive_asks SET state = 'gone', decided_at = now() WHERE install_id = ${me.id} AND subject = ${`take:${t.need_id}`} AND state = 'waiting'`;
  }
  await dropCounter(sql, offerId);
  const kind = await sql<{ kind: Actor["kind"] }>`SELECT kind FROM buzzy_hive_installs WHERE id = ${t.seller_install}`;
  if (kind[0]?.kind === "person") await askMaker(sql, { id: t.seller_install, userId: t.from_user_id, hive: t.hive, kind: "person" }, t, o);
  return (await sql<TradeRow>`SELECT * FROM buzzy_hive_trades WHERE id = ${t.id}`)[0] ?? t;
}

export async function askMaker(sql: Sql, maker: Actor, t: TradeRow, o: HiveOptions): Promise<void> {
  const r = t.give_skill
    ? await raise(sql, maker, "hive_swap", { subject: `work:${t.id}`, skill: t.give_skill, mine: t.skill, tradeId: t.id })
    : await raise(sql, maker, "hive_work", { subject: `work:${t.id}`, skill: t.skill, honey: Number(t.honey), tradeId: t.id });
  if (r.verdict === "no") { await callOff(sql, t.id, "seller_said_no"); return; }
  if (r.verdict !== "go") return;
  const done = await agree(sql, maker, t.id, o);
  if (done === null || done === "no_honey") {
    await r.undo();
    if (done === "no_honey") await callOff(sql, t.id, "not_enough_honey", false);
    return;
  }
  await r.tell();
}

// ── answers ──────────────────────────────────────────────────────────────

export interface Outcome { ask: AskRow; need?: PostRow; skill?: PostRow; offerId?: string; trade?: TradeRow; found?: OfferRow[]; approval?: unknown }

async function carryOut(sql: Sql, me: Actor, a: AskRow, yes: boolean, o: HiveOptions): Promise<Omit<Outcome, "ask">> {
  if (isCounter(a)) {
    const said = await settleCounter(sql, me, a.offer_id!, yes, o);
    if (!said) throw refuse.notNow();
    return said === "no" ? {} : { trade: said };
  }
  // A swap is asked about on both sides: the one who takes the offer, and the one who made it.
  const what = a.category === "hive_swap" ? (a.trade_id ? "hive_work" : "hive_buy") : a.category;
  switch (what) {
    case "hive_seek":
    case "hive_offer": {
      const kind = a.category === "hive_seek" ? "need" as const : "skill" as const;
      const id = (kind === "need" ? a.need_id : a.skill_id)!;
      const post = yes ? await openPost(sql, id, o) : await stopPost(sql, me, kind, id);
      if (!post) throw refuse.notNow();
      return kind === "need" ? { need: post } : { skill: post };
    }
    case "hive_look": return { found: yes ? await lookNow(sql, me, a.skill!, o) : [] };
    case "hive_take_free":
    case "hive_buy": {
      if (!yes) { await sayNo(sql, me, a.offer_id!); return { offerId: a.offer_id! }; }
      const trade = await buy(sql, me, a.offer_id!, o);
      if (!trade) throw refuse.notNow();
      return { offerId: a.offer_id!, trade };
    }
    case "hive_work": {
      const t = yes ? await agree(sql, me, a.trade_id!, o) : await callOff(sql, a.trade_id!, "seller_said_no");
      if (t === "no_honey") {
        const off = await callOff(sql, a.trade_id!, "not_enough_honey", false);
        if (off) return { trade: off };
        throw refuse.notNow();
      }
      if (!t) throw refuse.notNow();
      return { trade: t };
    }
    default: throw refuse.notNow();
  }
}

async function sayNo(sql: Sql, me: Actor, offerId: string): Promise<void> {
  await sql`UPDATE buzzy_hive_offers SET state = 'no', updated_at = now() WHERE id = ${offerId} AND to_install = ${me.id} AND state = 'waiting'`;
  await dropCounter(sql, offerId);
}

// ── asking for less, once ────────────────────────────────────────────────
//
// An offer gets one of four answers: yes, no, nothing, or "for less?", and that last one only once.
// Then the maker says yes, and it is a deal at the lower price, or no, and the offer stands as it
// was, for a plain yes or no. So nobody is ever asked twice in a row about the same thing.

export const isCounter = (a: Pick<AskRow, "subject">): boolean => a.subject.startsWith("counter:");
/** What an offer asks for: honey for the whole job, or pieces in a swap. In words: "50 trial honey", "2 logos". */
export const askedFor = (f: OfferRow): number => Number(f.give_skill ? f.give_amount : f.honey);
export const inWords = (f: OfferRow, n: number): string => (f.give_skill ? offerTitle(kindOf(f.give_skill)!, n) : trialHoney(n));
/** What may be asked for instead, the nearest first. Nothing once it has been asked. */
export const lessThan = (f: OfferRow): number[] => (f.state !== "waiting" || f.counter_state ? []
  : f.give_skill ? fewerPieces(Number(f.give_amount)) : lessHoney(Number(f.honey), Number(f.amount)));

async function dropCounter(sql: Sql, offerId: string): Promise<void> {
  await sql`UPDATE buzzy_hive_asks SET state = 'gone', decided_at = now() WHERE subject = ${`counter:${offerId}`} AND state = 'waiting'`;
}

/** The one who got the offer asks for less. Their press names the number, so it is their yes to it. */
export async function askForLess(sql: Sql, me: Actor, offerId: string, value: unknown, o: HiveOptions): Promise<OfferRow> {
  const offer = (await sql<OfferRow>`SELECT * FROM buzzy_hive_offers WHERE id = ${offerId} AND to_install = ${me.id}`)[0];
  if (!offer) throw refuse.notFound();
  if (offer.state !== "waiting") throw refuse.answered();
  if (offer.counter_state) throw new Refusal(409, "one_counter", SAYS.counterOnce);
  if (typeof value !== "number" || !lessThan(offer).includes(value)) throw refuse.bad();
  if (!offer.give_skill && (await purseOf(sql, me.id)).honey < value) throw refuse.honey();
  const rows = await sql.query<OfferRow>(
    `UPDATE buzzy_hive_offers SET counter_state = 'asked', counter_to = $3::int, counter_at = now(), updated_at = now()
      WHERE id = $1::text AND to_install = $2::text AND state = 'waiting' AND counter_state IS NULL
        AND (need_id IS NULL OR EXISTS (SELECT 1 FROM buzzy_hive_posts n WHERE n.id = need_id AND n.state = 'open'))
        AND ${notLocked("buzzy_hive_offers.user_id, $4::text")} RETURNING *`, [offerId, me.id, value, me.userId]);
  if (!rows[0]) throw refuse.notNow();
  // The question whether to take it as it was has had its answer.
  await sql`UPDATE buzzy_hive_asks SET state = 'gone', decided_at = now() WHERE install_id = ${me.id} AND offer_id = ${offerId} AND state = 'waiting'`;
  const maker = await installOf(sql, rows[0].from_install);
  if (maker?.kind === "person") await askAboutLess(sql, maker, rows[0], o);
  return rows[0];
}

/** The maker's question. Always a question: an approval was for what they offered, not for less. */
export async function askAboutLess(sql: Sql, maker: Actor, f: OfferRow, o: HiveOptions): Promise<void> {
  const r = await raise(sql, maker, f.give_skill ? "hive_swap" : "hive_work",
    { subject: `counter:${f.id}`, skill: f.skill, honey: f.give_skill ? 0 : Number(f.counter_to), offerId: f.id, eachTime: true });
  if (r.verdict === "no") await settleCounter(sql, maker, f.id, false, o);
}

/** The maker's answer. A yes is a deal at once, since both have now said yes to the same thing. */
export async function settleCounter(sql: Sql, maker: Actor, offerId: string, yes: boolean, o: HiveOptions): Promise<TradeRow | "no" | null> {
  const was = (await sql<OfferRow>`SELECT * FROM buzzy_hive_offers WHERE id = ${offerId} AND from_install = ${maker.id}`)[0];
  if (!was?.counter_to) return null;
  const buyer = await installOf(sql, was.to_install);
  const rows = await sql.query<OfferRow>(
    `UPDATE buzzy_hive_offers SET counter_state = $3::text, updated_at = now(),
            honey = CASE WHEN $3::text = 'yes' AND give_skill IS NULL THEN counter_to ELSE honey END,
            give_worth = CASE WHEN $3::text = 'yes' AND give_skill IS NOT NULL THEN give_worth / give_amount * counter_to ELSE give_worth END,
            give_amount = CASE WHEN $3::text = 'yes' AND give_skill IS NOT NULL THEN counter_to ELSE give_amount END
      WHERE id = $1::text AND from_install = $2::text AND state = 'waiting' AND counter_state = 'asked'
        AND (need_id IS NULL OR EXISTS (SELECT 1 FROM buzzy_hive_posts n WHERE n.id = need_id AND n.state = 'open'))
        AND ${notLocked("buzzy_hive_offers.user_id, $4::text")} RETURNING *`, [offerId, maker.id, yes ? "yes" : "no", buyer?.userId ?? ""]);
  if (!rows[0] || !buyer) return null;
  const said = counterAnswer(yes, offerTitle(kindOf(was.skill)!, Number(was.amount)), inWords(was, askedFor(was)), inWords(was, Number(was.counter_to)));
  await dropCounter(sql, offerId);
  if (!yes) { await note(sql, buyer, said); return "no"; }
  const took = await takeOffer(sql, buyer, offerId, o);
  if (!("trade" in took)) return null;
  if (was.need_id) await sql`UPDATE buzzy_hive_asks SET state = 'gone', decided_at = now() WHERE install_id = ${buyer.id} AND subject = ${`take:${was.need_id}`} AND state = 'waiting'`;
  await note(sql, buyer, said);
  const t = await agree(sql, maker, took.trade.id, o);
  if (t !== "no_honey") return t ?? took.trade;
  return callOff(sql, took.trade.id, "not_enough_honey", false);
}

export function answerOf(body: unknown): { yes: boolean; always: boolean; limitHoney?: number } {
  const b = objectOf(body);
  if (b.answer !== "yes" && b.answer !== "no" && b.answer !== "always") throw refuse.bad();
  if (b.limitHoney !== undefined && b.limitHoney !== null && !(typeof b.limitHoney === "number" && Number.isInteger(b.limitHoney) && b.limitHoney > 0 && b.limitHoney <= MAX_LIMIT_HONEY)) throw refuse.bad();
  return { yes: b.answer !== "no", always: b.answer === "always", ...(typeof b.limitHoney === "number" ? { limitHoney: b.limitHoney } : {}) };
}

/** The person's answer to one waiting question. Two answers at once: the first one counts. */
export async function answerAsk(sql: Sql, me: Actor, askId: string, body: unknown, o: HiveOptions): Promise<Outcome> {
  const say = answerOf(body);
  const found = (await sql<AskRow>`SELECT * FROM buzzy_hive_asks WHERE id = ${askId} AND install_id = ${me.id}`)[0];
  if (!found) throw refuse.notFound();
  if (found.state !== "waiting") throw refuse.answered();
  if (say.always && (isCounter(found) || !categoryOf(found.category)?.canBeGeneral)) throw refuse.always();
  const honey = Number(found.honey);
  if (say.yes && found.category === "hive_buy" && (await purseOf(sql, me.id)).honey < honey) throw refuse.honey();
  const claimed = await sql.query<AskRow>(
    `UPDATE buzzy_hive_asks SET state = $3::text, decided_by = 'person', decided_at = now()
      WHERE id = $1::text AND install_id = $2::text AND state = 'waiting' AND ${notLocked("buzzy_hive_asks.user_id")} RETURNING *`,
    [askId, me.id, say.yes ? "yes" : "no"]);
  if (!claimed[0]) throw refuse.answered();
  const did = await carryOut(sql, me, claimed[0], say.yes, o);
  return { ask: claimed[0], ...did, ...(say.always ? await fromNowOn(sql, me, found.category, honey, say.limitHoney) : {}) };
}

/** "Always": this one, and from now on. This one counts towards the month too. */
async function fromNowOn(sql: Sql, me: Actor, category: string, honey: number, limitHoney?: number): Promise<{ approval?: unknown }> {
  const item = await alwaysYes(sql, me.userId, category, { honey, limitHoney });
  if ("refused" in item) return {};
  await decide(sql, me.userId, category, { honey });
  return { approval: item };
}

/** An answer to any offer made to this person, not only to the one that was suggested. */
export async function answerOffer(sql: Sql, me: Actor, offerId: string, body: unknown, o: HiveOptions): Promise<Outcome | Omit<Outcome, "ask">> {
  const say = answerOf(body);
  const offer = (await sql<OfferRow>`SELECT * FROM buzzy_hive_offers WHERE id = ${offerId} AND to_install = ${me.id}`)[0];
  if (!offer) throw refuse.notFound();
  if (offer.state !== "waiting") throw refuse.answered();
  const waiting = (await sql<AskRow>`SELECT * FROM buzzy_hive_asks WHERE offer_id = ${offerId} AND install_id = ${me.id} AND state = 'waiting'`)[0];
  if (waiting) return { ...(await answerAsk(sql, me, waiting.id, body, o)), offerId };
  if (!say.yes) { await sayNo(sql, me, offerId); return { offerId }; }
  const honey = Number(offer.honey);
  const category = takeCategory(offer);
  if (say.always && !categoryOf(category)?.canBeGeneral) throw refuse.always();
  if ((await purseOf(sql, me.id)).honey < honey) throw refuse.honey();
  // The press on this very offer is the yes, so there is nothing left to ask.
  const trade = await buy(sql, me, offerId, o);
  if (!trade) throw refuse.answered();
  return { offerId, trade, ...(say.always ? await fromNowOn(sql, me, category, honey, say.limitHoney) : {}) };
}

export { isTaken };
