/**
 * What an install does in a Hive: say what it needs, say what it's good at, look once, get offers,
 * and answer the questions that come with each of those.
 *
 * Nothing reaches the Hive without a yes. raise() is the one door: it asks approvals.ts whether a
 * standing yes covers the step, and otherwise leaves one waiting question. What is then done with
 * the answer is in carryOut(), the same way whether the person or an approval said yes.
 */
import type { Sql } from "@/lib/db";
import { alwaysYes, categoryOf, decide, giveBack } from "../approvals";
import { blend, type Blended, type Terms } from "./blend";
import { kindOf, matchSkill, type SkillKind } from "./catalogue";
import { rankOffers, type Ranked } from "./compare";
import { agree, callOff, takeOffer } from "./deals";
import { keepMadeWith, myFlows } from "./madeWith";
import { freshId, oneTimeNumber, stepUp } from "./numbers";
import { AMOUNTS, DAYS, HONEY_STEPS, MAX_NEW_A_DAY, MAX_OPEN_NEEDS, MAX_OPEN_SKILLS, SIGNAL_DAYS } from "./settings";
import {
  isAmount, isDays, isHoney, isTaken, note, notLocked, paceOf, purseOf,
  type Actor, type AskRow, type HiveOptions, type OfferRow, type PostRow, type TradeRow,
} from "./store";
import { doneLine, SAYS, skillWords } from "./words";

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
  const covered = d.verdict !== "ask";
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
    [freshId("ak"), me.userId, me.hive, me.id, category, s.subject, honey, s.skill, s.needId ?? null, s.skillId ?? null,
      s.offerId ?? null, s.tradeId ?? null, covered ? "yes" : "waiting", covered ? "approval" : null]);
  if (!covered) return { verdict: "ask", ask: rows[0] ?? null, undo: nothing, tell: nothing };
  const undo = async () => { await giveBack(sql, me.userId, category, { honey, month: d.month }); };
  if (!rows.length) { await undo(); return { verdict: "paused", ask: null, undo: nothing, tell: nothing }; }
  const tell = d.tell ? () => note(sql, me, doneLine(category, kindOf(s.skill), honey)) : nothing;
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

export interface NeedInput { skill: string; amount: number; days: number; pay: PostRow["pay"]; maxHoney: number | null; matters: PostRow["matters"] }

export async function insertNeed(sql: Sql, me: Actor, n: NeedInput): Promise<PostRow> {
  return inFreeSlot(() => sql.query<PostRow>(
    `INSERT INTO buzzy_hive_posts (id, user_id, hive, install_id, kind, slot, skill, user_number, install_number, amount, days, pay, max_honey, matters, ends_at)
     SELECT $2::text, $3::text, $4::text, $1::text, 'need', f.s, $5::text, $6::text, $7::text, $8::int, $9::int, $10::text, $11::int, $12::text,
            now() + make_interval(days => $13::int) FROM ${freeSlot("need")} AS f RETURNING *`,
    [me.id, freshId("nd"), me.userId, me.hive, n.skill, oneTimeNumber(), oneTimeNumber(), n.amount, n.days, n.pay, n.maxHoney, n.matters, SIGNAL_DAYS]));
}

/** Up it goes, at a random moment, unless it was stopped or Lockdown came on. */
export async function openPost(sql: Sql, id: string, o: HiveOptions): Promise<PostRow | null> {
  const rows = await sql.query<PostRow>(
    `UPDATE buzzy_hive_posts SET state = 'open', updated_at = now(), shown_at = now() + make_interval(secs => $2::float8 * random())
      WHERE id = $1::text AND state = 'asking' AND ${notLocked("buzzy_hive_posts.user_id")} RETURNING *`, [id, paceOf(o).showWithin]);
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
    if (await readPost(sql, me, id)) throw refuse.notNow();
    throw refuse.notFound();
  }
  await sql`UPDATE buzzy_hive_asks SET state = 'gone', decided_at = now() WHERE state = 'waiting' AND trade_id IS NULL AND (need_id = ${id} OR skill_id = ${id})`;
  await sql`UPDATE buzzy_hive_offers SET state = 'gone', updated_at = now() WHERE state = 'waiting' AND (need_id = ${id} OR skill_id = ${id})`;
  return rows[0];
}

export async function addNeed(sql: Sql, me: Actor, body: unknown, o: HiveOptions): Promise<{ need: PostRow; ask: AskRow | null }> {
  const b = objectOf(body);
  const skill = skillOf(b);
  const pay = field(b.pay, oneOf("either", "free", "honey"), "either");
  const most = b.maxHoney === undefined || b.maxHoney === null ? null : field(b.maxHoney, isHoney, 0);
  const input: NeedInput = {
    skill: skill.id, pay, matters: field(b.matters, oneOf("best", "time", "honey"), "best"),
    // In steps, so an unusual number doesn't give anyone away.
    amount: stepUp(AMOUNTS, field(b.amount, isAmount, 1)), days: stepUp(DAYS, field(b.days, isDays, 7)),
    // "Up to" is only ever rounded down: nobody is made to say they'd pay more than they said.
    maxHoney: pay === "free" || most === null ? null : Math.max(...HONEY_STEPS.filter((h) => h <= most)),
  };
  if (input.maxHoney === 0) {
    // "Up to 3 honey" comes down to nothing: that is asking for free ones, and it says so.
    if (pay === "honey") throw refuse.bad();
    input.pay = "free";
    input.maxHoney = null;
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

export interface Seller { actor: Actor; skillId: string | null; terms: Terms; auto: boolean }

/** Everyone who offers this kind of work here and isn't in Lockdown, with their real terms. */
export async function sellersOf(sql: Sql, hive: string, skill: string): Promise<Seller[]> {
  const rows = await sql.query<{ id: string; user_id: string; kind: Actor["kind"]; skill_id: string | null; terms: Terms }>(
    `SELECT i.id, i.user_id, i.kind, NULL::text AS skill_id, s.t AS terms
       FROM buzzy_hive_installs i CROSS JOIN LATERAL jsonb_array_elements(i.skills) AS s(t)
      WHERE i.hive = $1::text AND i.kind = 'made_up' AND s.t->>'skill' = $2::text AND ${notLocked("i.user_id")}
     UNION ALL
     SELECT i.id, i.user_id, i.kind, p.id, jsonb_build_object('honey', p.honey, 'days', p.days, 'delivered', p.delivered,
            'starsSum', p.stars_sum, 'starsCount', p.stars_count)
       FROM buzzy_hive_posts p JOIN buzzy_hive_installs i ON i.id = p.install_id
      WHERE p.hive = $1::text AND p.kind = 'skill' AND p.skill = $2::text AND p.state = 'open' AND p.shown_at <= now()
        AND p.ends_at > now() AND ${notLocked("p.user_id")}`, [hive, skill]);
  return rows.map((r) => ({
    actor: { id: r.id, userId: r.user_id, hive, kind: r.kind }, skillId: r.skill_id, auto: r.kind === "person",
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

/** The person's own terms and what others would see of them. Said before anything is asked: terms that nobody else has would tie this person's offers together. */
async function termsShown(sql: Sql, me: Actor, skill: string, honey: number, days: number, before: PostRow | undefined, o: HiveOptions): Promise<{ terms: Terms; shown: Extract<Blended, { ok: true }> }> {
  const terms: Terms = {
    honey, days, delivered: Number(before?.delivered ?? 0), starsSum: Number(before?.stars_sum ?? 0), starsCount: Number(before?.stars_count ?? 0),
  };
  const others = (await sellersOf(sql, me.hive, skill)).filter((s) => s.actor.id !== me.id);
  const shown = blend(terms, others.map((s) => s.terms), { crowdMin: o.crowdMin, alikeMin: o.alikeMin });
  if (!shown.ok) {
    throw shown.held === "crowd" ? new Refusal(409, "stands_out", SAYS.crowd, { prices: [] })
      : new Refusal(409, "stands_out", SAYS.price(shown.prices), { prices: shown.prices });
  }
  return { terms, shown };
}

/** The words an offer would go out with, while it is still being filled in. Nothing is kept and nobody is asked. */
export async function skillPreview(sql: Sql, me: Actor, body: unknown, o: HiveOptions): Promise<string> {
  const b = objectOf(body);
  const kind = skillOf(b);
  if (!isHoney(b.honey)) throw refuse.bad();
  const { shown } = await termsShown(sql, me, kind.id, b.honey, stepUp(DAYS, field(b.days, isDays, 7)), await lastSkill(sql, me, kind.id), o);
  return skillWords(kind, shown);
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
  const days = stepUp(DAYS, field(b.days, isDays, 7));
  await roomFor(sql, me);
  const before = await lastSkill(sql, me, kind.id);
  if (before && (before.state === "open" || before.state === "asking")) throw new Refusal(409, "too_many", SAYS.tooMany);
  // Looked up among their own, private ones left out, before anything is kept.
  const flow = b.madeWith === undefined || b.madeWith === null || b.madeWith === "" ? null : b.madeWith;
  if (flow !== null && !(await myFlows(sql, me.userId)).some((f) => f.id === flow)) throw new Refusal(400, "bad_request", SAYS.flowGone);
  const { terms, shown } = await termsShown(sql, me, kind.id, b.honey, days, before, o);
  const post = await inFreeSlot(() => sql.query<PostRow>(
    `INSERT INTO buzzy_hive_posts (id, user_id, hive, install_id, kind, slot, skill, user_number, install_number, days, honey, delivered, stars_sum, stars_count, ends_at)
     SELECT $2::text, $3::text, $4::text, $1::text, 'skill', f.s, $5::text, $6::text, $7::text, $8::int, $9::int, $10::int, $11::int, $12::int,
            now() + make_interval(days => $13::int) FROM ${freeSlot("skill")} AS f RETURNING *`,
    [me.id, freshId("sk"), me.userId, me.hive, kind.id, oneTimeNumber(), oneTimeNumber(), days, shown.honey, terms.delivered, terms.starsSum, terms.starsCount, SIGNAL_DAYS]));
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

/** One offer, with numbers of its own. Never two from one install for one need. */
export async function makeOffer(
  sql: Sql, seller: Seller, shown: Extract<Blended, { ok: true }>, to: string,
  job: { needId: string | null; skill: string; amount: number }, waitSeconds: number, o: HiveOptions,
): Promise<OfferRow | null> {
  const rows = await sql.query<OfferRow>(
    `INSERT INTO buzzy_hive_offers (id, user_id, hive, need_id, skill_id, from_install, to_install, skill, user_number, install_number,
            amount, honey, days, record, auto, shown_at)
     SELECT $1::text, $2::text, $3::text, $4::text, $5::text, $6::text, $7::text, $8::text, $9::text, $10::text, $11::int, $12::int, $13::int,
            $14::jsonb, $15::boolean, now() + make_interval(secs => $16::float8 * random())
      WHERE ${notLocked("$2::text, (SELECT b.user_id FROM buzzy_hive_installs b WHERE b.id = $7::text)")} AND $6::text <> $7::text
        AND ($5::text IS NULL OR EXISTS (SELECT 1 FROM buzzy_hive_posts k WHERE k.id = $5::text AND k.state = 'open'))
        AND ($4::text IS NULL OR EXISTS (SELECT 1 FROM buzzy_hive_posts n WHERE n.id = $4::text AND n.state = 'open'))
        AND ($17::int IS NULL OR $17::int > (SELECT count(*) FROM buzzy_hive_offers b
              WHERE b.from_install = $6::text AND b.skill = $8::text AND b.created_at > now() - interval '30 days'))
     ON CONFLICT DO NOTHING RETURNING *`,
    [freshId("of"), seller.actor.userId, seller.actor.hive, job.needId, seller.skillId, seller.actor.id, to, job.skill, oneTimeNumber(), oneTimeNumber(),
      job.amount, shown.honey * job.amount, shown.days, shown.record ? JSON.stringify(shown.record) : null, seller.auto, waitSeconds, o.sameKind ?? null]);
  return rows[0] ?? null;
}

const LOOK_FINDS = 5;

/** One look, under a number nobody sees again. It leaves offers with the one who looked, and nothing in the Hive. */
export async function lookNow(sql: Sql, me: Actor, skill: string, o: HiveOptions): Promise<OfferRow[]> {
  const all = await sellersOf(sql, me.hive, skill);
  const could = all.filter((s) => s.actor.id !== me.id)
    .map((s) => ({ s, shown: shownBy(s, all, o), at: Math.random() }))
    .filter((x): x is typeof x & { shown: Extract<Blended, { ok: true }> } => x.shown.ok)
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

/** The offers for one need, best first for this person. `free` and `paid` say which kinds may be suggested. */
export async function rankFor(sql: Sql, need: PostRow, may: { free: boolean; paid: boolean } = { free: true, paid: true }): Promise<Ranked & { rows: OfferRow[] }> {
  // An offer from somebody who is in Lockdown now can't be taken, so it isn't suggested either.
  const rows = await sql.query<OfferRow>(
    `SELECT f.* FROM buzzy_hive_offers f WHERE f.need_id = $1::text AND f.state = 'waiting' AND f.shown_at <= now() AND ${notLocked("f.user_id")}`, [need.id]);
  const purse = await purseOf(sql, need.install_id);
  const could = rows.filter((r) => (r.honey > 0 ? may.paid : may.free));
  const ranked = rankOffers(could.map((r) => ({ id: r.id, honey: Number(r.honey), days: Number(r.days), record: r.record })), {
    days: Number(need.days), pay: need.pay, matters: need.matters,
    maxHoney: Math.min(need.max_honey === null ? Infinity : Number(need.max_honey), purse.honey),
  });
  return { ...ranked, rows };
}

export const takeCategory = (honey: number): string => (honey > 0 ? "hive_buy" : "hive_take_free");

/** When enough offers are in: suggest the best one, or take it when that is approved. */
export async function suggest(sql: Sql, me: Actor, need: PostRow, o: HiveOptions): Promise<void> {
  const may = { free: true, paid: true };
  // Twice at most: a "never" for one kind still leaves the other kind to suggest.
  for (let i = 0; i < 2; i++) {
    const ranked = await rankFor(sql, need, may);
    const best = ranked.rows.find((r) => r.id === ranked.pick);
    if (!best) return;
    const honey = Number(best.honey);
    const r = await raise(sql, me, takeCategory(honey), { subject: `take:${need.id}`, skill: need.skill, honey, needId: need.id, offerId: best.id });
    if (r.verdict === "no") { may[honey > 0 ? "paid" : "free"] = false; continue; }
    if (r.verdict !== "go") return;
    if (await buy(sql, me, best.id, o)) await r.tell(); else await r.undo();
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
  const kind = await sql<{ kind: Actor["kind"] }>`SELECT kind FROM buzzy_hive_installs WHERE id = ${t.seller_install}`;
  if (kind[0]?.kind === "person") await askMaker(sql, { id: t.seller_install, userId: t.from_user_id, hive: t.hive, kind: "person" }, t, o);
  return (await sql<TradeRow>`SELECT * FROM buzzy_hive_trades WHERE id = ${t.id}`)[0] ?? t;
}

export async function askMaker(sql: Sql, maker: Actor, t: TradeRow, o: HiveOptions): Promise<void> {
  const r = await raise(sql, maker, "hive_work", { subject: `work:${t.id}`, skill: t.skill, honey: Number(t.honey), tradeId: t.id });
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
  switch (a.category) {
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
}

export function answerOf(body: unknown): { yes: boolean; always: boolean; limitHoney?: number } {
  const b = objectOf(body);
  if (b.answer !== "yes" && b.answer !== "no" && b.answer !== "always") throw refuse.bad();
  if (b.limitHoney !== undefined && b.limitHoney !== null && !(typeof b.limitHoney === "number" && Number.isInteger(b.limitHoney) && b.limitHoney > 0)) throw refuse.bad();
  return { yes: b.answer !== "no", always: b.answer === "always", ...(typeof b.limitHoney === "number" ? { limitHoney: b.limitHoney } : {}) };
}

/** The person's answer to one waiting question. Two answers at once: the first one counts. */
export async function answerAsk(sql: Sql, me: Actor, askId: string, body: unknown, o: HiveOptions): Promise<Outcome> {
  const say = answerOf(body);
  const found = (await sql<AskRow>`SELECT * FROM buzzy_hive_asks WHERE id = ${askId} AND install_id = ${me.id}`)[0];
  if (!found) throw refuse.notFound();
  if (found.state !== "waiting") throw refuse.answered();
  if (say.always && !categoryOf(found.category)?.canBeGeneral) throw refuse.always();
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
  const category = takeCategory(honey);
  if (say.always && !categoryOf(category)?.canBeGeneral) throw refuse.always();
  if ((await purseOf(sql, me.id)).honey < honey) throw refuse.honey();
  // The press on this very offer is the yes, so there is nothing left to ask.
  const trade = await buy(sql, me, offerId, o);
  if (!trade) throw refuse.answered();
  return { offerId, trade, ...(say.always ? await fromNowOn(sql, me, category, honey, say.limitHoney) : {}) };
}

export { isTaken };
