/**
 * Checkup: BeeZilla looks at how this account is set up, and says plainly what could be a weak spot
 * (docs/decisions/a-checkup-that-stays-here.md; the page is public/buzzy/checkup.html).
 *
 *   GET  /api/buzzy/checkup          the last check, where AI use goes, and what background work may use
 *   POST /api/buzzy/checkup          check now: the press is the yes, once
 *   POST /api/buzzy/checkup/daily    when BeeZilla is opened: checks with a standing yes, at most once a day
 *   POST /api/buzzy/checkup/cheaper  look for a cheaper way ({ standing: true }: only with a standing yes)
 *   POST /api/buzzy/checkup/seen     the person has the result in front of them
 *
 * Four things hold for all of it:
 *   - It stays here. No AI is asked, nothing goes to the Hive or onto a board, and no other server is
 *     asked anything, not even for a name. That is why it also runs in Lockdown.
 *   - Finding isn't fixing. Nothing here changes anything but its own record: each finding leads to
 *     the screen where the person can change it.
 *   - What is kept is a list of kinds and ids, for 30 days at most. The names and the words are looked
 *     up again each time, so a thing that has been fixed is gone from the list at the next look.
 *   - What couldn't be read is said. It never counts as "nothing found".
 */
import type { Sql } from "@/lib/db";
import { background, cheaperHints, hintFacts, useReport, type Background, type Go, type Hint, type UseReport } from "./aiUse";
import { CATEGORIES, categoryOf, decide, mayDo, type Answer, type ApprovalRow } from "./approvals";
import { lockdownState } from "./lockdown";
import { readMode, type Reply } from "./openBoards";
import { canSeal, noSealWords, sealState } from "./userKeys";

export const KEEP_DAYS = 30;
/** A server, a computer or an invitation nobody used for this long is worth a second look. */
export const STALE_DAYS = 90;
export const INVITE_STALE_DAYS = 14;
/** A standing yes to a kind with this risk or more lets a lot through. */
export const LETS_THROUGH = 5;
/** How many things a finding shows by name; the rest is a number. */
const NAMED = 5;
const MOST_THINGS = 200;

/**
 * Keys that say what they are by how they start. The same list as KNOWN in public/buzzy/key-check.js
 * (test-sweep-checkup.ts holds the two together). Postgres does the looking, so what is written in a
 * flow or a note never leaves the database, and a key that is found is never copied anywhere.
 */
export const KEY_SHAPES = "(?:^|[^A-Za-z0-9_-])(?:" + [
  "sk-[A-Za-z0-9_-]{20,}", "AIza[A-Za-z0-9_-]{30,}", "AQ\\.[A-Za-z0-9_-]{20,}", "gsk_[A-Za-z0-9]{20,}", "xai-[A-Za-z0-9]{20,}",
  "pplx-[A-Za-z0-9]{20,}", "hf_[A-Za-z0-9]{20,}", "r8_[A-Za-z0-9]{20,}", "nvapi-[A-Za-z0-9_-]{20,}", "tgp_v1_[A-Za-z0-9_-]{20,}", "fw_[A-Za-z0-9]{20,}",
  "gh[pousr]_[A-Za-z0-9]{30,}", "github_pat_[A-Za-z0-9_]{30,}", "glpat-[A-Za-z0-9_-]{20,}", "(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{16,}",
  "xox[abprs]-[A-Za-z0-9-]{20,}", "xapp-[A-Za-z0-9-]{30,}", "(?:AKIA|ASIA)[A-Z0-9]{16}(?![A-Za-z0-9])",
  "csk-[a-z0-9]{30,}", "sk_[0-9a-f]{40,}", "pa-[A-Za-z0-9_-]{40,}", "tvly-[A-Za-z0-9-]{24,}", "lsv2_(?:pt|sk)_[0-9a-f_]{30,}", "npm_[A-Za-z0-9]{30,}", "SG\\.[A-Za-z0-9_-]{16,}\\.[A-Za-z0-9_-]{30,}",
  "(?:SK|key-)[0-9a-f]{32}(?![A-Za-z0-9])", "shp(?:at|ca|pa|ss)_[0-9a-f]{32}", "do[opr]_v1_[0-9a-f]{60,}", "ntn_[A-Za-z0-9]{40,}", "lin_api_[A-Za-z0-9]{30,}", "sbp_[0-9a-f]{40}", "GOCSPX-[A-Za-z0-9_-]{24,}",
  "pat[A-Za-z0-9]{14}\\.[0-9a-f]{60,}", "[0-9]{8,10}:AA[A-Za-z0-9_-]{30,}", "[MNO][A-Za-z0-9_-]{22,}\\.[A-Za-z0-9_-]{6}\\.[A-Za-z0-9_-]{27,}", "[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}:[0-9a-f]{32}",
  "eyJ[A-Za-z0-9_-]{10,}\\.eyJ[A-Za-z0-9_-]{10,}\\.[A-Za-z0-9_-]{20,}", "-----BEGIN (?:[A-Z]+ )?PRIVATE KEY-----", "[a-z][a-z0-9+.]{2,20}://[^\\s:/@]{1,64}:[^\\s/@]{8,}@",
].join("|") + ")";

// ── looking ──────────────────────────────────────────────────────────────

/** One thing a finding is about. `id` is all that is kept of it. */
export interface Thing { id: string; name: string; note: string; stale?: boolean; go?: Go }

interface Look {
  id: string;
  /** What it looks at, for the list on the page. */
  looksAt: string;
  /** "fix" comes first: it is a weakness. "look" is something the person chose, to look at again. */
  weight: "fix" | "look";
  find: (sql: Sql, userId: string, now: Date) => Promise<Thing[]>;
  words: (things: Thing[]) => { title: string; why: string; label: string; go: Go };
}

const many = (n: number, one: string, more = one + "s") => `${n} ${n === 1 ? one : more}`;
const cut = (v: unknown, max = 80): string => { const t = String(v ?? "").replace(/\s+/g, " ").trim(); return t.length > max ? t.slice(0, max - 1) + "…" : t; };
const dateOf = (v: unknown): Date | null => {
  if (!v) return null;
  const d = v instanceof Date ? v : new Date(String(v));
  return Number.isNaN(d.getTime()) ? null : d;
};
const day = (v: unknown): string => dateOf(v)?.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }) ?? "a day that isn't known";
const olderThan = (v: unknown, days: number, now: Date): boolean => { const d = dateOf(v); return !!d && now.getTime() - d.getTime() > days * 86_400_000; };
/** " One of them hasn't been used for 90 days.", or nothing when all of them are in use. */
const staleWords = (things: Thing[], one: string, more: string): string => {
  const n = things.filter((t) => t.stale).length;
  return !n ? "" : n === 1 ? ` ${things.length === 1 ? "This one" : "One of them"} ${one}.` : ` ${n} ${more}.`;
};

type KeyRow = { base_url: string; key_sealed: string; key_hint: string };
const keyRow = async (sql: Sql, userId: string) =>
  (await sql.query<KeyRow>("SELECT base_url, key_sealed, key_hint FROM buzzy_user_ai_keys WHERE user_id = $1", [userId]))[0];
const KEY_BOX = { label: "Open your AI key", go: { to: "key" } as Go };
const theKey = (r: KeyRow): Thing[] => [{ id: "ai-key", name: `The key that ends in ${cut(r.key_hint, 4)}`, note: "" }];

/** The address goes in clear text to another machine. The same machine is no network. */
function inClearText(address: string): boolean {
  try {
    const u = new URL(address);
    return u.protocol !== "https:" && !/^(localhost|127(\.\d+){3}|\[::1\]|.*\.localhost)$/i.test(u.hostname);
  } catch { return true; }
}

export const LOOKS: readonly Look[] = [
  {
    id: "key_printed", weight: "fix", looksAt: "How your AI key is locked away, and whether it still opens",
    find: async (sql, userId) => { const r = await keyRow(sql, userId); return r && sealState(r.key_sealed) === "printed" ? theKey(r) : []; },
    words: () => ({
      title: "Your AI key is behind an old lock",
      why: "It was locked with a secret that is printed in BeeZilla's public code, so somebody with a copy of the database could open it. " +
        (canSeal() ? "Save your key again and it gets a new lock. A new key from your AI company is safer still." : noSealWords()),
      ...KEY_BOX,
    }),
  },
  {
    id: "key_shut", weight: "fix", looksAt: "",
    find: async (sql, userId) => { const r = await keyRow(sql, userId); return r && sealState(r.key_sealed) === "shut" ? theKey(r) : []; },
    words: () => ({
      title: "Your saved AI key doesn't open any more",
      why: "BeeZilla can't read it, so it can't be used. " + (canSeal() ? "Save it again, or remove it." : noSealWords()),
      ...KEY_BOX,
    }),
  },
  {
    id: "key_plain", weight: "fix", looksAt: "Whether the address your AI key goes to is encrypted (https)",
    find: async (sql, userId) => { const r = await keyRow(sql, userId); return r && inClearText(String(r.base_url)) ? theKey(r) : []; },
    words: () => ({
      title: "Your AI key travels unencrypted",
      why: "The address it goes to doesn't start with https, so somebody on the network in between could read the key and what you write.",
      ...KEY_BOX,
    }),
  },
  {
    id: "key_in_notes", weight: "fix", looksAt: "Whether a key is written down in a flow, a recipe, an agent's notes or a repeating job",
    find: async (sql, userId) => {
      const rows = await sql.query<{ kind: string; id: string; name: string }>(
        `SELECT 'flow' AS kind, id, title AS name FROM buzzy_graphs WHERE user_id = $1 AND (spec::text ~ $2 OR title ~ $2 OR COALESCE(description, '') ~ $2)
         UNION ALL SELECT 'recipe', id, name FROM buzzy_board_recipes WHERE user_id = $1 AND (graph::text ~ $2 OR name ~ $2)
         UNION ALL SELECT 'agent', id, name FROM buzzy_agents WHERE user_id = $1 AND (instructions ~ $2 OR role ~ $2 OR name ~ $2)
         UNION ALL SELECT 'job', id, name FROM buzzy_scheduled_jobs WHERE user_id = $1 AND (prompt ~ $2 OR name ~ $2)
         ORDER BY 1, 2 LIMIT ${MOST_THINGS}`, [userId, KEY_SHAPES]);
      const where: Record<string, { note: string; go: (id: string) => Go }> = {
        flow: { note: "a flow", go: (id) => ({ to: "page", href: "/buzzy/orchestrate?graph=" + encodeURIComponent(id) }) },
        recipe: { note: "a recipe", go: () => ({ to: "page", href: "/buzzy/recipes" }) },
        agent: { note: "an agent's notes: ⋯ beside it, then Edit", go: (id) => ({ to: "page", href: "/buzzy/talk?agent=" + encodeURIComponent(id) }) },
        job: { note: "a repeating job", go: () => ({ to: "page", href: "/buzzy/planner" }) },
      };
      // A key can be in the name itself, and then the name is not shown either.
      return rows.map((r) => ({ id: `${r.kind}:${r.id}`, name: new RegExp(KEY_SHAPES).test(r.name) ? "One with a key in its name" : cut(r.name), note: where[r.kind]!.note, go: where[r.kind]!.go(r.id) }));
    },
    words: (t) => ({
      title: `Something that looks like a key is written down in ${many(t.length, "place")}`,
      why: "What is written there can reach the AI, or somebody you share it with. Keys belong in their own box. If it is a real key, make a new one at the company it is from.",
      label: "Open", go: t[0]!.go!,
    }),
  },
  {
    id: "open_mode", weight: "look", looksAt: "Whether you are in Open, where others can see your boards",
    find: async (sql, userId) => ((await readMode(sql, userId)).mode === "open" ? [{ id: "open", name: "", note: "" }] : []),
    words: () => ({
      title: "You're in Open",
      why: "Everyone signed in to BeeZilla can see your boards, and the pictures, music and 3D models on them.",
      label: "Open the mode setting", go: { to: "mode" },
    }),
  },
  {
    id: "standing_yes", weight: "look", looksAt: "What you let BeeZilla do without asking",
    find: async (sql, userId) => {
      const rows = await sql.query<{ category: string; answer: string; limit_honey: number | null; limit_count: number | null }>(
        "SELECT category, answer, limit_honey, limit_count FROM buzzy_approvals WHERE user_id = $1 AND answer IN ('general', 'dont_ask')", [userId]);
      return CATEGORIES.filter((c) => c.here && c.canBeGeneral && c.risk >= LETS_THROUGH).flatMap((c) => {
        const r = rows.find((x) => x.category === c.id);
        if (!r) return [];
        const most = c.limited === "honey" ? `up to ${r.limit_honey ?? 0} honey a month` : c.limited === "count" ? (r.limit_count == null ? "no limit set" : `up to ${r.limit_count} a month`) : "";
        return [{ id: c.id, name: c.name, note: [`risk ${c.risk} of 10`, most].filter(Boolean).join(", ") }];
      });
    },
    words: (t) => ({
      title: `BeeZilla may do ${many(t.length, "riskier thing")} without asking you`,
      why: "You said yes to this from now on. In Approvals you can take it back or set a lower limit.",
      label: "Open Approvals", go: { to: "page", href: "/buzzy/approvals" },
    }),
  },
  {
    id: "links", weight: "look", looksAt: "Links to boards, pages and documents that are still open, and since when",
    find: async (sql, userId) => (await sql.query<{ board_id: string; title: string; at: unknown }>(
      `SELECT board_id, title, COALESCE(yes_at, created_at) AS at FROM buzzy_page_shares
        WHERE user_id = $1 AND revoked_at IS NULL AND paused_at IS NULL ORDER BY COALESCE(yes_at, created_at), id LIMIT ${MOST_THINGS}`, [userId]))
      .map((r) => ({ id: r.board_id, name: cut(r.title) || "A board without a name", note: `open since ${day(r.at)}`, go: { to: "link", id: r.board_id } as Go })),
    words: (t) => ({
      title: `${many(t.length, "board is", "boards are")} open to anyone with the link`,
      why: `Whoever has the link can read the copy that was made when you shared it. ${t.length === 1 ? "It has been" : "The oldest has been"} ${t[0]!.note}.`,
      label: "See this link", go: t[0]!.go!,
    }),
  },
  {
    id: "documents", weight: "look", looksAt: "",
    find: async (sql, userId) => (await sql.query<{ doc_id: string; title: string; at: unknown; until: unknown }>(
      `SELECT s.doc_id, d.title, min(s.created_at) AS at, max(s.expires_at) AS until FROM buzzy_share_links s JOIN buzzy_documents d ON d.id = s.doc_id
        WHERE s.user_id = $1 AND s.revoked_at IS NULL AND s.expires_at > now() GROUP BY s.doc_id, d.title ORDER BY min(s.created_at), s.doc_id LIMIT ${MOST_THINGS}`, [userId]))
      .map((r) => ({ id: r.doc_id, name: cut(r.title) || "A document without a name", note: `open since ${day(r.at)}, until ${day(r.until)}`, go: { to: "document", id: r.doc_id } as Go })),
    words: (t) => ({
      title: `${many(t.length, "document is", "documents are")} open to anyone with the link`,
      why: "A link stops by itself on its last day. You can turn it off sooner.",
      label: "See this link", go: t[0]!.go!,
    }),
  },
  {
    id: "boards", weight: "look", looksAt: "Boards you shared with your team or with everyone",
    find: async (sql, userId) => (await sql.query<{ id: string; board_id: string; audience: string; title: string; yes_at: unknown }>(
      `SELECT id, board_id, audience, title, yes_at FROM buzzy_board_shares
        WHERE user_id = $1 AND revoked_at IS NULL AND paused_at IS NULL ORDER BY yes_at, id LIMIT ${MOST_THINGS}`, [userId]))
      .map((r) => ({ id: r.id, name: cut(r.title) || "A board without a name", note: `${r.audience === "world" ? "everyone signed in" : "your team"}, since ${day(r.yes_at)}`, go: { to: "board", id: r.board_id } as Go })),
    words: (t) => ({
      title: `${many(t.length, "board is", "boards are")} shared with other people`,
      why: "They read the copy that was made when you said yes. Share, on the board itself, turns it off.",
      label: "Open the board", go: t[0]!.go!,
    }),
  },
  {
    id: "team", weight: "look", looksAt: "Who is on your team, and invitations nobody answered",
    find: async (sql, userId, now) => (await sql.query<{ id: string; email: string; role: string; status: string; invited_at: unknown; accepted_at: unknown }>(
      `SELECT id, email, role, status, invited_at, accepted_at FROM buzzy_team_members
        WHERE owner_user_id = $1 AND status IN ('active', 'invited') ORDER BY status, invited_at, id LIMIT ${MOST_THINGS}`, [userId]))
      .map((r) => r.status === "active"
        ? { id: r.id, name: cut(r.email), note: `${r.role}, since ${day(r.accepted_at ?? r.invited_at)}` }
        : { id: r.id, name: cut(r.email), note: `invited ${day(r.invited_at)}, not joined`, stale: olderThan(r.invited_at, INVITE_STALE_DAYS, now) }),
    words: (t) => ({
      title: `${many(t.length, "other person is", "other people are")} on your team or invited to it`,
      why: `Each of them can do as much with your account as their role allows.${staleWords(t, "was invited more than two weeks ago and hasn't joined", "were invited more than two weeks ago and haven't joined")}`,
      label: "Open your team", go: { to: "team" },
    }),
  },
  {
    id: "servers", weight: "look", looksAt: "Servers and computers that can use your account, and ones that haven't for a while",
    find: async (sql, userId, now) => (await sql.query<{ id: string; client_name: string | null; client_host: string | null; created_at: unknown; credential_last_used_at: unknown }>(
      `SELECT id, client_name, client_host, created_at, credential_last_used_at FROM device_grants
        WHERE user_id = $1 AND (status = 'redeemed' OR (status = 'approved' AND expires_at > now())) ORDER BY created_at, id LIMIT ${MOST_THINGS}`, [userId]))
      .map((r) => usedThing(r.id, r.client_name || r.client_host || "A server without a name", r.credential_last_used_at, r.created_at, now)),
    words: (t) => ({
      title: `${many(t.length, "server")} can use your account`,
      why: `A server can use BeeZilla as you until you revoke it.${staleWords(t, "hasn't been used for 90 days", "haven't been used for 90 days")}`,
      label: "Open your servers", go: { to: "page", href: "/buzzy/device" },
    }),
  },
  {
    id: "computers", weight: "look", looksAt: "",
    find: async (sql, userId, now) => (await sql.query<{ id: string; name: string; created_at: unknown; last_seen_at: unknown }>(
      `SELECT id, name, created_at, last_seen_at FROM buzzy_sync_devices WHERE user_id = $1 AND revoked_at IS NULL ORDER BY created_at, id LIMIT ${MOST_THINGS}`, [userId]))
      .map((r) => usedThing(r.id, r.name || "A computer without a name", r.last_seen_at, r.created_at, now)),
    words: (t) => ({
      title: `${many(t.length, "computer is", "computers are")} linked to your account`,
      why: `Your work in the cloud comes down to a linked computer by itself.${staleWords(t, "hasn't been seen for 90 days", "haven't been seen for 90 days")}`,
      label: "Open your computers", go: { to: "page", href: "/buzzy/cloud" },
    }),
  },
  {
    id: "jobs_web", weight: "look", looksAt: "Repeating jobs that can go on the web while you are away",
    find: async (sql, userId) => {
      // In Lockdown a repeating job runs without the web (scheduledRun.ts). Not knowing counts as able to.
      if ((await lockdownState(sql, userId)) === "on") return [];
      return (await sql.query<{ id: string; name: string; cadence: string }>(
        `SELECT id, name, cadence FROM buzzy_scheduled_jobs WHERE user_id = $1 AND enabled ORDER BY created_at, id LIMIT ${MOST_THINGS}`, [userId]))
        .map((r) => ({ id: r.id, name: cut(r.name), note: cut(r.cadence, 20) }));
    },
    words: (t) => ({
      title: `${many(t.length, "repeating job")} can use the web while you're away`,
      why: "What a web page says can end up in the draft. Each run only leaves a draft for you to approve, and in Lockdown it runs without the web.",
      label: "Open the Planner", go: { to: "page", href: "/buzzy/planner" },
    }),
  },
];

function usedThing(id: string, name: string, used: unknown, made: unknown, now: Date): Thing {
  return { id, name: cut(name), note: used ? `last used ${day(used)}` : `connected ${day(made)}, not used yet`, stale: olderThan(used ?? made, STALE_DAYS, now) };
}

/** What is said not to be looked at, so that a clean list isn't read as more than it is. */
export const NOT_LOOKED_AT = "It doesn't look at your computer, at other programs, at your passwords or at what you wrote in conversations. It can miss things.";

/** Every look, or only the named ones. A look that can't be read is named in `unread`, never left out quietly. */
export async function look(sql: Sql, userId: string, now = new Date(), only?: readonly string[]): Promise<{ found: Map<string, Thing[]>; unread: string[] }> {
  const found = new Map<string, Thing[]>(), unread: string[] = [];
  for (const l of LOOKS) {
    if (only && !only.includes(l.id)) continue;
    try {
      const things = await l.find(sql, userId, now);
      if (things.length) found.set(l.id, things);
    } catch (e) {
      // A database from before that part existed holds none of it.
      if ((e as { code?: unknown } | null)?.code === "42P01") continue;
      console.error("[buzzy] checkup:", l.id, (e as Error)?.message ?? e);
      unread.push(l.id);
    }
  }
  return { found, unread };
}

// ── keeping ──────────────────────────────────────────────────────────────

/** Kinds and ids. Nothing else about a weak spot is written down. */
interface Kept { kind: string; ids: string[] }
interface Row { checked_at: Date; by_itself: boolean; tell: boolean; seen: boolean; found: Kept[]; unread: string[] }

const keptOf = (v: unknown): Kept[] => {
  const list = typeof v === "string" ? JSON.parse(v) : v;
  return Array.isArray(list) ? list.filter((k) => k && typeof k.kind === "string" && Array.isArray(k.ids)).map((k) => ({ kind: k.kind, ids: k.ids.map(String) })) : [];
};
const listOf = (v: unknown): string[] => { const list = typeof v === "string" ? JSON.parse(v) : v; return Array.isArray(list) ? list.map(String) : []; };

async function lastCheck(sql: Sql, userId: string): Promise<Row | null> {
  const r = (await sql.query<Record<string, unknown>>(
    `SELECT checked_at, by_itself, tell, seen_at, found, unread FROM buzzy_checkups
      WHERE user_id = $1 AND checked_at > now() - make_interval(days => $2::int)`, [userId, KEEP_DAYS]))[0];
  const at = dateOf(r?.checked_at);
  return r && at ? { checked_at: at, by_itself: r.by_itself === true, tell: r.tell === true, seen: !!r.seen_at, found: keptOf(r.found), unread: listOf(r.unread) } : null;
}

/** Everybody's records that are past their 30 days go, whoever happens to be here. */
const forgetOld = (sql: Sql) => sql.query("DELETE FROM buzzy_checkups WHERE COALESCE(checked_at, daily_at) <= now() - make_interval(days => $1::int)", [KEEP_DAYS]);

async function check(sql: Sql, userId: string, how: { byItself: boolean; tell: boolean }): Promise<{ fresh: number }> {
  const before = await lastCheck(sql, userId);
  const { found, unread } = await look(sql, userId);
  const kept: Kept[] = [...found].map(([kind, things]) => ({ kind, ids: things.map((t) => t.id) }));
  // What is new since the last time, so that the same open link isn't brought up every day.
  const known = new Set((before?.found ?? []).flatMap((k) => k.ids.map((id) => k.kind + " " + id)));
  const fresh = kept.flatMap((k) => k.ids.map((id) => k.kind + " " + id)).filter((x) => !known.has(x)).length;
  const waiting = !!before && before.by_itself && before.tell && !before.seen;
  await sql.query(
    `INSERT INTO buzzy_checkups (user_id, checked_at, by_itself, tell, seen_at, found, unread)
     VALUES ($1, now(), $2::boolean, $3::boolean, CASE WHEN $4::boolean THEN NULL ELSE now() END, $5::jsonb, $6::jsonb)
     ON CONFLICT (user_id) DO UPDATE SET checked_at = now(), by_itself = EXCLUDED.by_itself, tell = EXCLUDED.tell,
       seen_at = EXCLUDED.seen_at, found = EXCLUDED.found, unread = EXCLUDED.unread`,
    [userId, how.byItself, how.tell, how.byItself && how.tell && (fresh > 0 || waiting), JSON.stringify(kept), JSON.stringify(unread)]);
  return { fresh };
}

export interface Finding { kind: string; weight: "fix" | "look"; title: string; why: string; things: Omit<Thing, "id">[]; more: number; label: string; go: Go }
export interface CheckView { at: string; byItself: boolean; findings: Finding[]; unread: number }

/** The kept result as the page shows it: looked up again, so what was fixed since is gone, also from the record. */
async function shownCheck(sql: Sql, userId: string, row: Row): Promise<CheckView> {
  const kinds = row.found.map((k) => k.kind);
  const again = kinds.length ? await look(sql, userId, new Date(), kinds) : { found: new Map<string, Thing[]>(), unread: [] };
  const findings: Finding[] = [], still: Kept[] = [];
  for (const l of LOOKS) {
    const kept = row.found.find((k) => k.kind === l.id);
    if (!kept) continue;
    if (again.unread.includes(l.id)) { still.push(kept); continue; }
    const things = (again.found.get(l.id) ?? []).filter((t) => kept.ids.includes(t.id));
    if (!things.length) continue;
    still.push({ kind: l.id, ids: things.map((t) => t.id) });
    findings.push({ kind: l.id, weight: l.weight, ...l.words(things), things: things.filter((t) => t.name).slice(0, NAMED).map(({ id: _id, ...t }) => t), more: Math.max(0, things.length - NAMED) });
  }
  const count = (k: Kept[]) => k.reduce((n, x) => n + x.ids.length, 0);
  if (count(still) !== count(row.found)) {
    // Only the record that was read: a check that ran in between keeps its own.
    await sql.query("UPDATE buzzy_checkups SET found = $2::jsonb WHERE user_id = $1 AND date_trunc('milliseconds', checked_at) = $3::timestamptz", [userId, JSON.stringify(still), row.checked_at.toISOString()]);
  }
  findings.sort((a, b) => Number(a.weight === "look") - Number(b.weight === "look"));
  return { at: row.checked_at.toISOString(), byItself: row.by_itself, findings, unread: new Set([...row.unread, ...again.unread]).size };
}

// ── the page ─────────────────────────────────────────────────────────────

async function answerTo(sql: Sql, userId: string, category: string): Promise<{ answer: Answer; row: ApprovalRow | null }> {
  const row = (await sql.query<ApprovalRow>(
    "SELECT answer, limit_honey, limit_count, to_char(used_month, 'YYYY-MM-DD') AS used_month, used_honey, used_count FROM buzzy_approvals WHERE user_id = $1 AND category = $2", [userId, category]))[0] ?? null;
  const v = mayDo(categoryOf(category), row, { locked: false });
  return { answer: v === "go_and_tell" ? "general" : v === "go" ? "dont_ask" : v === "no" ? "never" : "ask", row };
}

/** What BeeZilla did for them lately, the newest first. In Lockdown nothing comes from the Hive, its notes included. */
async function lately(sql: Sql, userId: string, locked: boolean, last: CheckView | null): Promise<{ at: string; line: string }[]> {
  const out: { at: string; line: string }[] = [];
  if (last) {
    const n = last.findings.length;
    out.push({ at: last.at, line: `Checked for weak spots${last.byItself ? "" : ", when you asked"}: ${n ? `${n} still to look at` : "nothing left to look at"}.` });
  }
  if (!locked) {
    const notes = await sql.query<{ line: string; created_at: unknown }>(
      "SELECT line, created_at FROM buzzy_hive_notes WHERE user_id = $1 AND created_at > now() - interval '30 days' ORDER BY id DESC LIMIT 8", [userId]);
    for (const n of notes) out.push({ at: dateOf(n.created_at)?.toISOString() ?? "", line: cut(n.line, 300) });
  }
  const tidy = (await sql.query<{ tidied_at: unknown; moved: unknown }>("SELECT tidied_at, moved FROM buzzy_brain_tidy WHERE user_id = $1 AND tidied_at > now() - interval '30 days'", [userId]))[0];
  const moved = Number(tidy?.moved ?? 0);
  if (tidy && moved > 0) out.push({ at: dateOf(tidy.tidied_at)?.toISOString() ?? "", line: `Tidied your memory: put ${many(moved, "thing")} in a folder.` });
  return out.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0)).slice(0, 8);
}

export interface CheckupView {
  ok: true;
  lockdown: boolean;
  answers: { security_check: Answer; cheaper_way: Answer };
  check: CheckView | null;
  looksAt: string[];
  notLookedAt: string;
  use: UseReport | null;
  background: Background | null;
  lately: { at: string; line: string }[] | null;
}

/** GET. One part that can't be read is null and said on the page; the others still show. */
export async function checkupView(sql: Sql, userId: string, now = new Date()): Promise<CheckupView> {
  const part = async <T>(what: string, run: () => Promise<T>): Promise<T | null> => {
    try { return await run(); } catch (e) { console.error("[buzzy] checkup page:", what, (e as Error)?.message ?? e); return null; }
  };
  const state = await lockdownState(sql, userId);
  const mode = state === "on" ? "lockdown" : state === "unread" ? null : await part("mode", async () => (await readMode(sql, userId)).mode);
  const row = await lastCheck(sql, userId);
  const last = row ? await shownCheck(sql, userId, row) : null;
  return {
    ok: true, lockdown: state === "on",
    answers: { security_check: (await answerTo(sql, userId, "security_check")).answer, cheaper_way: (await answerTo(sql, userId, "cheaper_way")).answer },
    check: last,
    looksAt: LOOKS.map((l) => l.looksAt).filter(Boolean), notLookedAt: NOT_LOOKED_AT,
    use: await part("use", () => useReport(sql, userId, now)),
    background: await part("background", () => background(sql, userId, mode, now)),
    lately: await part("lately", () => lately(sql, userId, state !== "off", last)),
  };
}

/**
 * When BeeZilla is opened. Without a standing yes nothing is looked at and nothing is written. With
 * one, the first request of a day takes the day in one statement, so two tabs make one check.
 * `tell` is how many findings wait for the person to look at them.
 */
export async function dailyCheck(sql: Sql, userId: string): Promise<{ ran: boolean; tell: number }> {
  const { answer } = await answerTo(sql, userId, "security_check");
  let ran = false;
  if (answer === "general" || answer === "dont_ask") {
    await forgetOld(sql);
    const mine = await sql.query(
      `INSERT INTO buzzy_checkups (user_id, daily_at) VALUES ($1, now())
       ON CONFLICT (user_id) DO UPDATE SET daily_at = now()
         WHERE GREATEST(buzzy_checkups.daily_at, buzzy_checkups.checked_at) IS NULL OR GREATEST(buzzy_checkups.daily_at, buzzy_checkups.checked_at) <= now() - interval '24 hours'
       RETURNING 1 AS mine`, [userId]);
    if (mine.length) {
      const d = await decide(sql, userId, "security_check");
      if (d.verdict === "go" || d.verdict === "go_and_tell") { await check(sql, userId, { byItself: true, tell: d.tell }); ran = true; }
    }
  }
  const row = await lastCheck(sql, userId);
  const tell = row && row.by_itself && row.tell && !row.seen ? (await shownCheck(sql, userId, row)).findings.length : 0;
  return { ran, tell };
}

export async function cheaper(sql: Sql, userId: string, standing: boolean): Promise<{ looked: boolean; hints: Hint[] }> {
  if (standing) {
    const d = await decide(sql, userId, "cheaper_way");
    if (d.verdict !== "go" && d.verdict !== "go_and_tell") return { looked: false, hints: [] };
  }
  return { looked: true, hints: cheaperHints(await hintFacts(sql, userId)) };
}

const reply = (status: number, body: Record<string, unknown>): Reply => ({ status, body });

/** The whole of /api/buzzy/checkup, without the web server around it. `rest` comes after it; `userId` empty: signed out. */
export async function checkupRoute(sql: Sql, userId: string, method: string, rest: string, body?: unknown): Promise<Reply> {
  if (!userId) return reply(401, { ok: false, error: "Sign in to see your checkup.", code: "signed_out" });
  const what = rest.replace(/^\/+|\/+$/g, "");
  if (!["", "daily", "cheaper", "seen"].includes(what)) return reply(404, { ok: false, error: "Not found", code: "not_found" });
  const reads = method === "GET" || method === "HEAD";
  if (reads ? what !== "" : method !== "POST") return reply(405, { ok: false, error: what ? "Use POST." : "Use GET or POST.", code: "method_not_allowed" });
  try {
    if (what === "daily") return reply(200, { ok: true, ...(await dailyCheck(sql, userId)) });
    if (what === "cheaper") return reply(200, { ok: true, ...(await cheaper(sql, userId, (body as { standing?: unknown } | null)?.standing === true)) });
    if (what === "seen") {
      await sql.query("UPDATE buzzy_checkups SET seen_at = now() WHERE user_id = $1 AND seen_at IS NULL", [userId]);
      return reply(200, { ok: true });
    }
    if (!reads) { await forgetOld(sql); await check(sql, userId, { byItself: false, tell: false }); }
    return reply(200, { ...(await checkupView(sql, userId)) });
  } catch (e) {
    console.error("[buzzy] checkup:", (e as Error)?.message ?? e);
    return reply(503, { ok: false, code: "unavailable", error: "BeeZilla couldn't finish the checkup just now. Nothing was changed. Try again in a moment." });
  }
}
