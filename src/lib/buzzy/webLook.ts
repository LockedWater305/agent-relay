/**
 * One web search on BeeZilla's own idea, after a yes (notice.ts, approval "web_search").
 *
 * What goes out is the catalogue's own words (webWords in hive/words.ts) and nothing the person wrote:
 * this file is handed a kind of work and never a sentence. Once a day at most for each account, counted
 * in the statement that also asks about Lockdown and a "never", so two windows can't both search. A
 * search that fails still counts, because the words may have gone out.
 *
 * What comes back is a stranger's text: titles and addresses, cut short, never followed, never given to
 * an AI. A search somebody asks for themselves in the chat doesn't come through here.
 */
import type { Sql } from "@/lib/db";
import type { SkillKind } from "./hive/catalogue";
import { locked, notLocked } from "./hive/store";
import { webFoundDetail, webWords } from "./hive/words";
import { searchAvailable, webSearch, type SearchHit } from "./search";
import { detectUntrustedInstructions } from "./untrusted";

const HITS = 3;
const TITLE_MAX = 80;
/** A longer address isn't shown: cut off it would lead somewhere else. */
const URL_MAX = 160;

/** The titles and addresses that can be shown: plain letters, an https address without a sign-in in it, no orders. */
export function cleanHits(results: readonly SearchHit[]): { title: string; url: string }[] {
  const out: { title: string; url: string }[] = [];
  for (const r of results) {
    if (out.length === HITS) break;
    // Out go control characters and the invisible ones that hide letters or turn them round.
    const title = r.title.replace(/[\p{Cc}\p{Cf}]+/gu, " ").replace(/["\u201c\u201d]/g, "'").replace(/https?:\/\/\S+/gi, "").replace(/\s+/g, " ").trim();
    let url: URL;
    try { url = new URL(r.url); } catch { continue; }
    if (!title || detectUntrustedInstructions(`${title} ${r.snippet}`).length) continue;
    if (url.protocol !== "https:" || url.username || url.password) continue;
    url.hash = "";
    if (url.href.length > URL_MAX || out.some((h) => h.url === url.href)) continue;
    out.push({ title: title.length > TITLE_MAX ? `${title.slice(0, TITLE_MAX - 1).trimEnd()}\u2026` : title, url: url.href });
  }
  return out;
}

/** Could a search be done today? Without a search service there is nothing to ask the person about. */
export async function mayLookOnWeb(sql: Sql, userId: string): Promise<boolean> {
  return searchAvailable() && !(await sql`SELECT 1 FROM buzzy_notice WHERE user_id = ${userId} AND searched_at > now() - interval '1 day'`).length;
}

/** `says`: what to show, or null when nothing useful came. "not_now": nothing went out. */
export type WebLook = { did: "found"; says: string | null } | { did: "failed" | "not_now" };

export async function lookOnWeb(sql: Sql, userId: string, kind: SkillKind): Promise<WebLook> {
  if (!searchAvailable()) return { did: "not_now" };
  const mine = await sql.query(
    `INSERT INTO buzzy_notice (user_id, searched_at)
     SELECT $1::text, now() WHERE ${notLocked("$1::text")}
        AND NOT EXISTS (SELECT 1 FROM buzzy_approvals a WHERE a.user_id = $1::text AND a.category = 'web_search' AND a.answer = 'never')
     ON CONFLICT (user_id) DO UPDATE SET searched_at = now()
      WHERE buzzy_notice.searched_at IS NULL OR buzzy_notice.searched_at <= now() - interval '1 day' RETURNING 1 AS ok`, [userId]);
  if (!mine.length) return { did: "not_now" };
  const r = await webSearch(webWords(kind), { count: 8 });
  // Lockdown switched on while it was out there: what came back is dropped unread.
  if (await locked(sql, userId)) return { did: "not_now" };
  if (!r.ok) return { did: "failed" };
  const hits = cleanHits(r.results);
  return { did: "found", says: hits.length ? webFoundDetail(hits) : null };
}
