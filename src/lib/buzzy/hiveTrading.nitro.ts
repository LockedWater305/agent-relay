/**
 * Trading between installs, which happens in the Hive (hive/route.ts). Signed in only, and only from our own
 * pages: a yes must not be given by a page on another site.
 *
 * Its own handler (registered before the /api/buzzy/** wildcard in vite.config.ts), like
 * approvals.nitro.ts. GET /api/buzzy/hive itself, the agents' exchanges, stays with chat.nitro.ts.
 */
import { defineEventHandler, getMethod } from "h3";
import { getSessionUserFromHeaders } from "@/lib/auth/verify.server";
import { getSql } from "@/lib/db";
import { hiveRoute } from "./hive/route";

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });

// Matches openBoards.nitro.ts: h3 hands us node headers, and the auth helper wants a Headers.
function headersFromEvent(event: any): Headers {
  const rawHeaders = event.node?.req?.headers ?? event.req?.headers;
  if (rawHeaders instanceof Headers) return rawHeaders;
  const init: [string, string][] = Object.entries(
    (rawHeaders ?? {}) as Record<string, string | string[] | undefined>,
  ).map(([k, v]) => [k, Array.isArray(v) ? v.join(", ") : (v ?? "")]);
  return new Headers(init);
}

/** Matches boardNodes.nitro.ts. */
function sameOrigin(headers: Headers): boolean {
  const origin = headers.get("origin");
  if (!origin) return true;
  const host = (headers.get("x-forwarded-host") || headers.get("host") || "").split(",")[0]!.trim().toLowerCase();
  try { return new URL(origin).host.toLowerCase() === host; } catch { return false; }
}

export default defineEventHandler(async (event) => {
  const method = getMethod(event);
  const path = ((event.path ?? "").split("?")[0] ?? "").replace(/\/+$/, "");
  const rest = /^\/api\/buzzy\/hive\/(.+)$/.exec(path);
  if (!rest) return json(404, { ok: false, error: "Not found", code: "not_found" });

  const headers = headersFromEvent(event);
  if (method !== "GET" && !sameOrigin(headers)) return json(403, { ok: false, error: "That request came from another site.", code: "bad_origin" });
  const user = await getSessionUserFromHeaders(headers);
  if (!user) return json(401, { ok: false, error: "Sign in required", code: "signed_out" });

  let which = rest[1] ?? "";
  try { which = decodeURIComponent(which); } catch { return json(404, { ok: false, error: "Not found", code: "not_found" }); }

  let body: unknown = null;
  if (method === "PUT" || method === "POST") {
    try { body = await event.req.json(); } catch { /* no answer in it, and that is what it says */ }
  }
  const out = await hiveRoute(await getSql(), user.id, method, which, body);
  return json(out.status, out.body);
});
