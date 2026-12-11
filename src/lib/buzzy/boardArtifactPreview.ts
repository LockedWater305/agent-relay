import type { Sql } from "@/lib/db";

/** Private textual snippets, not another download, parser or execution route. */
const PREVIEW_BYTES = 64 * 1024;
const RECENT_RECEIPTS = 200;
const MARKDOWN_MIME = ["text/markdown", "text/x-markdown"];
const TEXT_MIME = [
  ...MARKDOWN_MIME, "text/plain", "application/json", "text/javascript", "application/javascript",
  "application/typescript", "text/typescript", "text/x-python", "text/x-shellscript",
  "application/x-shellscript", "text/x-java-source", "text/x-c", "text/x-c++",
];

/** Narrow, versioned board receipts only. Never resolve a user-supplied URL. */
export function parseBoardArtifactRef(raw: unknown) {
  if (typeof raw !== "string" || raw.length > 192) return null;
  const doc = /^\/api\/buzzy\/documents\/(doc_[A-Za-z0-9_-]{1,100})\?format=(?:md|pdf|docx)&version=([1-9][0-9]{0,8})$/.exec(raw);
  if (doc) return { kind: "document" as const, id: doc[1]!, version: Number(doc[2]), ref: raw };
  const asset = /^\/api\/buzzy\/assets\/([1-9][0-9]{0,14})$/.exec(raw);
  return asset ? { kind: "asset" as const, id: asset[1]!, ref: raw } : null;
}

export type ArtifactPreview =
  | { kind: "markdown" | "plain"; text: string }
  | { kind: "unavailable" | "too_large" };

export async function ownedBoardArtifactPreview(sql: Sql, userId: string, sessionId: string, raw: unknown): Promise<ArtifactPreview> {
  const file = parseBoardArtifactRef(raw);
  if (!userId || !/^sess_[A-Za-z0-9]{6,40}$/.test(sessionId) || !file) return { kind: "unavailable" };
  // Use the owner+session+creation index, and match complete receipt addresses
  // in at most 200 of that session's turns. A board card or latest job pointer
  // is not authorization. The server-written receipt must name the same job.
  const receipt = JSON.stringify([{ kind: "document", url: file.ref }]);
  if (file.kind === "document") {
    const [row] = await sql<{ text: string | null }>`
      WITH recent AS MATERIALIZED (
        SELECT job_id, artifacts FROM buzzy_turn_log
        WHERE user_id = ${userId} AND session_id = ${sessionId}
        ORDER BY created_at DESC LIMIT ${RECENT_RECEIPTS}
      )
      SELECT CASE WHEN octet_length(v.content) <= ${PREVIEW_BYTES} THEN v.content END AS text
      FROM buzzy_documents d
      JOIN buzzy_document_versions v ON v.doc_id = d.id AND v.version = ${file.version}
      JOIN buzzy_sessions s ON s.id = ${sessionId} AND s.user_id = d.user_id
      JOIN buzzy_jobs j ON j.id = d.job_id AND j.user_id = d.user_id
      WHERE d.id = ${file.id} AND d.user_id = ${userId}
        AND EXISTS (SELECT 1 FROM recent r WHERE r.job_id = d.job_id AND r.artifacts @> ${receipt}::jsonb)
      LIMIT 1
    `;
    if (!row) return { kind: "unavailable" };
    return row.text === null ? { kind: "too_large" } : { kind: "markdown", text: row.text };
  }

  const [row] = await sql<{ mime: string; body: Uint8Array | null }>`
    WITH recent AS MATERIALIZED (
      SELECT job_id, artifacts FROM buzzy_turn_log
      WHERE user_id = ${userId} AND session_id = ${sessionId}
      ORDER BY created_at DESC LIMIT ${RECENT_RECEIPTS}
    )
    SELECT trim(split_part(lower(a.content_type), ';', 1)) AS mime,
           CASE WHEN octet_length(a.body) <= ${PREVIEW_BYTES} THEN a.body END AS body
    FROM buzzy_assets a
    JOIN buzzy_sessions s ON s.id = a.session_id AND s.user_id = a.user_id
    JOIN buzzy_jobs j ON j.id = a.job_id AND j.user_id = a.user_id
    WHERE a.id = ${file.id}::bigint AND a.user_id = ${userId} AND a.session_id = ${sessionId}
      AND trim(split_part(lower(a.content_type), ';', 1)) = ANY(${TEXT_MIME}::text[])
      AND EXISTS (SELECT 1 FROM recent r WHERE r.job_id = a.job_id AND r.artifacts @> ${receipt}::jsonb)
    LIMIT 1
  `;
  if (!row) return { kind: "unavailable" };
  if (row.body === null) return { kind: "too_large" };
  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(row.body);
    for (let i = 0; i < text.length; i++) {
      const code = text.charCodeAt(i);
      if (code === 0x7f || (code < 0x20 && code !== 0x09 && code !== 0x0a && code !== 0x0d)) {
        return { kind: "unavailable" };
      }
    }
    return { kind: MARKDOWN_MIME.includes(row.mime) ? "markdown" : "plain", text };
  } catch { return { kind: "unavailable" }; }
}

/** The route passes only the result of its authenticated session lookup. */
export async function boardArtifactPreviewResponse(
  userId: string | undefined,
  sql: () => Promise<Sql>,
  sessionId: string,
  ref: unknown,
): Promise<Response> {
  const headers = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff", "Cross-Origin-Resource-Policy": "same-origin" };
  if (!userId) return new Response(null, { status: 401, headers });
  if (!parseBoardArtifactRef(ref) || !/^sess_[A-Za-z0-9_-]{6,40}$/.test(sessionId)) return new Response(null, { status: 404, headers });
  const preview = await ownedBoardArtifactPreview(await sql(), userId, sessionId, ref);
  if (!("text" in preview)) return new Response(null, { status: preview.kind === "too_large" ? 413 : 404, headers });
  return new Response(preview.text, { headers: {
    ...headers, "Content-Type": "text/plain; charset=utf-8", "X-BZ-Board-Preview": preview.kind,
  } });
}
