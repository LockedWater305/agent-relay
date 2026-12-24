/**
 * A page on another site must not act for the person who is signed in here. A browser says which
 * site a writing request comes from (Origin); it has to be the address this request came in on.
 *
 * The address is what the proxy in front says it was asked for (x-forwarded-host), or Host when
 * there is none, as in the desktop app, whose own window is on localhost. A page can set neither.
 * No Origin at all is not a page on another site (the app's own calls, scripts): it passes, and
 * still has to be signed in.
 */
export function sameOrigin(headers: Headers): boolean {
  const origin = headers.get("origin");
  if (!origin) return true;
  const host = (headers.get("x-forwarded-host") || headers.get("host") || "").split(",")[0]!.trim().toLowerCase();
  try { return new URL(origin).host.toLowerCase() === host; } catch { return false; }
}

/** The refusal for a writing request from another site, or null to go on. Looking is never refused. */
export function refuseOtherSite(method: string, headers: Headers): Response | null {
  if (method === "GET" || method === "HEAD" || sameOrigin(headers)) return null;
  return new Response(JSON.stringify({ ok: false, error: "That request came from another site.", code: "bad_origin" }), {
    status: 403,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });
}
