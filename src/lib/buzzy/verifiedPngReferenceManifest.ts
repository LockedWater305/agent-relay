import { createHash } from "node:crypto";
import type { Sql } from "@/lib/db";
import { checkPngDimensions } from "./pngDimensions";

/** This is a trusted server dependency, not a DTO or proof of authentication. */
export type VerifiedReferenceScope = Readonly<{
  ownerId: string;
  jobId: string | null;
  sessionId: string | null;
}>;

type ReferenceEntry = Readonly<{
  ownerId: string;
  assetId: number;
  sourceSha256: string;
  assetVersion: string;
  sourceBytes: Uint8Array;
}>;

type AssetRow = {
  id: string;
  user_id: string;
  job_id: string | null;
  session_id: string | null;
  sha256: string;
  bytes: number;
  content_type: string;
  body: Uint8Array;
};

const MAX_EACH_BYTES = 6 * 1024 * 1024;
const MAX_TOTAL_BYTES = 16 * 1024 * 1024;
const present = (v: unknown): v is string => typeof v === "string" && v.trim().length > 0;

/**
 * Offline preflight only. Caller supplies a verified project/session scope.
 * Exact NULL matching is intentional: a row assigned to a different session
 * or a general account upload cannot be substituted. No writes or egress.
 */
export async function loadVerifiedPngReferenceManifest(
  sql: Pick<Sql, "query">,
  scope: VerifiedReferenceScope,
  selection: unknown,
): Promise<readonly ReferenceEntry[] | null> {
  if (!scope) return null;
  const { ownerId, jobId, sessionId } = scope;
  if (!present(ownerId) || (jobId !== null && !present(jobId)) ||
      (sessionId !== null && !present(sessionId)) || (jobId === null && sessionId === null)) return null;
  if (!Array.isArray(selection) || selection.length < 1 || selection.length > 4) return null;
  const ids = new Set<number>();
  for (const id of selection) {
    if (!Number.isSafeInteger(id) || id <= 0 || ids.has(id)) return null;
    ids.add(id);
  }

  const rows = await sql.query<AssetRow>(`
    WITH selected AS MATERIALIZED (
      SELECT value::bigint AS id FROM jsonb_array_elements_text($4::jsonb)
    ), eligible AS MATERIALIZED (
      SELECT a.id, a.bytes
      FROM buzzy_assets a JOIN selected s ON a.id = s.id
      WHERE a.user_id = $1
        AND a.job_id IS NOT DISTINCT FROM $2::text
        AND a.session_id IS NOT DISTINCT FROM $3::text
        AND a.content_type = 'image/png' AND a.sha256 ~ '^[0-9a-f]{64}$'
        AND a.bytes BETWEEN 1 AND $5 AND octet_length(a.body) = a.bytes
    ), complete AS (
      SELECT count(*) FROM eligible
      HAVING count(*) = (SELECT count(*) FROM selected) AND sum(bytes) <= $6
    )
    SELECT a.id::text AS id, a.user_id, a.job_id, a.session_id, a.sha256,
           a.bytes, a.content_type, a.body
    FROM complete CROSS JOIN eligible e JOIN buzzy_assets a ON a.id = e.id
  `, [ownerId, jobId, sessionId, JSON.stringify([...ids]), MAX_EACH_BYTES, MAX_TOTAL_BYTES])
    .catch(() => null);
  if (!rows || rows.length !== ids.size) return null;

  const byId = new Map<number, AssetRow>();
  let total = 0;
  for (const row of rows) {
    if (!row) return null;
    const id = Number(row.id);
    if (String(id) !== row.id || !ids.has(id) || byId.has(id) || row.user_id !== ownerId ||
        row.job_id !== jobId || row.session_id !== sessionId || row.content_type !== "image/png" ||
        typeof row.sha256 !== "string" || !/^[0-9a-f]{64}$/.test(row.sha256) ||
        !(row.body instanceof Uint8Array) || row.bytes !== row.body.byteLength ||
        row.bytes < 1 || row.bytes > MAX_EACH_BYTES) return null;
    total += row.bytes;
    if (total > MAX_TOTAL_BYTES) return null;
    byId.set(id, row);
  }

  const entries: ReferenceEntry[] = [];
  for (const id of ids) {
    const row = byId.get(id)!;
    const sourceBytes = Uint8Array.from(row.body);
    const sourceSha256 = createHash("sha256").update(sourceBytes).digest("hex");
    if (sourceSha256 !== row.sha256 || !checkPngDimensions(sourceBytes, {width: 1, height: 1}).ok) return null;
    // The digest is a content revision, not a guarantee the database row cannot change.
    entries.push(Object.freeze({ ownerId, assetId: id, sourceSha256, assetVersion: "sha256:" + sourceSha256, sourceBytes }));
  }
  return Object.freeze(entries);
}
