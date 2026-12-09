import type { Sql } from "@/lib/db";
import { checkPngDimensions } from "./pngDimensions";

const MAX_SELECTED = 4;
const MAX_EACH_BYTES = 6 * 1024 * 1024;
const MAX_TOTAL_BYTES = 16 * 1024 * 1024;

type ReferenceRow = { id: number; bytes: number; content_type: string; body: Uint8Array };
type Preparation =
  | { ok: true; referenceImages: string[] }
  | { ok: false; code: "invalid_reference_selection" | "references_unavailable" };

/**
 * Only call for an explicit per-turn selection after consent to provider transfer.
 * authenticatedOwnerId must come from trusted session state, never from the request body.
 * This helper does not transfer, publish, log, or infer any references.
 */
export async function prepareOwnedPngReferences(
  sql: Pick<Sql, "query">,
  authenticatedOwnerId: string,
  selectedAssetIds: unknown,
): Promise<Preparation> {
  if (typeof authenticatedOwnerId !== "string" || !authenticatedOwnerId.trim()
      || !Array.isArray(selectedAssetIds) || !selectedAssetIds.length || selectedAssetIds.length > MAX_SELECTED) {
    return { ok: false, code: "invalid_reference_selection" };
  }
  const ids: number[] = [];
  for (const id of selectedAssetIds) {
    if (!Number.isSafeInteger(id) || id <= 0 || ids.includes(id)) {
      return { ok: false, code: "invalid_reference_selection" };
    }
    ids.push(id);
  }

  // One snapshot: inspect bounded metadata first and return zero bodies unless
  // all selected IDs belong to the session owner and both byte counts fit.
  const rows = await sql.query<ReferenceRow>(`
    WITH selected AS MATERIALIZED (
      SELECT value::bigint AS id FROM jsonb_array_elements_text($2::jsonb)
    ), eligible AS MATERIALIZED (
      SELECT a.id, a.bytes, octet_length(a.body) AS actual_bytes
      FROM buzzy_assets a JOIN selected s ON a.id = s.id
      WHERE a.user_id = $1 AND a.content_type = 'image/png'
        AND a.bytes BETWEEN 1 AND $3
        AND octet_length(a.body) = a.bytes
    ), valid_set AS (
      SELECT count(*) AS n FROM eligible
      HAVING count(*) = (SELECT count(*) FROM selected) AND sum(actual_bytes) <= $4
    )
    SELECT a.id, a.bytes, a.content_type, a.body FROM valid_set
    CROSS JOIN eligible e JOIN buzzy_assets a ON a.id = e.id AND a.user_id = $1
  `, [authenticatedOwnerId, JSON.stringify(ids), MAX_EACH_BYTES, MAX_TOTAL_BYTES]);

  const unavailable = { ok: false, code: "references_unavailable" } as const;
  if (rows.length !== ids.length) return unavailable;
  const byId = new Map(rows.map((row) => [row.id, row]));
  const verified: Uint8Array[] = [];
  let total = 0;
  // Validate every byte count and byte type before doing any inflation.
  for (const id of ids) {
    const row = byId.get(id);
    if (!row || row.content_type !== "image/png" || !(row.body instanceof Uint8Array)
        || row.bytes !== row.body.byteLength || row.bytes <= 0 || row.bytes > MAX_EACH_BYTES) return unavailable;
    total += row.bytes;
    if (total > MAX_TOTAL_BYTES) return unavailable;
    verified.push(row.body);
  }
  for (const body of verified) {
    if (!checkPngDimensions(body, { width: 1, height: 1 }).ok) return unavailable;
  }

  return {
    ok: true,
    referenceImages: verified.map((body) => `data:image/png;base64,${Buffer.from(body).toString("base64")}`),
  };
}
