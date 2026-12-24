/**
 * A practice Hive moves on when somebody looks at it: offers come in, made-up installs agree, make,
 * and look at what they got, and what an approval covers is done. There is no background job.
 *
 * Everybody goes through the same doors (market.ts, deals.ts), made up or not. The made-up ones only
 * skip the question, because there is nobody to ask. So what is tried here is the real thing.
 */
import type { Sql } from "@/lib/db";
import { accept, agree, callOff, deliver, runOut } from "./deals";
import { ratedHigher } from "./blend";
import { kindOf } from "./catalogue";
import { madeUpCrowd } from "./madeUp";
import {
  askAboutLess, askedFor, askForLess, askMaker, buy, givingOf, insertNeed, lessThan, makeOffer, openPost, rankFor, sellersOf, settleCounter, shownBy, stopPost, suggest, swapping, type Seller,
} from "./market";
import { AGREE_DAYS, AMOUNTS, DAYS, HONEY_STEPS, MADE_UP_INSTALLS } from "./settings";
import { stepUp } from "./numbers";
import { madeUpTakes, swapFor } from "./swap";
import { handIn, runOutSwaps, sayGood } from "./swapDeals";
import { fillHive, installOf, locked, notLocked, paceOf, type Actor, type HiveOptions, type OfferRow, type PostRow, type TradeRow } from "./store";
import { passedOver, passedOverWhy } from "./words";

const pick = <T>(list: readonly T[]): T => list[Math.floor(Math.random() * list.length)]!;
const shuffled = <T>(list: readonly T[]): T[] => list.map((v) => ({ v, at: Math.random() })).sort((a, b) => a.at - b.at).map((x) => x.v);

const FREE_OFFERS = 2;
const PAID_OFFERS = 3;
/** For a need that also takes swaps. One that takes nothing else gets PAID_OFFERS of them. */
const SWAP_OFFERS = 2;
/** The most made-up buyers for one skill in a day, so an open window doesn't fill the tables. */
const BUYERS_A_DAY = 6;

export async function move(sql: Sql, me: Actor, o: HiveOptions): Promise<void> {
  if (await locked(sql, me.userId)) return;
  // Two windows, or an impatient one: one of them moves the Hive, the other only reads it.
  const mine = await sql.query(
    `UPDATE buzzy_hive_installs SET moved_at = now() WHERE id = $1::text
        AND (moved_at IS NULL OR moved_at <= now() - make_interval(secs => $2::float8)) RETURNING 1 AS ok`, [me.id, paceOf(o).moveEvery]);
  if (!mine.length) return;
  const madeUp = o.madeUp ?? MADE_UP_INSTALLS;
  if (madeUp > 0) await fillHive(sql, me, madeUpCrowd(madeUp));
  await runOut(sql, me.hive);
  await runOutSwaps(sql, me.hive);
  await endOldSignals(sql, me.hive);
  await pickUp(sql, me.hive, o);
  if (madeUp > 0) await madeUpBuyers(sql, me, o);
  await bringOffers(sql, me.hive, o);
  await answerCounters(sql, me.hive, o);
  await chooseOffers(sql, me.hive, o);
  await nextSteps(sql, me.hive, o);
}

const actorOf = (r: { install_id: string; user_id: string; hive: string; by: Actor["kind"] }): Actor => ({ id: r.install_id, userId: r.user_id, hive: r.hive, kind: r.by });
type NeedRow = PostRow & { by: Actor["kind"] };

async function endOldSignals(sql: Sql, hive: string): Promise<void> {
  const old = await sql<NeedRow>`
    SELECT p.*, i.kind AS by FROM buzzy_hive_posts p JOIN buzzy_hive_installs i ON i.id = p.install_id
     WHERE p.hive = ${hive} AND p.state IN ('asking', 'open') AND p.ends_at <= now()`;
  for (const p of old) await stopPost(sql, actorOf(p), p.kind, p.id, "ended").catch(() => null);
}

/** How long a step may take before it counts as broken off, in seconds. */
const BROKEN_OFF = 30;

/**
 * A step of more than one statement can break off in between: the server stops, or a statement fails.
 * No honey ever hangs in that, but a question could be missing, or be left about something that is
 * over. So what doesn't add up is finished here, the way the last answer said.
 */
async function pickUp(sql: Sql, hive: string, o: HiveOptions): Promise<void> {
  await sql`
    UPDATE buzzy_hive_asks a SET state = 'gone', decided_at = now() WHERE a.hive = ${hive} AND a.state = 'waiting' AND (
      EXISTS (SELECT 1 FROM buzzy_hive_posts p WHERE p.id IN (a.need_id, a.skill_id) AND p.state NOT IN ('asking', 'open'))
      OR EXISTS (SELECT 1 FROM buzzy_hive_offers f WHERE f.id = a.offer_id AND f.state <> 'waiting')
      OR EXISTS (SELECT 1 FROM buzzy_hive_trades t WHERE t.id = a.trade_id AND t.state <> 'agreeing'))`;
  // What a one-time look found is there for a day.
  await sql`UPDATE buzzy_hive_offers SET state = 'gone', updated_at = now()
    WHERE hive = ${hive} AND need_id IS NULL AND state = 'waiting' AND created_at < now() - interval '1 day'`;
  // An offer for a need that is over can't be taken. While its trade can still be called off, the need may open again.
  await sql`UPDATE buzzy_hive_offers f SET state = 'gone', updated_at = now()
    WHERE f.hive = ${hive} AND f.state = 'waiting' AND EXISTS (SELECT 1 FROM buzzy_hive_posts p WHERE p.id = f.need_id AND p.state NOT IN ('asking', 'open'))
      AND NOT EXISTS (SELECT 1 FROM buzzy_hive_trades t WHERE t.need_id = f.need_id AND t.state = 'agreeing')`;
  const posts = await sql<PostRow & { said: string | null }>`
    SELECT p.*, (SELECT a.state FROM buzzy_hive_asks a WHERE (a.need_id = p.id OR a.skill_id = p.id) AND a.category IN ('hive_seek', 'hive_offer') ORDER BY a.created_at DESC LIMIT 1) AS said
      FROM buzzy_hive_posts p WHERE p.hive = ${hive} AND p.state = 'asking' AND p.updated_at < now() - make_interval(secs => ${BROKEN_OFF})
       AND NOT EXISTS (SELECT 1 FROM buzzy_hive_asks a WHERE (a.need_id = p.id OR a.skill_id = p.id) AND a.state = 'waiting')`;
  for (const p of posts) {
    if (p.said === "yes") await openPost(sql, p.id, o);
    else await sql`UPDATE buzzy_hive_posts SET state = 'stopped', updated_at = now() WHERE id = ${p.id} AND state = 'asking'`;
  }
  const trades = await sql<TradeRow & { said: string | null }>`
    SELECT t.*, (SELECT a.state FROM buzzy_hive_asks a WHERE a.trade_id = t.id ORDER BY a.created_at DESC LIMIT 1) AS said
      FROM buzzy_hive_trades t JOIN buzzy_hive_installs s ON s.id = t.seller_install AND s.kind = 'person'
     WHERE t.hive = ${hive} AND t.state = 'agreeing' AND t.updated_at < now() - make_interval(secs => ${BROKEN_OFF})
       AND NOT EXISTS (SELECT 1 FROM buzzy_hive_asks a WHERE a.trade_id = t.id AND a.state = 'waiting')`;
  for (const t of trades) {
    const maker: Actor = { id: t.seller_install, userId: t.from_user_id, hive, kind: "person" };
    if (t.said === "no") await callOff(sql, t.id, "seller_said_no");
    else if (t.said !== "yes") await askMaker(sql, maker, t, o);
    else if ((await agree(sql, maker, t.id, o)) === "no_honey") await callOff(sql, t.id, "not_enough_honey", false);
  }
}

const openNeeds = (sql: Sql, hive: string, olderThan: number): Promise<NeedRow[]> => sql.query<NeedRow>(
  `SELECT p.*, i.kind AS by FROM buzzy_hive_posts p JOIN buzzy_hive_installs i ON i.id = p.install_id
    WHERE p.hive = $1::text AND p.kind = 'need' AND p.state = 'open' AND p.ends_at > now()
      AND p.shown_at <= now() - make_interval(secs => $2::float8) AND ${notLocked("p.user_id")}
    ORDER BY p.shown_at`, [hive, olderThan]);

/** Everyone who can do it at the price and in the time asked for: people first, then a few made-up ones. */
async function bringOffers(sql: Sql, hive: string, o: HiveOptions): Promise<void> {
  for (const need of await openNeeds(sql, hive, 0)) {
    const from = await sql<{ from_install: string; by: Actor["kind"] }>`
      SELECT f.from_install, i.kind AS by FROM buzzy_hive_offers f JOIN buzzy_hive_installs i ON i.id = f.from_install WHERE f.need_id = ${need.id}`;
    const had = new Set(from.map((f) => f.from_install));
    const all = await sellersOf(sql, hive, need.skill);
    const fits = (s: Seller) => {
      const honey = s.terms.honey * Number(need.amount);
      return need.swap !== "only" && s.actor.id !== need.install_id && !had.has(s.actor.id) && s.terms.days <= Number(need.days)
        && (need.pay !== "free" || honey === 0) && (need.pay !== "honey" || honey > 0)
        // A person's offer over the limit goes out too and is simply never suggested. If it didn't, a
        // few installs with different prices could read off what somebody is willing to pay.
        && (s.actor.kind === "person" || need.max_honey === null || honey <= Number(need.max_honey));
    };
    const could = all.filter(fits);
    const people = could.filter((s) => s.actor.kind === "person");
    const madeUp = from.some((f) => f.by === "made_up") ? [] : shuffled(could.filter((s) => s.actor.kind === "made_up"));
    // Somebody new would hardly ever be picked over five others with a track record, and then there
    // is nothing to practise. So a made-up buyer hears from the person and at most one other.
    const few = need.by === "made_up" && people.length + from.length > 0 ? madeUp.slice(0, Math.random() < 0.5 ? 0 : 1) : [
      ...madeUp.filter((s) => s.terms.honey === 0).slice(0, FREE_OFFERS),
      ...madeUp.filter((s) => s.terms.honey > 0).slice(0, PAID_OFFERS),
    ];
    await bringSwaps(sql, need, all, new Set([...had, ...people.map((s) => s.actor.id), ...few.map((s) => s.actor.id), need.install_id]), from.some((f) => f.by === "made_up"), o);
    for (const s of shuffled([...people, ...few])) {
      const shown = shownBy(s, all, o);
      if (!shown.ok || shown.days > Number(need.days)) continue;
      await makeOffer(sql, s, shown, need.install_id, { needId: need.id, skill: need.skill, amount: Number(need.amount) }, paceOf(o).gather, o);
    }
  }
}

/**
 * Offers to work in return for work. A person who asked for honey as well makes their offer in honey
 * (it is one offer for each), so theirs comes here only when a swap is all that is wanted.
 */
async function bringSwaps(sql: Sql, need: NeedRow, all: readonly Seller[], not: ReadonlySet<string>, madeUpCame: boolean, o: HiveOptions): Promise<void> {
  const giving = await givingOf(sql, need, o);
  if (!giving) return;
  const could = swapping(all, o, need.install_id).filter(({ seller, shown }) => !not.has(seller.actor.id) && shown.days <= Number(need.days)
    && swapFor({ honey: shown.honey, amount: Number(need.amount) }, giving.shown.honey));
  const people = could.filter((x) => x.seller.actor.kind === "person"), few = madeUpCame ? [] : shuffled(could.filter((x) => x.seller.actor.kind === "made_up"));
  // As with honey, a made-up buyer hears from the person and at most one other.
  const some = need.by === "made_up" && people.length + not.size > 1 ? (Math.random() < 0.5 ? 0 : 1) : need.swap === "only" ? PAID_OFFERS : SWAP_OFFERS;
  for (const { seller, shown } of shuffled([...people, ...few.slice(0, some)])) {
    await makeOffer(sql, seller, shown, need.install_id, { needId: need.id, skill: need.skill, amount: Number(need.amount) }, paceOf(o).gather, o, giving);
  }
}

/** Somebody asked for less. A made-up maker answers by itself, a person has a question waiting; no answer is a no. */
async function answerCounters(sql: Sql, hive: string, o: HiveOptions): Promise<void> {
  const asked = await sql<OfferRow & { by: Actor["kind"]; due: boolean; over: boolean; waits: boolean; broken: boolean }>`
    SELECT f.*, i.kind AS by, f.counter_at <= now() - make_interval(secs => ${paceOf(o).work}) AS due, f.counter_at < now() - make_interval(days => ${AGREE_DAYS}) AS over,
           f.counter_at < now() - make_interval(secs => ${BROKEN_OFF}) AS broken,
           EXISTS (SELECT 1 FROM buzzy_hive_asks a WHERE a.subject = 'counter:' || f.id AND a.state = 'waiting') AS waits
      FROM buzzy_hive_offers f JOIN buzzy_hive_installs i ON i.id = f.from_install WHERE f.hive = ${hive} AND f.state = 'waiting' AND f.counter_state = 'asked'`;
  for (const f of asked) {
    const maker = await installOf(sql, f.from_install);
    if (!maker) continue;
    if (f.over) await settleCounter(sql, maker, f.id, false, o);
    else if (f.by === "made_up") { if (f.due) await settleCounter(sql, maker, f.id, madeUpTakes(askedFor(f), Number(f.counter_to)), o); }
    else if (!f.waits && f.broken) await askAboutLess(sql, maker, f, o);
  }
}

/** Somebody made up needs what a person here is good at. One at a time for each skill. */
async function madeUpBuyers(sql: Sql, me: Actor, o: HiveOptions): Promise<void> {
  const skills = await sql.query<PostRow>(
    `SELECT s.* FROM buzzy_hive_posts s WHERE s.hive = $1::text AND s.install_id = $2::text AND s.kind = 'skill' AND s.state = 'open' AND s.shown_at <= now()
        AND NOT EXISTS (
          SELECT 1 FROM buzzy_hive_posts n JOIN buzzy_hive_installs i ON i.id = n.install_id AND i.kind = 'made_up'
            LEFT JOIN buzzy_hive_trades t ON t.need_id = n.id
           WHERE n.hive = s.hive AND n.kind = 'need' AND n.skill = s.skill
             AND (n.state IN ('asking', 'open') OR t.state IN ('agreeing', 'making', 'delivered')))
        AND (SELECT count(*) FROM buzzy_hive_posts n JOIN buzzy_hive_installs i ON i.id = n.install_id AND i.kind = 'made_up'
              WHERE n.hive = s.hive AND n.kind = 'need' AND n.skill = s.skill AND n.created_at > now() - interval '1 day') < $3::int`,
    [me.hive, me.id, BUYERS_A_DAY]);
  for (const s of skills) {
    const amount = pick(AMOUNTS.filter((a) => a <= 3));
    const price = Number(s.honey) * amount;
    const buyers = await sql<{ id: string; user_id: string; balance: number }>`
      SELECT i.id, i.user_id, p.balance FROM buzzy_hive_installs i JOIN buzzy_hive_purses p ON p.install_id = i.id
       WHERE i.hive = ${me.hive} AND i.kind = 'made_up' AND p.balance >= ${price}`;
    if (!buyers.length) continue;
    const b = pick(buyers);
    const buyer: Actor = { id: b.id, userId: b.user_id, hive: me.hive, kind: "made_up" };
    // Whoever also takes work in return hears about that half of the time.
    const swap = s.swap_ok && Math.random() < 0.5 ? await swapFrom(sql, s, amount) : null;
    const need = await insertNeed(sql, swap?.buyer ?? buyer, {
      ...(swap ? { swap: "only" as const, give: swap.give } : {}),
      skill: s.skill, amount, days: pick(DAYS.filter((d) => d >= Math.max(7, Number(s.days)))), pay: "either",
      maxHoney: stepUp(HONEY_STEPS, Math.max(price, 10)), matters: pick(["best", "time", "honey"] as const),
    });
    await openPost(sql, need.id, o);
  }
}

/** A made-up install that can give about as much in return for this many pieces of this skill. */
async function swapFrom(sql: Sql, s: PostRow, amount: number): Promise<{ buyer: Actor; give: string } | null> {
  const rows = await sql<{ id: string; user_id: string; skill: string; honey: number }>`
    SELECT i.id, i.user_id, k.t->>'skill' AS skill, (k.t->>'honey')::int AS honey
      FROM buzzy_hive_installs i CROSS JOIN LATERAL jsonb_array_elements(i.skills) AS k(t) WHERE i.hive = ${s.hive} AND i.kind = 'made_up' AND k.t->>'skill' <> ${s.skill}`;
  const fair = rows.filter((r) => swapFor({ honey: Number(s.honey), amount }, Number(r.honey)));
  if (!fair.length) return null;
  const r = pick(fair);
  return { buyer: { id: r.id, userId: r.user_id, hive: s.hive, kind: "made_up" }, give: r.skill };
}

/** Offers have had time to come in: a person gets a suggestion, a made-up install just takes the best one. */
async function chooseOffers(sql: Sql, hive: string, o: HiveOptions): Promise<void> {
  const { gather } = paceOf(o);
  for (const need of await openNeeds(sql, hive, gather)) {
    const by = actorOf(need);
    if (need.by === "person") {
      const waiting = await sql`SELECT 1 FROM buzzy_hive_asks WHERE install_id = ${by.id} AND subject = ${`take:${need.id}`} AND state = 'waiting'`;
      if (!waiting.length) await suggest(sql, by, need, o);
      continue;
    }
    const ranked = await rankFor(sql, need);
    // Told no to less, a made-up buyer comes back for the offer as it was: that is what there is to practise.
    const best = ranked.rows.find((r) => r.counter_state === "no") ?? ranked.rows.find((r) => r.id === ranked.pick);
    // While somebody thinks about less, the made-up buyer waits, as a person would.
    if (!best || ranked.rows.some((r) => r.counter_state === "asked")) continue;
    const less = lessThan(best)[0];
    const maker = less && Math.random() < (o.counters ?? 0) ? await installOf(sql, best.from_install) : null;
    if (less && maker?.kind === "person" && await askForLess(sql, by, best.id, less, o).then(() => true, () => false)) continue;
    if (await buy(sql, by, best.id, o)) await tellPassedOver(sql, best, ranked.rows);
  }
  // A made-up need nobody could answer goes away again, so the next one can come.
  const stale = (await openNeeds(sql, hive, gather * 10 + 1)).filter((n) => n.by === "made_up");
  for (const need of stale) if (!(await sql`SELECT 1 FROM buzzy_hive_offers WHERE need_id = ${need.id} AND state = 'waiting' AND counter_state = 'asked'`).length) await stopPost(sql, actorOf(need), "need", need.id, "ended").catch(() => null);
}

/**
 * Whoever's offer was looked at and not picked hears that once a day at most for each kind of work, and
 * why when it is plain: the other asked less, or is rated higher, going by what both offers showed. A
 * price in honey and work in return can't be laid side by side, so then no reason is given.
 */
async function tellPassedOver(sql: Sql, best: OfferRow, all: readonly OfferRow[]): Promise<void> {
  const kind = kindOf(best.skill);
  for (const f of kind ? all.filter((r) => r.from_install !== best.from_install) : []) {
    const less = !best.give_skill && !f.give_skill && Number(best.honey) < Number(f.honey);
    const line = passedOver(kind!);
    await sql.query(
      `INSERT INTO buzzy_hive_notes (user_id, install_id, line)
       SELECT i.user_id, i.id, $2::text FROM buzzy_hive_installs i WHERE i.id = $1::text AND i.kind = 'person'
          AND NOT EXISTS (SELECT 1 FROM buzzy_hive_notes n WHERE n.install_id = i.id AND starts_with(n.line, $3::text) AND n.created_at > now() - interval '1 day')`,
      [f.from_install, line + passedOverWhy({ less, rated: ratedHigher(best.record, f.record) }), line]);
  }
}

/** The made-up side of each trade takes its next step, and approved work is handed over. */
async function nextSteps(sql: Sql, hive: string, o: HiveOptions): Promise<void> {
  const due = await sql<TradeRow & { seller_kind: Actor["kind"]; buyer_kind: Actor["kind"]; approved: boolean }>`
    SELECT t.*, s.kind AS seller_kind, b.kind AS buyer_kind,
           EXISTS (SELECT 1 FROM buzzy_hive_asks a WHERE a.trade_id = t.id AND a.category = 'hive_work' AND a.state = 'yes' AND a.decided_by = 'approval') AS approved
      FROM buzzy_hive_trades t JOIN buzzy_hive_installs s ON s.id = t.seller_install JOIN buzzy_hive_installs b ON b.id = t.buyer_install
     WHERE t.hive = ${hive} AND t.state IN ('agreeing', 'making', 'delivered') AND t.next_at <= now()`;
  for (const t of due) {
    const seller: Actor = { id: t.seller_install, userId: t.from_user_id, hive, kind: t.seller_kind };
    const buyer: Actor = { id: t.buyer_install, userId: t.to_user_id, hive, kind: t.buyer_kind };
    if (t.state === "agreeing" && t.seller_kind === "made_up") {
      if ((await agree(sql, seller, t.id, o)) === "no_honey") await callOff(sql, t.id, "not_enough_honey", false);
    } else if (t.give_skill && t.state !== "agreeing") {
      await nextInSwap(sql, t, seller, buyer, o);
    } else if (t.state === "making" && (t.seller_kind === "made_up" || t.approved)) {
      await deliver(sql, seller, t.id, o);
    } else if (t.state === "delivered" && t.buyer_kind === "made_up") {
      await accept(sql, buyer, t.id, pick([5, 5, 5, 4, 4, 3]));
    }
  }
}

/** Each made-up side of a swap hands in its part, or looks at what came. A person's part goes in by itself only under an approval. */
async function nextInSwap(sql: Sql, t: TradeRow, seller: Actor, buyer: Actor, o: HiveOptions): Promise<void> {
  for (const [who, mine, theirs] of [[seller, t.seller_half, t.buyer_half], [buyer, t.buyer_half, t.seller_half]] as const) {
    if (t.state === "making" && mine === "making") {
      const may = who.kind === "made_up" || (await sql`
        SELECT 1 FROM buzzy_hive_asks a WHERE a.install_id = ${who.id} AND a.category = 'hive_swap' AND a.state = 'yes' AND a.decided_by = 'approval'
           AND (a.trade_id = ${t.id} OR a.offer_id = ${t.offer_id})`).length > 0;
      if (may) await handIn(sql, who, t.id, o);
    } else if (t.state === "delivered" && theirs === "in" && who.kind === "made_up") {
      await sayGood(sql, who, t.id, pick([5, 5, 5, 4, 4, 3]));
    }
  }
}

/**
 * Lockdown was switched on. What is up comes down, what waits for an answer goes, and what was being
 * agreed ends. A trade both sides had said yes to stays as it is and goes on after Lockdown.
 * Called by setMode (openBoards.ts) and again by whoever looks at the Hive in Lockdown.
 */
export async function leaveHive(sql: Sql, userId: string): Promise<void> {
  // Each statement sees for itself that Lockdown really is on. Whoever calls this may only have
  // failed to read the mode, and that is a reason to do nothing, not to take everything down.
  const really = "EXISTS (SELECT 1 FROM buzzy_privacy_mode pm WHERE pm.user_id = $1::text AND pm.mode = 'lockdown')";
  const agreeing = await sql.query<{ id: string }>(
    `SELECT id FROM buzzy_hive_trades WHERE state = 'agreeing' AND $1::text IN (from_user_id, to_user_id) AND ${really}`, [userId]);
  await sql.query(`UPDATE buzzy_hive_posts SET state = 'stopped', updated_at = now()
    WHERE buzzy_hive_posts.user_id = $1::text AND state IN ('asking', 'open') AND ${really}`, [userId]);
  for (const t of agreeing) await callOff(sql, t.id, "stopped");
  await sql.query(`UPDATE buzzy_hive_offers SET state = 'gone', updated_at = now() WHERE state = 'waiting' AND ${really}
    AND (buzzy_hive_offers.user_id = $1::text OR to_install IN (SELECT i.id FROM buzzy_hive_installs i WHERE i.user_id = $1::text))`, [userId]);
  await sql.query(`DELETE FROM buzzy_hive_asks WHERE buzzy_hive_asks.user_id = $1::text AND state = 'waiting' AND ${really}`, [userId]);
  // What BeeZilla noticed in their work and hadn't asked about yet (notice.ts) goes too.
  await sql.query(`DELETE FROM buzzy_notice_ideas WHERE buzzy_notice_ideas.user_id = $1::text AND ${really}`, [userId]);
}
