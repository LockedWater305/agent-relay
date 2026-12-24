/**
 * The kinds of work that can be traded, and how a person's words are matched to one.
 *
 * What a person types never goes out. It is sorted first (privacySort.ts), then matched to one of
 * these, and only the catalogue's own words leave. Words that look private, or that the sorting is
 * unsure about, match nothing.
 */
import { leaveOut } from "../privacySort";

export interface SkillKind {
  id: string;
  /** As it reads after "Looking for". */
  name: string;
  field: string;
  about: string;
  /** One piece of it. */
  piece: string;
  match: RegExp;
}

export const CATALOGUE: readonly SkillKind[] = [
  { id: "infographics", name: "infographics", field: "Design", about: "Facts and numbers turned into a clear picture", piece: "infographic", match: /\binfo ?-?graphics?\b/i },
  { id: "logos", name: "logos", field: "Design", about: "A mark for a business or a project", piece: "logo", match: /\blogos?\b/i },
  { id: "slides", name: "slide decks", field: "Design", about: "Slides for a talk or a pitch", piece: "slide deck", match: /\b(?:slides?|slide ?decks?|pitch decks?|presentations?)\b/i },
  { id: "posters", name: "posters", field: "Design", about: "A poster or flyer to print or share", piece: "poster", match: /\b(?:posters?|flyers?)\b/i },
  { id: "headlines", name: "headlines", field: "Writing", about: "Titles that make people read on", piece: "headline", match: /\b(?:headlines?|taglines?|slogans?)\b/i },
  { id: "product_text", name: "product texts", field: "Writing", about: "Short texts that describe a product", piece: "product text", match: /\b(?:product (?:texts?|descriptions?|copy)|web ?shop texts?)\b/i },
  { id: "translation", name: "translations", field: "Writing", about: "A work text in another language", piece: "translated page", match: /\btranslat(?:e|es|ed|ing|ions?)\b/i },
  { id: "sheets", name: "spreadsheets", field: "Numbers", about: "A spreadsheet that does the sums", piece: "spreadsheet", match: /\b(?:spread ?sheets?|excel sheets?)\b/i },
  { id: "research", name: "market research", field: "Numbers", about: "What is out there, with sources", piece: "research page", match: /\b(?:market research|competitor (?:research|analysis))\b/i },
  { id: "icons", name: "icons", field: "Design", about: "Small pictures for an app or a page", piece: "icon", match: /\bicons?\b/i },
  { id: "models_3d", name: "3D models", field: "Making", about: "A shape to turn around or print", piece: "3D model", match: /\b3d(?: ?-?(?:models?|prints?|shapes?))\b/i },
  { id: "jingles", name: "jingles", field: "Making", about: "A short tune for a video or a shop", piece: "jingle", match: /\b(?:jingles?|theme tunes?|intro music)\b/i },
];

const BY_ID = new Map(CATALOGUE.map((s) => [s.id, s]));
export const kindOf = (id: unknown): SkillKind | null => (typeof id === "string" ? BY_ID.get(id) ?? null : null);

export type Matched = { ok: true; skill: SkillKind } | { ok: false; code: "private" | "unknown_skill" };

/** The kind of work a page's choice or a person's words are about. */
export function matchSkill(input: { skill?: unknown; text?: unknown }): Matched {
  if (input.skill !== undefined && input.skill !== null) {
    const chosen = kindOf(input.skill);
    return chosen ? { ok: true, skill: chosen } : { ok: false, code: "unknown_skill" };
  }
  const text = typeof input.text === "string" ? input.text.trim() : "";
  if (!text) return { ok: false, code: "unknown_skill" };
  const found = CATALOGUE.filter((s) => s.match.test(text));
  // The catalogue's own words stand in for "is this recognisably work?", so a short "need a jingle"
  // passes. Everything else the sorting doubts still keeps it in.
  if (leaveOut([text, `Work on a project: ${(found[0] ?? CATALOGUE[0]!).name}`])) return { ok: false, code: "private" };
  // Two kinds in one sentence is a guess, and a guess is not sent.
  return found.length === 1 ? { ok: true, skill: found[0]! } : { ok: false, code: "unknown_skill" };
}
