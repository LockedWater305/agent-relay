/**
 * One Idea Board shared on its own (boardShare.ts): the Share panel's side and the address the
 * team opens.
 *
 *   /api/buzzy/board-shares…   the signed-in person
 *   /buzzy/b/<id>              the shared page: signed in, and allowed at this moment
 *
 * Registered before the /api/buzzy/** and /buzzy/** wildcards in vite.config.ts, beside
 * pageShare.nitro.ts, whose headers it uses: never indexed, never stored, never framed.
 */
import { defineEventHandler, getMethod } from "h3";
import { getSessionUserFromHeaders } from "@/lib/auth/verify.server";
import { getSql } from "@/lib/db";
import { boardShareRoute, previewPage, readBoardPage, type PageRead } from "./boardShare";
import { publicHeaders } from "./pageShare";
import { refuseOtherSite } from "./sameOrigin";

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });
const page = (method: string, p: PageRead) =>
  new Response(method === "HEAD" ? null : p.html, { status: p.status, headers: publicHeaders(p.status, true) });

// Matches pageShare.nitro.ts: h3 hands us node headers, and the auth helper wants a Headers.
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
  const fullPath = event.path ?? "";
  const path = (fullPath.split("?")[0] ?? "").replace(/\/+$/, "");
  const query = new URLSearchParams(fullPath.includes("?") ? fullPath.slice(fullPath.indexOf("?") + 1) : "");

  const shared = /^\/buzzy\/b\/([^/]+)$/.exec(path);
  if (shared) {
    if (method !== "GET" && method !== "HEAD") {
      return new Response("Use GET.", { status: 405, headers: { allow: "GET, HEAD", "x-robots-tag": "noindex, nofollow" } });
    }
    const viewer = await getSessionUserFromHeaders(headersFromEvent(event));
    return page(method, await readBoardPage(await getSql(), viewer?.id ?? null, shared[1]!));
  }

  const rest = /^\/api\/buzzy\/board-shares(?:\/(.*))?$/.exec(path);
  if (!rest) return json(404, { ok: false, error: "Not found", code: "not_found" });
  const headers = headersFromEvent(event);
  const refused = refuseOtherSite(method, headers);
  if (refused) return refused;
  const user = await getSessionUserFromHeaders(headers);
  if (!user) return json(401, { ok: false, error: "Sign in required", code: "signed_out" });

  if (rest[1] === "preview") {
    if (method !== "GET" && method !== "HEAD") return json(405, { ok: false, error: "Use GET.", code: "method_not_allowed" });
    return page(method, await previewPage(await getSql(), user.id, query.get("board"), query.get("audience")));
  }
  let body: unknown = null;
  if (method === "POST") {
    try { body = await event.req.json(); } catch { /* an empty body is refused by the route */ }
  }
  const out = await boardShareRoute(await getSql(), user.id, method, rest[1] ?? "", query, body);
  return json(out.status, out.body);
});
