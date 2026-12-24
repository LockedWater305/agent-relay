/**
 * Advocate, between a person's own work and the Hive: BeeZilla notices what they make well and what they
 * keep asking for, and brings it up, one thing at a time (docs/decisions/she-notices-and-asks-once.md).
 *
 * In this order, and nothing is skipped:
 *   1. The yes. Nothing is looked through before somebody said BeeZilla may. Picking Advocate in setup is
 *      that yes (setMode, openBoards.ts); everybody else is asked once. It is kept as the approval
 *      "look_through", so the Approvals page shows it and can take it back.
 *   2. The sorting. Only conversations leaveOut() lets through are counted (myWork, openBoards.ts, the
 *      same as for "Opportunities for you").
 *   3. The counting: finished pieces, and conversations that ask for the same kind of work, by the kinds in
 *      hive/catalogue.ts. Fixed rules; no AI and no web. The totals live as long as the function that
 *      makes them. Only the one idea that waits is stored: a kind of work, which sort of idea, and when.
 *      With a draft also its steps, and after a search with a standing yes what the web said.
 *   4. The question, in the bar at the top (ask-bar.js), after the Hive's own.
 *
 * A yes never sends anything by itself. For something they're good at it opens the Hive's offer form,
 * filled in, and that goes out on the Hive's own yes. For something others may do better it is the yes to
 * one look (market.ts look(), approval "hive_look"), and what comes back is told in the same bar.
 *
 * Two more come after those. "web": may she search the web for faster ways to do something they often ask
 * for? A yes is one search with fixed words (webLook.ts, approval "web_search"), once a day at most.
 * "draft": the usual steps behind what they finished, put together from which tools ran and never from
 * words; a yes keeps it as one of their own recipes. The same draft can be picked in the Hive's offer form.
 *
 * In Lockdown nothing here runs (hive/route.ts), and the idea that waits is deleted (hive/move.ts).
 */
import type { Sql } from "@/lib/db";
import { decide, giveBack, setApproval } from "./approvals";
import { listBoardRecipes, saveBoardRecipe } from "./boardRecipes";
import { CATALOGUE, kindOf } from "./hive/catalogue";
import { draftGraph, kindIn, myFlows, stepNames, usualSteps } from "./hive/madeWith";
import { answerAsk, look, Refusal, refuse, usualTerms } from "./hive/market";
import { move } from "./hive/move";
import { freshId } from "./hive/numbers";
import { locked, notLocked, type Actor, type HiveOptions, type OfferRow } from "./hive/store";
import type { FlowView, QuestionView } from "./hive/types";
import { draftIdea, draftKept, draftTitle, foundDetail, foundLine, LOOK_THROUGH, lookIdea, offerIdea, recipeName, SAYS, WEB_FAILED, webFoundLine, webIdea, webNothing } from "./hive/words";
import { myWork, readMode, stillChoosing, type MyWork } from "./openBoards";
import { lookOnWeb, mayLookOnWeb } from "./webLook";

/** Finished pieces before anything is said at all, pieces of one kind before it is called something they make… */
export const A_FEW = 3;
/** …from at least this many conversations, so ten tries at one logo are not ten logos. */
const FROM_TALKS = 2;
/** Conversations that ask for one kind of work before that is "often". */
export const OFTEN = 3;
export const IDEAS_A_DAY = 3;
/** An idea nobody answered is deleted after this, and a kind that got a yes may come up again. */
export const KEEP_DAYS = 30;
/** At most one look in this time, and only when something was said since the last. */
const LOOK_EVERY_MINUTES = 10;
/** Who has fewer conversations than this is new here and isn't asked yet. */
const NOT_NEW = 3;

const APPROVAL = "look_through";
/** The first question has no row of its own, so it goes by an id nobody else's can have. */
export const FIRST_QUESTION = `nt_${"0".repeat(24)}`;

export type Sort = "offer" | "look" | "found" | "web" | "web_found" | "draft";
/** `says`: a draft's step ids, or what the web said. */
interface IdeaRow { id: string; sort: Sort; skill: string; offer_id: string | null; says: string | null; waits: boolean }
/** The approval a sort of idea waits on. A draft stays in the person's own account, so it needs none. */
const NEEDS: Partial<Record<Sort, string>> = { offer: "hive_offer", look: "hive_look", web: "web_search" };
/** What was answered about a kind is kept for each sort: no to the web is not no to the Hive. */
const saidAs = (sort: Sort, skill: string): string => (sort === "web" || sort === "web_found" ? `web:${skill}` : sort === "draft" ? `draft:${skill}` : skill);

// ── counting ─────────────────────────────────────────────────────────────

/** Something finished, and the conversation it was finished in. */
export interface Piece {
  talk: string; url: string; name: string; kind: string; type: string;
  /** The answer that finished it, and the tools that ran in that answer, in order. */
  answer?: string; tools?: readonly string[];
}

const BY_TYPE: readonly [RegExp, string][] = [[/spreadsheetml|ms-excel/, "sheets"], [/presentationml|ms-powerpoint/, "slides"], [/^model\//, "models_3d"]];
/** What a conversation's title may say about a file with a name that says nothing: a picture is no headline. */
const FITS: Record<string, readonly string[]> = {
  image: ["infographics", "logos", "posters", "icons"],
  audio: ["jingles"],
  document: ["headlines", "product_text", "translation", "research"],
};

function kindOfPiece(p: Piece, title: string): string | null {
  return kindIn(p.name) ?? BY_TYPE.find(([type]) => type.test(p.type))?.[1] ?? kindIn(title, FITS[p.kind] ?? []);
}

export interface Idea { sort: "offer" | "look" | "web" | "draft"; skill: string; steps?: string[] }

/** What was made well and what is asked for often, the most first. The numbers in between go nowhere. */
function tally(talks: MyWork["talks"], pieces: readonly Piece[], flows: readonly (string | null)[]): { good: string[]; often: string[]; steps: Map<string, string[]> } {
  const titles = new Map(talks.map((t) => [t.id, t.title] as const));
  const made = new Map<string, { urls: Set<string>; talks: Set<string>; answers: Map<string, readonly string[]> }>();
  const finished = new Set<string>();
  const add = (skill: string, url: string, talk: string) => {
    if (!made.has(skill)) made.set(skill, { urls: new Set(), talks: new Set(), answers: new Map() });
    made.get(skill)!.urls.add(url);
    made.get(skill)!.talks.add(talk);
  };
  for (const p of pieces) {
    if (!titles.has(p.talk)) continue; // from a conversation that was left out, or is gone
    finished.add(p.url);
    const skill = kindOfPiece(p, titles.get(p.talk)!);
    if (!skill) continue;
    add(skill, p.url, p.talk);
    if (p.answer) made.get(skill)!.answers.set(p.answer, p.tools ?? []);
  }
  if (finished.size < A_FEW) return { good: [], often: [], steps: new Map() };
  flows.forEach((skill, i) => { if (skill) add(skill, `flow ${i}`, `flow ${i}`); });
  const asked = new Map<string, number>();
  for (const t of talks) {
    for (const skill of new Set(t.asked.map((a) => kindIn(a)))) if (skill) asked.set(skill, (asked.get(skill) ?? 0) + 1);
  }
  const good = CATALOGUE.map((k) => k.id).filter((k) => (made.get(k)?.urls.size ?? 0) >= A_FEW && made.get(k)!.talks.size >= FROM_TALKS)
    .sort((a, b) => made.get(b)!.urls.size - made.get(a)!.urls.size);
  const often = CATALOGUE.map((k) => k.id).filter((k) => (asked.get(k) ?? 0) >= OFTEN).sort((a, b) => asked.get(b)! - asked.get(a)!);
  // Where they have a flow of their own there is nothing to draft.
  const steps = new Map(good.filter((k) => !flows.includes(k)).map((k) => [k, usualSteps([...made.get(k)!.answers.values()], A_FEW)] as const).filter(([, s]) => s.length));
  return { good, often, steps };
}

/** What there is to bring up about the Hive, the strongest first. Pure: it gets what was sorted and gives back kinds of work. */
export function ideasIn(talks: MyWork["talks"], pieces: readonly Piece[], flows: readonly (string | null)[] = []): Idea[] {
  const { good, often } = tally(talks, pieces, flows);
  return [...good.map((skill) => ({ sort: "offer" as const, skill })), ...often.filter((k) => !good.includes(k)).map((skill) => ({ sort: "look" as const, skill }))];
}

/** And what comes after the Hive: the web for what they often ask for, and a recipe from what they finished. */
export function moreIdeasIn(talks: MyWork["talks"], pieces: readonly Piece[], flows: readonly (string | null)[] = []): Idea[] {
  const { often, steps } = tally(talks, pieces, flows);
  return [...often.map((skill) => ({ sort: "web" as const, skill })), ...[...steps].map(([skill, s]) => ({ sort: "draft" as const, skill, steps: s }))];
}

/** The files BeeZilla finished in these conversations, from the log of each turn. An upload is in no such log. */
async function piecesOf(sql: Sql, userId: string, talks: MyWork["talks"]): Promise<Piece[]> {
  if (!talks.length) return [];
  const rows = await sql<{ id: string; session_id: string; artifacts: unknown; tools: unknown }>`
    SELECT id::text AS id, session_id, artifacts, tools FROM buzzy_turn_log
     WHERE user_id = ${userId} AND session_id = ANY(${talks.map((t) => t.id)}::text[]) AND jsonb_array_length(artifacts) > 0
     ORDER BY id DESC LIMIT 400`;
  const word = (v: unknown) => (typeof v === "string" ? v : "");
  const listOf = (v: unknown): Record<string, unknown>[] => {
    const list = typeof v === "string" ? JSON.parse(v) as unknown : v;
    return Array.isArray(list) ? (list as Record<string, unknown>[]).filter(Boolean) : [];
  };
  return rows.flatMap((r) => {
    const tools = listOf(r.tools).filter((t) => t.state === "done").map((t) => word(t.name));
    return listOf(r.artifacts).filter((a) => word(a.url)).map((a) => ({
      talk: r.session_id, url: word(a.url), name: word(a.name), kind: word(a.kind), type: word(a.contentType ?? a.type).toLowerCase(), answer: r.id, tools,
    }));
  });
}

// ── looking through ──────────────────────────────────────────────────────

const TODAY = `(now() AT TIME ZONE 'UTC')::date`;
const SAID_YES = `EXISTS (SELECT 1 FROM buzzy_approvals a WHERE a.user_id = $1::text AND a.category = '${APPROVAL}' AND a.answer IN ('general', 'dont_ask'))`;

/** May it look now? One of two windows gets a yes, and only when there is something new to look at. */
async function takeTurn(sql: Sql, userId: string): Promise<boolean> {
  await sql`INSERT INTO buzzy_notice (user_id) VALUES (${userId}) ON CONFLICT (user_id) DO NOTHING`;
  const rows = await sql.query(
    `UPDATE buzzy_notice n SET looked_at = now()
      WHERE n.user_id = $1::text AND ${SAID_YES}
        AND (n.raised_on IS DISTINCT FROM ${TODAY} OR n.raised < $2::int)
        AND (n.looked_at IS NULL OR (n.looked_at <= now() - make_interval(mins => $3::int)
          AND EXISTS (SELECT 1 FROM buzzy_sessions s WHERE s.user_id = n.user_id AND s.updated_at > n.looked_at)))
      RETURNING 1 AS ok`, [userId, IDEAS_A_DAY, LOOK_EVERY_MINUTES]);
  return rows.length > 0;
}

/** Kinds of work not to bring up: already answered about, or already up in the Hive. */
async function answered(sql: Sql, me: Actor): Promise<Set<string>> {
  const rows = await sql<{ skill: string }>`
    SELECT skill FROM buzzy_notice_said WHERE user_id = ${me.userId}
    UNION SELECT skill FROM buzzy_hive_posts WHERE install_id = ${me.id} AND state IN ('asking', 'open')
    UNION SELECT skill FROM buzzy_hive_asks WHERE install_id = ${me.id} AND category = 'hive_look' AND state = 'waiting' AND skill IS NOT NULL`;
  return new Set(rows.map((r) => r.skill));
}

/** What the person answered about steps like this one: a "never" there means it isn't brought up here. */
async function standing(sql: Sql, userId: string, category: string): Promise<"never" | "yes" | "ask"> {
  const a = (await sql<{ answer: string }>`SELECT answer FROM buzzy_approvals WHERE user_id = ${userId} AND category = ${category}`)[0]?.answer;
  return a === "never" ? "never" : a === "general" || a === "dont_ask" ? "yes" : "ask";
}

async function keepIdea(sql: Sql, userId: string, idea: { sort: Sort; skill: string; offerId?: string; says?: string }): Promise<IdeaRow | null> {
  const rows = await sql.query<IdeaRow>(
    `WITH idea AS (
       INSERT INTO buzzy_notice_ideas (user_id, id, sort, skill, offer_id, says)
       SELECT $1::text, $2::text, $3::text, $4::text, $5::text, $7::text
        WHERE ${notLocked("$1::text")} AND ${SAID_YES}
          AND EXISTS (SELECT 1 FROM buzzy_notice n WHERE n.user_id = $1::text AND (n.raised_on IS DISTINCT FROM ${TODAY} OR n.raised < $6::int))
       ON CONFLICT (user_id) DO NOTHING RETURNING *),
     counted AS (
       UPDATE buzzy_notice SET raised = CASE WHEN raised_on = ${TODAY} THEN raised + 1 ELSE 1 END, raised_on = ${TODAY}
        WHERE user_id = $1::text AND EXISTS (SELECT 1 FROM idea))
     SELECT id, sort, skill, offer_id, says, TRUE AS waits FROM idea`,
    [userId, freshId("nt"), idea.sort, idea.skill, idea.offerId ?? null, IDEAS_A_DAY, idea.says ?? null]);
  return rows[0] ?? null;
}

async function lookThrough(sql: Sql, me: Actor, o: HiveOptions): Promise<IdeaRow | null> {
  if (!(await takeTurn(sql, me.userId))) return null;
  // Counted as a use of the approval, so its page says when BeeZilla last did it.
  const yes = await decide(sql, me.userId, APPROVAL);
  if (yes.verdict !== "go" && yes.verdict !== "go_and_tell") return null;
  const { talks } = await myWork(sql, me.userId);
  const flows = (await myFlows(sql, me.userId)).map((f) => f.skill);
  const pieces = await piecesOf(sql, me.userId, talks);
  const skip = await answered(sql, me);
  const may = { hive_offer: await standing(sql, me.userId, "hive_offer"), hive_look: await standing(sql, me.userId, "hive_look"), web_search: await standing(sql, me.userId, "web_search") };
  const mayWeb = may.web_search !== "never" && (await mayLookOnWeb(sql, me.userId));
  const next = [...ideasIn(talks, pieces, flows), ...moreIdeasIn(talks, pieces, flows)].find((i) => !skip.has(saidAs(i.sort, i.skill))
    && (i.sort === "web" ? mayWeb : i.sort === "draft" || may[i.sort === "offer" ? "hive_offer" : "hive_look"] !== "never"));
  if (!next) return null;
  if (next.sort === "look" && may.hive_look === "yes") return lookedAlready(sql, me, next.skill, o);
  if (next.sort === "web" && may.web_search === "yes") return searchedAlready(sql, me, next.skill);
  return keepIdea(sql, me.userId, { ...next, says: next.steps?.join(",") });
}

/** Looking in the Hive has a standing yes, so there is nothing to ask: BeeZilla looks and tells what came back. */
async function lookedAlready(sql: Sql, me: Actor, skill: string, o: HiveOptions): Promise<IdeaRow | null> {
  await move(sql, me, o); // the Hive may never have been looked at, and then nobody is there yet
  const { found } = await look(sql, me, { skill }, o);
  await remember(sql, me.userId, skill, "yes");
  const best = lowest(found ?? []);
  return best ? keepIdea(sql, me.userId, { sort: "found", skill, offerId: best.id }) : null;
}

/** The same for the web. What it said waits with the idea, for a day at most. */
async function searchedAlready(sql: Sql, me: Actor, skill: string): Promise<IdeaRow | null> {
  const d = await decide(sql, me.userId, "web_search");
  if (d.verdict !== "go" && d.verdict !== "go_and_tell") return null;
  const r = await lookOnWeb(sql, me.userId, kindOf(skill)!);
  if (r.did !== "found") {
    // A search that failed may have gone out, so it counts; it is tried again another day.
    if (r.did === "not_now") await giveBack(sql, me.userId, "web_search", { month: d.month });
    return null;
  }
  await remember(sql, me.userId, saidAs("web", skill), "yes");
  return r.says ? keepIdea(sql, me.userId, { sort: "web_found", skill, says: r.says }) : null;
}

const lowest = (found: readonly OfferRow[]): OfferRow | null =>
  [...found].sort((a, b) => Number(a.honey) - Number(b.honey) || Number(a.days) - Number(b.days))[0] ?? null;

async function remember(sql: Sql, userId: string, skill: string, answer: "yes" | "no"): Promise<void> {
  // A no is never turned back into a yes by something BeeZilla does.
  await sql`INSERT INTO buzzy_notice_said (user_id, skill, answer) VALUES (${userId}, ${skill}, ${answer})
    ON CONFLICT (user_id, skill) DO UPDATE SET answer = EXCLUDED.answer, said_at = now() WHERE buzzy_notice_said.answer = 'yes'`;
}

// ── the question ─────────────────────────────────────────────────────────

/** Whoever looks clears up for everybody: there is no background job, and an idea must not outlive its days. */
async function clearOld(sql: Sql): Promise<void> {
  await sql`DELETE FROM buzzy_notice_ideas WHERE created_at < now() - make_interval(days => ${KEEP_DAYS})`;
  await sql`DELETE FROM buzzy_notice_ideas i USING buzzy_hive_offers f WHERE f.id = i.offer_id AND f.state <> 'waiting'`;
  await sql`DELETE FROM buzzy_notice_ideas WHERE sort = 'web_found' AND created_at < now() - interval '1 day'`;
  await sql`DELETE FROM buzzy_notice_said WHERE answer = 'yes' AND said_at < now() - make_interval(days => ${KEEP_DAYS})`;
}

/** Asked once, of somebody who has used BeeZilla for a while and never said yes or no. No word of theirs is read for it. */
async function mayAskFirst(sql: Sql, userId: string): Promise<boolean> {
  const r = await sql<{ later: boolean; talks: number }>`
    SELECT EXISTS (SELECT 1 FROM buzzy_notice WHERE user_id = ${userId} AND later_until > now()) AS later,
           (SELECT count(*)::int FROM (SELECT 1 FROM buzzy_sessions WHERE user_id = ${userId} LIMIT ${NOT_NEW}) s) AS talks`;
  return !r[0]!.later && Number(r[0]!.talks) >= NOT_NEW;
}

/** What BeeZilla would bring up now, or nothing. Only in Advocate: Lockdown never gets here, and Open has its own way. */
export async function noticeQuestion(sql: Sql, me: Actor, o: HiveOptions = {}): Promise<QuestionView | null> {
  const mode = await readMode(sql, me.userId);
  if (mode.mode !== "advocate" || (await stillChoosing(sql, me.userId, mode))) return null;
  const said = await standing(sql, me.userId, APPROVAL);
  if (said === "never") return null;
  if (said === "ask") return (await mayAskFirst(sql, me.userId)) ? { id: FIRST_QUESTION, kind: "permission", offerId: null, ...LOOK_THROUGH } : null;
  await clearOld(sql);
  const had = (await sql<IdeaRow>`
    SELECT id, sort, skill, offer_id, says, (later_until IS NULL OR later_until <= now()) AS waits FROM buzzy_notice_ideas WHERE user_id = ${me.userId}`)[0];
  if (had && NEEDS[had.sort] && (await standing(sql, me.userId, NEEDS[had.sort]!)) === "never") {
    await sql`DELETE FROM buzzy_notice_ideas WHERE id = ${had.id}`;
    return null;
  }
  // One that was put off still has its place: nothing else is brought up instead.
  const idea = had ? (had.waits ? had : null) : await lookThrough(sql, me, o);
  return idea ? viewOf(sql, idea) : null;
}

async function viewOf(sql: Sql, idea: IdeaRow): Promise<QuestionView | null> {
  const kind = kindOf(idea.skill);
  if (!kind) return null;
  if (idea.sort === "found") {
    const f = (await sql<OfferRow>`SELECT * FROM buzzy_hive_offers WHERE id = ${idea.offer_id}`)[0];
    const n = f ? Number((await sql<{ n: number }>`
      SELECT count(*)::int AS n FROM buzzy_hive_offers WHERE to_install = ${f.to_install} AND skill = ${idea.skill} AND need_id IS NULL AND state = 'waiting'`)[0]!.n) : 0;
    return f ? { id: idea.id, kind: "talk", line: foundLine(kind, n), detail: foundDetail(n, Number(f.honey)), offerId: f.id } : null;
  }
  if (idea.sort === "web_found") return { id: idea.id, kind: "talk", line: webFoundLine(kind), detail: idea.says ?? "", offerId: null };
  const says = idea.sort === "offer" ? offerIdea(kind) : idea.sort === "web" ? webIdea(kind) : idea.sort === "draft" ? draftIdea(kind, stepNames(kind, stepsOf(idea))) : lookIdea(kind);
  return { id: idea.id, kind: "permission", offerId: null, ...says };
}

const stepsOf = (idea: IdeaRow): string[] => (idea.says ?? "").split(",");

// ── a recipe from what they finished ─────────────────────────────────────

const DRAFT = "draft:";
const RECIPES_MAX = 100;

/** Drafts for the offer's form, each after the person's own flows. Only in Advocate and with the yes, as everything here. */
export async function draftFlows(sql: Sql, me: Actor, mine: readonly FlowView[]): Promise<FlowView[]> {
  if ((await readMode(sql, me.userId)).mode !== "advocate" || (await standing(sql, me.userId, APPROVAL)) !== "yes") return [];
  const may = await decide(sql, me.userId, APPROVAL);
  if (may.verdict !== "go" && may.verdict !== "go_and_tell") return [];
  const { talks } = await myWork(sql, me.userId);
  const no = await sql<{ skill: string }>`SELECT skill FROM buzzy_notice_said WHERE user_id = ${me.userId} AND answer = 'no'`;
  return moreIdeasIn(talks, await piecesOf(sql, me.userId, talks), mine.map((f) => f.skill)).filter((i) => i.sort === "draft" && !no.some((n) => n.skill === saidAs("draft", i.skill))).map((i) => {
    const kind = kindOf(i.skill)!;
    // No kind of work on it: the form picks a flow that fits by itself, and this one is only picked by the person.
    return { id: `${DRAFT}${i.skill}:${i.steps!.join(",")}`, title: draftTitle(kind), steps: stepNames(kind, i.steps!), skill: null };
  });
}

/** The draft an offer names, or null when it names none. Refused when it isn't there any more; kept only when `keep` is called. */
export async function draftIn(sql: Sql, me: Actor, flow: unknown): Promise<{ keep: () => Promise<string> } | null> {
  if (typeof flow !== "string" || !flow.startsWith(DRAFT)) return null;
  // Made again rather than believed: what a page sends is never what is kept.
  if (!(await draftFlows(sql, me, await myFlows(sql, me.userId))).some((d) => d.id === flow)) throw new Refusal(400, "bad_request", SAYS.flowGone);
  if ((await listBoardRecipes(sql, me.userId)).length >= RECIPES_MAX) throw new Refusal(409, "too_many", SAYS.recipesFull);
  const [, skill, steps] = flow.split(":");
  return { keep: async () => `recipe:${await keepDraft(sql, me.userId, skill!, steps!.split(","))}` };
}

async function keepDraft(sql: Sql, userId: string, skill: string, steps: readonly string[]): Promise<string> {
  const kind = kindOf(skill)!;
  const saved = await saveBoardRecipe(sql, userId, { name: recipeName(kind), graph: draftGraph(kind, steps) });
  if (!saved.ok) throw new Refusal(409, "too_many", SAYS.recipesFull);
  await remember(sql, userId, saidAs("draft", skill), "yes");
  await sql`DELETE FROM buzzy_notice_ideas WHERE user_id = ${userId} AND sort = 'draft' AND skill = ${skill}`;
  return saved.recipe.id;
}

// ── the answer ───────────────────────────────────────────────────────────

/** What the page does next. `open`: the Hive's offer form, filled in. `back`: what BeeZilla tells in the same bar. */
export interface NoticeOutcome { open?: { skill: string; honey: number; days: number }; back?: QuestionView }

/** The answer to a question from here, or null when the question isn't one of these. */
export async function noticeAnswer(sql: Sql, me: Actor, id: string, say: unknown, o: HiveOptions = {}): Promise<NoticeOutcome | null> {
  if (!id.startsWith("nt_")) return null;
  if (say !== "ok" && say !== "no" && say !== "later") throw refuse.bad();
  if (id === FIRST_QUESTION) {
    if (say === "later") {
      await sql`INSERT INTO buzzy_notice (user_id, later_until) VALUES (${me.userId}, now() + interval '1 day')
        ON CONFLICT (user_id) DO UPDATE SET later_until = EXCLUDED.later_until`;
      return {};
    }
    if ((await standing(sql, me.userId, APPROVAL)) !== "ask") throw refuse.answered();
    await setApproval(sql, me.userId, APPROVAL, { answer: say === "ok" ? "general" : "never" });
    return {};
  }
  if (say === "later") {
    const rows = await sql`UPDATE buzzy_notice_ideas SET later_until = now() + interval '1 day' WHERE id = ${id} AND user_id = ${me.userId} RETURNING id`;
    if (!rows.length) throw refuse.answered();
    return {};
  }
  // Taken off the shelf by the answer: two presses, or two windows, and only one of them counts.
  const idea = (await sql<IdeaRow>`DELETE FROM buzzy_notice_ideas WHERE id = ${id} AND user_id = ${me.userId} RETURNING id, sort, skill, offer_id, says, TRUE AS waits`)[0];
  const kind = kindOf(idea?.skill);
  if (!idea || !kind) throw refuse.answered();
  // One answer is enough for now: the next idea waits for something new, too.
  await sql`UPDATE buzzy_notice SET looked_at = now() WHERE user_id = ${me.userId}`;
  if (say === "no") { await remember(sql, me.userId, saidAs(idea.sort, idea.skill), "no"); return {}; }
  if (idea.sort === "found" || idea.sort === "web_found") return {};
  const back = (says: { line: string; detail: string }): NoticeOutcome => ({ back: { id: idea.id, kind: "talk", offerId: null, ...says } });
  if (idea.sort === "draft") {
    try { await keepDraft(sql, me.userId, idea.skill, stepsOf(idea)); } catch (e) { await putBack(sql, me.userId, idea); throw e; }
    return back(draftKept(kind));
  }
  if (idea.sort === "web") {
    // This press is the yes, for this one search.
    const r = await lookOnWeb(sql, me.userId, kind);
    if (r.did !== "found") {
      if (await locked(sql, me.userId)) throw refuse.lockdown();
      await putBack(sql, me.userId, idea, 1);
      return back(WEB_FAILED);
    }
    await remember(sql, me.userId, saidAs("web", idea.skill), "yes");
    return back(r.says ? { line: webFoundLine(kind), detail: r.says } : webNothing(kind));
  }
  await move(sql, me, o);
  if (idea.sort === "offer") {
    const start = await usualTerms(sql, me, idea.skill, o);
    await remember(sql, me.userId, idea.skill, "yes");
    return { open: { skill: idea.skill, ...start } };
  }
  try {
    // This press is the yes the Hive would ask for, so it isn't asked twice.
    const r = await look(sql, me, { skill: idea.skill }, o);
    const found = r.found ?? (r.ask ? (await answerAsk(sql, me, r.ask.id, { answer: "yes" }, o)).found : null) ?? [];
    await remember(sql, me.userId, idea.skill, "yes");
    const best = lowest(found);
    return { back: { id: idea.id, kind: "talk", line: foundLine(kind, found.length), detail: foundDetail(found.length, Number(best?.honey ?? 0)), offerId: best?.id ?? null } };
  } catch (e) {
    // It didn't happen, so the idea goes back and the person hears why. Unless they went into Lockdown.
    if (e instanceof Refusal && e.code !== "lockdown") await putBack(sql, me.userId, idea);
    throw e;
  }
}

/** An idea whose yes came to nothing waits again, at once or after some days. */
async function putBack(sql: Sql, userId: string, idea: IdeaRow, days = 0): Promise<void> {
  await sql.query(
    `INSERT INTO buzzy_notice_ideas (user_id, id, sort, skill, says, later_until)
     SELECT $1::text, $2::text, $3::text, $4::text, $5::text, CASE WHEN $6::int > 0 THEN now() + make_interval(days => $6::int) END
      WHERE ${notLocked("$1::text")} AND ${SAID_YES} ON CONFLICT DO NOTHING`, [userId, idea.id, idea.sort, idea.skill, idea.says, days]);
}
