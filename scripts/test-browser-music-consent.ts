/** Local-only regression. Imports the Talk browser dispatch and the autonomous UI gate; no provider calls. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { cleanToolNodes, explicitMusicBrowserJob, useBrowserTool as dispatchBrowserTool, wantsBrowser, wantsBrowserForTurn } from "../src/lib/buzzy/browserRun";
import { BrowserSession, personOnly } from "../src/lib/buzzy/remoteBrowser";
import { runTask } from "../src/lib/buzzy/browserAgent";
import { isMusicRequest } from "../src/lib/buzzy/intent";

const nodes = cleanToolNodes([{
  id: "old_globe", title: "Old Song Job",
  node: JSON.stringify({ mode: "task", task: "Open https://music.example.org/create" }),
}]);
const route = (message: string, execute = false) => wantsBrowserForTurn(message, nodes, {
  music: isMusicRequest(message), musicJob: explicitMusicBrowserJob(message), execute,
});
const plainMusic = [
  "Make me a full piece of music.",
  "Go ahead and make a complete song.",
  "Make me a song like the example at https://music.example.org/Create",
  "Give me a song and don't use your browser",
  "Make me a song. Do not use Suno.",
];
assert.equal(wantsBrowser("Go ahead and make a complete song.", nodes), true, "baseline globe could arm the browser");
for (const request of plainMusic) {
  assert.ok(isMusicRequest(request), request);
  assert.equal(explicitMusicBrowserJob(request), null, request);
  assert.equal(route(request, true), false, request);
}

for (const [request, prefix] of [
  ["Go to Mureka and make a song.", "https://mureka.ai"],
  ["Can you please make me a song on Suno?", "https://suno.com"],
  ["Go to Mureka dot ai and make the track", "https://mureka.ai"],
  ["Go to Mureka. Make a song.", "https://mureka.ai"],
  ["Use your browser to open https://music.example.org/UpperCase and make a track.", "https://music.example.org/UpperCase"],
]) {
  assert.ok(explicitMusicBrowserJob(request)?.startUrl.startsWith(prefix), request);
  assert.equal(route(request), true, request);
}
assert.equal(route("Do it"), true, "an existing browser workflow still runs when a generic request really is about running it");
assert.equal(route("Go to https://video.example.org/create and make a video."), true, "non-music browser requests still work");
assert.equal(explicitMusicBrowserJob("Make a track on suno.example.org.")?.startUrl, "https://suno.example.org/");

// Never contact a browser host or model. The denied dispatches must refuse before any environment use.
const fetchBefore = globalThis.fetch;
let requests = 0;
globalThis.fetch = async () => { requests++; throw new Error("No external requests in this test"); };
try {
  const flow = () => assert.fail("a withheld browser must not create a board globe");
  const denied = await dispatchBrowserTool({
    userId: "fixture", args: { task: "Open https://music.example.org/Create and make a song" },
    nodes, allowAdHoc: false, onFlow: flow,
  });
  assert.equal(denied.errorCode, "browser_permission_required");
  const signUp = await dispatchBrowserTool({
    userId: "fixture", args: { task: "Create an account", start_url: "https://music.example.org/signup" },
    nodes: [], allowAdHoc: true, onFlow: flow,
  });
  assert.equal(signUp.errorCode, "needs_person");
  assert.equal(requests, 0);
} finally {
  globalThis.fetch = fetchBefore;
}

for (const name of ["Sign up", "Sign-up for free", "Register", "Create your free account", "Open a new account"]) {
  assert.match(personOnly(name) ?? "", /account setup/, name);
}
for (const allowed of ["Create", "Create a song", "Generate track", "Download", "Sign in", "Register an arrangement"]) {
  assert.equal(personOnly(allowed), null, allowed);
}
assert.match(personOnly("Get started", "/en/signup?ref=home") ?? "", /account setup/);
assert.equal(personOnly("Start", "/make?section=registration"), null);

// Emulates what Chromium says about a control or redirect, then exercises the production action gate.
let performed = 0, entered = 0, finished = 0;
const session = Object.create(BrowserSession.prototype) as BrowserSession;
Object.assign(session, {
  url: "https://music.example.org/create",
  mark: async () => ({ name: "Continue", href: "/register", x: 10, y: 10 }),
  page: async () => [{ name: "Continue", href: "/signup" }],
  clickAt: async () => { performed++; },
  pressKey: async () => { entered++; },
  navigateRaw: async () => { assert.fail("should not navigate to sign-up"); },
});
const beforeClick = await session.act({ do: "click", el: 1 });
assert.match(beforeClick.needs ?? "", /account setup/);
const beforeEnter = await session.act({ do: "press", key: "Enter" });
assert.match(beforeEnter.needs ?? "", /account setup/);
assert.equal(performed + entered, 0);
assert.match((await session.act({ do: "goto", url: "https://music.example.org/signup" })).needs ?? "", /account setup/);
Object.assign(session, {
  beginRun: () => 0, stopRequested: () => false,
  observe: async () => ({ url: "https://music.example.org/signup", els: [], files: [] }),
  endRun: async (r: object) => { finished++; return r; },
});
const stopped = await runTask(session, { task: "Make a track", by: "beezilla",
  decide: async () => { assert.fail("do not ask the model for an action on a sign-up page"); } });
assert.equal(stopped.ok, false);
assert.match(stopped.needs ?? "", /account setup/);
assert.equal(finished, 1);

// The browser policy is enforced by the real Talk dispatch, not just a test-only call to the classifier.
const server = readFileSync("src/lib/buzzy/server.ts", "utf8");
assert.match(server, /wantsBrowserForTurn\(message, browserNodes,/);
assert.match(server, /browser: browserTurn,/);
assert.match(server, /refusalFor\(tc\.name, toolCtx\)/);
assert.match(server, /const nativeMusicAsk = musicAsked && !musicBrowserJob/);
assert.match(server, /if \(!appPlan && nativeMusicAsk\)/, "external opt-in only, not browser availability, changes native routing");
assert.match(server, /musicBrowserJob && \(lockdown \|\| !browserConfigured\(\)\)/, "do not quietly send an explicit site request to native if browser unavailable");
assert.match(server, /args: musicBrowserJob \? \{ task: musicBrowserJob.task, start_url: musicBrowserJob.startUrl \} : content/);
console.log("OK browser authority and signup stops; native/explicit routes independent; no network calls.");
