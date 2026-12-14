// Run with node --test scripts/test-desktop-browser-login.mjs. No network or real accounts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import {
  browserSignIn, connectAccount, CONNECT_PATH, DEFAULT_CLOUD_URL, MINT_SCRIPT, SEARCH_MINT_SCRIPT,
} from "../desktop/connect.mjs";

const origin = "https://beezilla.net";
const display = "BCDF-GHJK";
const next = "/buzzy/device?code=" + display;
const login = origin + "/buzzy/login?next=" + encodeURIComponent(next);
const account = { name: "Fixture", email: "fixture@example.invalid" };
const inference = { ok: true, token: "fixture-short", expiresAt: "2030-01-01T00:00:00Z", baseUrl: origin + "/api/inference" };
const reply = (status, body) => Response.json(body, { status });
const settle = () => new Promise(resolve => setImmediate(resolve));

function fixture(polls, mint = () => reply(200, { ok: true, account, inference })) {
  let now = 0, visible = false;
  const urls = [], codes = [], calls = [], waits = [];
  const session = browserSignIn({
    now: () => now, sleep: async ms => { waits.push(ms); now += ms; },
    request: async (url, options) => {
      assert.equal(new URL(url).origin, origin);
      assert.equal(options.credentials, "omit");
      assert.equal(options.redirect, "error");
      const route = new URL(url).pathname.split("/").pop();
      const body = JSON.parse(options.body);
      calls.push(route);
      if (route === "code") return reply(200, {
        user_code: display, device_code: "fixture-private", interval: 5, expires_in: 600,
      });
      if (route === "token") {
        assert.deepEqual(body, { device_code: "fixture-private" });
        const state = polls.shift();
        return state === "approved" ? reply(200, { credential: "fixture-grant" }) : reply(400, { error: state });
      }
      assert.equal(options.headers.authorization, "Bearer fixture-grant");
      if (route === "disconnect") return reply(200, { ok: true });
      assert.equal(route, "mint");
      assert.deepEqual(body.scopes, ["inference", "search"]);
      return mint();
    },
  });
  const view = {
    version: "fixture", show: code => { codes.push(code); visible = true; }, open: url => urls.push(url),
    isOpen: () => visible, close: () => { visible = false; },
  };
  return { session, view, urls, codes, calls, waits };
}

test("the password method still mints on the BeeZilla consumer page", async () => {
  assert.equal(DEFAULT_CLOUD_URL, origin);
  assert.equal(CONNECT_PATH, "/buzzy/login");
  let opened;
  const result = await connectAccount({
    baseUrl: origin, open: url => { opened = url; }, close() {},
    evaluate: script => script === MINT_SCRIPT ? { status: 200, body: inference, origin }
      : script === SEARCH_MINT_SCRIPT ? { status: 503 } : { user: account },
  });
  assert.equal(opened, origin + "/buzzy/login");
  assert.equal(result.ok, true);
  assert.deepEqual(result.account, account);
});

for (const state of ["access_denied", "expired_token"]) {
  test(state + " never signs the desktop in", async () => {
    const f = fixture([state]);
    assert.equal((await f.session.connect(f.view)).ok, false);
    assert.equal(f.session.active, false);
    assert.deepEqual(f.calls, ["code", "token"]);
  });
}

test("closing the comparison window cancels the attempt", async () => {
  const f = fixture([]);
  assert.equal((await f.session.connect({ ...f.view, open: f.view.close })).cancelled, true);
  assert.deepEqual(f.calls, ["code"]);
});

test("an approval with no working capabilities is revoked, not presented as signed in", async () => {
  const f = fixture(["approved"], () => reply(503, {}));
  assert.equal((await f.session.connect(f.view)).ok, false);
  assert.equal(f.session.active, false);
  assert.deepEqual(f.calls, ["code", "token", "mint", "disconnect"]);
});

test("a revoked grant cannot renew and a fresh process has no browser grant", async () => {
  let first = true;
  const f = fixture(["approved"], () => {
    if (!first) return reply(401, { ok: false, code: "device_revoked" });
    first = false;
    return reply(200, { ok: true, account, inference });
  });
  assert.equal((await f.session.connect(f.view)).ok, true);
  assert.equal((await f.session.refresh()).needsSignIn, true);
  assert.equal(f.session.active, false);
  assert.equal((await browserSignIn().refresh()).needsSignIn, true);
});

test("native sign-out revokes before clearing the local connection; quitting revokes too", async () => {
  const source = readFileSync(new URL("../desktop/main.mjs", import.meta.url), "utf8");
  const logout = source.slice(source.indexOf("async function signOutManagedAccount()"), source.indexOf("async function openSettings()"));
  const quit = source.slice(source.indexOf("let quitting = false;"), source.indexOf('app.on("window-all-closed"'));
  const actions = [];
  let beforeQuit;
  const context = {
    browserSession: { disconnect: async () => { actions.push("revoke"); return true; } },
    settingsHandlers: { signOut: async () => { actions.push("clear"); return { cleared: true }; } },
    process: { env: {} }, identityFile: () => "fixture", rmSync() {}, logLine() {},
    supervisor: { stop: async () => actions.push("stop") },
    app: { on: (name, listener) => { if (name === "before-quit") beforeQuit = listener; },
      exit: () => actions.push("exit") },
  };
  const signOut = runInNewContext(logout + "\n" + quit + "\nsignOutManagedAccount", context);
  assert.equal((await signOut()).ok, true);
  assert.deepEqual(actions, ["revoke", "clear"]);
  await beforeQuit({ preventDefault() {} });
  assert.deepEqual(actions, ["revoke", "clear", "stop", "revoke", "exit"]);
});

test("verified desktop sign-in refreshes only after explicit browser approval",async()=>{
  const f=fixture(["authorization_pending","approved"]);
  const outcome=await f.session.connect(f.view);
  assert.equal(outcome.ok,true);
  assert.deepEqual(f.urls,[login]);
  assert.deepEqual(f.codes,[display]);
  assert.deepEqual(f.waits,[5000,5000]);
  assert.deepEqual(outcome.account,account);
  assert.equal((await f.session.refresh()).ok,true);
  await f.session.disconnect();
  assert.deepEqual(f.calls,["code","token","token","mint","mint","disconnect"]);
});