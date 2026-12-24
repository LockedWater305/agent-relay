/**
 * /api/buzzy/checkup: weak spots, where AI use goes and what background work may use (checkup.ts).
 * Signed in only, and only from our own pages: the account comes from the session and nowhere else.
 *
 * Its own handler (registered before the /api/buzzy/** wildcard in vite.config.ts), like
 * openBoards.nitro.ts.
 */
import { defineEventHandler, getMethod } from "h3";
import { getSessionUserFromHeaders } from "@/lib/auth/verify.server";
import { getSql } from "@/lib/db";
import { checkupRoute } from "./checkup";
import { refuseOtherSite } from "./sameOrigin";

// Matches openBoards.nitro.ts: h3 hands us node headers, and the auth helper wants a Headers.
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
  const headers = headersFromEvent(event);
  const refused = refuseOtherSite(method, headers);
  if (refused) return refused;
  const user = await getSessionUserFromHeaders(headers);
  const path = ((event.path ?? "").split("?")[0] ?? "").replace(/^\/api\/buzzy\/checkup/, "");
  let body: unknown = null;
  if (user && method === "POST") {
    try { body = await event.req.json(); } catch { /* most of these have none */ }
  }
  const out = await checkupRoute(await getSql(), user?.id ?? "", method, path, body);
  return new Response(method === "HEAD" ? null : JSON.stringify(out.body), {
    status: out.status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });
});
