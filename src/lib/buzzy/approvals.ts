/**
 * What BeeZilla may do without asking first.
 *
 * Everything BeeZilla can do that reaches outside the person's own account, or that can't be taken
 * back, is in one of the categories below. So is looking through their work, which stays inside. Each has a risk from 1 to 10. For each one the person
 * chooses: ask me every time (what everybody starts on), do it and tell me afterwards, do it and
 * only list it, or never. Spending and money, sending things out and anything private can't be
 * given a standing yes at all.
 *
 * The rule behind every line here: when something is missing, unreadable, over a limit or broken,
 * the answer is "ask". Nothing but a clear stored yes, within its limits, is ever a "go".
 *
 * There is no transaction to lean on (see Sql in db.ts), so a standing yes is used up in ONE
 * statement that checks the answer, the limits, the month and Lockdown together (claim). Two steps
 * at the same moment can't both take the last place.
 *
 * Lockdown pauses every kind but the two that stay here (`staysHere`): looking through this account's
 * own set-up and numbers sends nothing anywhere, so there is nothing for Lockdown to stop.
 *
 *   GET      /api/buzzy/approvals         every category, with this month's use
 *   PUT|POST /api/buzzy/approvals/<id>    { answer, limitHoney?, limitCount? }
 */
import type { Sql } from "@/lib/db";
import { lockdownNow, lockdownState } from "./lockdown";

/** Which end of the scale is the safe one. The other end is 10. */
export const SAFEST_RISK = 1;

export type Answer = "ask" | "general" | "dont_ask" | "never";
export const ANSWERS: readonly Answer[] = ["ask", "general", "dont_ask", "never"];
export type Verdict = "ask" | "go" | "go_and_tell" | "no" | "paused";

export interface Category {
  id: string;
  name: string;
  /** One sentence, said to the person. */
  does: string;
  /** 1 to 10, see SAFEST_RISK. */
  risk: number;
  /** False: nothing acts on it yet. */
  here: boolean;
  /** False: it is asked every time, whatever is stored. */
  canBeGeneral: boolean;
  /** True: it is asked once, and the answer is a yes ("general") or a no ("never"). Nothing in between is offered. */
  yesOrNo?: boolean;
  /** What a standing yes is held to in a month. Honey must have a limit; a count may have one. */
  limited: "honey" | "count" | null;
  /** It only reads what this account already holds and sends nothing anywhere, so Lockdown doesn't pause it. */
  staysHere?: true;
}

export const CATEGORIES: readonly Category[] = [
  { id: "cheaper_way", name: "Look for a cheaper way", risk: 1, here: true, canBeGeneral: true, limited: null, staysHere: true,
    does: "BeeZilla looks through the numbers of your AI use and tells you what could cost less, without changing anything." },
  { id: "hive_look", name: "Look in the Hive", risk: 2, here: true, canBeGeneral: true, limited: null,
    does: "BeeZilla looks in the Hive once for a kind of work, and leaves nothing behind there." },
  { id: "look_through", name: "Look through your work", risk: 3, here: true, canBeGeneral: true, yesOrNo: true, limited: null,
    does: "BeeZilla looks through your finished work for things you could earn honey from or get done for less, and leaves out what looks personal." },
  { id: "web_search", name: "Search the web", risk: 3, here: true, canBeGeneral: true, limited: null,
    does: "BeeZilla searches the web on her own idea for faster ways to do work you often ask for; what you ask her to look up yourself needs no yes here." },
  { id: "hive_take_free", name: "Take free work", risk: 4, here: true, canBeGeneral: true, limited: null,
    does: "BeeZilla says yes to an offer in the Hive that costs no honey." },
  { id: "security_check", name: "Check for weak spots", risk: 4, here: true, canBeGeneral: true, limited: null, staysHere: true,
    does: "BeeZilla checks how your account is set up for weak spots and tells you what it finds, without changing anything." },
  { id: "hive_seek", name: "Say what you're looking for", risk: 5, here: true, canBeGeneral: true, limited: null,
    does: "BeeZilla leaves a signal in the Hive with the kind of work you're looking for, never your own words." },
  { id: "hive_buy", name: "Buy with honey", risk: 6, here: true, canBeGeneral: true, limited: "honey",
    does: "BeeZilla buys work in the Hive with trial honey, up to an amount you set for each month." },
  { id: "hive_offer", name: "Offer what you're good at", risk: 7, here: true, canBeGeneral: true, limited: null,
    does: "BeeZilla says in the Hive what you're good at, and makes offers with it." },
  { id: "hive_work", name: "Do work for others", risk: 8, here: true, canBeGeneral: true, limited: "count",
    does: "BeeZilla does the work once somebody in the Hive has said yes to your offer." },
  { id: "hive_swap", name: "Swap work for work", risk: 8, here: true, canBeGeneral: true, limited: "count",
    does: "BeeZilla agrees to a swap in the Hive: you do one piece of work and get another one for it." },
  { id: "security_fix", name: "Fix weak spots", risk: 8, here: false, canBeGeneral: false, limited: null,
    does: "BeeZilla changes your work to close a weak spot it found." },
  { id: "cloud_push", name: "Send work to the cloud", risk: 9, here: false, canBeGeneral: false, limited: null,
    does: "BeeZilla copies work from this computer to your account in the cloud." },
  { id: "share_board", name: "Share a board", risk: 9, here: false, canBeGeneral: false, limited: null,
    does: "BeeZilla lets other people see one of your boards." },
  { id: "send_file", name: "Send a file", risk: 9, here: false, canBeGeneral: false, limited: null,
    does: "BeeZilla sends one of your files to somebody else." },
  { id: "open_mode", name: "Switch to Open", risk: 10, here: false, canBeGeneral: false, limited: null,
    does: "BeeZilla switches your account to Open, so everyone can see your boards." },
  { id: "real_money", name: "Spend real money", risk: 10, here: false, canBeGeneral: false, limited: null,
    does: "BeeZilla spends real money for you." },
  { id: "anything_private", name: "Share something private", risk: 10, here: false, canBeGeneral: false, limited: null,
    does: "BeeZilla passes on something that is private, or that might be." },
];

/** The least and most a monthly limit can be. */
export const MAX_LIMIT_HONEY = 10_000;
export const MAX_LIMIT_COUNT = 1_000;
/** "Always" said to one purchase, with no amount named: this many times its price a month… */
export const ALWAYS_TIMES = 5;
/** …and at least this. */
export const ALWAYS_AT_LEAST = 50;

export const categoryOf = (id: unknown): Category | null => CATEGORIES.find((c) => c.id === id) ?? null;

/** A stored answer. Every field is `unknown`: what can't be read counts as "ask". */
export interface ApprovalRow {
  answer: unknown;
  limit_honey: unknown;
  limit_count: unknown;
  /** The month the two counts are about, as a date or "2027-01-01". */
  used_month: unknown;
  used_honey: unknown;
  used_count: unknown;
  decided_at?: unknown;
  last_used_at?: unknown;
}

export interface Item {
  id: string; name: string; does: string; risk: number;
  answer: Answer; canBeGeneral: boolean; yesOrNo: boolean;
  limit: { honey: number | null; count: number | null; usedHoney: number; usedCount: number } | null;
  here: boolean; decidedAt: string | null; lastUsedAt: string | null; paused: boolean;
  /** Goes on in Lockdown: see Category. */
  staysHere: boolean;
}

export interface Reply { status: number; body: Record<string, unknown> }
const reply = (status: number, body: Record<string, unknown>): Reply => ({ status, body });
const refuse = (status: number, code: string, error: string) => reply(status, { ok: false, code, error });

// ── deciding, with no database in sight ──────────────────────────────────

const whole = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
const isStandingYes = (a: Answer): a is "general" | "dont_ask" => a === "general" || a === "dont_ask";

/** What the stored answer comes to: one that can't be read, or isn't possible here, is "ask". */
function answerOf(category: Category, row: ApprovalRow | null | undefined): Answer {
  const a = ANSWERS.find((x) => x === row?.answer) ?? "ask";
  if (!row || !isStandingYes(a)) return a;
  if (!category.canBeGeneral) return "ask";
  if (row.limit_count !== null && !whole(row.limit_count)) return "ask";
  // Honey with no amount set is not "as much as you like": it was never said, so it is asked.
  if (category.limited === "honey" && !whole(row.limit_honey)) return "ask";
  return a;
}

/** "2027-01" in UTC, or null when it isn't a date. */
function monthOf(v: unknown): string | null {
  if (typeof v === "string") return /^\d{4}-\d{2}(?=-)/.exec(v)?.[0] ?? null;
  return v instanceof Date && !Number.isNaN(v.getTime()) ? v.toISOString().slice(0, 7) : null;
}

/**
 * This month's use. An earlier month's is over and counts as nothing. Counts whose month is missing
 * or unreadable are taken as this month's, and counts that can't be read come back as null.
 */
function usedNow(row: ApprovalRow, now: Date): { honey: number; count: number } | null {
  const month = monthOf(row.used_month);
  if (month !== null && month < now.toISOString().slice(0, 7)) return { honey: 0, count: 0 };
  return whole(row.used_honey) && whole(row.used_count) ? { honey: row.used_honey, count: row.used_count } : null;
}

/** The honey one step costs, or null when it has to have a price and doesn't. */
function costOf(category: Category, honey: unknown): number | null {
  if (category.limited !== "honey") return 0;
  return whole(honey) && honey <= MAX_LIMIT_HONEY ? honey : null;
}

/** May BeeZilla take this step, going by what is stored? decide() is the one that also counts it. */
export function mayDo(
  category: Category | string | null | undefined,
  row: ApprovalRow | null | undefined,
  at: { locked: boolean; honey?: number; now?: Date },
): Verdict {
  const c = categoryOf(typeof category === "string" ? category : category?.id);
  if (at.locked !== false && !c?.staysHere) return "paused";
  if (!c) return "ask";
  const answer = answerOf(c, row);
  if (answer === "never") return "no";
  if (!row || !isStandingYes(answer)) return "ask";
  const used = usedNow(row, at.now ?? new Date());
  const cost = costOf(c, at.honey);
  if (!used || cost === null) return "ask";
  if (row.limit_count !== null && used.count + 1 > (row.limit_count as number)) return "ask";
  if (c.limited === "honey" && used.honey + cost > (row.limit_honey as number)) return "ask";
  return answer === "general" ? "go_and_tell" : "go";
}

// ── the database ─────────────────────────────────────────────────────────

// The month is read as text: drivers disagree on what a date turns into.
const COLUMNS = `category, answer, limit_honey, limit_count, to_char(used_month, 'YYYY-MM-DD') AS used_month,
  used_honey, used_count, decided_at, last_used_at`;
/** The first of this month in UTC, by the database's own clock. */
const MONTH = `date_trunc('month', now() AT TIME ZONE 'UTC')::date`;

async function rowOf(sql: Sql, userId: string, category: string): Promise<ApprovalRow | null> {
  const rows = await sql.query<ApprovalRow>(
    `SELECT ${COLUMNS} FROM buzzy_approvals WHERE user_id = $1::text AND category = $2::text`, [userId, category]);
  return rows[0] ?? null;
}

/** Lockdown, or no way to tell. */
async function isLocked(sql: Sql, userId: string): Promise<boolean> {
  try { return (await lockdownNow(sql, userId)) !== false; } catch { return true; }
}

/**
 * Uses up one step of a standing yes, or doesn't: true only when the answer is still the one that
 * was read, the limits have room and the account isn't in Lockdown, all checked in the statement
 * that counts it. A new month starts from nothing.
 */
async function claim(sql: Sql, userId: string, c: Category, answer: "general" | "dont_ask", honey: number): Promise<string | null> {
  const fresh = (column: string) => `(CASE WHEN a.used_month < ${MONTH} THEN 0 ELSE a.${column} END)`;
  const rows = await sql.query<{ month: string }>(
    `UPDATE buzzy_approvals a SET
        used_honey = ${fresh("used_honey")} + $4::int,
        used_count = ${fresh("used_count")} + 1,
        used_month = GREATEST(a.used_month, ${MONTH}),
        last_used_at = now()
      WHERE a.user_id = $1::text AND a.category = $2::text AND a.answer = $3::text
        AND (a.limit_count IS NULL OR ${fresh("used_count")} + 1 <= a.limit_count)
        AND ($5::boolean IS FALSE OR (a.limit_honey IS NOT NULL AND ${fresh("used_honey")} + $4::int <= a.limit_honey))
        AND ($6::boolean OR NOT EXISTS (SELECT 1 FROM buzzy_privacy_mode p WHERE p.user_id = $1::text AND p.mode = 'lockdown'))
      RETURNING to_char(a.used_month, 'YYYY-MM-DD') AS month`,
    [userId, c.id, answer, honey, c.limited === "honey", c.staysHere === true]);
  return rows[0]?.month ?? null;
}

export interface Decision {
  verdict: Verdict;
  /** Do it, and say so afterwards. */
  tell: boolean;
  /** Only with a go: the month it was counted in, for giveBack(). */
  month?: string;
}

/**
 * Asks whether a step may be taken now, and counts it when it may. A "go" that is then not acted
 * on has to be handed back with giveBack(). An error is an "ask", never a "go".
 */
export async function decide(sql: Sql, userId: string, category: string, step: { honey?: number } = {}): Promise<Decision> {
  const say = (verdict: Verdict, month?: string): Decision =>
    ({ verdict, tell: verdict === "go_and_tell", ...(month ? { month } : {}) });
  try {
    const c = categoryOf(category);
    if (!c?.staysHere && await isLocked(sql, userId)) return say("paused");
    if (!c) return say("ask");
    const verdict = mayDo(c, await rowOf(sql, userId, c.id), { locked: false, honey: step.honey });
    if (verdict !== "go" && verdict !== "go_and_tell") return say(verdict);
    const month = await claim(sql, userId, c, verdict === "go" ? "dont_ask" : "general", costOf(c, step.honey) ?? 0);
    if (month) return say(verdict, month);
    // Something changed in between: the last of the limit went, the answer did, or Lockdown came on.
    if (!c.staysHere && await isLocked(sql, userId)) return say("paused");
    return say(mayDo(c, await rowOf(sql, userId, c.id), { locked: false, honey: step.honey }) === "no" ? "no" : "ask");
  } catch {
    return say("ask");
  }
}

/**
 * Hands back what decide() counted, when the step then didn't happen. Once for each "go". Never
 * below nothing, and only while the counts are still about the month it was counted in (`month`
 * from decide(); without it, this month). False when there was nothing to hand back to.
 */
export async function giveBack(sql: Sql, userId: string, category: string, step: { honey?: number; month?: string } = {}): Promise<boolean> {
  const c = categoryOf(category);
  if (!c) return false;
  try {
    const rows = await sql.query(
      `UPDATE buzzy_approvals SET used_honey = GREATEST(used_honey - $3::int, 0), used_count = GREATEST(used_count - 1, 0)
        WHERE user_id = $1::text AND category = $2::text AND used_month = COALESCE($4::date, ${MONTH})
        RETURNING 1 AS done`,
      [userId, c.id, costOf(c, step.honey) ?? 0, step.month ?? null]);
    return rows.length > 0;
  } catch {
    // Left counted: BeeZilla asks a little sooner than it had to.
    return false;
  }
}

const iso = (v: unknown): string | null => {
  if (!v) return null;
  const d = v instanceof Date ? v : new Date(String(v));
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
};

function itemOf(c: Category, row: ApprovalRow | null, paused: boolean, now = new Date()): Item {
  const used = row ? usedNow(row, now) : null;
  return {
    id: c.id, name: c.name, does: c.does, risk: c.risk,
    answer: answerOf(c, row), canBeGeneral: c.canBeGeneral, yesOrNo: !!c.yesOrNo,
    limit: c.limited
      ? {
          honey: whole(row?.limit_honey) ? row.limit_honey : null,
          count: whole(row?.limit_count) ? row.limit_count : null,
          usedHoney: used?.honey ?? 0, usedCount: used?.count ?? 0,
        }
      : null,
    here: c.here, decidedAt: iso(row?.decided_at), lastUsedAt: iso(row?.last_used_at), paused: paused && !c.staysHere, staysHere: c.staysHere === true,
  };
}

/**
 * Keeps the answer. The row stays even for "ask", and its counts are never touched here: turning a
 * yes off and on again in one month doesn't hand out the month's limit twice.
 */
async function save(sql: Sql, userId: string, c: Category, answer: Answer, limitHoney: number | null, limitCount: number | null): Promise<Item> {
  const rows = await sql.query<ApprovalRow>(
    `INSERT INTO buzzy_approvals (user_id, category, answer, limit_honey, limit_count, decided_at)
     VALUES ($1::text, $2::text, $3::text, $4::int, $5::int, now())
     ON CONFLICT (user_id, category) DO UPDATE SET answer = EXCLUDED.answer,
       limit_honey = EXCLUDED.limit_honey, limit_count = EXCLUDED.limit_count, decided_at = now()
     RETURNING ${COLUMNS}`,
    [userId, c.id, answer, limitHoney, limitCount]);
  return itemOf(c, rows[0] ?? null, await isLocked(sql, userId));
}

const inRange = (v: unknown, max: number): v is number => whole(v) && v >= 1 && v <= max;
const SAYS = {
  unknown: "BeeZilla doesn't know that kind of step.",
  answer: "Choose ask, general, dont_ask or never.",
  always: "BeeZilla asks you every time for this one.",
  honey: "Say how much honey a month BeeZilla may spend without asking, from 1 to 10,000.",
  count: "Say how many a month BeeZilla may do without asking, from 1 to 1,000, or leave it out for no limit.",
  noLimit: "There is no such limit to set for this one.",
  broken: "BeeZilla can't get to your approvals right now. Until it can, it asks you first.",
};

/**
 * PUT /api/buzzy/approvals/<id>. Works in Lockdown too: the answer is kept and does nothing until
 * Lockdown is off, which `paused` says. Throws when the database does.
 */
export async function setApproval(sql: Sql, userId: string, category: string, body: unknown): Promise<Reply> {
  const c = categoryOf(category);
  if (!c) return refuse(404, "not_found", SAYS.unknown);
  const b = (body && typeof body === "object" && !Array.isArray(body) ? body : {}) as Record<string, unknown>;
  const answer = ANSWERS.find((a) => a === b.answer);
  if (!answer) return refuse(400, "bad_request", SAYS.answer);
  // A no to being looked through also takes away what was noticed before it (notice.ts).
  if (c.id === "look_through" && !isStandingYes(answer)) await sql`DELETE FROM buzzy_notice_ideas WHERE user_id = ${userId}`;
  // The same for a no to searching the web, and for what a search brought back.
  if (c.id === "web_search" && answer === "never") await sql`DELETE FROM buzzy_notice_ideas WHERE user_id = ${userId} AND sort IN ('web', 'web_found')`;
  // Without a standing yes there is nothing to limit.
  if (!isStandingYes(answer)) return reply(200, { ok: true, item: await save(sql, userId, c, answer, null, null) });
  if (!c.canBeGeneral) return refuse(409, "always_ask", SAYS.always);

  const honey = b.limitHoney ?? null;
  const count = b.limitCount ?? null;
  if (c.limited !== "honey" && honey !== null) return refuse(400, "bad_request", SAYS.noLimit);
  if (c.limited === null && count !== null) return refuse(400, "bad_request", SAYS.noLimit);
  if (c.limited === "honey" && !inRange(honey, MAX_LIMIT_HONEY)) return refuse(400, "bad_request", SAYS.honey);
  if (count !== null && !inRange(count, MAX_LIMIT_COUNT)) return refuse(400, "bad_request", SAYS.count);
  return reply(200, { ok: true, item: await save(sql, userId, c, answer, honey as number | null, count) });
}

/**
 * "Always", said to one question: do it and tell me afterwards from now on. Buying gets a monthly
 * limit, the one named or ALWAYS_TIMES this price. A standing yes that is already there keeps its
 * way of telling and its count limit, and its honey limit is never lowered by not naming one.
 *
 * The step that was asked about isn't counted here: call decide() for it afterwards when it should
 * be. Throws when the database does.
 */
export async function alwaysYes(
  sql: Sql, userId: string, category: string, step: { honey?: number; limitHoney?: number } = {},
): Promise<Item | { refused: "always_ask" | "bad_request"; error: string }> {
  const c = categoryOf(category);
  if (!c || !c.canBeGeneral) return { refused: "always_ask", error: SAYS.always };
  const row = await rowOf(sql, userId, c.id);
  const before = answerOf(c, row);
  const standing = isStandingYes(before) ? row : null;

  let limitHoney: number | null = null;
  if (c.limited === "honey") {
    const cost = costOf(c, step.honey);
    const named = step.limitHoney ?? null;
    if (named !== null ? !inRange(named, MAX_LIMIT_HONEY) : cost === null) return { refused: "bad_request", error: SAYS.honey };
    limitHoney = named ?? Math.min(MAX_LIMIT_HONEY, Math.max(ALWAYS_AT_LEAST, ALWAYS_TIMES * (cost ?? 0), (standing?.limit_honey as number | undefined) ?? 0));
  }
  return save(sql, userId, c, before === "dont_ask" ? "dont_ask" : "general", limitHoney, (standing?.limit_count as number | null | undefined) ?? null);
}

/** GET /api/buzzy/approvals: every category, the safest first. `unread`: paused because the mode couldn't be read. Throws when the database does. */
export async function listApprovals(sql: Sql, userId: string): Promise<Reply> {
  const lockdown = await lockdownState(sql, userId);
  const paused = lockdown !== "off";
  const rows = await sql.query<ApprovalRow & { category: string }>(
    `SELECT ${COLUMNS} FROM buzzy_approvals WHERE user_id = $1::text`, [userId]);
  const from = (c: Category) => Math.abs(c.risk - SAFEST_RISK);
  const items = [...CATEGORIES]
    .sort((a, b) => from(a) - from(b) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
    .map((c) => itemOf(c, rows.find((r) => r.category === c.id) ?? null, paused));
  return reply(200, { ok: true, paused, unread: lockdown === "unread", items });
}

/** The two routes. `rest` is what comes after /api/buzzy/approvals/. */
export async function approvalsRoute(sql: Sql, userId: string, method: string, rest: string, body: unknown): Promise<Reply> {
  const parts = rest.split("/").filter((p) => p !== "");
  if (parts.length > 1) return refuse(404, "not_found", "Not found");
  const id = parts[0];
  try {
    if (id === undefined) {
      return method === "GET" ? await listApprovals(sql, userId) : refuse(405, "method_not_allowed", "Use GET.");
    }
    if (!categoryOf(id)) return refuse(404, "not_found", SAYS.unknown);
    return method === "PUT" || method === "POST"
      ? await setApproval(sql, userId, id, body)
      : refuse(405, "method_not_allowed", "Use PUT.");
  } catch (e) {
    console.error("[buzzy] approvals:", (e as Error)?.message ?? e);
    return refuse(503, "unavailable", SAYS.broken);
  }
}
