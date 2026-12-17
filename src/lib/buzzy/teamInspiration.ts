import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import type { Sql } from "@/lib/db";

/** Reviewed text only, for one explicit owner-account Team. No public reader uses this store. */
type Store = Pick<Sql, "query">;
export type TeamInspirationPrincipal = { id: string; email: string | null; emailVerified?: boolean };
type RouteReply = { status: number; body: Record<string, unknown> };
type Part = { id: string; role: "user" | "assistant"; text: string };
type Selection = { session: string; ids: string[] };

const MAX_PARTS = 8;
const MAX_SOURCE_ROWS = 40;
const MAX_PART_BYTES = 4096;
const ID = /^[A-Za-z0-9_-]{1,120}$/;
const ITEM = /^ti_[a-f0-9]{32}$/;
const MESSAGE = /^[1-9][0-9]{0,17}$/;
const TOKEN = /^[a-f0-9]{64}$/;
const REVIEW_TTL_MS = 5 * 60_000;
// The pilot fails closed after process restart or on a different worker. A shared review signer
// would be a separate rollout decision; no long-lived identity, token store or new secret here.
const REVIEW_KEY = randomBytes(32);
export const TEAM_INSPIRATION_REQUEST_BYTES = 4096;

const response = (status: number, body: Record<string, unknown>): RouteReply => ({ status, body });
const error = (status: number, code: string): RouteReply => response(status, { ok: false, code });
const notFound = () => error(404, "team_item_unavailable");
const badSelection = () => error(400, "select_saved_text");
const isPart = (r: Part) => (r.role === "user" || r.role === "assistant") && typeof r.text === "string" &&
  r.text.trim().length > 0 && Buffer.byteLength(r.text, "utf8") <= MAX_PART_BYTES &&
  !/(?:https?:\/\/|\/api\/|\b(?:data|blob):)/i.test(r.text);

function selection(body: Record<string, unknown>): Selection | null {
  if (typeof body.session !== "string" || !ID.test(body.session) || !Array.isArray(body.messages)) return null;
  const ids: unknown[] = body.messages;
  if (ids.length < 1 || ids.length > MAX_PARTS ||
      !ids.every((id): id is string => typeof id === "string" && MESSAGE.test(id)) ||
      new Set(ids).size !== ids.length) return null;
  return { session: body.session, ids };
}

/** The reviewed bytes, in the chosen order, bind the actor's Team and this one item. */
function tokenFor(team: string, session: string, item: string, expires: number, parts: Part[]): string {
  return createHmac("sha256", REVIEW_KEY).update(JSON.stringify([team, session, item, expires, parts])).digest("hex");
}

function reviewedParts(parts: Part[]) {
  return parts.map(({ role, text }) => ({ role, text }));
}

/** Checked inside each protected SELECT; an explicit wrong Team never falls back to the actor's data. */
const VIEW = `
  NOT EXISTS (
    SELECT 1 FROM buzzy_privacy_mode p WHERE p.mode = 'lockdown' AND p.user_id IN ($1, $2)
  ) AND (
    $1 = $2 OR EXISTS (
      SELECT 1 FROM buzzy_team_members m
      WHERE m.owner_user_id = $1 AND m.member_user_id = $2 AND LOWER(m.email) = $3
        AND m.status = 'active' AND m.role IN ('admin', 'member', 'reviewer')
    )
  )`;

/** All reviewed parts must still exist and match the same owned visible source. Never return a partial deletion. */
const LIVE = `
  SELECT p.item_id, MIN(p.created_at) AS created_at, MAX(p.part_count) AS part_count
  FROM permitted
  JOIN buzzy_team_inspiration_parts p ON 1 = 1
  JOIN buzzy_sessions s ON s.id = p.source_session_id AND s.user_id = p.team_owner_user_id
  JOIN buzzy_chat_messages c ON c.id = p.source_message_id
    AND c.user_id = p.team_owner_user_id AND c.session_id = p.source_session_id
    AND c.role = p.role AND c.content = p.message_text
  WHERE p.team_owner_user_id = $1 AND p.revoked_at IS NULL
  GROUP BY p.item_id HAVING COUNT(*) = MAX(p.part_count)`;

async function loadSelection(sql: Store, team: string, pick: Selection): Promise<Part[] | null> {
  const marks = pick.ids.map((_, i) => "$" + (i + 3)).join(", ");
  const found = await sql.query<Part>(`
    SELECT CAST(c.id AS TEXT) AS id, c.role, c.content AS text
    FROM buzzy_chat_messages c JOIN buzzy_sessions s ON s.id = c.session_id AND s.user_id = c.user_id
    WHERE c.user_id = $1 AND s.id = $2 AND c.role IN ('user', 'assistant')
      AND CAST(c.id AS TEXT) IN (${marks})
      AND NOT EXISTS (SELECT 1 FROM buzzy_privacy_mode WHERE user_id = $1 AND mode = 'lockdown')
  `, [team, pick.session, ...pick.ids]);
  const byId = new Map(found.map((p) => [p.id, p]));
  const ordered = pick.ids.map((id) => byId.get(id));
  if (ordered.some((p) => !p || !isPart(p))) return null;
  return ordered as Part[];
}

async function createReviewedItem(sql: Store, team: string, session: string, item: string, parts: Part[]): Promise<boolean> {
  const args: unknown[] = [team, session, item, parts.length];
  const values = parts.map((p, i) => {
    const at = args.length + 1;
    args.push(i, p.id, p.role, p.text);
    return `(CAST($${at} AS INTEGER), CAST($${at + 1} AS TEXT), CAST($${at + 2} AS TEXT), CAST($${at + 3} AS TEXT))`;
  }).join(", ");
  // Repeat source ownership, exact selected bytes and Lockdown in the insert itself.
  // A source change between preview/recheck and write cannot publish a different revision.
  try {
    const rows = await sql.query<{ item_id: string }>(`
    WITH requested(position, id, role, text) AS (VALUES ${values}),
    matched AS (
      SELECT w.position, c.id, w.role, w.text
      FROM requested w JOIN buzzy_chat_messages c
        ON c.id = CAST(w.id AS BIGINT) AND c.role = w.role AND c.content = w.text
      JOIN buzzy_sessions s ON s.id = c.session_id AND s.user_id = c.user_id
      WHERE c.user_id = $1 AND s.id = $2
    )
    INSERT INTO buzzy_team_inspiration_parts
      (item_id, position, part_count, team_owner_user_id, source_session_id, source_message_id, role, message_text)
    SELECT $3, a.position, CAST($4 AS INTEGER), $1, $2, a.id, a.role, a.text FROM matched a
    WHERE (SELECT COUNT(*) FROM matched) = CAST($4 AS INTEGER)
      AND NOT EXISTS (SELECT 1 FROM buzzy_privacy_mode WHERE user_id = $1 AND mode = 'lockdown')
      AND NOT EXISTS (SELECT 1 FROM buzzy_team_inspiration_parts WHERE team_owner_user_id = $1 AND item_id = $3)
    RETURNING item_id
    `, args);
    return rows.length === parts.length;
  } catch (e) {
    // Uniqueness aborts the whole competing statement; never combine pieces from two confirmations.
    if (e && typeof e === "object" && "code" in e && e.code === "23505") return false;
    throw e;
  }
}

/**
 * R1: the verified Team owner may share/revoke their own saved text. Current active
 * Team admins, members and reviewers can read only the selected Team's active items.
 * No URL/share token, enumeration fallback, model search, attachments or source edits.
 */
export async function teamInspirationRoute(
  sql: Store,
  user: TeamInspirationPrincipal | null,
  team: string,
  method: string,
  rest: string,
  input: unknown,
  now = Date.now(),
): Promise<RouteReply> {
  if (!user) return error(401, "signed_out");
  if (user.emailVerified !== true || !user.email?.trim() || !ID.test(user.id)) return error(403, "verified_sign_in_required");
  if (!ID.test(team)) return notFound();

  if (method === "GET" && rest === "") {
    const rows = await sql.query<{ item_id: string | null; created_at: unknown; part_count: number }>(`
      WITH permitted AS (SELECT 1 WHERE ${VIEW}), live AS (${LIVE})
      SELECT l.item_id, l.created_at, l.part_count
      FROM permitted LEFT JOIN live l ON 1 = 1
      ORDER BY l.created_at DESC, l.item_id DESC LIMIT 40
    `, [team, user.id, user.email.trim().toLowerCase()]);
    if (!rows.length) return notFound();
    return response(200, { ok: true, items: rows.filter((r) => r.item_id !== null)
      .map((r) => ({ id: r.item_id, createdAt: r.created_at, messages: Number(r.part_count) })) });
  }

  if (method === "GET" && ITEM.test(rest)) {
    const rows = await sql.query<{ role: Part["role"]; message_text: string }>(`
      WITH permitted AS (SELECT 1 WHERE ${VIEW}), live AS (${LIVE})
      SELECT p.role, p.message_text
      FROM live l JOIN buzzy_team_inspiration_parts p ON p.item_id = l.item_id
      WHERE l.item_id = $4 AND p.team_owner_user_id = $1 AND p.revoked_at IS NULL
      ORDER BY p.position ASC
    `, [team, user.id, user.email.trim().toLowerCase(), rest]);
    if (!rows.length) return notFound();
    return response(200, { ok: true, item: { id: rest, messages: rows.map((r) => ({ role: r.role, text: r.message_text })) } });
  }

  if (user.id !== team) return notFound();

  if (method === "GET" && rest === "source") {
    if (typeof input !== "string" || !ID.test(input)) return notFound();
    // This is a picker for the owner's own session, not a delegated transcript.
    // Reuse preview's final text rule, and bound the database rows/bytes first.
    const rows = await sql.query<Part | { id: null; role: null; text: null }>(`
      WITH owned AS (
        SELECT s.id FROM buzzy_sessions s
        WHERE s.id = $2 AND s.user_id = $1
          AND NOT EXISTS (SELECT 1 FROM buzzy_privacy_mode WHERE user_id = $1 AND mode = 'lockdown')
      ), recent AS (
        SELECT c.id AS saved_id, c.role, c.content AS text, c.created_at
        FROM owned s JOIN buzzy_chat_messages c ON c.session_id = s.id AND c.user_id = $1
        WHERE c.role IN ('user', 'assistant') AND c.id BETWEEN 1 AND 999999999999999999
          AND octet_length(c.content) BETWEEN 1 AND ${MAX_PART_BYTES}
        ORDER BY c.created_at DESC, c.id DESC LIMIT ${MAX_SOURCE_ROWS}
      )
      SELECT CAST(r.saved_id AS TEXT) AS id, r.role, r.text
      FROM owned LEFT JOIN recent r ON 1 = 1
      ORDER BY r.created_at ASC, r.saved_id ASC
    `, [team, input]);
    if (!rows.length) return notFound();
    const messages = rows.filter((r): r is Part => r.id !== null && isPart(r))
      .map(({ id, role, text }) => ({ id, role, text }));
    return response(200, { ok: true, owner: team, sessionId: input, messages });
  }

  if (method === "POST" && (rest === "preview" || rest === "")) {
    const body = input && typeof input === "object" && !Array.isArray(input) ? input as Record<string, unknown> : {};
    const pick = selection(body);
    if (!pick) return badSelection();
    const parts = await loadSelection(sql, team, pick);
    if (!parts) return notFound();
    if (rest === "preview") {
      const item = "ti_" + randomBytes(16).toString("hex");
      const expires = now + REVIEW_TTL_MS;
      return response(200, { ok: true, preview: { item, expires, token: tokenFor(team, pick.session, item, expires, parts), messages: reviewedParts(parts) } });
    }
    const { item, token, expires, confirm } = body;
    if (confirm !== true || typeof item !== "string" || !ITEM.test(item) ||
        typeof token !== "string" || !TOKEN.test(token) ||
        typeof expires !== "number" || !Number.isSafeInteger(expires)) return error(400, "review_and_confirm");
    if (expires <= now || expires > now + REVIEW_TTL_MS ||
        !timingSafeEqual(Buffer.from(token, "hex"), Buffer.from(tokenFor(team, pick.session, item, expires, parts), "hex")) ||
        !(await createReviewedItem(sql, team, pick.session, item, parts))) return error(409, "review_changed_or_unavailable");
    return response(201, { ok: true, id: item });
  }

  // An owner may always revoke, including while in Lockdown. Contents are erased.
  if (method === "DELETE" && ITEM.test(rest)) {
    const rows = await sql.query<{ item_id: string }>(`
      UPDATE buzzy_team_inspiration_parts SET revoked_at = CURRENT_TIMESTAMP, message_text = ''
      WHERE team_owner_user_id = $1 AND item_id = $2 AND revoked_at IS NULL RETURNING item_id
    `, [team, rest]);
    return response(200, { ok: true, revoked: rows.length > 0 });
  }
  return notFound();
}
