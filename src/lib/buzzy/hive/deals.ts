/**
 * From a yes to a finished trade, and the made-up honey that goes with it.
 *
 *   agreeing   the buyer said yes, the maker hasn't answered
 *   making     both said yes: the honey is set aside, out of the buyer's purse and in nobody's
 *   delivered  the work is there, the buyer looks at it
 *   done       the honey goes to the maker, less BeeZilla's part
 *   returned   the buyer sent it back, and the honey with it
 *   called_off it ended before any honey was set aside
 *
 * A swap (a trade with a give_skill) begins here too, with takeOffer and agree. From there it has two
 * parts and goes by the rules in swap.ts, which swapDeals.ts carries out: deliver, accept and
 * giveItBack leave it alone.
 *
 * Every move is one statement, because there is no transaction to hold open (src/lib/db.ts). It
 * locks the trade, checks that it is still where it should be and that neither side is in Lockdown,
 * and only then moves the honey and writes the line. So a step that is tried twice, or by two at
 * once, happens once, and in Lockdown nothing moves: the trade stays as it is until Lockdown is off.
 *
 * The honey is made up. This file knows nothing of the Honey wallet, and the tables refuse anything
 * that isn't made up (migration 0104).
 */
import type { Sql } from "@/lib/db";
import { kindOf } from "./catalogue";
import { AGREE_DAYS, BEE_CUT_BP, LOOK_AT_DAYS } from "./settings";
import { freshId, oneTimeNumber } from "./numbers";
import { again, isTaken, notLocked, paceOf, type Actor, type HiveOptions, type TradeRow } from "./store";
import type { Split } from "./types";
import { offerTitle, PRACTICE_NOTE } from "./words";

/** The maker gets what is left after BeeZilla's part, so nothing is lost in rounding. */
export function splitOf(honey: number, cutBp = BEE_CUT_BP): Split {
  const platform = Math.floor((honey * cutBp) / 10_000);
  return { maker: honey - platform, platform };
}

/** A made-up side takes its next step after about this long: never at the same beat. */
const SOON = `now() + make_interval(secs => $2::float8 * (0.5 + random()))`;

export type Took = { trade: TradeRow } | { refused: "answered" | "not_now" };

/** The buyer's yes to one offer. Nothing is set aside yet: the maker still has to agree. */
export async function takeOffer(sql: Sql, buyer: Actor, offerId: string, o: HiveOptions): Promise<Took> {
  const priced = await sql<{ honey: number }>`SELECT honey FROM buzzy_hive_offers WHERE id = ${offerId} AND to_install = ${buyer.id}`;
  if (!priced.length) return { refused: "not_now" };
  const s = splitOf(Number(priced[0]!.honey));
  try {
    const rows = await again(() => sql.query<TradeRow>(
      `WITH up AS (
         -- Held first, so a need that is being stopped right now is either stopped or bought for.
         SELECT id FROM buzzy_hive_posts WHERE id = (SELECT need_id FROM buzzy_hive_offers WHERE id = $1::text) AND state = 'open' FOR UPDATE),
       o AS (
         UPDATE buzzy_hive_offers SET state = 'yes', updated_at = now()
          WHERE id = $1::text AND to_install = $3::text AND state = 'waiting'
            -- The price that was split. It can come down in this very moment (counter.ts).
            AND honey = $12::int
            AND (need_id IS NULL OR EXISTS (SELECT 1 FROM up))
            AND ${notLocked("buzzy_hive_offers.user_id, $4::text")}
          RETURNING *),
       n AS (
         UPDATE buzzy_hive_posts SET state = 'closed', updated_at = now() WHERE id = (SELECT need_id FROM o) RETURNING id)
       INSERT INTO buzzy_hive_trades (id, hive, from_user_id, to_user_id, seller_install, buyer_install, offer_id, need_id,
              skill_id, skill, amount, days, honey, maker_honey, bee_honey,
              buyer_user_number, buyer_install_number, seller_user_number, seller_install_number, next_at,
              give_skill, give_amount, give_days, give_record, give_skill_id, seller_half, buyer_half)
       SELECT $5::text, o.hive, o.user_id, $4::text, o.from_install, o.to_install, o.id, o.need_id,
              o.skill_id, o.skill, o.amount, o.days, o.honey, $6::int, $7::int, $8::text, $9::text, $10::text, $11::text, ${SOON},
              o.give_skill, o.give_amount, o.give_days, o.give_record, o.give_skill_id,
              CASE WHEN o.give_skill IS NOT NULL THEN 'making' END, CASE WHEN o.give_skill IS NOT NULL THEN 'making' END
         FROM o
       RETURNING *`,
      [offerId, paceOf(o).work, buyer.id, buyer.userId, freshId("tr"), s.maker, s.platform,
        oneTimeNumber(), oneTimeNumber(), oneTimeNumber(), oneTimeNumber(), Number(priced[0]!.honey)]));
    if (rows[0]) return { trade: rows[0] };
    return { refused: "not_now" };
  } catch (e) {
    // Another offer for the same need was taken a moment earlier, and this whole step was undone.
    if (isTaken(e)) return { refused: "answered" };
    throw e;
  }
}

/** The maker's yes. The honey is set aside in the same statement, or nothing happens at all. */
export async function agree(sql: Sql, seller: Actor, tradeId: string, o: HiveOptions): Promise<TradeRow | "no_honey" | null> {
  const rows = await again(() => sql.query<TradeRow>(
    `WITH t AS (
       SELECT * FROM buzzy_hive_trades WHERE id = $1::text AND seller_install = $3::text AND state = 'agreeing'
          AND ${notLocked("from_user_id, to_user_id")} FOR UPDATE),
     p AS (
       UPDATE buzzy_hive_purses b SET balance = b.balance - t.honey, held = b.held + t.honey, updated_at = now()
         FROM t WHERE b.install_id = t.buyer_install AND b.balance >= t.honey
       RETURNING b.install_id, b.user_id, b.balance),
     l AS (
       INSERT INTO buzzy_hive_honey (user_id, install_id, trade_id, delta, after, why)
       SELECT p.user_id, p.install_id, t.id, -t.honey, p.balance, 'set_aside' FROM p, t WHERE t.honey > 0),
     gone AS (
       UPDATE buzzy_hive_offers f SET state = 'gone', updated_at = now()
         FROM t, p WHERE f.need_id = t.need_id AND f.id <> t.offer_id AND f.state = 'waiting')
     UPDATE buzzy_hive_trades x SET state = 'making', updated_at = now(), agreed_at = now(), next_at = ${SOON}
       FROM t, p WHERE x.id = t.id RETURNING x.*`, [tradeId, paceOf(o).work, seller.id]));
  if (rows[0]) return rows[0];
  const why = await sql<{ short: boolean }>`
    SELECT b.balance < t.honey AS short FROM buzzy_hive_trades t JOIN buzzy_hive_purses b ON b.install_id = t.buyer_install
     WHERE t.id = ${tradeId} AND t.seller_install = ${seller.id} AND t.state = 'agreeing'`;
  return why[0]?.short ? "no_honey" : null;
}

/** It ends before any honey was set aside. The need opens again, with its other offers. */
export async function callOff(sql: Sql, tradeId: string, why: string, reopen = true): Promise<TradeRow | null> {
  const rows = await sql.query<TradeRow>(
    `WITH t AS (
       UPDATE buzzy_hive_trades SET state = 'called_off', why = $2::text, updated_at = now()
        WHERE id = $1::text AND state = 'agreeing' RETURNING *),
     f AS (UPDATE buzzy_hive_offers o SET state = 'gone', updated_at = now() FROM t WHERE o.id = t.offer_id),
     q AS (UPDATE buzzy_hive_asks a SET state = 'gone', decided_at = now() FROM t WHERE a.trade_id = t.id AND a.state = 'waiting'),
     n AS (
       UPDATE buzzy_hive_posts p SET state = 'open', slot = NULL, updated_at = now() FROM t
        WHERE $3::boolean AND p.id = t.need_id AND p.state = 'closed' AND p.ends_at > now() AND ${notLocked("p.user_id")})
     SELECT * FROM t`, [tradeId, why, reopen]);
  return rows[0] ?? null;
}

/** The work is handed over. In a practice Hive there is no work, and the delivery says so. */
export async function deliver(sql: Sql, seller: Actor, tradeId: string, o: HiveOptions): Promise<TradeRow | null> {
  const t = await sql<{ skill: string; amount: number }>`SELECT skill, amount FROM buzzy_hive_trades WHERE id = ${tradeId} AND seller_install = ${seller.id}`;
  const kind = kindOf(t[0]?.skill);
  if (!t[0] || !kind) return null;
  const delivery = { title: offerTitle(kind, Number(t[0].amount)), pieces: Number(t[0].amount), note: PRACTICE_NOTE };
  const rows = await sql.query<TradeRow>(
    `UPDATE buzzy_hive_trades SET state = 'delivered', delivery = $4::jsonb, updated_at = now(), next_at = ${SOON}
      WHERE id = $1::text AND seller_install = $3::text AND state = 'making' AND give_skill IS NULL AND ${notLocked("from_user_id, to_user_id")}
      RETURNING *`, [tradeId, paceOf(o).work, seller.id, JSON.stringify(delivery)]);
  return rows[0] ?? null;
}

/** The buyer is happy: the honey that was set aside goes to the maker, less BeeZilla's part. */
export async function accept(sql: Sql, buyer: Actor, tradeId: string, stars: number | null): Promise<TradeRow | null> {
  const rows = await again(() => sql.query<TradeRow>(
    `WITH t AS (
       SELECT * FROM buzzy_hive_trades WHERE id = $1::text AND buyer_install = $2::text AND state = 'delivered' AND give_skill IS NULL
          -- Without a purse to put it in, the honey stays set aside.
          AND (maker_honey = 0 OR EXISTS (SELECT 1 FROM buzzy_hive_purses w WHERE w.install_id = seller_install))
          AND ${notLocked("from_user_id, to_user_id")} FOR UPDATE),
     b AS (
       UPDATE buzzy_hive_purses p SET held = p.held - t.honey, updated_at = now() FROM t WHERE p.install_id = t.buyer_install),
     m AS (
       UPDATE buzzy_hive_purses p SET balance = p.balance + t.maker_honey, updated_at = now() FROM t
        WHERE p.install_id = t.seller_install AND t.maker_honey > 0 RETURNING p.install_id, p.user_id, p.balance),
     l AS (
       INSERT INTO buzzy_hive_honey (user_id, install_id, trade_id, delta, after, why)
       SELECT m.user_id, m.install_id, t.id, t.maker_honey, m.balance, 'earned' FROM m, t),
     s AS (
       UPDATE buzzy_hive_posts k SET delivered = k.delivered + t.amount, stars_sum = k.stars_sum + COALESCE($3::int, 0),
              stars_count = k.stars_count + CASE WHEN $3::int IS NULL THEN 0 ELSE 1 END, updated_at = now()
         -- Offered anew since then: the record lives on in the newest one, so a bad rating can't be left behind.
         FROM t WHERE t.skill_id IS NOT NULL AND k.id = (
           SELECT n.id FROM buzzy_hive_posts n WHERE n.install_id = t.seller_install AND n.kind = 'skill' AND n.skill = t.skill ORDER BY n.created_at DESC LIMIT 1))
     UPDATE buzzy_hive_trades x SET state = 'done', stars = $3::int, updated_at = now() FROM t WHERE x.id = t.id RETURNING x.*`,
    [tradeId, buyer.id, stars]));
  return rows[0] ?? null;
}

/**
 * When a deadline starts to count: from the trade's last step, or from the last change of either
 * side's mode. In Lockdown nobody can do anything, so the time in it isn't held against them.
 */
const MOVED = `GREATEST(updated_at, (SELECT max(pm.updated_at) FROM buzzy_privacy_mode pm WHERE pm.user_id IN (from_user_id, to_user_id)))`;

/** Not made in time: a maker who never delivers can't keep somebody's honey set aside. */
const OVERDUE = `(state = 'making' AND ${MOVED} < now() - make_interval(days => days + ${AGREE_DAYS}))`;

/** The buyer sends it back, for one of the fixed reasons. All the honey returns to their purse. */
export async function giveItBack(sql: Sql, buyer: Actor, tradeId: string, reason: string): Promise<TradeRow | null> {
  const rows = await again(() => sql.query<TradeRow>(
    `WITH t AS (
       SELECT * FROM buzzy_hive_trades WHERE id = $1::text AND buyer_install = $2::text AND (state = 'delivered' OR ${OVERDUE}) AND give_skill IS NULL
          AND ${notLocked("from_user_id, to_user_id")} FOR UPDATE),
     p AS (
       UPDATE buzzy_hive_purses b SET balance = b.balance + t.honey, held = b.held - t.honey, updated_at = now()
         FROM t WHERE b.install_id = t.buyer_install RETURNING b.install_id, b.user_id, b.balance),
     l AS (
       INSERT INTO buzzy_hive_honey (user_id, install_id, trade_id, delta, after, why)
       SELECT p.user_id, p.install_id, t.id, t.honey, p.balance, 'back' FROM p, t WHERE t.honey > 0)
     UPDATE buzzy_hive_trades x SET state = 'returned', why = $3::text, updated_at = now() FROM t WHERE x.id = t.id RETURNING x.*`,
    [tradeId, buyer.id, reason]));
  return rows[0] ?? null;
}

/**
 * Nobody answered, or nobody looked. Honey reaches a maker in one way only, by the buyer saying it's
 * good, so every deadline gives back what was set aside. Nothing moves in Lockdown, however late.
 */
export async function runOut(sql: Sql, hive: string): Promise<void> {
  const quiet = await sql.query<{ id: string }>(
    `SELECT id FROM buzzy_hive_trades WHERE hive = $1::text AND state = 'agreeing' AND created_at < now() - make_interval(days => $2::int)
      AND ${notLocked("from_user_id, to_user_id")}`, [hive, AGREE_DAYS]);
  for (const t of quiet) await callOff(sql, t.id, "no_answer");
  const unseen = await sql.query<{ id: string; buyer_install: string; to_user_id: string }>(
    `SELECT id, buyer_install, to_user_id FROM buzzy_hive_trades WHERE hive = $1::text AND state = 'delivered'
        AND ${MOVED} < now() - make_interval(days => $2::int)`, [hive, LOOK_AT_DAYS]);
  for (const t of unseen) await giveItBack(sql, { id: t.buyer_install, userId: t.to_user_id, hive, kind: "person" }, t.id, "not_looked_at");
  const late = await sql.query<{ id: string; buyer_install: string; to_user_id: string }>(
    `SELECT id, buyer_install, to_user_id FROM buzzy_hive_trades WHERE hive = $1::text AND ${OVERDUE}`, [hive]);
  for (const t of late) await giveItBack(sql, { id: t.buyer_install, userId: t.to_user_id, hive, kind: "person" }, t.id, "too_late");
}
