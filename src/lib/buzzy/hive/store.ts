/**
 * Who is in a Hive, and the few things every part of trading needs: the check for Lockdown inside a
 * statement, notes, and a step that is tried again when two trades cross.
 */
import type { Sql } from "@/lib/db";
import { lockdownNow } from "../lockdown";
import { AMOUNTS, DAYS, HONEY_STEPS, hiveOf, PRACTICE_PACE, START_HONEY, type Pace } from "./settings";
import { freshId } from "./numbers";
import type { Terms } from "./blend";
import type { Half } from "./swap";
import type { TrackRecord } from "./types";

/** An install, as the server knows it. None of this is ever in an answer. */
export interface Actor { id: string; userId: string; hive: string; kind: "person" | "made_up" }

/** What a test may change. Nothing a request sends ends up here. */
export interface HiveOptions {
  hive?: string;
  pace?: Pace;
  crowdMin?: number;
  alikeMin?: number;
  /** At most this many offers for one kind of work from one install in 30 days (SAME_KIND_A_MONTH). No limit in practice. */
  sameKind?: number;
  /** How often a made-up buyer asks a person for less first (PRACTICE_COUNTERS). Never, when it isn't said. */
  counters?: number;
  /** How many made-up installs the Hive gets. */
  madeUp?: number;
}
export const paceOf = (o: HiveOptions): Pace => o.pace ?? PRACTICE_PACE;

export interface PostRow {
  id: string; user_id: string; hive: string; install_id: string; kind: "need" | "skill"; skill: string;
  user_number: string; install_number: string; amount: number; days: number;
  pay: "either" | "free" | "honey"; max_honey: number | null; matters: "best" | "time" | "honey"; honey: number;
  delivered: number; stars_sum: number; stars_count: number;
  swap: "only" | "also" | null; give_skill: string | null; swap_ok: boolean;
  state: "asking" | "open" | "closed" | "stopped" | "ended"; shown_at: unknown; ends_at: unknown;
}
export interface OfferRow {
  id: string; user_id: string; hive: string; need_id: string | null; skill_id: string | null;
  from_install: string; to_install: string; skill: string; user_number: string; install_number: string;
  amount: number; honey: number; days: number; record: TrackRecord | null;
  state: "waiting" | "yes" | "no" | "gone"; auto: boolean;
  give_skill: string | null; give_amount: number | null; give_days: number | null; give_record: TrackRecord | null;
  give_skill_id: string | null; give_worth: number | null;
  counter_state: "asked" | "yes" | "no" | null; counter_to: number | null;
}
export interface TradeRow {
  id: string; hive: string; from_user_id: string; to_user_id: string; seller_install: string; buyer_install: string;
  offer_id: string; need_id: string | null; skill_id: string | null; skill: string; amount: number; days: number;
  honey: number; maker_honey: number; bee_honey: number;
  buyer_user_number: string; buyer_install_number: string; seller_user_number: string; seller_install_number: string;
  state: "agreeing" | "making" | "delivered" | "done" | "returned" | "called_off";
  delivery: { title: string; pieces: number; note: string } | null; why: string | null; stars: number | null;
  give_skill: string | null; give_amount: number | null; give_days: number | null; give_record: TrackRecord | null;
  give_skill_id: string | null; seller_half: Half | null; buyer_half: Half | null; give_stars: number | null;
}
export interface AskRow {
  id: string; user_id: string; hive: string; install_id: string; category: string; subject: string; honey: number;
  skill: string | null; need_id: string | null; skill_id: string | null; offer_id: string | null; trade_id: string | null;
  state: "waiting" | "yes" | "no" | "gone"; decided_by: "person" | "approval" | null; created_at: unknown;
}

/**
 * Inside a statement: none of these accounts is in Lockdown. `ids` is SQL, never a value, and names
 * its table: a bare user_id in here would mean the mode table's own, and then one person's Lockdown
 * would stop everybody.
 */
export const notLocked = (ids: string): string => {
  if (/(?<![.\w])user_id/.test(ids)) throw new Error("notLocked: say whose user_id");
  return `NOT EXISTS (SELECT 1 FROM buzzy_privacy_mode pm WHERE pm.user_id IN (${ids}) AND pm.mode = 'lockdown')`;
};

/** Lockdown, or no way to tell. */
export async function locked(sql: Sql, userId: string): Promise<boolean> {
  try { return (await lockdownNow(sql, userId)) !== false; } catch { return true; }
}

const codeOf = (e: unknown): string => String((e as { code?: unknown } | null)?.code ?? "");
/** Two steps wanted the same thing and the database let one of them win. */
export const isTaken = (e: unknown): boolean => codeOf(e) === "23505";

/** Two trades that cross can wait for each other's purse. The database stops one, and it goes again. */
export async function again<T>(step: () => Promise<T>): Promise<T> {
  for (let i = 0; ; i++) {
    try { return await step(); } catch (e) {
      if (i >= 3 || !["40P01", "40001"].includes(codeOf(e))) throw e;
    }
  }
}

/** The purse an install starts with. Asked twice, filled once. */
async function openPurse(sql: Sql, installId: string, userId: string): Promise<void> {
  await sql.query(
    `WITH p AS (
       INSERT INTO buzzy_hive_purses (install_id, user_id, balance) VALUES ($1::text, $2::text, $3::int)
       ON CONFLICT (install_id) DO NOTHING RETURNING install_id, user_id, balance)
     INSERT INTO buzzy_hive_honey (user_id, install_id, delta, after, why)
     SELECT user_id, install_id, balance, balance, 'start' FROM p WHERE balance > 0`,
    [installId, userId, START_HONEY]);
}

/** This account's own install in its Hive. Made the first time it is asked for. */
export async function myInstall(sql: Sql, userId: string, o: HiveOptions = {}): Promise<Actor> {
  const hive = o.hive ?? hiveOf(userId);
  const read = () => sql<{ id: string; purse: boolean }>`
    SELECT i.id, EXISTS (SELECT 1 FROM buzzy_hive_purses p WHERE p.install_id = i.id) AS purse
      FROM buzzy_hive_installs i WHERE i.hive = ${hive} AND i.user_id = ${userId} AND i.kind = 'person' LIMIT 1`;
  let rows = await read();
  if (!rows.length) {
    await sql`INSERT INTO buzzy_hive_installs (id, user_id, hive, kind) VALUES (${freshId("in")}, ${userId}, ${hive}, 'person') ON CONFLICT DO NOTHING`;
    rows = await read();
  }
  // Apart from the install, and looked at every time: a first look that broke off halfway, or two at
  // once, must not leave somebody without a purse.
  if (!rows[0]!.purse) await openPurse(sql, rows[0]!.id, userId);
  return { id: rows[0]!.id, userId, hive, kind: "person" };
}

export async function installOf(sql: Sql, id: string): Promise<Actor | null> {
  const rows = await sql<{ id: string; user_id: string; hive: string; kind: "person" | "made_up" }>`
    SELECT id, user_id, hive, kind FROM buzzy_hive_installs WHERE id = ${id}`;
  const r = rows[0];
  return r ? { id: r.id, userId: r.user_id, hive: r.hive, kind: r.kind } : null;
}

/** Fill a practice Hive with made-up installs. Asked twice, filled once: each has its own seat. */
export async function fillHive(sql: Sql, me: Actor, crowd: ReadonlyArray<ReadonlyArray<Terms & { skill: string }>>): Promise<void> {
  if (!crowd.length) return;
  // Counted by their purses, which come last: a crowd that was only half made is finished.
  const there = await sql<{ n: number }>`
    SELECT count(*)::int AS n FROM buzzy_hive_installs i JOIN buzzy_hive_purses p ON p.install_id = i.id WHERE i.hive = ${me.hive} AND i.kind = 'made_up'`;
  if (Number(there[0]?.n ?? 0) >= crowd.length) return;
  const rows = crowd.map((skills, seat) => ({ id: freshId("in"), seat, skills }));
  await sql.query(
    `INSERT INTO buzzy_hive_installs (id, user_id, hive, kind, seat, skills)
     SELECT r.id, $2::text, $3::text, 'made_up', r.seat, r.skills
       FROM jsonb_to_recordset($1::jsonb) AS r(id text, seat int, skills jsonb)
     ON CONFLICT DO NOTHING`, [JSON.stringify(rows), me.userId, me.hive]);
  await sql.query(
    `WITH p AS (
       INSERT INTO buzzy_hive_purses (install_id, user_id, balance)
       SELECT id, user_id, $2::int FROM buzzy_hive_installs WHERE hive = $1::text AND kind = 'made_up'
       ON CONFLICT (install_id) DO NOTHING RETURNING install_id, user_id, balance)
     INSERT INTO buzzy_hive_honey (user_id, install_id, delta, after, why)
     SELECT user_id, install_id, balance, balance, 'start' FROM p WHERE balance > 0`, [me.hive, START_HONEY]);
}

export async function purseOf(sql: Sql, installId: string): Promise<{ honey: number; held: number }> {
  const rows = await sql<{ balance: number; held: number }>`SELECT balance, held FROM buzzy_hive_purses WHERE install_id = ${installId}`;
  return { honey: Number(rows[0]?.balance ?? 0), held: Number(rows[0]?.held ?? 0) };
}

/** Told afterwards. Only sentences from words.ts. */
export async function note(sql: Sql, me: Actor, line: string): Promise<void> {
  if (me.kind !== "person") return;
  await sql`INSERT INTO buzzy_hive_notes (user_id, install_id, line) VALUES (${me.userId}, ${me.id}, ${line})`;
}

export const isAmount = (n: unknown): n is number => typeof n === "number" && Number.isInteger(n) && n >= 1 && n <= AMOUNTS[AMOUNTS.length - 1]!;
export const isDays = (n: unknown): n is number => typeof n === "number" && Number.isInteger(n) && n >= 1 && n <= DAYS[DAYS.length - 1]!;
export const isHoney = (n: unknown): n is number => typeof n === "number" && Number.isInteger(n) && n >= 0 && n <= HONEY_STEPS[HONEY_STEPS.length - 1]!;
