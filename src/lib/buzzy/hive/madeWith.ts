/**
 * What an offer is made with: one of the person's own saved flows or recipes.
 *
 * Theirs alone. A flow is only ever read here for the person who made it, an offer keeps a pointer to
 * it and no copy, and nothing in it is in what others see (words.ts puts that together from the
 * catalogue). One that a rule finds private isn't listed and can't be chosen; the rules miss things,
 * which is one more reason why none of it goes out.
 */
import type { Sql } from "@/lib/db";
import { listBoardRecipes, type RecipeGraph } from "../boardRecipes";
import { listGraphs, loadGraph } from "../graphs";
import { leaveOut } from "../privacySort";
import { CATALOGUE, type SkillKind } from "./catalogue";
import type { FlowView } from "./types";

const FLOWS_MAX = 30;
const STEPS_MAX = 12;

/** The kind of work a few words are about. Two kinds at once is a guess, and that is none. */
export function kindIn(words: string, among: readonly string[] = CATALOGUE.map((k) => k.id)): string | null {
  const text = words.replace(/[_\-.]+/g, " ");
  const found = CATALOGUE.filter((k) => k.match.test(text));
  return found.length === 1 && among.includes(found[0]!.id) ? found[0]!.id : null;
}

/** Every word in a flow's settings, for the sorting. */
function wordsIn(v: unknown): string[] {
  if (typeof v === "string") return [v];
  return v && typeof v === "object" ? Object.values(v).flatMap(wordsIn) : [];
}

/** The person's own flows and recipes that may be shown as what an offer is made with, newest first. */
export async function myFlows(sql: Sql, userId: string): Promise<FlowView[]> {
  const out: FlowView[] = [];
  const add = (id: string, title: string, steps: string[], all: string[]): void => {
    // As in catalogue.ts: a flow is work by being one, so only what a rule finds private keeps it out.
    if (leaveOut([title, ...steps, ...all, `Work on a project: ${CATALOGUE[0]!.name}`])) return;
    out.push({ id, title: title.slice(0, 80), steps: steps.filter(Boolean).slice(0, STEPS_MAX).map((s) => s.slice(0, 160)), skill: kindIn(title) ?? kindIn([title, ...steps].join(". ")) });
  };
  for (const r of (await listBoardRecipes(sql, userId)).slice(0, FLOWS_MAX)) {
    add(`recipe:${r.id}`, r.name, r.graph.nodes.filter((n) => n.kind !== "note" && n.kind !== "memory").map((n) => n.title), [r.instructions, ...wordsIn(r.graph)]);
  }
  for (const g of await listGraphs(userId, FLOWS_MAX, sql)) {
    const full = await loadGraph(userId, g.id, sql);
    if (full) add(`flow:${g.id}`, full.title, full.nodes.map((n) => n.title ?? n.key), [full.description ?? "", ...wordsIn(full.nodes)]);
  }
  return out;
}

// ── a draft from what they finished ──────────────────────────────────────

/** What a step is called, by the tool that did it. The only words a draft can hold: a tool that isn't here isn't in it. */
const STEPS: Record<string, { name: string; tools: readonly string[] }> = {
  mine: { name: "Look at earlier work", tools: ["search_my_work", "open_item"] },
  examples: { name: "Look for examples", tools: ["search_inspiration"] },
  search: { name: "Search the web", tools: ["web_search"] },
  pages: { name: "Read the pages that fit", tools: ["read_web_page", "fetch_website", "use_browser"] },
  rates: { name: "Look up the going rates", tools: ["lookup_market_rate"] },
  table: { name: "Read the numbers in a table", tools: ["read_table"] },
  paper: { name: "Check what a paper says", tools: ["check_paper", "check_paper_dates", "check_paper_parties", "check_paper_money", "compare_paper_versions"] },
  sums: { name: "Work out the sums", tools: ["calculate"] },
  dates: { name: "Work out the dates", tools: ["plan_dates", "calendar_dates"] },
  ask: { name: "Ask another agent", tools: ["ask_agent", "ask_bzilla"] },
};
const STEP_OF = new Map(Object.entries(STEPS).flatMap(([id, s]) => s.tools.map((t) => [t, id] as const)));

/**
 * The usual steps behind pieces of one kind, from the tools that ran in the answers that finished them
 * (one list for each answer, in order). In are the steps at least half of the answers took, in their
 * usual order. Nothing when fewer than `few` answers are there, or when no step was usual: making it is
 * all that is known then, and that is no recipe.
 */
export function usualSteps(answers: readonly (readonly string[])[], few: number): string[] {
  if (answers.length < few) return [];
  const at = new Map<string, number[]>();
  for (const tools of answers) {
    [...new Set(tools.map((t) => STEP_OF.get(t)).filter((s) => s !== undefined))].forEach((s, i) => at.set(s, [...(at.get(s) ?? []), i]));
  }
  const place = (s: string) => at.get(s)!.reduce((a, b) => a + b, 0) / at.get(s)!.length;
  return [...at.keys()].filter((s) => at.get(s)!.length >= Math.max(2, answers.length / 2)).sort((a, b) => place(a) - place(b));
}

/** A draft's steps as the person reads them, the piece itself last. An id that isn't a step is left out. */
export const stepNames = (kind: SkillKind, steps: readonly string[]): string[] =>
  [...steps.flatMap((s) => (Object.hasOwn(STEPS, s) ? [STEPS[s]!.name] : [])), `Finished ${kind.piece}`];

/** The same as a recipe for their board (boardRecipes.ts), left to right. */
export function draftGraph(kind: SkillKind, steps: readonly string[]): RecipeGraph {
  const names = stepNames(kind, steps);
  return {
    nodes: names.map((title, i) => ({ id: `s${i + 1}`, kind: i < names.length - 1 ? "skill" as const : "output" as const, title, body: "", x: i * 320, y: 0 })),
    links: names.slice(1).map((_, i) => ({ from: `s${i + 1}`, to: `s${i + 2}` })),
  };
}

/** Keeps which flow is behind an offer. One that isn't theirs, or that is private, was refused before. */
export async function keepMadeWith(sql: Sql, userId: string, skillId: string, flow: string): Promise<void> {
  await sql`INSERT INTO buzzy_hive_made_with (skill_id, user_id, flow) VALUES (${skillId}, ${userId}, ${flow}) ON CONFLICT (skill_id) DO UPDATE SET flow = EXCLUDED.flow`;
}

/** The names of the flows behind these offers, for the person themselves. One that was deleted since has none. */
export async function madeWith(sql: Sql, userId: string, skillIds: readonly string[]): Promise<Map<string, string>> {
  if (!skillIds.length) return new Map();
  const rows = await sql<{ skill_id: string; title: string | null }>`
    SELECT m.skill_id, COALESCE(r.name, g.title) AS title FROM buzzy_hive_made_with m
      LEFT JOIN buzzy_board_recipes r ON m.flow = 'recipe:' || r.id AND r.user_id = m.user_id
      LEFT JOIN buzzy_graphs g ON m.flow = 'flow:' || g.id AND g.user_id = m.user_id
     WHERE m.user_id = ${userId} AND m.skill_id = ANY(${[...skillIds]}::text[])`;
  return new Map(rows.filter((r) => r.title).map((r) => [r.skill_id, r.title!.slice(0, 80)]));
}
