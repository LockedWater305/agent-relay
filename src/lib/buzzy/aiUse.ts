/**
 * Where a person's AI use goes, and what could cost less (the Checkup page).
 *
 * Everything here is worked out from numbers BeeZilla already keeps: the usage ledger
 * (bz_usage_ledger, usageLedger.ts), the older one for pictures, music and the like (bz_usage), and
 * how the repeating jobs went. No message, prompt or answer is read, no AI is asked and nothing is
 * looked up on the network (so no price list either: the cost is the one that was written down when
 * the call was made, and a call without one is counted as "no price known", never as free).
 *
 * A hint is only given for something that is true of those numbers, and it carries its number.
 * It says what a person could do and never what they would save.
 */
import type { Sql } from "@/lib/db";
import { BACKGROUND_SCOPE, backgroundRoom, roomSays, type Room } from "./backgroundRoom";
import { isLocalRuntime } from "./cloudSync";
import { DEFAULT_PLAN } from "./entitlements";
import { readSetup } from "./setup";

/** An answer of this many tokens or fewer counts as short: about ninety words. */
export const SHORT_TOKENS = 120;
/** A hint about short answers needs this many of them this month, */
export const SHORT_AT_LEAST = 10;
/** at this many dollars each or more, or a smaller model would make no difference worth a line. */
export const SHORT_COSTS = 0.01;
/** A hint about a repeating job nobody uses needs this many drafts waiting. */
export const DRAFTS_AT_LEAST = 3;
/** The earlier months the ordinary month is worked out from. */
const MONTHS = 3;
export const MOST_HINTS = 3;

export interface UseKind {
  name: string;
  /** "412 calls", "12 pictures". */
  count: string;
  /** null: no price is known for any of it. */
  cents: number | null;
  /** How many of them have no known price. */
  unpriced: number;
}
export interface UseReport {
  calls: number;
  cents: number | null;
  unpriced: number;
  /** Calls by this day of the month in the months before, on average. null: no earlier month to compare with. */
  usualCalls: number | null;
  months: number;
  line: string;
  compare: string;
  kinds: UseKind[];
  /** What these numbers don't hold. */
  leftOut: string;
}
/** Where a press leads. The page knows how to open each (public/buzzy/checkup.js). */
export type Go = { to: "key" | "mode" | "team" } | { to: "page"; href: string } | { to: "link" | "board" | "document"; id: string };
export interface Hint { id: "short_answers" | "job_failed" | "drafts_waiting"; text: string; label: string; go: Go }

const num = (v: unknown): number => { const n = Number(v ?? 0); return Number.isFinite(n) ? n : 0; };
const priced = (v: unknown): number | null => { if (v === null || v === undefined) return null; const n = Number(v); return Number.isFinite(n) ? n * 100 : null; };
export const dollars = (cents: number): string => (cents > 0 && cents < 1 ? "under 1 cent" : `$${(cents / 100).toFixed(2)}`);
const plural = (n: number, one: string, many = one + "s") => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
/** The start of a month in UTC, `back` months before the one `at` is in. */
export const monthStart = (at: Date, back = 0): Date => new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth() - back, 1));
/** "openai/gpt-x" and "gpt-x" are the same model to a person. */
const shortName = (model: string) => model.split("/").pop() || model;

const SCOPES: Record<string, { name: string; one: string; many: string; per?: number }> = {
  image: { name: "Pictures", one: "picture", many: "pictures" },
  music: { name: "Music", one: "minute", many: "minutes", per: 60 },
  browser: { name: "Web browser", one: "minute", many: "minutes", per: 60 },
  browser_ai: { name: "AI steps in the web browser", one: "step", many: "steps" },
  api: { name: "Calls to other services", one: "call", many: "calls" },
  mail: { name: "Mail", one: "mail", many: "mails" },
  explainer: { name: "Explainer videos", one: "video", many: "videos" },
  clip: { name: "Video clips", one: "clip", many: "clips" },
  videobook: { name: "Video books", one: "step", many: "steps" },
};

/**
 * The ledger only counts a call that runs as somebody's turn (usageLedger.ts): a conversation's, a step of
 * a saved flow, or search words for an upload. Say here what still runs outside one.
 */
export const LEFT_OUT = "Not counted here yet: a few small ones, such as the check of a new AI key. Real use can be higher.";

export async function useReport(sql: Sql, userId: string, now = new Date()): Promise<UseReport> {
  const from = monthStart(now), before = monthStart(now, MONTHS);
  const elapsed = (now.getTime() - from.getTime()) / 1000;
  const models = await sql.query<{ model: string | null; calls: number; cost: number | null; unpriced: number }>(
    `SELECT model, count(*)::int AS calls, sum(cost_usd)::float8 AS cost, count(*) FILTER (WHERE cost_usd IS NULL)::int AS unpriced
       FROM bz_usage_ledger WHERE user_id = $1 AND kind = 'model_call' AND occurred_at >= $2::timestamptz AND occurred_at <= $3::timestamptz
      GROUP BY model ORDER BY sum(cost_usd) DESC NULLS LAST, count(*) DESC, model`,
    [userId, from.toISOString(), now.toISOString()]);
  // 'inference' rows are the same answers seen by the daily limit, so they aren't counted twice. Only a
  // video book writes its planning there with a price of its own (as usageLedger.ts has it).
  const makers = await sql.query<{ scope: string; uses: number; units: number; cost: number | null; unpriced: number }>(
    `SELECT CASE WHEN scope = 'inference' THEN 'videobook' ELSE scope END AS scope, count(*)::int AS uses, sum(units)::float8 AS units,
            sum(cost_usd)::float8 AS cost, count(*) FILTER (WHERE cost_usd IS NULL)::int AS unpriced
       FROM bz_usage WHERE user_id = $1 AND created_at >= $2::timestamptz AND created_at <= $3::timestamptz AND status = 'ok'
        AND (scope <> 'inference' OR (cost_usd IS NOT NULL AND COALESCE(code, '') NOT IN ('ask_bzilla', 'ask_agent')))
      GROUP BY 1 ORDER BY 1`,
    [userId, from.toISOString(), now.toISOString()]);
  const earlier = await sql.query<{ by_now: number }>(
    `SELECT count(*) FILTER (WHERE extract(epoch FROM (occurred_at AT TIME ZONE 'UTC') - date_trunc('month', occurred_at AT TIME ZONE 'UTC')) <= $4::float8)::int AS by_now
       FROM bz_usage_ledger WHERE user_id = $1 AND kind = 'model_call' AND occurred_at >= $2::timestamptz AND occurred_at < $3::timestamptz
      GROUP BY date_trunc('month', occurred_at AT TIME ZONE 'UTC')`,
    [userId, before.toISOString(), from.toISOString(), elapsed]);

  const kinds: UseKind[] = [
    ...models.map((m) => ({ name: m.model ? shortName(m.model) : "An AI model that wasn't named", count: plural(num(m.calls), "call"), cents: priced(m.cost), unpriced: num(m.unpriced) })),
    ...makers.map((m) => {
      const s = SCOPES[m.scope];
      const n = m.scope === "videobook" ? num(m.uses) : Math.max(num(m.units) > 0 ? 1 : 0, Math.round(num(m.units) / (s?.per ?? 1)));
      return { name: s?.name ?? "Something else", count: s ? plural(n, s.one, s.many) : plural(num(m.uses), "use"), cents: priced(m.cost), unpriced: num(m.unpriced) };
    }),
  ];
  const calls = models.reduce((n, m) => n + num(m.calls), 0);
  const known = kinds.filter((k) => k.cents !== null);
  const cents = known.length ? known.reduce((n, k) => n + (k.cents ?? 0), 0) : null;
  const unpriced = kinds.reduce((n, k) => n + k.unpriced, 0);
  const usualCalls = earlier.length ? Math.round(earlier.reduce((n, m) => n + num(m.by_now), 0) / earlier.length) : null;

  const line = !kinds.length ? "No AI use is counted yet this month."
    : `${plural(calls, "AI call")} so far this month.` +
      (cents === null ? " No price is known for them." : ` The ones with a known price come to ${dollars(cents)}${unpriced ? `, and ${unpriced.toLocaleString("en-US")} have none` : ""}.`);
  const compare = usualCalls === null ? "There is no earlier month to compare with yet."
    : `By this day you had ${plural(usualCalls, "call")} in ${earlier.length === 1 ? "the month you used it before" : `an ordinary month (the average of ${earlier.length})`}.`;
  return { calls, cents, unpriced, usualCalls, months: earlier.length, line, compare, kinds, leftOut: LEFT_OUT };
}

// ── a cheaper way ────────────────────────────────────────────────────────

export interface HintFacts {
  /** The model they named with their own AI key. null: no key of their own, or no model named. */
  ownModel: string | null;
  models: { model: string; calls: number; short: number; shortPriced: number; shortCents: number | null }[];
  jobs: { name: string; cadence: string; failed: boolean; drafts: number; approved: number }[];
}

const quoted = (name: string) => `"${name.length > 60 ? name.slice(0, 59) + "…" : name}"`;
const HOW_OFTEN: Record<string, string> = { daily: "every day", weekly: "every week", monthly: "every month" };

/** Three rules, each about something the numbers show. At most MOST_HINTS of them. */
export function cheaperHints(f: HintFacts): Hint[] {
  const out: Hint[] = [];
  // Only a model they chose themselves: with BeeZilla's own account there is nothing here to pick.
  const own = f.ownModel ? f.models.find((m) => m.model === f.ownModel || shortName(m.model) === shortName(f.ownModel!)) : undefined;
  if (own && own.short >= SHORT_AT_LEAST && own.shortPriced > 0 && own.shortCents !== null && own.shortCents / own.shortPriced >= SHORT_COSTS * 100) {
    out.push({
      id: "short_answers", label: "Open your AI key", go: { to: "key" },
      text: `${own.short} of ${plural(own.calls, "call")} to ${shortName(own.model)} this month brought back a short answer (${SHORT_TOKENS} tokens or fewer). ` +
        `${own.shortPriced === own.short ? "They" : `The ${own.shortPriced} with a known price`} cost ${dollars(own.shortCents)}. If a smaller model does for questions like those, you could name one with your key.`,
    });
  }
  const failed = f.jobs.filter((x) => x.failed);
  if (failed.length) {
    const names = failed.slice(0, 3).map((x) => quoted(x.name)).join(", ") + (failed.length > 3 ? ` and ${failed.length - 3} more` : "");
    out.push({
      id: "job_failed", label: "Open the Planner", go: { to: "page", href: "/buzzy/planner" },
      text: `The last run failed for ${failed.length} of your ${plural(f.jobs.length, "repeating job")}: ${names}. ${failed.length === 1 ? "It tries" : "They try"} again on the next day set, and a try can use AI. You could change or pause ${failed.length === 1 ? "it" : "them"}.`,
    });
  }
  for (const j of f.jobs.filter((x) => !x.failed && x.drafts >= DRAFTS_AT_LEAST && x.approved === 0).sort((a, b) => b.drafts - a.drafts)) {
    out.push({
      id: "drafts_waiting", label: "Open the Planner", go: { to: "page", href: "/buzzy/planner" },
      text: `${quoted(j.name)} made ${j.drafts} drafts in the last 90 days, and none of them was approved. It runs ${HOW_OFTEN[j.cadence] ?? "again and again"}. You could let it run less often or pause it.`,
    });
  }
  return out.slice(0, MOST_HINTS);
}

const dayOf = (v: unknown): string | null => {
  const d = v ? new Date(String(v instanceof Date ? v.toISOString() : v)) : null;
  return d && !Number.isNaN(d.getTime()) ? d.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" }) : null;
};

export async function hintFacts(sql: Sql, userId: string, now = new Date()): Promise<HintFacts> {
  const key = (await sql.query<{ model: string | null }>("SELECT model FROM buzzy_user_ai_keys WHERE user_id = $1", [userId]))[0];
  const models = await sql.query<Record<string, unknown>>(
    `SELECT model, count(*)::int AS calls,
            count(*) FILTER (WHERE completion_tokens <= $4::int)::int AS short,
            count(*) FILTER (WHERE completion_tokens <= $4::int AND cost_usd IS NOT NULL)::int AS short_priced,
            sum(cost_usd) FILTER (WHERE completion_tokens <= $4::int)::float8 AS short_cost
       FROM bz_usage_ledger WHERE user_id = $1 AND kind = 'model_call' AND model IS NOT NULL AND status IN ('ok', 'fallback')
        AND occurred_at >= $2::timestamptz AND occurred_at <= $3::timestamptz GROUP BY model`,
    [userId, monthStart(now).toISOString(), now.toISOString(), SHORT_TOKENS]);
  // The words after "failed:" stay where they are: that it failed is all that is read. A draft that was
  // approved, accepted as a document or moved on in any other way was used.
  const jobs = await sql.query<Record<string, unknown>>(
    `SELECT s.name, s.cadence, (s.last_result LIKE 'run failed%' OR s.last_result LIKE 'run threw%') AS failed,
            (SELECT count(*)::int FROM buzzy_jobs j WHERE j.user_id = s.user_id AND j.data->>'source_schedule' = s.id AND j.created_at > $2::timestamptz - interval '90 days') AS drafts,
            (SELECT count(*)::int FROM buzzy_jobs j WHERE j.user_id = s.user_id AND j.data->>'source_schedule' = s.id
              AND (j.data->>'approved' = 'true' OR j.status IS DISTINCT FROM 'Draft ready'
                OR EXISTS (SELECT 1 FROM buzzy_documents d WHERE d.job_id = j.id AND d.accepted_version IS NOT NULL))) AS approved
       FROM buzzy_scheduled_jobs s WHERE s.user_id = $1 AND s.enabled ORDER BY s.created_at, s.id`,
    [userId, now.toISOString()]);
  return {
    ownModel: key?.model ? String(key.model) : null,
    models: models.map((m) => ({ model: String(m.model), calls: num(m.calls), short: num(m.short), shortPriced: num(m.short_priced), shortCents: priced(m.short_cost) })),
    jobs: jobs.map((j) => ({ name: String(j.name), cadence: String(j.cadence), failed: j.failed === true, drafts: num(j.drafts), approved: num(j.approved) })),
  };
}

// ── what background work may use ─────────────────────────────────────────

export interface Background { level: number | null; usedCents: number | null; room: Room; line: string; used: string; now: string; plan: string }

/**
 * The person's level, what background work used this month, and the room there is now. What a
 * BeeZilla plan costs isn't written down in this repo, and an outside plan can't be seen from here,
 * so today the honest answer for everybody is no room, with the reason.
 */
export async function background(sql: Sql, userId: string, mode: string | null, now = new Date()): Promise<Background> {
  const level = await readSetup(sql, userId).then((s) => s.level, () => undefined);
  const spent = await sql.query<{ cost: number | null; unpriced: number }>(
    `SELECT sum(cost_usd)::float8 AS cost, count(*) FILTER (WHERE cost_usd IS NULL)::int AS unpriced FROM bz_usage_ledger
      WHERE user_id = $1 AND scope = $2 AND occurred_at >= $3::timestamptz`,
    [userId, BACKGROUND_SCOPE, monthStart(now).toISOString()]).then((r) => r[0], () => undefined);
  // A background call without a price counts as "can't be read", never as nothing.
  const usedCents = !spent || num(spent.unpriced) > 0 ? null : priced(spent.cost) ?? 0;

  const own = await sql.query("SELECT 1 AS yes FROM buzzy_user_ai_keys WHERE user_id = $1", [userId]);
  const row = (await sql.query<{ plan: string; plan_until: unknown }>("SELECT plan, plan_until FROM bz_entitlements WHERE user_id = $1", [userId]))[0];
  const until = row?.plan_until ? new Date(row.plan_until instanceof Date ? row.plan_until.toISOString() : String(row.plan_until)) : null;
  const paid = !!row && row.plan !== "free" && (!until || until > now);
  const plan = paid ? String(row!.plan) : row ? "free" : DEFAULT_PLAN;
  const billing = own.length ? "use" : isLocalRuntime() ? null : "plan";

  const ordinary = own.length ? await ordinaryMonthCents(sql, userId, now) : null;
  const room = backgroundRoom({
    level, mode, billing, now,
    monthlyValueCents: billing === "use" ? ordinary : plan === "free" ? 0 : null,
    usedCents: billing === "use" ? usedCents : null,
    backgroundCents: usedCents, renewsAt: until, amountCents: null,
  });
  return {
    level: level ?? null, usedCents, room,
    line: level === undefined ? "The amount you chose couldn't be read." : level === null ? "You haven't chosen an amount yet." : `You chose at most ${level} percent of the AI use you pay for each month.`,
    used: usedCents === null ? "What background work used this month couldn't be read." : `Background work used ${dollars(usedCents)} this month.${usedCents === 0 ? " Nothing spends it yet." : ""}`,
    now: roomSays(room),
    plan: billing === "use" ? "Your own AI key answers. It's billed by use, by the company it is from, and BeeZilla can't see that bill."
      : billing === null ? "The AI you connected on this computer answers. BeeZilla can't see what is left of its plan."
      : paid ? `Your BeeZilla plan is ${plan.charAt(0).toUpperCase() + plan.slice(1)}${until ? `, paid through ${dayOf(until)}` : ""}.`
      : "You're on BeeZilla's Free plan, with a daily limit and nothing to renew.",
  };
}

/** What an ordinary month costs, from the whole months before this one. null when any of it has no price. */
async function ordinaryMonthCents(sql: Sql, userId: string, now: Date): Promise<number | null> {
  const rows = await sql.query<{ cost: number | null; unpriced: number }>(
    `SELECT sum(cost_usd)::float8 AS cost, count(*) FILTER (WHERE cost_usd IS NULL)::int AS unpriced FROM bz_usage_ledger
      WHERE user_id = $1 AND kind = 'model_call' AND occurred_at >= $2::timestamptz AND occurred_at < $3::timestamptz
      GROUP BY date_trunc('month', occurred_at AT TIME ZONE 'UTC')`,
    [userId, monthStart(now, MONTHS).toISOString(), monthStart(now).toISOString()]);
  if (!rows.length || rows.some((r) => num(r.unpriced) > 0 || priced(r.cost) === null)) return null;
  return rows.reduce((n, r) => n + (priced(r.cost) ?? 0), 0) / rows.length;
}
