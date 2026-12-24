/**
 * Privacy notes: where BeeZilla sees a privacy risk, it leaves a note beside the work
 * (public/buzzy/privacy-note.js; docs/decisions/a-privacy-note-beside-the-work.md).
 *
 *   GET  /api/buzzy/privacy-notes   the kinds that fit how this person is set up now, seen or not
 *   POST /api/buzzy/privacy-notes   after a finished answer: the kind to show now, or null
 *
 * A kind is a way of being set up, never a subject. Nothing here reads a message, a board or a
 * memory, so no note can say what somebody talked about. A note informs: nothing waits for it and
 * nothing is refused because of it. The words are in privacy-note.js and key-check.js.
 */
import type { Sql } from "@/lib/db";
import { isLocalRuntime } from "./cloudSync";
import type { Reply } from "./openBoards";
import { isPrivateHost, ownKeyFor } from "./userKeys";

/** google-key: a key for Google's Gemini API answers. other-ai: any other company, on their own key. */
export type NoteKind = "google-key" | "other-ai";

/** Google's Gemini API, whose terms the Google note is about. key-check.js has the same rule for the page. */
const GEMINI_HOST = "generativelanguage.googleapis.com";

/** The kind for the address that answers on someone's own key. A model on their own network is no risk of this kind. */
export function kindOfAddress(address: string): NoteKind | null {
  let host = "";
  try { host = new URL(address).hostname.toLowerCase(); } catch { return null; }
  if (host === GEMINI_HOST) return "google-key";
  return isPrivateHost(host) ? null : "other-ai";
}

/** The kinds that fit this person now. A saved key that can't be used answers nothing, so it has none. */
export async function noteKinds(sql: Sql, userId: string): Promise<NoteKind[]> {
  const own = await ownKeyFor(sql, userId);
  let kind = own.kind === "ready" ? kindOfAddress(own.override.baseUrl) : null;
  // The app on a computer keeps its main key in its own settings page. Only Google's is told apart
  // there: any other address may be BeeZilla's own account.
  if (own.kind !== "ready" && isLocalRuntime() && kindOfAddress(process.env.BZ_CHAT_BASE_URL?.trim() ?? "") === "google-key") kind = "google-key";
  return kind ? [kind] : [];
}

/** The first kind this person has not been shown yet, marked as shown by the same statement: once, also with two tabs open. */
export async function nextNote(sql: Sql, userId: string): Promise<NoteKind | null> {
  for (const kind of await noteKinds(sql, userId)) {
    const first = await sql`
      INSERT INTO buzzy_privacy_notes_seen (user_id, kind) VALUES (${userId}, ${kind})
      ON CONFLICT (user_id, kind) DO NOTHING RETURNING kind`;
    if (first.length) return kind;
  }
  return null;
}

/** The whole route, without the web server around it. `userId` empty: signed out. */
export async function privacyNotesRoute(sql: Sql, userId: string, method: string): Promise<Reply> {
  if (!userId) return { status: 401, body: { ok: false, error: "Sign in to see your privacy notes.", code: "signed_out" } };
  if (method === "GET" || method === "HEAD") return { status: 200, body: { ok: true, kinds: await noteKinds(sql, userId) } };
  if (method === "POST") return { status: 200, body: { ok: true, kind: await nextNote(sql, userId) } };
  return { status: 405, body: { ok: false, error: "Use GET or POST.", code: "method_not_allowed" } };
}
