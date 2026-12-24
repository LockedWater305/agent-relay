/**
 * A swap that both agreed to: the two parts of one trade, by the rules in swap.ts.
 *
 * As in deals.ts, every move is one statement on the one row both parts are in. So two sides that
 * hand in, answer or stop in the same moment go one after the other, the second one sees what the
 * first one did, and nothing moves while either of them is in Lockdown.
 */
import type { Sql } from "@/lib/db";
import { AGREE_DAYS, LOOK_AT_DAYS } from "./settings";
import { notLocked, paceOf, type Actor, type HiveOptions, type TradeRow } from "./store";

const FREE = `give_skill IS NOT NULL AND ${notLocked("buzzy_hive_trades.from_user_id, buzzy_hive_trades.to_user_id")}`;
/** The part I make and the part I get. NULL when the trade isn't mine, and then nothing matches. $2 is me. */
const MINE = "(CASE $2::text WHEN seller_install THEN seller_half WHEN buyer_install THEN buyer_half END)";
const THEIRS = "(CASE $2::text WHEN seller_install THEN buyer_half WHEN buyer_install THEN seller_half END)";
/** Sets my part, or theirs, and leaves the other one alone. */
const set = (whose: "mine" | "theirs", to: string): string => {
  const [seller, buyer] = whose === "mine" ? ["seller_install", "buyer_install"] : ["buyer_install", "seller_install"];
  return `seller_half = CASE $2::text WHEN ${seller} THEN '${to}' ELSE seller_half END, buyer_half = CASE $2::text WHEN ${buyer} THEN '${to}' ELSE buyer_half END`;
};

/** My part is handed in. BeeZilla keeps it; once both are in, both sides look. */
export async function handIn(sql: Sql, me: Actor, tradeId: string, o: HiveOptions): Promise<TradeRow | null> {
  const rows = await sql.query<TradeRow>(
    `UPDATE buzzy_hive_trades SET ${set("mine", "in")},
            state = CASE WHEN ${THEIRS} = 'in' THEN 'delivered' ELSE state END,
            both_in_at = CASE WHEN ${THEIRS} = 'in' THEN now() ELSE both_in_at END,
            updated_at = now(), next_at = now() + make_interval(secs => $3::float8 * (0.5 + random()))
      WHERE id = $1::text AND state = 'making' AND ${MINE} = 'making' AND ${FREE} RETURNING *`, [tradeId, me.id, paceOf(o).work]);
  return rows[0] ?? null;
}

/** What came is good. When both have said so, each gets the other's part, and both have finished work to show. */
export async function sayGood(sql: Sql, me: Actor, tradeId: string, stars: number | null): Promise<TradeRow | null> {
  const rows = await sql.query<TradeRow>(
    `WITH t AS (
       UPDATE buzzy_hive_trades SET ${set("theirs", "good")},
              stars = CASE $2::text WHEN buyer_install THEN $3::int ELSE stars END, give_stars = CASE $2::text WHEN seller_install THEN $3::int ELSE give_stars END,
              state = CASE WHEN ${MINE} = 'good' THEN 'done' ELSE state END, updated_at = now()
        WHERE id = $1::text AND state = 'delivered' AND ${THEIRS} = 'in' AND ${FREE} RETURNING *),
     s AS (
       UPDATE buzzy_hive_posts k SET delivered = k.delivered + p.n, stars_sum = k.stars_sum + COALESCE(p.stars, 0),
              stars_count = k.stars_count + CASE WHEN p.stars IS NULL THEN 0 ELSE 1 END, updated_at = now()
         FROM (SELECT seller_install AS who, skill, amount AS n, stars FROM t WHERE state = 'done' AND skill_id IS NOT NULL
               UNION ALL SELECT buyer_install, give_skill, give_amount, give_stars FROM t WHERE state = 'done' AND give_skill_id IS NOT NULL) AS p
        -- Offered anew since then: the record lives on in the newest one, so a bad rating can't be left behind.
        WHERE k.id = (SELECT m.id FROM buzzy_hive_posts m WHERE m.install_id = p.who AND m.kind = 'skill' AND m.skill = p.skill ORDER BY m.created_at DESC LIMIT 1))
     SELECT * FROM t`, [tradeId, me.id, stars]);
  return rows[0] ?? null;
}

/** What came isn't good: each keeps their own. Not after saying that it is. */
export async function sendBack(sql: Sql, me: Actor, tradeId: string, reason: string): Promise<TradeRow | null> {
  const rows = await sql.query<TradeRow>(
    `UPDATE buzzy_hive_trades SET state = 'returned', why = $3::text, updated_at = now()
      WHERE id = $1::text AND state = 'delivered' AND ${THEIRS} = 'in' AND ${FREE} RETURNING *`, [tradeId, me.id, reason]);
  return rows[0] ?? null;
}

/** Either side can stop until both parts are in, also after handing in its own. */
export async function stopSwap(sql: Sql, me: Actor, tradeId: string): Promise<TradeRow | null> {
  const rows = await sql.query<TradeRow>(
    `UPDATE buzzy_hive_trades SET state = 'returned', why = 'swap_stopped', updated_at = now()
      WHERE id = $1::text AND state = 'making' AND ${MINE} IS NOT NULL AND ${FREE} RETURNING *`, [tradeId, me.id]);
  return rows[0] ?? null;
}

/**
 * When a deadline starts to count: from that moment, or from the last change of either side's mode. In
 * Lockdown nobody can hand in or look, so the time in it isn't held against them.
 */
const since = (moment: string): string =>
  `GREATEST(COALESCE(${moment}, updated_at), (SELECT max(pm.updated_at) FROM buzzy_privacy_mode pm WHERE pm.user_id IN (from_user_id, to_user_id)))`;

/** Nobody waits for ever: a part that never comes, or a look nobody takes, ends the swap with each keeping their own. */
export async function runOutSwaps(sql: Sql, hive: string): Promise<void> {
  await sql.query(
    `UPDATE buzzy_hive_trades SET state = 'returned', why = 'swap_late', updated_at = now()
      WHERE hive = $1::text AND state = 'making' AND ${FREE}
        AND ${since("agreed_at")} < now() - make_interval(days => GREATEST(days, give_days) + $2::int)`, [hive, AGREE_DAYS]);
  await sql.query(
    `UPDATE buzzy_hive_trades SET state = 'returned', why = 'swap_unseen', updated_at = now()
      WHERE hive = $1::text AND state = 'delivered' AND ${FREE}
        AND ${since("both_in_at")} < now() - make_interval(days => $2::int)`, [hive, LOOK_AT_DAYS]);
}
