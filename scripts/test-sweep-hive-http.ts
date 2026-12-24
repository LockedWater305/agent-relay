/**
 * The Hive's trading and approvals routes through their real handlers, with a real sign-in: 401
 * signed out, a page on another site can't give a yes, and one whole step from a need to an answer.
 * And in vite.config.ts: both are registered before the /api/buzzy/** wildcard, and the Hive
 * window's own address still goes to the chat handler.
 *
 * Run: npx tsx scripts/test-sweep-hive-http.ts   (run by run-sweep-tests.mjs)
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { H3 } from "h3";

let pass = 0;
let fail = 0;
const ok = async (name: string, fn: () => Promise<void> | void) => {
  try { await fn(); pass++; console.log(`  ok   ${name}`); }
  catch (e) { fail++; console.log(`  FAIL ${name}: ${(e as Error).message}`); }
};
console.log("\nThe Hive's routes\n");

await ok("registered before the wildcard, and the window keeps its own address", () => {
  const routes = [...readFileSync("vite.config.ts", "utf8").matchAll(/route: "([^"]+)",\s*handler: "([^"]+)"/g)].map((m) => [m[1]!, m[2]!] as const);
  const at = (route: string) => routes.findIndex(([r]) => r === route);
  const wildcard = at("/api/buzzy/**");
  assert.ok(wildcard > 0);
  for (const [route, file] of [["/api/buzzy/hive/**", "hiveTrading"], ["/api/buzzy/approvals", "approvals"], ["/api/buzzy/approvals/**", "approvals"], ["/api/buzzy/hive", "chat"]] as const) {
    assert.ok(at(route) >= 0 && at(route) < wildcard, `${route} is missing or comes after the wildcard`);
    assert.equal(routes[at(route)]![1], `./src/lib/buzzy/${file}.nitro.ts`);
  }
});

const { handleAuthRequest } = await import("../src/lib/auth/server");
const { latestDevMailFor } = await import("../src/lib/mailer");
const ORIGIN = "http://127.0.0.1:8090";
const app = new H3();
app.all("/api/buzzy/hive/**", (await import("../src/lib/buzzy/hiveTrading.nitro")).default);
app.all("/api/buzzy/approvals/**", (await import("../src/lib/buzzy/approvals.nitro")).default);
app.all("/api/buzzy/approvals", (await import("../src/lib/buzzy/approvals.nitro")).default);
const ask = async (path: string, opts: { cookie?: string; method?: string; body?: unknown; origin?: string } = {}) => {
  const headers: Record<string, string> = { host: "127.0.0.1:8090" };
  if (opts.cookie) headers.cookie = opts.cookie;
  if (opts.origin) headers.origin = opts.origin;
  if (opts.body !== undefined) headers["content-type"] = "application/json";
  const res = await app.fetch(new Request(ORIGIN + path, { method: opts.method ?? "GET", headers, body: opts.body === undefined ? undefined : JSON.stringify(opts.body) }));
  return { status: res.status, json: JSON.parse((await res.text()) || "{}") as Record<string, any> };
};
let signedIn = "";

await ok("signed out: nothing, and nothing is made", async () => {
  for (const p of ["/api/buzzy/hive/market", "/api/buzzy/hive/catalogue", "/api/buzzy/approvals"]) assert.equal((await ask(p)).status, 401, p);
  assert.equal((await ask("/api/buzzy/hive/needs", { method: "POST", body: { skill: "logos" } })).status, 401);
});

await ok("signed in: a need, its question, a yes, and the approvals list", async () => {
  const email = `hive-${Date.now()}@example.com`;
  const send = await handleAuthRequest(new Request(`${ORIGIN}/api/auth/sign-in/magic-link`, {
    method: "POST", headers: { "content-type": "application/json", origin: ORIGIN, accept: "application/json" },
    body: JSON.stringify({ email, callbackURL: "/buzzy/talk" }),
  }));
  assert.ok(send.ok, `magic link send: ${send.status}`);
  const verify = await handleAuthRequest(new Request(latestDevMailFor(email)!.actionUrl!, { headers: { accept: "text/html" } }));
  const cookie = verify.headers.getSetCookie().map((c) => c.split(";")[0]).filter((c) => /session_token=./.test(c!) || /session_data=./.test(c!)).join("; ");
  assert.ok(/session_token=/.test(cookie), "the link signs in");
  signedIn = cookie;

  const first = await ask("/api/buzzy/hive/market", { cookie });
  assert.deepEqual([first.status, first.json.locked, first.json.honey, first.json.trial], [200, false, 100, true], JSON.stringify(first.json).slice(0, 300));
  const need = await ask("/api/buzzy/hive/needs", { cookie, method: "POST", body: { skill: "logos" }, origin: ORIGIN });
  assert.equal(need.status, 200, JSON.stringify(need.json));
  const elsewhere = await ask(`/api/buzzy/hive/asks/${need.json.ask.id}`, { cookie, method: "POST", body: { answer: "yes" }, origin: "https://elsewhere.example" });
  assert.deepEqual([elsewhere.status, elsewhere.json.code], [403, "bad_origin"]);
  const yes = await ask(`/api/buzzy/hive/asks/${need.json.ask.id}`, { cookie, method: "POST", body: { answer: "yes" }, origin: ORIGIN });
  assert.deepEqual([yes.status, yes.json.need.state], [200, "open"]);
  assert.equal((await ask("/api/buzzy/hive/asks/not-an-id", { cookie, method: "POST", body: { answer: "yes" } })).status, 404);

  const list = await ask("/api/buzzy/approvals", { cookie });
  assert.equal(list.status, 200);
  assert.ok(list.json.items.length >= 10 && list.json.items.every((i: any) => i.risk >= 1 && i.risk <= 10 && i.answer === "ask"));
  const put = await ask("/api/buzzy/approvals/hive_seek", { cookie, method: "PUT", body: { answer: "general" }, origin: ORIGIN });
  assert.deepEqual([put.status, put.json.item.answer], [200, "general"], JSON.stringify(put.json));
  assert.equal((await ask("/api/buzzy/approvals/hive_seek", { cookie, method: "PUT", body: { answer: "dont_ask" }, origin: "https://elsewhere.example" })).status, 403);
});

await ok("a body that is missing, broken, huge or of another kind: a plain refusal, and nothing from another site", async () => {
  assert.ok(signedIn, "signed in above");
  const send = async (path: string, method: string, body: BodyInit | null, type = "application/json", origin = ORIGIN) => {
    const res = await app.fetch(new Request(ORIGIN + path, { method, headers: { host: "127.0.0.1:8090", cookie: signedIn, origin, "content-type": type }, body }));
    const text = await res.text();
    assert.match(res.headers.get("content-type") ?? "", /^application\/json/, path);
    assert.equal(res.headers.get("cache-control"), "no-store");
    assert.doesNotMatch(text, /Zebulon|stack|SyntaxError|node_modules/);
    return [res.status, (JSON.parse(text) as { code?: string }).code];
  };
  const waiting = async () => (await ask("/api/buzzy/hive/market", { cookie: signedIn })).json.needs.length as number;
  const before = await waiting();
  for (const body of [null, "", "{", "nonsense Zebulon", "null", "[]", "7", '"logos"', `{"text":"${"Zebulon ".repeat(125_000)}"}`, new Uint8Array([0xff, 0xfe, 0x00])]) {
    const what = typeof body === "string" ? body.slice(0, 20) : String(body);
    assert.deepEqual((await send("/api/buzzy/hive/needs", "POST", body))[0], 400, `needs: ${what}`);
    assert.deepEqual(await send("/api/buzzy/approvals/hive_seek", "PUT", body), [400, "bad_request"], `approvals: ${what}`);
  }
  for (const origin of ["https://elsewhere.example", "null", "http://127.0.0.1:8091", "http://127.0.0.1:8090.elsewhere.example", "https://sub.127.0.0.1"]) {
    for (const [path, method] of [["/api/buzzy/hive/needs", "POST"], ["/api/buzzy/hive/look", "POST"], ["/api/buzzy/approvals/hive_buy", "PUT"], ["/api/buzzy/approvals/hive_buy", "POST"]] as const) {
      assert.deepEqual(await send(path, method, JSON.stringify({ skill: "logos", answer: "dont_ask", limitHoney: 10_000 }), "text/plain", origin), [403, "bad_origin"], `${origin} ${path}`);
    }
  }
  // The built server's own router may turn such a name away (405) before our 404 does. Either is a plain no.
  assert.ok([404, 405].includes((await ask("/api/buzzy/approvals/%00", { cookie: signedIn, method: "PUT", body: { answer: "general" }, origin: ORIGIN })).status));
  assert.equal(await waiting(), before);
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
