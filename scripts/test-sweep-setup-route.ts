/**
 * Setting up BeeZilla on the real database and through the real handlers: the route, what it
 * refuses, the first visit, the opportunities guard, and that the row goes with the account and is
 * in its export. (The parts that need no database are in test-sweep-setup-steps.ts.)
 *
 * Run: npx tsx scripts/test-sweep-setup-route.ts   (CI runs every test-sweep-* by name)
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { H3 } from "h3";
import JSZip from "jszip";
import { handleAuthRequest } from "../src/lib/auth/server";
import { getPglite, getSql } from "../src/lib/db";
import { latestDevMailFor } from "../src/lib/mailer";
import { openBoardsRoute, readMode, setMode } from "../src/lib/buzzy/openBoards";
import pages from "../src/lib/buzzy/pages.nitro";
import { buildExportBundle, deleteAccountData } from "../src/lib/buzzy/portability";
import { firstVisitFacts, goesToSetup, readSetup } from "../src/lib/buzzy/setup";
import setupHandler from "../src/lib/buzzy/setup.nitro";

const ORIGIN = "http://127.0.0.1:8090";
let pass = 0, fail = 0;
const ok = async (name: string, fn: () => void | Promise<void>) => {
  try { await fn(); pass++; console.log(`  ok   ${name}`); }
  catch (e) { fail++; console.log(`  FAIL ${name}: ${(e as Error).message}`); }
};

async function signIn(email: string): Promise<{ cookie: string; id: string }> {
  const send = await handleAuthRequest(new Request(`${ORIGIN}/api/auth/sign-in/magic-link`, {
    method: "POST", headers: { "content-type": "application/json", origin: ORIGIN, accept: "application/json" },
    body: JSON.stringify({ email, callbackURL: "/buzzy/talk" }),
  }));
  assert.ok(send.ok, `magic link send: ${send.status}`);
  const verify = await handleAuthRequest(new Request(latestDevMailFor(email)!.actionUrl!, { headers: { accept: "text/html" } }));
  const cookie = verify.headers.getSetCookie().map((c) => c.split(";")[0]).filter((c) => /session_token=./.test(c)).join("; ");
  const who = await handleAuthRequest(new Request(`${ORIGIN}/api/auth/get-session`, { headers: { cookie } }));
  const id = ((await who.json()) as { user?: { id?: string } } | null)?.user?.id;
  assert.ok(id, "signed in");
  return { cookie, id: id! };
}

async function main() {
  assert.ok(!process.env.DATABASE_URL, "use only an isolated embedded database");
  delete process.env.BZ_SETUP_FIRST_VISIT;
  delete process.env.BZ_RUNTIME;
  const sql = await getSql();
  const api = new H3(); api.all("/**", setupHandler);
  const site = new H3(); site.all("/**", pages);
  const call = async (cookie: string, method: string, body?: unknown) => {
    const headers: Record<string, string> = { host: "127.0.0.1:8090", "content-type": "application/json" };
    if (cookie) headers.cookie = cookie;
    const res = await api.fetch(new Request(`${ORIGIN}/api/buzzy/setup`, { method, headers, body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body) }));
    return { status: res.status, cache: res.headers.get("cache-control"), json: JSON.parse((await res.text()) || "{}") as any };
  };
  const visit = async (cookie: string, path = "/buzzy/talk", extra: Record<string, string> = {}) => {
    const headers: Record<string, string> = { host: "127.0.0.1:8090", ...extra };
    if (cookie) headers.cookie = cookie;
    const res = await site.fetch(new Request(ORIGIN + path, { headers }));
    await res.arrayBuffer();
    return { status: res.status, location: res.headers.get("location"), cache: res.headers.get("cache-control") };
  };
  const ann = await signIn(`setup-ann-${Date.now()}@example.com`);
  const bo = await signIn(`setup-bo-${Date.now()}@example.com`);

  await ok("the route is registered before the /api/buzzy wildcard, and the page is served", async () => {
    const vite = readFileSync(join(process.cwd(), "vite.config.ts"), "utf8");
    const mine = vite.indexOf('route: "/api/buzzy/setup"'), wild = vite.indexOf('route: "/api/buzzy/**"');
    assert.ok(mine > 0 && mine < wild);
    assert.equal((await visit("", "/buzzy/setup")).status, 200);
  });

  await ok("signed out: 401 in words", async () => {
    for (const m of ["GET", "PUT"]) {
      const r = await call("", m, m === "PUT" ? { step: "ai" } : undefined);
      assert.equal(r.status, 401);
      assert.match(r.json.error, /Sign in/);
    }
  });

  await ok("a first look saves nothing", async () => {
    const r = await call(ann.cookie, "GET");
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.equal(r.cache, "no-store");
    assert.deepEqual([r.json.at, r.json.level, r.json.finished, r.json.steps.length], ["what", null, false, 8]);
    assert.deepEqual(r.json.mode, { mode: "advocate", saved: false });
    assert.equal((await readSetup(sql, ann.id)).started, false);
  });

  await ok("what isn't valid is refused and changes nothing", async () => {
    for (const body of [{ step: "nope" }, { level: 5 }, { level: "3" }, { finished: false }, { later: 1 }, {}, "not json"]) {
      const r = await call(ann.cookie, "PUT", body);
      assert.equal(r.status, 400, JSON.stringify(body));
      assert.ok(typeof r.json.error === "string" && r.json.error.length > 10);
    }
    assert.equal((await readSetup(sql, ann.id)).started, false);
  });

  await ok("each thing is saved on its own and the rest stays", async () => {
    assert.equal((await call(ann.cookie, "PUT", { level: 0 })).json.level, 0, "0 is an answer, not an empty one");
    const r = await call(ann.cookie, "PUT", { step: "background" });
    assert.deepEqual([r.json.at, r.json.level], ["background", 0]);
    assert.deepEqual([(await call(ann.cookie, "PUT", { level: 20 })).json.at, (await call(ann.cookie, "GET")).json.level], ["background", 20]);
    assert.equal((await readSetup(sql, bo.id)).started, false, "nobody else's");
  });

  await ok("the database refuses an amount that isn't one of the six, too", async () => {
    await assert.rejects(sql.query("INSERT INTO buzzy_setup (user_id, level) VALUES ('odd', 5)"));
  });

  const looks = async () => (await openBoardsRoute(sql, ann.id, "GET", "opportunities", null, {})).body as any;
  await ok("setup under way without a mode: BeeZilla looks at nothing; a mode ends the wait", async () => {
    await sql.query("INSERT INTO buzzy_sessions (id, user_id, title) VALUES ('s_ann', $1, 'Bakery logo')", [ann.id]);
    assert.match((await looks()).message, /Choose a mode in Setup/);
    assert.equal((await setMode(sql, ann.id, { mode: "advocate" }, {})).status, 200);
    assert.doesNotMatch(String((await looks()).message ?? ""), /Choose a mode in Setup/);
    assert.equal((await call(ann.cookie, "GET")).json.mode.saved, true);
  });
  await ok("setup finished without a mode ends the wait as well", async () => {
    await sql.query("DELETE FROM buzzy_privacy_mode WHERE user_id = $1", [ann.id]);
    assert.match((await looks()).message, /Choose a mode in Setup/);
    assert.equal((await call(ann.cookie, "PUT", { finished: true })).json.finished, true);
    assert.doesNotMatch(String((await looks()).message ?? ""), /Choose a mode in Setup/);
    assert.equal((await readMode(sql, ann.id)).saved, false, "setup never writes the mode");
  });

  await ok("first visit, setting off: Talk, whoever asks", async () => {
    for (const c of ["", bo.cookie]) assert.equal((await visit(c)).status, 200);
  });
  await ok("first visit, setting on: someone new starts with setup, once", async () => {
    process.env.BZ_SETUP_FIRST_VISIT = "1";
    try {
      const r = await visit(bo.cookie);
      assert.deepEqual([r.status, r.location, r.cache], [302, "/buzzy/setup", "no-store"]);
      assert.equal((await visit("")).status, 200, "signed out: Talk as before");
      assert.equal((await visit(bo.cookie, "/buzzy/talk", { "x-bz-shell": "1" })).status, 200, "never the shell's own fetch");
      assert.equal((await visit(bo.cookie, "/buzzy/talk?job=j1")).status, 200, "a link to a job opens it");
      assert.equal((await visit(ann.cookie)).status, 200, "Ann has finished");
      assert.equal((await call(bo.cookie, "PUT", { step: "privacy" })).status, 200);
      assert.equal((await visit(bo.cookie)).status, 302, "started but not finished: still setup");
      assert.equal((await call(bo.cookie, "PUT", { later: true })).status, 200);
      assert.equal((await visit(bo.cookie)).status, 200, "put off: not asked again");
    } finally { delete process.env.BZ_SETUP_FIRST_VISIT; }
  });
  await ok("a conversation or a chosen mode means Talk", async () => {
    assert.equal(goesToSetup(await firstVisitFacts(sql, "nobody-yet")), true);
    await sql.query("INSERT INTO buzzy_sessions (id, user_id, title) VALUES ('s_talked', 'talked', 'Hello')");
    assert.equal(goesToSetup(await firstVisitFacts(sql, "talked")), false);
    await setMode(sql, "chose", { mode: "lockdown" }, {});
    assert.equal(goesToSetup(await firstVisitFacts(sql, "chose")), false);
  });

  await ok("the export holds it, and only theirs", async () => {
    const zip = await JSZip.loadAsync(await new Response((await buildExportBundle(sql, ann.id)).stream).arrayBuffer());
    const csv = await zip.file("setup.csv")!.async("string");
    assert.match(csv, /^step,background_percent,/);
    assert.match(csv, /\nbackground,20,/);
    assert.equal(csv.trim().split("\n").length, 2);
    const none = await JSZip.loadAsync(await new Response((await buildExportBundle(sql, "nobody-yet")).stream).arrayBuffer());
    assert.equal(none.file("setup.csv"), null, "no row, no file");
  });
  await ok("deleting the account deletes it, and only theirs", async () => {
    assert.equal((await deleteAccountData(sql, ann.id)).buzzy_setup, 1);
    assert.equal((await readSetup(sql, ann.id)).started, false);
    assert.equal((await readSetup(sql, bo.id)).started, true);
  });
  await ok("the migration runs again without harm, and its rollback removes the table", async () => {
    await sql.query(readFileSync("migrations/0110_buzzy_setup.sql", "utf8"));
    assert.equal((await readSetup(sql, bo.id)).started, true);
    await sql.query(readFileSync("migrations/rollback/0110_buzzy_setup.down.sql", "utf8"));
    assert.equal((await sql.query("SELECT to_regclass('buzzy_setup')::text AS t"))[0]!.t, null);
  });

  await (await getPglite()).close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
