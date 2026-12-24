/**
 * One Idea Board, shared on its own: By link, My business, The world. The rules are in
 * boardShareRules.ts and the reasons in docs/decisions/one-board-is-shared-on-its-own-yes.md.
 *
 *   GET    /api/buzzy/board-shares?board=<id>    the three choices for the board's Share panel
 *   POST   /api/buzzy/board-shares               { board, audience, confirm: true }: share it, or
 *                                                update the copy. Without the yes nothing is made.
 *   DELETE /api/buzzy/board-shares/<id>          stop, and empty the copy
 *   GET    /api/buzzy/board-shares/with-me       boards my teams share with me
 *   GET    /api/buzzy/board-shares/world         boards shared with everyone (BZ_SHARE_WORLD=1)
 *   GET    /api/buzzy/board-shares/preview?board=<id>&audience=<key>   the page others would see
 *   GET    /buzzy/b/<id>                         the shared page, for whoever may read it
 *
 * By link is pageShare.ts, unchanged in how it works: the panel only shows its state. My business
 * and The world hold the same copy a link does (buildSnapshot: the words of the cards and the
 * conversation, never files), made at the yes. Who may read is decided on every read, from the
 * owner's mode and the reader's place in the owner's team at that moment, and everyone who may
 * not gets the same answer as for an address that never existed.
 *
 * The idea of a dormant, explicitly confirmed board share and of checking team membership on each
 * read was tried before in review/beezilla-single-board-link-core and
 * review/beezilla-private-team-text; no code is taken from them.
 */
import { randomBytes } from "node:crypto";
import type { Sql } from "@/lib/db";
import { shownName } from "./openBoards";
import {
  buildSnapshot, includesOf, iso, liveFor, MAX_LIVE_SHARES, NOT_INCLUDED, renderSharedPage, snapshotOf, statePage,
  type PageSnapshot, type Reply,
} from "./pageShare";
import {
  boardShareChoices, isLocal, modeOf, SAYS, worldIsOpen, yesCounts,
  type Audience, type MadeShare, type ShareFacts, type ShareKey,
} from "./boardShareRules";
import { ownsBoard, SCRATCH_BOARD } from "./whiteboards";

type Env = Record<string, string | undefined>;
const SHARE_ID = /^bsh_[a-f0-9]{16}$/;
const BOARD_ID = /^[A-Za-z0-9_-]{1,80}$/;
const LIST_MAX = 60;
const reply = (status: number, body: Record<string, unknown>): Reply => ({ status, body });
const isAudience = (v: unknown): v is Audience => v === "business" || v === "world";
const pageOf = (id: string) => "/buzzy/b/" + id;
const NOT_YOURS = "That board isn't on your account, so there is nothing of it to share.";

interface ShareRow {
  id: string; board_id: string; audience: Audience; title: string; snapshot: unknown; made_in: string;
  paused_at: unknown; yes_at: unknown; updated_at: unknown;
}

// ── the facts behind the three choices ───────────────────────────────────

async function teamSizeOf(sql: Sql, userId: string): Promise<number> {
  const rows = await sql<{ n: string | number }>`
    SELECT count(DISTINCT member_user_id) AS n FROM buzzy_team_members
    WHERE owner_user_id = ${userId} AND status = 'active' AND member_user_id IS NOT NULL AND member_user_id <> ${userId}`;
  return Number(rows[0]?.n ?? 0);
}

const madeOf = (row: { id: string; made_in?: string; paused_at?: unknown; yes_at?: unknown; created_at?: unknown; updated_at: unknown; snapshot?: unknown }, url: string): MadeShare => {
  const snap = snapshotOf(row.snapshot);
  return {
    id: row.id, url, madeIn: row.made_in ?? "open", pausedAt: iso(row.paused_at), since: iso(row.yes_at || row.created_at),
    updatedAt: iso(row.updated_at), includes: snap ? includesOf(snap) : [],
  };
};

/** Everything the choices depend on, and the copy a yes would share right now. */
async function factsOf(sql: Sql, userId: string, boardId: string, env: Env): Promise<{ facts: ShareFacts; snapshot: PageSnapshot | null }> {
  const local = isLocal(env);
  let mode: ShareFacts["mode"] = null;
  let openSince = "";
  try {
    const rows = await sql<{ mode: string; open_since: unknown }>`SELECT mode, open_since FROM buzzy_privacy_mode WHERE user_id = ${userId} LIMIT 1`;
    mode = modeOf(rows[0]?.mode);
    if (mode === "open") openSince = iso(rows[0]?.open_since);
  } catch (e) {
    console.error("[board-share] the mode could not be read:", (e as Error).message);
  }
  const made: ShareFacts["made"] = {};
  const link = await liveFor(sql, userId, boardId);
  if (link) made.link = madeOf(link, "/buzzy/p/" + link.token);
  const rows = await sql<ShareRow>`
    SELECT id, board_id, audience, title, snapshot, made_in, paused_at, yes_at, updated_at FROM buzzy_board_shares
    WHERE user_id = ${userId} AND board_id = ${boardId} AND revoked_at IS NULL`;
  for (const r of rows) made[r.audience] = madeOf(r, pageOf(r.id));

  // No copy is even built where nothing can be shared.
  const closed = local || mode === null || mode === "lockdown";
  const built = closed ? null : await buildSnapshot(sql, userId, boardId);
  const snapshot = built?.ok ? built.snapshot : null;
  return {
    snapshot,
    facts: {
      mode, local, openSince, made,
      worldOpen: worldIsOpen(env),
      teamSize: closed ? 0 : await teamSizeOf(sql, userId),
      includes: snapshot ? includesOf(snapshot) : [],
      cannotCopy: built && !built.ok ? built.error : "",
      cannotCopyCode: built && !built.ok ? built.code : "",
    },
  };
}

/** The board asked about: none given is the board in front of a new conversation. */
async function boardAsked(sql: Sql, userId: string, raw: unknown): Promise<string | null> {
  const id = raw === undefined || raw === null || raw === "" ? SCRATCH_BOARD : String(raw);
  return BOARD_ID.test(id) && (await ownsBoard(sql, userId, id)) ? id : null;
}

// ── the signed-in person's side ──────────────────────────────────────────

/** /api/buzzy/board-shares… (boardShare.nitro.ts checks the session; `rest` has no leading slash). */
export async function boardShareRoute(
  sql: Sql, userId: string, method: string, rest: string, query: URLSearchParams, body: unknown, env: Env = process.env,
): Promise<Reply> {
  if (rest === "with-me") {
    if (method !== "GET") return reply(405, { ok: false, error: "Use GET.", code: "method_not_allowed" });
    if (isLocal(env)) return reply(200, { ok: true, boards: [], world: [] });
    return reply(200, { ok: true, boards: await sharedWithMe(sql, userId), world: (await worldFor(sql, userId, env)) ?? [] });
  }
  if (rest === "world") {
    if (method !== "GET") return reply(405, { ok: false, error: "Use GET.", code: "method_not_allowed" });
    if (isLocal(env)) return reply(409, { ok: false, error: SAYS.local, code: "not_available_here" });
    if (!worldIsOpen(env)) return reply(409, { ok: false, error: SAYS.notOpenYet, code: "not_open_yet" });
    const boards = await worldFor(sql, userId, env);
    return boards ? reply(200, { ok: true, boards }) : reply(403, { ok: false, error: "Lockdown is on, so this is off. You can change the mode in Settings.", code: "privacy_lockdown" });
  }

  if (rest === "" && method === "GET") {
    const board = await boardAsked(sql, userId, query.get("board"));
    if (!board) return reply(404, { ok: false, error: NOT_YOURS, code: "not_your_conversation" });
    const { facts } = await factsOf(sql, userId, board, env);
    return reply(200, { ok: true, board, mode: facts.mode, choices: boardShareChoices(facts), notIncluded: NOT_INCLUDED });
  }

  if (rest === "" && method === "POST") {
    const b = (body && typeof body === "object" && !Array.isArray(body) ? body : {}) as Record<string, unknown>;
    // Only the panel's Yes (and its Update, which says the same) sends this.
    if (b.confirm !== true) return reply(400, { ok: false, error: "Nothing is shared until you confirm.", code: "confirm_needed" });
    if (!isAudience(b.audience)) return reply(400, { ok: false, error: "Choose My business or The world. A link has its own window.", code: "bad_audience" });
    const audience = b.audience;
    const board = await boardAsked(sql, userId, b.board);
    if (!board) return reply(404, { ok: false, error: NOT_YOURS, code: "not_your_conversation" });
    const { facts, snapshot } = await factsOf(sql, userId, board, env);
    const choice = boardShareChoices(facts).find((c) => c.key === audience)!;
    if (!choice.available || !snapshot || facts.mode === null || facts.mode === "lockdown") {
      return reply(409, { ok: false, error: choice.reason || SAYS.unread, code: choice.code || "mode_unread" });
    }
    if (!choice.share) {
      const count = await sql<{ n: string | number }>`SELECT count(*) AS n FROM buzzy_board_shares WHERE user_id = ${userId} AND revoked_at IS NULL`;
      if (Number(count[0]?.n ?? 0) >= MAX_LIVE_SHARES) {
        return reply(429, { ok: false, error: `You already share boards ${MAX_LIVE_SHARES} times. Stop one first.`, code: "too_many_shares" });
      }
    }
    const json = JSON.stringify(snapshot);
    const id = "bsh_" + randomBytes(8).toString("hex");
    // One live share per board and audience: a second yes updates the copy and keeps the address.
    // The yes takes a pause away; one given in Advocate also covers Open, so it stays as it is.
    const rows = await sql<{ id: string; created: boolean }>`
      INSERT INTO buzzy_board_shares (id, user_id, board_id, audience, title, snapshot, bytes, made_in)
      VALUES (${id}, ${userId}, ${board}, ${audience}, ${snapshot.title}, ${json}::jsonb, ${json.length}, ${facts.mode})
      ON CONFLICT (user_id, board_id, audience) WHERE revoked_at IS NULL DO UPDATE
        SET title = EXCLUDED.title, snapshot = EXCLUDED.snapshot, bytes = EXCLUDED.bytes, updated_at = now(),
            yes_at = CASE WHEN buzzy_board_shares.paused_at IS NULL AND (buzzy_board_shares.made_in = 'advocate' OR EXCLUDED.made_in = 'open')
              THEN buzzy_board_shares.yes_at ELSE now() END,
            made_in = CASE WHEN buzzy_board_shares.paused_at IS NULL AND buzzy_board_shares.made_in = 'advocate' THEN 'advocate' ELSE EXCLUDED.made_in END,
            paused_at = NULL
      RETURNING id, (xmax = 0) AS created`;
    const row = rows[0]!;
    return reply(row.created ? 201 : 200, { ok: true, created: row.created === true, id: row.id, url: pageOf(row.id), includes: includesOf(snapshot), notIncluded: NOT_INCLUDED });
  }

  if (method === "DELETE" && SHARE_ID.test(rest)) {
    const rows = await sql<{ id: string }>`
      UPDATE buzzy_board_shares SET revoked_at = now(), snapshot = '{}'::jsonb, bytes = 0
      WHERE id = ${rest} AND user_id = ${userId} AND revoked_at IS NULL RETURNING id`;
    return reply(200, { ok: true, revoked: rows.length > 0 });
  }
  if (rest === "") return reply(405, { ok: false, error: "Use GET or POST.", code: "method_not_allowed" });
  return reply(404, { ok: false, error: "There is no such board share.", code: "not_found" });
}

// ── what others see ──────────────────────────────────────────────────────

export interface PageRead { status: 200 | 401 | 404 | 409 | 503; html: string }
const BADGE: Record<Audience, string> = { business: "Shared with the team · read only", world: "Shared on BeeZilla · read only" };
/** The one way a copy becomes a page, for the preview and for the page itself. */
const draw = (key: ShareKey, s: PageSnapshot, ownerName: unknown) =>
  key === "link" ? renderSharedPage(s, true) : renderSharedPage(s, true, { by: shownName(ownerName), badge: BADGE[key] });

/** The page as others would see it if the person said yes now. Only for the person themself. */
export async function previewPage(sql: Sql, userId: string, rawBoard: unknown, rawAudience: unknown, env: Env = process.env): Promise<PageRead> {
  const key: ShareKey = isAudience(rawAudience) ? rawAudience : "link";
  const board = await boardAsked(sql, userId, rawBoard);
  if (!board) return NOTHING;
  const { facts, snapshot } = await factsOf(sql, userId, board, env);
  const choice = boardShareChoices(facts).find((c) => c.key === key)!;
  if (!choice.available || !snapshot) return { status: 409, html: statePage("Not shared", "There is nothing to preview.", choice.reason) };
  const who = await sql<{ name: string | null }>`SELECT name FROM "user" WHERE id = ${userId} LIMIT 1`;
  return { status: 200, html: draw(key, snapshot, who[0]?.name) };
}

const NOTHING: PageRead = {
  status: 404,
  html: statePage("Not found", "There is nothing here.", "This address is wrong, or it isn't shared with you right now."),
};

/**
 * GET /buzzy/b/<id>. Signed out, every address, right or wrong, asks for a sign-in. Signed in, a
 * reader who may not see it gets exactly what a wrong address gives.
 */
export async function readBoardPage(sql: Sql, viewerId: string | null, id: string, env: Env = process.env): Promise<PageRead> {
  if (!viewerId) {
    const next = SHARE_ID.test(id) ? "?next=" + encodeURIComponent(pageOf(id)) : "";
    return { status: 401, html: statePage("Sign in", "Sign in to open this.", "Boards shared inside BeeZilla open for people who are signed in.", { href: "/buzzy/login" + next, text: "Sign in" }) };
  }
  if (!SHARE_ID.test(id) || isLocal(env)) return NOTHING;
  try {
    const rows = await sql<ShareRow & { mode: string | null; name: string | null; mine: boolean; member: boolean; viewer_mode: string | null }>`
      SELECT s.id, s.audience, s.snapshot, s.made_in, s.paused_at, p.mode, u.name, (s.user_id = ${viewerId}) AS mine,
        EXISTS (SELECT 1 FROM buzzy_team_members m
          WHERE m.owner_user_id = s.user_id AND m.member_user_id = ${viewerId} AND m.status = 'active') AS member,
        (SELECT v.mode FROM buzzy_privacy_mode v WHERE v.user_id = ${viewerId}) AS viewer_mode
      FROM buzzy_board_shares s
      LEFT JOIN buzzy_privacy_mode p ON p.user_id = s.user_id
      LEFT JOIN "user" u ON u.id = s.user_id
      WHERE s.id = ${id} AND s.revoked_at IS NULL LIMIT 1`;
    const r = rows[0];
    if (!r || !yesCounts(modeOf(r.mode), r.made_in, r.paused_at)) return NOTHING;
    const mayRead = r.audience === "business" ? r.mine || r.member
      : r.audience === "world" && worldIsOpen(env) && (r.mine || modeOf(r.viewer_mode) !== "lockdown");
    const snap = mayRead ? snapshotOf(r.snapshot) : null;
    return snap ? { status: 200, html: draw(r.audience, snap, r.name) } : NOTHING;
  } catch (e) {
    console.error("[board-share] could not be read:", (e as Error).message);
    return { status: 503, html: statePage("Not right now", "This can't be shown right now.", "Try again in a moment.") };
  }
}

interface ListRow { id: string; title: string; made_in: string; paused_at: unknown; updated_at: unknown; mode: string | null; name: string | null }
const listed = (rows: ListRow[]) => rows
  .filter((r) => yesCounts(modeOf(r.mode), r.made_in, r.paused_at))
  .map((r) => ({ id: r.id, title: r.title || "Idea Board", by: shownName(r.name), url: pageOf(r.id), updatedAt: iso(r.updated_at) }));

/** Boards the owners of my teams share with their team, newest first. */
async function sharedWithMe(sql: Sql, userId: string) {
  return listed(await sql<ListRow>`
    SELECT s.id, s.title, s.made_in, s.paused_at, s.updated_at, p.mode, u.name FROM buzzy_board_shares s
    LEFT JOIN buzzy_privacy_mode p ON p.user_id = s.user_id
    LEFT JOIN "user" u ON u.id = s.user_id
    WHERE s.audience = 'business' AND s.revoked_at IS NULL AND s.paused_at IS NULL AND s.user_id <> ${userId}
      AND (p.mode = 'open' OR (COALESCE(p.mode, 'advocate') = 'advocate' AND s.made_in = 'advocate'))
      AND EXISTS (SELECT 1 FROM buzzy_team_members m
        WHERE m.owner_user_id = s.user_id AND m.member_user_id = ${userId} AND m.status = 'active')
    ORDER BY s.updated_at DESC LIMIT ${LIST_MAX}`);
}

/** Boards shared with everyone signed in; null when that is off, or the reader is in Lockdown. */
async function worldFor(sql: Sql, userId: string, env: Env) {
  if (!worldIsOpen(env)) return null;
  const mine = await sql<{ mode: string }>`SELECT mode FROM buzzy_privacy_mode WHERE user_id = ${userId} LIMIT 1`;
  const mode = modeOf(mine[0]?.mode);
  if (mode === null || mode === "lockdown") return null;
  return listed(await sql<ListRow>`
    SELECT s.id, s.title, s.made_in, s.paused_at, s.updated_at, p.mode, u.name FROM buzzy_board_shares s
    LEFT JOIN buzzy_privacy_mode p ON p.user_id = s.user_id
    LEFT JOIN "user" u ON u.id = s.user_id
    WHERE s.audience = 'world' AND s.revoked_at IS NULL AND s.paused_at IS NULL AND s.user_id <> ${userId}
      AND (p.mode = 'open' OR (COALESCE(p.mode, 'advocate') = 'advocate' AND s.made_in = 'advocate'))
    ORDER BY s.updated_at DESC LIMIT ${LIST_MAX}`);
}
