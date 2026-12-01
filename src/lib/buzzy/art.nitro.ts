/**
 * /api/buzzy/art — the canvas's server half.
 *
 *   GET  /api/buzzy/art?job=<id>   → the saved board and the images on it
 *   POST /api/buzzy/art            → { action: "save", jobId, board }
 *                                  → { action: "render", prompt, jobId, refs[] }
 *                                  → { action: "edit", jobId, imageId, mask, instruction }
 *
 * A rendered image is a deliverable of the project, exactly like a track: it lands
 * in buzzy_assets with job_id set, so the project page and the Library show the same
 * file and nothing is orphaned.
 */
import { createHash } from "node:crypto";
import { defineEventHandler, getMethod, setResponseStatus } from "h3";
import { getSessionUserFromHeaders } from "@/lib/auth/verify.server";
import { getSql } from "@/lib/db";
import { checkQuota, recordUsage } from "./entitlements";
import { artConfigured, generateImage, storeImage, imageModel } from "./art";
import { readLocalOnlyPreference } from "./modelPrefs";

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

// A content validator changes only when the board does, not when a project's
// title or other metadata changes. PostgreSQL may reorder JSONB object keys.
function boardVersion(value: unknown): string | null {
  if (value == null) return null;
  const canonical = JSON.stringify(value, (_key, item) =>
    item && typeof item === "object" && !Array.isArray(item)
      ? Object.fromEntries(Object.keys(item).sort().map(k => [k, item[k]]))
      : item);
  return createHash("sha256").update(canonical).digest("hex");
}
// Matches chat.nitro.ts: h3 hands us node headers, and the auth helper wants a Headers.
function headersFromEvent(event: any): Headers {
  const rawHeaders = event.node?.req?.headers ?? event.req?.headers;
  if (rawHeaders instanceof Headers) return rawHeaders;
  const init: [string, string][] = Object.entries(
    (rawHeaders ?? {}) as Record<string, string | string[] | undefined>,
  ).map(([k, v]) => [k, Array.isArray(v) ? v.join(", ") : (v ?? "")]);
  return new Headers(init);
}

export default defineEventHandler(async (event) => {
  const method = getMethod(event);
  const originalHeaders = new Headers(headersFromEvent(event));
  const user = await getSessionUserFromHeaders(new Headers(originalHeaders));
  if (!user) return json(401, { error: "Sign in required", code: "signed_out" });
  const ownerId = user.id;

  const fullPath = event.path ?? "";
  const qs = fullPath.includes("?") ? fullPath.slice(fullPath.indexOf("?") + 1) : "";
  const params = new URLSearchParams(qs);
  if (method === "GET") {
    const jobId = params.get("job");
    if (!jobId) return json(400, { error: "job is required", code: "bad_request" });
    const sql = await getSql();
    const rows = await sql`
      SELECT id, title, status, data FROM buzzy_jobs
      WHERE id = ${jobId} AND user_id = ${user.id} LIMIT 1`;
    if (!rows.length) return json(404, { error: "No such project", code: "not_found" });
    const data = (rows[0] as { data: Record<string, unknown> }).data ?? {};
    const images = await sql`
      SELECT id, filename, content_type, bytes, created_at FROM buzzy_assets
      WHERE user_id = ${user.id} AND job_id = ${jobId} AND content_type LIKE 'image/%'
      ORDER BY created_at ASC`;
    return json(200, {
      ok: true,
      configured: artConfigured(),
      model: imageModel(),
      board: data.board ?? null,
      boardVersion: boardVersion(data.board),
      images: images.map((a: Record<string, unknown>) => ({
        id: String(a.id),
        url: `/api/buzzy/assets/${a.id}`,
        name: a.filename,
        bytes: a.bytes,
        type: a.content_type,
      })),
    });
  }

  if (method !== "POST") return json(405, { error: "method not allowed" });

  let body: Record<string, unknown> = {};
  try {
    const parsed = await event.req.json();
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) body = parsed as Record<string, unknown>;
  } catch { /* empty body */ }

  const action = typeof body.action === "string" ? body.action : "render";
  const jobId = typeof body.jobId === "string" && body.jobId ? body.jobId : null;

  if (action === "save") {
    if (!jobId) return json(400, { error: "jobId is required to save a board", code: "bad_request" });
    const board = body.board && typeof body.board === "object" ? body.board : null;
    if (!board) return json(400, { error: "board is required", code: "bad_request" });
    const sql = await getSql();
    const guarded = Object.prototype.hasOwnProperty.call(body, "baseVersion");
    if (guarded && body.baseVersion !== null &&
        !(typeof body.baseVersion === "string" && /^[a-f0-9]{64}$/.test(body.baseVersion))) {
      return json(400, { error: "Invalid board version", code: "bad_request" });
    }
    const readBoard = async () => {
      const owned = await sql<{ data: {board?: unknown} }>`SELECT id, data FROM buzzy_jobs WHERE id = ${jobId} AND user_id = ${user.id} LIMIT 1`;
      return owned.length ? { board: owned[0]?.data?.board ?? null } : null;
    };
    const conflict = (stored: {board: unknown}) => json(409, {
      error: "This board changed in another editor.", code: "board_conflict",
      boardVersion: boardVersion(stored.board), board: stored.board,
    });
    const prior = await readBoard();
    if (!prior) return json(404, { error: "No such project", code: "not_found" });
    const nextVersion = guarded ? boardVersion(board) : null;
    const priorVersion = guarded ? boardVersion(prior.board) : null;
    if (guarded && priorVersion !== body.baseVersion) {
      // A previous write may have committed even if its response was lost.
      if (priorVersion === nextVersion) return json(200, { ok: true, saved: true, boardVersion: nextVersion });
      return conflict(prior);
    }
    // The board is the project's source, so it lives beside its brief and survives
    // every reload — not in the browser's memory.
    const count = (k: string) => (Array.isArray((board as Record<string, unknown>)[k]) ? ((board as Record<string, unknown>)[k] as unknown[]).length : 0);
    // The board is the project's SOURCE, so it is listed as one: a project should show
    // what went in beside what came out. Kept as a single entry that is refreshed, not
    // one row per keystroke.
    const source = {
      kind: "board",
      label: `Sketch board — ${count("strokes")} marks, ${count("images")} images`,
      url: `/buzzy/sketch?job=${jobId}`,
      updatedAt: new Date().toISOString(),
    };
    const updated = await sql<{ id: string }>`
      UPDATE buzzy_jobs SET
        data = jsonb_set(
          jsonb_set(COALESCE(data, '{}'::jsonb), '{board}', ${JSON.stringify(board)}::jsonb, true),
          '{sources}',
          COALESCE((SELECT jsonb_agg(x) FROM jsonb_array_elements(COALESCE(data->'sources', '[]'::jsonb)) x
                    WHERE x->>'kind' IS DISTINCT FROM 'board'), '[]'::jsonb) || ${JSON.stringify([source])}::jsonb,
          true),
        updated_at = now()
      WHERE id = ${jobId} AND user_id = ${user.id}
        AND (${guarded ? 1 : 0} = 0 OR COALESCE(data->'board', 'null'::jsonb) = ${JSON.stringify(prior.board)}::jsonb)
      RETURNING id`;
    // An earlier ownership read alone cannot prove the write changed a row.
    if (updated.length !== 1 || updated[0]?.id !== jobId) {
      if (guarded) {
        const current = await readBoard();
        if (current && boardVersion(current.board) !== body.baseVersion) return conflict(current);
      }
      return json(409, { error: "Board save was not applied", code: "conflict" });
    }
    return json(200, guarded ? { ok: true, saved: true, boardVersion: nextVersion } : { ok: true, saved: true });
  }

  // Rendering is a separate provider path. The cached session above only
  // identifies the original account; authoritative checks gate its inputs.
  const stillOwner = async () => (await getSessionUserFromHeaders(
    new Headers(originalHeaders), { authoritative: true },
  ).catch(() => null))?.id === ownerId;
  const sessionChanged = () =>
    json(401, { error: "The original session could not be verified. Sign in again before making a picture.", code: "art_session_changed" });
  const policyUnavailable = () =>
    json(503, { error: "Could not verify your Local Only setting. No picture was sent to a provider.", code: "model_policy_error" });
  if (!await stillOwner()) return sessionChanged();
  let sql: Awaited<ReturnType<typeof getSql>>;
  try {
    sql = await getSql();
  } catch {
    return policyUnavailable();
  }
  const checkArtPrivacy = async () => {
    try {
      if (!await readLocalOnlyPreference(sql, ownerId)) return null;
      return json(403, { error: "This picture maker is off in Local Only. You can still read and save your board.", code: "local_only" });
    } catch {
      return policyUnavailable();
    }
  };
  const beforeRead = await checkArtPrivacy();
  if (beforeRead) return beforeRead;

  // Region edit. "Make the coat red" on a finished picture used to mean re-rolling
  // the whole image and hoping the rest survived. A mask turns it into a change to
  // one part of the picture the owner actually chose, and the reference is the
  // existing render rather than the board — so nothing outside the mask is invented.
  if (action === "edit") {
    if (!jobId) return json(400, { error: "jobId is required to edit a picture", code: "bad_request" });
    const imageId = Number(body.imageId);
    const mask = typeof body.mask === "string" && body.mask.startsWith("data:image/") ? body.mask : "";
    const instruction = typeof body.instruction === "string" ? body.instruction.trim().slice(0, 1000) : "";
    if (!Number.isFinite(imageId) || imageId <= 0) return json(400, { error: "imageId is required", code: "bad_request" });
    if (!mask) return json(400, { error: "Draw the area to change first.", code: "bad_request" });
    if (!instruction) return json(400, { error: "Say what to change in that area.", code: "bad_request" });
    const rows = await sql`
      SELECT body, content_type FROM buzzy_assets
      WHERE id = ${imageId} AND user_id = ${ownerId} AND job_id = ${jobId} LIMIT 1`;
    if (!rows.length) return json(404, { error: "No such picture on this project", code: "not_found" });
    const row = rows[0] as { body: Uint8Array | Buffer; content_type: string | null };
    const base = `data:${row.content_type || "image/png"};base64,${Buffer.from(row.body).toString("base64")}`;
    body.prompt =
      `${instruction}\n\nThe FIRST attached image is the current picture. The SECOND is a mask: ` +
      "white marks the ONLY area you may change. Change that area as instructed. Keep every pixel " +
      "outside the white area as it is — same colours, same shapes, same position.";
    body.refs = [base, mask];
  }

  const prompt = typeof body.prompt === "string" ? body.prompt.trim().slice(0, 4000) : "";
  if (!prompt) return json(400, { error: "Describe what to create.", code: "bad_request" });
  if (!artConfigured()) return json(503, { error: "Art is not configured on this deployment.", code: "not_configured" });

  const verdict = await checkQuota({ userId: ownerId, scope: "image", units: 1 });
  if (!verdict.ok) {
    // 402 is "pay for it", 429 is "you've had your share today" — never a 5xx.
    const status = verdict.code === "plan_required" ? 402 : 429;
    await recordUsage({
      userId: ownerId, scope: "image", units: 0, ms: 0,
      status: "refused", code: verdict.code ?? "refused", model: imageModel(),
    }).catch(() => {});
    return json(status, { error: verdict.error, code: verdict.code, plan: verdict.plan, limit: verdict.limit, used: verdict.used });
  }

  const refs = Array.isArray(body.refs) ? (body.refs as unknown[]).filter((r): r is string => typeof r === "string") : [];
  // Quota checks and edit reads may have outlived the starting policy.
  if (!await stillOwner()) return sessionChanged();
  const beforeForward = await checkArtPrivacy();
  if (beforeForward) return beforeForward;
  if (event.req.signal?.aborted) {
    return json(499, { error: "Picture making was cancelled.", code: "art_cancelled" });
  }
  const made = await generateImage(prompt, { referenceImages: refs });
  await recordUsage({
    userId: ownerId, scope: "image", units: made.ok ? 1 : 0, ms: made.ms ?? 0,
    status: made.ok ? "ok" : "failed", code: made.ok ? null : made.code ?? "failed", model: imageModel(),
  }).catch(() => {});

  // The reference image the render was conditioned on is an INPUT of this project.
  // Persist it only after the provider attempt, so a pre-dispatch refusal
  // cannot leave a saved reference behind.
  let referenceSource: { kind: string; label: string; url: string; bytes: number } | null = null;
  if (refs.length) {
    try {
      const m = /^data:([^;,]+);base64,(.*)$/s.exec(refs[0]);
      if (m) {
        const bytes = Buffer.from(m[2]!, "base64");
        const stampRef = new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-");
        const refStored = await storeImage(ownerId, bytes, `reference-${stampRef}.png`, m[1]!);
        if (jobId) await sql`UPDATE buzzy_assets SET job_id = ${jobId} WHERE user_id = ${ownerId} AND id = ${refStored.id}`;
        referenceSource = {
          kind: "reference",
          label: `Reference image used for "${prompt.slice(0, 60)}${prompt.length > 60 ? "…" : ""}"`,
          url: `/api/buzzy/assets/${refStored.id}`,
          bytes: refStored.bytes,
        };
      }
    } catch { /* a reference that cannot be stored must not block the result */ }
  }

  if (!made.ok || !made.bytes) {
    const status = made.code === "provider_plan_required" ? 402 : 502;
    return json(status, { error: made.error ?? "the provider did not return an image", code: made.code ?? "image_failed" });
  }

  const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-");
  const name = `art-${stamp}.png`;
  const stored = await storeImage(ownerId, made.bytes, name, made.contentType || "image/png");

  // Name the project the deliverable belongs to, and record the project if this
  // board was loose — a file that no work item claims is the bug we just fixed.
  if (jobId) {
    try {
      await sql`UPDATE buzzy_assets SET job_id = ${jobId} WHERE user_id = ${ownerId} AND id = ${stored.id}`;
      const inputs = [
        { kind: "prompt", label: `Instruction: ${prompt.slice(0, 120)}`, url: `/buzzy/sketch?job=${jobId}`, updatedAt: new Date().toISOString() },
        ...(referenceSource ? [{ ...referenceSource, updatedAt: new Date().toISOString() }] : []),
      ];
      await sql`
        UPDATE buzzy_jobs SET status = 'Deliverable ready',
          data = jsonb_set(
            jsonb_set(COALESCE(data, '{}'::jsonb), '{artifacts}', COALESCE(data->'artifacts', '[]'::jsonb) || ${JSON.stringify([
              { kind: "image", id: String(stored.id), url: `/api/buzzy/assets/${stored.id}`, name, bytes: stored.bytes, type: made.contentType },
            ])}::jsonb, true),
            '{sources}',
            COALESCE((SELECT jsonb_agg(x) FROM jsonb_array_elements(COALESCE(data->'sources', '[]'::jsonb)) x
                      WHERE x->>'kind' NOT IN ('prompt')), '[]'::jsonb) || ${JSON.stringify(inputs)}::jsonb,
            true),
          updated_at = now()
        WHERE id = ${jobId} AND user_id = ${ownerId}`;
    } catch { /* link is an improvement, not a gate */ }
  }

  return json(200, {
    ok: true,
    image: {
      url: `/api/buzzy/assets/${stored.id}`,
      name,
      bytes: stored.bytes,
      type: made.contentType || "image/png",
      id: String(stored.id),
    },
    model: made.model,
    ms: made.ms,
  });
});
