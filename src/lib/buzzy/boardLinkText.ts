import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import type { Sql } from "@/lib/db";

type Store = Pick<Sql, "query">;
type Environment = Record<string, string | undefined>;
type Actor = { id: string; email: string | null; emailVerified?: boolean };
type Reply = { status: number; body: Record<string, unknown> };
type Picked = { board: string; cards: string[] };
type Note = { title: string; text: string };
type Source = { rev: number; board_stamp: string; mode: string; privacy_version: string; notes: unknown };

const OWNER = /^[A-Za-z0-9_-]{1,120}$/;
const BOARD = /^[A-Za-z0-9_-]{1,80}$/;
const CARD = /^[A-Za-z0-9_-]{1,40}$/;
const ITEM = /^bli_[a-f0-9]{32}$/;
const PROOF = /^[a-f0-9]{64}$/;
const CAPABILITY = /^bl_[A-Za-z0-9_-]{43}$/;
const MAX_NOTES = 8;
const MAX_NOTE_BYTES = 4096;
const MAX_SNAPSHOT_BYTES = 48_000;
const REVIEW_MS = 5 * 60_000;
const LINK_MS = 7 * 24 * 60 * 60_000;
// This dormant fixture fails closed across worker restarts. Transport and signer
// operations are separate rollout decisions; the browser never stores a signing key.
const reviewKey = randomBytes(32);

const reply = (status: number, body: Record<string, unknown>): Reply => ({ status, body });
const error = (status: number, code: string): Reply => reply(status, { ok: false, code });
const unavailable = () => error(404, "board_link_unavailable");
const changed = () => error(409, "review_changed_or_unavailable");
const enabled = (env: Environment) => env.BZ_BOARD_LINK_TEXT === "1" && (env.BZ_RUNTIME ?? "").trim().toLowerCase() !== "local";
const validBoard = (board: unknown): board is string => typeof board === "string" && BOARD.test(board) && board !== "talk";
const object = (v: unknown): Record<string, unknown> =>
  v && typeof v === "object" && !Array.isArray(v) ? v as Record<string, unknown> : {};
const digest = (v: string) => createHash("sha256").update(v).digest("hex");

function ownedActor(actor: Actor | null): Reply | null {
  if (!actor) return error(401, "signed_out");
  if (actor.emailVerified !== true || !actor.email?.trim() || !OWNER.test(actor.id)) return error(403, "verified_sign_in_required");
  return null;
}

function pick(body: Record<string, unknown>): Picked | null {
  const { board, cards } = body;
  if (!validBoard(board) || !Array.isArray(cards) || cards.length < 1 || cards.length > MAX_NOTES ||
      !cards.every((v): v is string => typeof v === "string" && CARD.test(v)) || new Set(cards).size !== cards.length) return null;
  return { board, cards };
}

/** Explicit reviewed plain text only; this is not a generic secrets scanner. */
function notesOf(raw: unknown): Note[] | null {
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > MAX_NOTES) return null;
  const notes: Note[] = [];
  for (const candidate of raw) {
    const { title, text } = object(candidate);
    if (typeof title !== "string" || typeof text !== "string" || !(title.trim() || text.trim()) ||
        Buffer.byteLength(title, "utf8") + Buffer.byteLength(text, "utf8") > MAX_NOTE_BYTES ||
        /(?:[a-z][a-z0-9+.-]*:\/\/|\b(?:https?|ftp|file|ws|wss|ipfs|s3|mailto|data|blob):|\/(?:api|buzzy|assets|uploads|media)\/|\b(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}\b)/i.test(title + "\n" + text)) return null;
    notes.push({ title, text });
  }
  return Buffer.byteLength(JSON.stringify(notes), "utf8") <= MAX_SNAPSHOT_BYTES ? notes : null;
}

// Get only the specifically selected note projection, not a live board or transcript.
const PICK = `
  WITH source AS (
    SELECT b.state, b.rev, EXTRACT(EPOCH FROM b.created_at)::text AS board_stamp,
      p.mode, p.updated_at AS privacy_stamp, EXTRACT(EPOCH FROM p.updated_at)::text AS privacy_version
    FROM buzzy_whiteboards b
    JOIN buzzy_sessions s ON s.id = b.session_id AND s.user_id = b.user_id
    JOIN buzzy_privacy_mode p ON p.user_id = b.user_id AND p.mode IN ('advocate', 'open')
    WHERE b.user_id = $1 AND b.session_id = $2
  ), requested AS (
    SELECT * FROM jsonb_array_elements_text(CAST($3 AS JSONB)) WITH ORDINALITY AS r(id, position)
  ), matched AS (
    SELECT r.position, COALESCE(x.card->>'title', '') AS title, COALESCE(x.card->>'body', '') AS text
    FROM source s
    CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(s.state->'cards') = 'array'
      THEN s.state->'cards' ELSE '[]'::jsonb END) AS x(card)
    JOIN requested r ON x.card->>'id' = r.id
    WHERE x.card->>'kind' = 'note'
      AND COALESCE(jsonb_typeof(x.card->'title'), 'string') = 'string'
      AND COALESCE(jsonb_typeof(x.card->'body'), 'string') = 'string'
      AND octet_length(COALESCE(x.card->>'title', '')) + octet_length(COALESCE(x.card->>'body', '')) <= ${MAX_NOTE_BYTES}
      AND NOT EXISTS (
        SELECT 1 FROM unnest(ARRAY['url','thumb','chat','node','orch','frames','drawing','book','attachment','attachments']) AS f(key)
        WHERE COALESCE(x.card->>f.key, '') <> ''
      )
  ), selected AS (
    SELECT jsonb_agg(jsonb_build_object('title', m.title, 'text', m.text) ORDER BY m.position) AS notes
    FROM matched m
    HAVING COUNT(*) = (SELECT COUNT(*) FROM requested) AND COUNT(DISTINCT m.position) = (SELECT COUNT(*) FROM requested)
  )
`;

async function sourceOf(sql: Store, owner: string, chosen: Picked) {
  const rows = await sql.query<Source>(PICK + `
    SELECT s.rev, s.board_stamp, s.mode, s.privacy_version, a.notes FROM source s CROSS JOIN selected a
  `, [owner, chosen.board, JSON.stringify(chosen.cards)]);
  const source = rows[0];
  const notes = notesOf(source?.notes);
  return source && notes ? { source, notes } : null;
}

function proofFor(owner: string, chosen: Picked, id: string, expires: number, s: Source, notes: Note[]) {
  return createHmac("sha256", reviewKey).update(JSON.stringify([
    owner, chosen.board, chosen.cards, id, expires, s.rev, s.board_stamp, s.mode, s.privacy_version, notes,
  ])).digest("hex");
}

export async function previewBoardLink(sql: Store, actor: Actor | null, input: unknown, env: Environment = process.env, now = Date.now()): Promise<Reply> {
  if (!enabled(env)) return unavailable();
  const denied = ownedActor(actor);
  if (denied || !actor) return denied ?? unavailable();
  const scope = pick(object(input));
  if (!scope) return error(400, "select_saved_notes");
  const read = await sourceOf(sql, actor.id, scope);
  if (!read) return unavailable();
  const id = "bli_" + randomBytes(16).toString("hex");
  const expires = now + REVIEW_MS;
  return reply(200, { ok: true, review: { id, expires, proof: proofFor(actor.id, scope, id, expires, read.source, read.notes),
    notes: read.notes, audience: "anyone_with_link", linkLifetimeDays: LINK_MS / 86_400_000 } });
}

export async function confirmBoardLink(sql: Store, actor: Actor | null, input: unknown, env: Environment = process.env, now = Date.now()): Promise<Reply> {
  if (!enabled(env)) return unavailable();
  const denied = ownedActor(actor);
  if (denied || !actor) return denied ?? unavailable();
  const body = object(input);
  const scope = pick(body);
  const { id, expires, proof } = body;
  if (body.confirm !== true || !scope || typeof id !== "string" || !ITEM.test(id) ||
      typeof proof !== "string" || !PROOF.test(proof) || typeof expires !== "number" || !Number.isSafeInteger(expires)) {
    return error(400, "review_and_confirm");
  }
  if (expires <= now || expires > now + REVIEW_MS) return changed();
  const read = await sourceOf(sql, actor.id, scope);
  if (!read || !timingSafeEqual(Buffer.from(proof, "hex"),
    Buffer.from(proofFor(actor.id, scope, id, expires, read.source, read.notes), "hex"))) return changed();
  const { source, notes } = read;
  const capability = "bl_" + randomBytes(32).toString("base64url");
  const linkExpiry = now + LINK_MS;
  try {
    // Same note bytes, actor, board and saved mode version are checked in the INSERT
    // statement. The reviewed public projection is the entire immutable snapshot.
    const rows = await sql.query<{ id: string }>(PICK + `
      INSERT INTO buzzy_board_link_text
        (id, owner_user_id, board_id, capability_hash, privacy_mode, privacy_updated_at, snapshot, expires_at_ms)
      SELECT $4, $1, $2, $5, s.mode, s.privacy_stamp, a.notes, CAST($6 AS BIGINT)
      FROM source s CROSS JOIN selected a
      WHERE s.rev = CAST($7 AS INTEGER) AND s.board_stamp = $8 AND s.mode = $9 AND s.privacy_version = $10
        AND a.notes = CAST($11 AS JSONB)
      ON CONFLICT DO NOTHING
      RETURNING id
    `, [actor.id, scope.board, JSON.stringify(scope.cards), id, digest(capability), linkExpiry,
      source.rev, source.board_stamp, source.mode, source.privacy_version, JSON.stringify(notes)]);
    if (rows.length !== 1) return changed();
  } catch (e) {
    // An explicit source/mode deletion may win the race with insertion.
    if (e && typeof e === "object" && "code" in e && e.code === "23503") return changed();
    throw e;
  }
  // The holder capability is returned once; it is not stored or logged in plaintext.
  return reply(201, { ok: true, capability, expiresAt: new Date(linkExpiry).toISOString() });
}

/** One exact opaque grant only; no list, search, board materialization, click log or default-on route. */
export async function readBoardLink(sql: Store, capability: unknown, env: Environment = process.env, now = Date.now()): Promise<Reply> {
  if (!enabled(env) || typeof capability !== "string" || !CAPABILITY.test(capability)) return unavailable();
  const rows = await sql.query<{ snapshot: unknown }>(`
    SELECT l.snapshot FROM buzzy_board_link_text l
    JOIN buzzy_privacy_mode p ON p.user_id = l.owner_user_id
      AND p.mode = l.privacy_mode AND p.updated_at = l.privacy_updated_at
    JOIN buzzy_sessions s ON s.id = l.board_id AND s.user_id = l.owner_user_id
    WHERE l.capability_hash = $1 AND l.revoked_at IS NULL AND l.expires_at_ms > CAST($2 AS BIGINT)
  `, [digest(capability), now]);
  const notes = notesOf(rows[0]?.snapshot);
  return notes ? reply(200, { ok: true, notes }) : unavailable();
}

export async function revokeBoardLink(sql: Store, actor: Actor | null, board: unknown, env: Environment = process.env): Promise<Reply> {
  if (!enabled(env)) return unavailable();
  const denied = ownedActor(actor);
  if (denied || !actor) return denied ?? unavailable();
  if (!validBoard(board)) return unavailable();
  // Exact personal scope; can revoke a previous grant even in Lockdown. An
  // expired grant still occupies the active slot until this explicit revoke.
  const rows = await sql.query<{ id: string }>(`
    UPDATE buzzy_board_link_text SET revoked_at = now(), snapshot = '[]'::jsonb
    WHERE owner_user_id = $1 AND board_id = $2 AND revoked_at IS NULL
    RETURNING id
  `, [actor.id, board]);
  return reply(200, { ok: true, revoked: rows.length > 0 });
}

/**
 * Internal, bounded maintenance only; deliberately not registered and no public lookups
 * mutate storage. Scrub unreachable text and retain the confirmation ID so cleanup
 * cannot resurrect a previously consumed review. A future job needs explicit rollout.
 */
export async function scrubUnavailableBoardLinkText(
  sql: Store, env: Environment, now = Date.now(),
): Promise<number> {
  if (!enabled(env) || env.BZ_BOARD_LINK_SCRUB !== "1" ||
      !Number.isSafeInteger(now) || now < 0) return 0;

  const rows = await sql.query<{ removed: number }>(`
    WITH stale AS (
      SELECT l.id
      FROM buzzy_board_link_text l
      WHERE l.revoked_at IS NULL AND (
        l.expires_at_ms <= CAST($1 AS BIGINT)
        OR NOT EXISTS (
          SELECT 1 FROM buzzy_privacy_mode p
          WHERE p.user_id = l.owner_user_id
            AND p.mode = l.privacy_mode AND p.updated_at = l.privacy_updated_at
        )
      )
      ORDER BY l.expires_at_ms, l.id
      LIMIT 100
      FOR UPDATE OF l SKIP LOCKED
    ), scrubbed AS (
      UPDATE buzzy_board_link_text l SET revoked_at = now(), snapshot = '[]'::jsonb
      FROM stale WHERE l.id = stale.id AND l.revoked_at IS NULL
      RETURNING 1
    ) SELECT CAST(count(*) AS INTEGER) AS removed FROM scrubbed
  `, [now]);
  return Number(rows[0]?.removed ?? 0);
}
