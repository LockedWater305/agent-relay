/**
 * Setting up BeeZilla: where a person is in the eight steps, and how much BeeZilla may spend
 * between conversations (docs/beezilla/SETUP.md). The words are in setupSteps.ts, the page is
 * public/buzzy/setup.html.
 *
 *   GET /api/buzzy/setup   the steps, the choices and where this person is
 *   PUT /api/buzzy/setup   { step?, level?, finished?: true, later?: true }
 *
 * The privacy mode is only read here. setMode() in openBoards.ts is its one writer, so choosing
 * Lockdown, Advocate or Open in setup is the same act as choosing it in Settings.
 *
 * The level is kept and shown back. Nothing reads it to spend anything: working between
 * conversations isn't built.
 */
import type { Sql } from "@/lib/db";
import { appAi, modeWhere } from "./appMode";
import { OPEN_NOT_HERE, readMode, type Reply } from "./openBoards";
import { BEING_BUILT, LEVEL_CHOICES, STEP_IDS, isLevel, isStep, modeChoices, setupSteps, type Level, type SetupFacts, type StepId } from "./setupSteps";
import { canSeal, keySummary, noSealWords } from "./userKeys";

type Env = Record<string, string | undefined>;
const reply = (status: number, body: Record<string, unknown>): Reply => ({ status, body });
const bad = (error: string, code: string): Reply => reply(400, { ok: false, error, code });
const isLocal = (env: Env) => (env.BZ_RUNTIME ?? "").trim().toLowerCase() === "local";

export interface SetupState { started: boolean; step: StepId; level: Level | null; finished: boolean; later: boolean }

export async function readSetup(sql: Sql, userId: string): Promise<SetupState> {
  const r = (await sql<{ step: string; level: number | null; finished_at: unknown; later_at: unknown }>`
    SELECT step, level, finished_at, later_at FROM buzzy_setup WHERE user_id = ${userId} LIMIT 1`)[0];
  const level = r?.level == null ? null : Number(r.level);
  return {
    started: !!r,
    step: isStep(r?.step) ? r.step : STEP_IDS[0],
    level: isLevel(level) ? level : null,
    finished: !!r?.finished_at,
    later: !!r?.later_at,
  };
}

/** GET: everything the page shows, for this person on this copy of BeeZilla. */
export async function getSetup(sql: Sql, userId: string, env: Env = process.env): Promise<Reply> {
  const [state, mode, key] = [await readSetup(sql, userId), await readMode(sql, userId), await keySummary(sql, userId)];
  const ai = appAi(env);
  const facts: SetupFacts = { local: isLocal(env), ownKey: key.saved, ...(ai ? { ai } : {}) };
  const where = await modeWhere(sql, userId, env);
  return reply(200, {
    ok: true, facts,
    steps: setupSteps(facts), modes: modeChoices(facts), levels: LEVEL_CHOICES, building: BEING_BUILT,
    at: state.step, level: state.level, finished: state.finished,
    mode: { mode: mode.mode, saved: mode.saved },
    openAvailable: !facts.local, ...(facts.local ? { openSays: OPEN_NOT_HERE } : {}),
    ...(where ? { where } : {}),
    // Said before a key is asked for: here one could not be locked away.
    ...(canSeal() ? {} : { keysOff: noSealWords() }),
  });
}

export interface SetupChange { step?: StepId; level?: Level; finished?: true; later?: true }

/** What a PUT may hold: at least one of the four, each one valid. Nothing is saved otherwise. */
export function cleanChange(body: unknown): { ok: true; change: SetupChange } | { ok: false; reply: Reply } {
  const no = (error: string, code: string) => ({ ok: false as const, reply: bad(error, code) });
  if (!body || typeof body !== "object" || Array.isArray(body)) return no("There was nothing in that to save.", "bad_json");
  const b = body as Record<string, unknown>;
  const change: SetupChange = {};
  if (b.step !== undefined) {
    if (!isStep(b.step)) return no("Setup has no such step.", "bad_step");
    change.step = b.step;
  }
  if (b.level !== undefined) {
    if (!isLevel(b.level)) return no("Choose one of the amounts shown: 0, 3, 7, 10, 15 or 20 percent.", "bad_level");
    change.level = b.level;
  }
  if (b.finished !== undefined) {
    if (b.finished !== true) return no("Setup can be finished, but not unfinished.", "bad_finished");
    change.finished = true;
  }
  if (b.later !== undefined) {
    if (b.later !== true) return no("Setup can be put off, and picked up again by opening it.", "bad_later");
    change.later = true;
  }
  if (!Object.keys(change).length) return no("There was nothing in that to save.", "nothing");
  return { ok: true, change };
}

/** PUT: one write, so a step, a level and an end can never be half saved. What isn't named stays. */
export async function putSetup(sql: Sql, userId: string, body: unknown, env: Env = process.env): Promise<Reply> {
  const clean = cleanChange(body);
  if (!clean.ok) return clean.reply;
  const step = clean.change.step ?? null;
  const level = clean.change.level ?? null;
  const finished = clean.change.finished === true;
  const later = clean.change.later === true;
  await sql`
    INSERT INTO buzzy_setup (user_id, step, level, level_at, finished_at, later_at)
    VALUES (${userId}, COALESCE(${step}::text, 'what'), ${level}::smallint,
      CASE WHEN ${level}::smallint IS NULL THEN NULL ELSE now() END,
      CASE WHEN ${finished}::boolean THEN now() END, CASE WHEN ${later}::boolean THEN now() END)
    ON CONFLICT (user_id) DO UPDATE SET
      step = COALESCE(${step}::text, buzzy_setup.step),
      level = COALESCE(EXCLUDED.level, buzzy_setup.level),
      level_at = COALESCE(EXCLUDED.level_at, buzzy_setup.level_at),
      finished_at = COALESCE(buzzy_setup.finished_at, EXCLUDED.finished_at),
      later_at = COALESCE(EXCLUDED.later_at, buzzy_setup.later_at),
      updated_at = now()`;
  return getSetup(sql, userId, env);
}

/** The whole of /api/buzzy/setup, without the web server around it. `userId` empty: signed out. */
export async function setupRoute(sql: Sql, userId: string, method: string, body: unknown, env: Env = process.env): Promise<Reply> {
  if (!userId) return reply(401, { ok: false, error: "Sign in to set up BeeZilla.", code: "signed_out" });
  if (method === "GET" || method === "HEAD") return getSetup(sql, userId, env);
  if (method === "PUT") return putSetup(sql, userId, body, env);
  return reply(405, { ok: false, error: "Use GET or PUT.", code: "method_not_allowed" });
}

// ── The first visit ──────────────────────────────────────────────────────

/** Off unless this copy of BeeZilla sets BZ_SETUP_FIRST_VISIT=1. The app does (scripts/beezilla-local.mjs). */
export const firstVisitOn = (env: Env = process.env) => (env.BZ_SETUP_FIRST_VISIT ?? "").trim() === "1";

/** Words a shared or advertised link carries. They ask for nothing, so the visit is still a plain one. */
const LINK_WORDS = /^(utm_\w+|gclid|fbclid)$/i;

/** Could this request be a first visit at all? Answered before anything is looked up. */
export function mayBeFirstVisit(ask: { env: Env; page: string; shell: boolean; cookie: boolean; query: Iterable<string> }): boolean {
  return firstVisitOn(ask.env) && ask.page === "talk" && !ask.shell && ask.cookie &&
    // /buzzy/talk?job=… or ?agent=… asks for something in particular: give them that.
    [...ask.query].every((k) => LINK_WORDS.test(k));
}

/** What is known of the person who asks for Talk. */
export interface FirstVisitFacts { finished: boolean; later: boolean; modeSaved: boolean; hasConversation: boolean }

/** Setup comes first only for someone who has done nothing here yet, setup included. */
export function goesToSetup(f: FirstVisitFacts | null): boolean {
  return !!f && !f.finished && !f.later && !f.modeSaved && !f.hasConversation;
}

export async function firstVisitFacts(sql: Sql, userId: string): Promise<FirstVisitFacts> {
  const state = await readSetup(sql, userId);
  const mode = await readMode(sql, userId);
  // Work without a conversation counts too: an app from before conversations were kept has only
  // projects, files or drawn workflows, and whoever made those is not new here.
  const talked = await sql<{ yes: boolean }>`
    SELECT (EXISTS (SELECT 1 FROM buzzy_sessions WHERE user_id = ${userId})
      OR EXISTS (SELECT 1 FROM buzzy_chat_messages WHERE user_id = ${userId})
      OR EXISTS (SELECT 1 FROM buzzy_jobs WHERE user_id = ${userId})
      OR EXISTS (SELECT 1 FROM buzzy_assets WHERE user_id = ${userId})
      OR EXISTS (SELECT 1 FROM buzzy_graphs WHERE user_id = ${userId})) AS yes`;
  return { finished: state.finished, later: state.later, modeSaved: mode.saved, hasConversation: talked[0]?.yes === true };
}
