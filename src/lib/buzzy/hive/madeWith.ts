/**
 * What an offer is made with: one of the person's own saved flows or recipes.
 *
 * Theirs alone. A flow is only ever read here for the person who made it, an offer keeps a pointer to
 * it and no copy, and nothing in it is in what others see (words.ts puts that together from the
 * catalogue). One that a rule finds private isn't listed and can't be chosen; the rules miss things,
 * which is one more reason why none of it goes out.
 */
import type { Sql } from "@/lib/db";
import { listBoardRecipes } from "../boardRecipes";
import { listGraphs, loadGraph } from "../graphs";
import { leaveOut } from "../privacySort";
import { CATALOGUE } from "./catalogue";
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
