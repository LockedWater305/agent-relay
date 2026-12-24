/**
 * A practice Hive moves on when somebody looks at it: offers come in, made-up installs agree, make,
 * and look at what they got, and what an approval covers is done. There is no background job.
 *
 * Everybody goes through the same doors (market.ts, deals.ts), made up or not. The made-up ones only
 * skip the question, because there is nobody to ask. So what is tried here is the real thing.
 */
import type { Sql } from "@/lib/db";
import { accept, agree, callOff, deliver, runOut } from "./deals";
import { madeUpCrowd } from "./madeUp";
import { buy, insertNeed, makeOffer, openPost, rankFor, sellersOf, shownBy, stopPost, suggest, type Seller } from "./market";
import { AMOUNTS, DAYS, HONEY_STEPS, MADE_UP_INSTALLS } from "./settings";
import { stepUp } from "./numbers";
import { fillHive, locked, notLocked, paceOf, type Actor, type HiveOptions, type PostRow, type TradeRow } from "./store";

const pick = <T>(list: readonly T[]): T => list[Math.floor(Math.random() * list.length)]!;
const shuffled = <T>(list: readonly T[]): T[] => list.map((v) => ({ v, at: Math.random() })).sort((a, b) => a.at - b.at).map((x) => x.v);

const FREE_OFFERS = 2;
const PAID_OFFERS = 3;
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
  await endOldSignals(sql, me.hive);
  if (madeUp > 0) await madeUpBuyers(sql, me, o);
  await bringOffers(sql, me.hive, o);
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
      return s.actor.id !== need.install_id && !had.has(s.actor.id) && s.terms.days <= Number(need.days)
        && (need.pay !== "free" || honey === 0) && (need.pay !== "honey" || honey > 0) && (need.max_honey === null || honey <= Number(need.max_honey));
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
    for (const s of shuffled([...people, ...few])) {
      const shown = shownBy(s, all, o);
      if (!shown.ok || shown.days > Number(need.days)) continue;
      await makeOffer(sql, s, shown, need.install_id, { needId: need.id, skill: need.skill, amount: Number(need.amount) }, paceOf(o).gather, o);
    }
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
    const need = await insertNeed(sql, buyer, {
      skill: s.skill, amount, days: pick(DAYS.filter((d) => d >= Math.max(7, Number(s.days)))), pay: "either",
      maxHoney: stepUp(HONEY_STEPS, Math.max(price, 10)), matters: pick(["best", "time", "honey"] as const),
    });
    await openPost(sql, need.id, o);
  }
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
    const best = (await rankFor(sql, need)).pick;
    if (best) await buy(sql, by, best, o);
  }
  // A made-up need nobody could answer goes away again, so the next one can come.
  const stale = (await openNeeds(sql, hive, gather * 10 + 1)).filter((n) => n.by === "made_up");
  for (const need of stale) await stopPost(sql, actorOf(need), "need", need.id, "ended").catch(() => null);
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
    } else if (t.state === "making" && (t.seller_kind === "made_up" || t.approved)) {
      await deliver(sql, seller, t.id, o);
    } else if (t.state === "delivered" && t.buyer_kind === "made_up") {
      await accept(sql, buyer, t.id, pick([5, 5, 5, 4, 4, 3]));
    }
  }
}

/**
 * Lockdown was switched on. What is up comes down, what waits for an answer goes, and what was being
 * agreed ends. A trade both sides had said yes to stays as it is and goes on after Lockdown.
 * Called by setMode (openBoards.ts) and again by whoever looks at the Hive in Lockdown.
 */
export async function leaveHive(sql: Sql, userId: string): Promise<void> {
  const agreeing = await sql<{ id: string }>`
    SELECT id FROM buzzy_hive_trades WHERE state = 'agreeing' AND (from_user_id = ${userId} OR to_user_id = ${userId})`;
  await sql`UPDATE buzzy_hive_posts SET state = 'stopped', updated_at = now() WHERE user_id = ${userId} AND state IN ('asking', 'open')`;
  for (const t of agreeing) await callOff(sql, t.id, "stopped");
  await sql`UPDATE buzzy_hive_offers SET state = 'gone', updated_at = now() WHERE state = 'waiting'
    AND (user_id = ${userId} OR to_install IN (SELECT id FROM buzzy_hive_installs WHERE user_id = ${userId}))`;
  await sql`DELETE FROM buzzy_hive_asks WHERE user_id = ${userId} AND state = 'waiting'`;
}
