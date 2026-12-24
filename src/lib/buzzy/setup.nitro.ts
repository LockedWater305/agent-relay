/**
 * /api/buzzy/setup: where a person is in setting up BeeZilla (setup.ts). Signed in only: the
 * account comes from the session and from nowhere else.
 *
 * Its own handler (registered before the /api/buzzy/** wildcard in vite.config.ts), like
 * openBoards.nitro.ts.
 */
import { defineEventHandler, getMethod } from "h3";
import { getSessionUserFromHeaders } from "@/lib/auth/verify.server";
import { getSql } from "@/lib/db";
import { refuseOtherSite } from "./sameOrigin";
import { setupRoute } from "./setup";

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
  let body: unknown = null;
  if (user && method === "PUT") {
    try { body = await event.req.json(); } catch { /* setupRoute answers 400 in words */ }
  }
  const out = await setupRoute(await getSql(), user?.id ?? "", method, body);
  return new Response(method === "HEAD" ? null : JSON.stringify(out.body), {
    status: out.status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });
});
