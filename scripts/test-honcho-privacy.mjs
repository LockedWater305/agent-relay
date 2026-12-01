#!/usr/bin/env node
/**
 * Ambient Honcho regression checks, using synthetic data and no network/deps.
 * Runs the actual legacy UI action bodies with a minimal DOM and the actual
 * server module with a fetch recorder. Other UI/network providers are outside
 * this test; passing does not establish offline mode or a full application build.
 * Run: npm run test:honcho-privacy (uses Node built-in TypeScript stripping).
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import test from "node:test";
import vm from "node:vm";

const pages = ["index", "talk"].map((name) => ({
  name,
  source: readFileSync(new URL(`../public/buzzy/${name}.html`, import.meta.url), "utf8"),
}));
const serverSource = readFileSync(new URL("../src/lib/buzzy/honcho.ts", import.meta.url), "utf8");

function functionSource(source, name) {
  const start = source.indexOf(`    function ${name}() {`);
  assert.notEqual(start, -1, `production ${name} still exists`);
  const end = source.indexOf("\n    }\n", start);
  assert.notEqual(end, -1, `production ${name} is complete`);
  return source.slice(start, end + "\n    }".length);
}

function browserHarness(source, origin) {
  const requests = [];
  const effects = { renders: 0, snapshots: 0, drafts: 0, generations: 0 };
  const elements = new Map();
  const element = (id) => {
    if (!elements.has(id)) elements.set(id, { value: "", innerHTML: "", onclick: null, focus() {} });
    return elements.get(id);
  };
  let sequence = 0;
  const emptyJob = () => ({
    id: `synthetic-job-${++sequence}`, template: "synthetic-template",
    problem: "", messages: [], screen: "jobs",
  });
  const context = vm.createContext({
    window: { location: { origin } },
    document: { getElementById: element },
    catalog: { userId: "synthetic-owner", jobs: [], currentId: null },
    state: emptyJob(),
    TEMPLATES: [{ id: "synthetic-template", name: "Fixture" }],
    emptyJob,
    setPhase() {},
    snapshotCurrent() { effects.snapshots++; },
    render() { effects.renders++; },
    buildDraft() { effects.drafts++; },
    generateDraft() { effects.generations++; },
    fetch: async (...args) => { requests.push(args); return { ok: true }; },
  });
  vm.runInContext(["newJob", "goProblem", "goChat"].map((name) => functionSource(source, name)).join("\n"), context);
  return { context, element, requests, effects };
}

for (const { name, source } of pages) {
  test(`${name}: all inline scripts parse and no ambient Honcho endpoint/helper remains`, () => {
    let count = 0;
    for (const match of source.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)) {
      if (/\bsrc\s*=/.test(match[1])) continue;
      new vm.Script(match[2], { filename: `${name}.html:inline-${++count}` });
    }
    assert.ok(count >= 2, "the production inline scripts were inspected");
    assert.doesNotMatch(source, /HONCHO_BASE|ensureHonchoPeer|syncHonchoChat|honcho-api-production|\/v3\/workspaces\//);
  });

  for (const origin of ["http://127.0.0.1:4747", "https://hosted.example"]) {
    test(`${name} at ${origin}: new job, problem, draft and both send branches do not sync memory`, async () => {
      const h = browserHarness(source, origin);
      const { context: c, element } = h;
      c.newJob();
      assert.equal(c.catalog.currentId, c.state.id);
      assert.equal(c.catalog.jobs[0], c.state);
      assert.equal(c.state.screen, "pick");

      c.goProblem();
      element("prob").value = "synthetic private problem";
      element("go").onclick();
      assert.equal(c.state.problem, "synthetic private problem");
      assert.equal(c.state.messages[0].text, "synthetic private problem");
      assert.equal(c.state.screen, "chat");

      c.goChat();
      element("draft").onclick();
      assert.equal(c.state.screen, "draft");

      c.goChat();
      element("more").value = "";
      element("send").onclick();
      assert.equal(c.state.screen, "draft");

      c.goChat();
      element("more").value = "synthetic private follow-up";
      element("send").onclick();
      assert.equal(c.state.messages.at(-1).text, "synthetic private follow-up");
      assert.equal(c.state.problem, "synthetic private problem\n\nsynthetic private follow-up");
      assert.equal(c.state.screen, "draft");
      assert.equal(h.effects.snapshots, 1);
      assert.equal(h.effects.renders, 5);
      assert.equal(h.effects.drafts, 3);
      assert.equal(h.effects.generations, name === "index" ? 1 : 0);
      await new Promise((resolve) => setImmediate(resolve));
      assert.equal(h.requests.length, 0, "UI actions must not initiate third-party memory requests");
    });
  }
}

function serverHarness(env) {
  const requests = [];
  const context = vm.createContext({
    process: { env },
    fetch: async (...args) => { requests.push(args); return { ok: true }; },
  });
  // This module has no dependencies. Execute its production TypeScript after
  // built-in stripping; never load provider code or real process credentials.
  const code = stripTypeScriptTypes(serverSource).replace(/^export /gm, "");
  vm.runInContext(code, context);
  return { api: context, requests };
}

for (const mode of [undefined, "local", "cloud"]) {
  test(`server: ${mode ?? "default"} runtime cannot treat configured credentials as consent`, async () => {
    const env = {
      BZ_HONCHO_URL: "https://synthetic-memory.example",
      BZ_HONCHO_KEY: "synthetic-honcho-key-not-real",
      BZ_HONCHO_WORKSPACE: "synthetic-workspace",
      ...(mode ? { BZ_RUNTIME: mode } : {}),
    };
    const h = serverHarness(env);
    assert.equal(h.api.honchoAvailable(), false, "disabled by policy, not merely unconfigured");
    assert.equal(await h.api.ensurePeer("synthetic-owner"), undefined);
    assert.equal(await h.api.ensureSession("synthetic-session", "synthetic-owner"), "synthetic-session");
    assert.equal(await h.api.syncMessages("synthetic-session", "synthetic-owner", [
      { peer_id: "synthetic-owner", content: "synthetic private owner message" },
      { peer_id: "beezilla", content: "synthetic private answer" },
    ]), undefined);
    await h.api.syncMessages("synthetic-session", "synthetic-owner", []);
    // Cached or changed credentials cannot re-enable ambient transmission.
    env.BZ_HONCHO_URL = "https://replacement-memory.example";
    env.BZ_HONCHO_KEY = "synthetic-replacement-key-not-real";
    assert.equal(h.api.honchoAvailable(), false);
    await h.api.ensurePeer("synthetic-other-owner");
    assert.equal(await h.api.ensureSession("synthetic-other-session", "synthetic-other-owner"), "synthetic-other-session");
    await h.api.syncMessages("synthetic-other-session", "synthetic-other-owner", [
      { peer_id: "synthetic-other-owner", content: "synthetic private message after env change" },
    ]);
    assert.equal(h.requests.length, 0, "all public helpers fail closed before fetch");
  });
}

test("server: unconfigured compatibility API remains available without network", async () => {
  const h = serverHarness({});
  assert.equal(h.api.honchoAvailable(), false);
  await h.api.ensurePeer("synthetic-owner");
  assert.equal(await h.api.ensureSession("synthetic-session", "synthetic-owner"), "synthetic-session");
  await h.api.syncMessages("synthetic-session", "synthetic-owner", []);
  assert.equal(h.requests.length, 0);
});

test("network recorders observe attempted requests without performing network IO", async () => {
  const browser = browserHarness(pages[0].source, "https://hosted.example");
  const server = serverHarness({});
  await vm.runInContext('fetch("https://synthetic-memory.example/probe")', browser.context);
  await vm.runInContext('fetch("https://synthetic-memory.example/probe")', server.api);
  assert.equal(browser.requests.length, 1);
  assert.equal(server.requests.length, 1);
});

const demoDir = new URL("../packages/beezilla-demo/", import.meta.url);
const demoSource = readFileSync(new URL("index.html", demoDir), "utf8");

// Execute the shipped standalone page, not copies of its handlers. No real
// browser data, provider, process credentials, or network transport is exposed.
function bootStandalone(origin, storage, attempts) {
  const elements = new Map();
  const el = (id) => {
    if (!elements.has(id)) elements.set(id, { value: "", focus() {} });
    return elements.get(id);
  };
  const template = { getAttribute: (name) => name === "data-id" ? "technical" : null };
  let tick = 1700000000000;
  const context = vm.createContext({
    Date: class extends Date { static now() { return ++tick; } },
    document: { getElementById: el, querySelectorAll: (s) => s === ".templates button" ? [template] : [] },
    location: { origin },
    localStorage: {
      getItem: (k) => storage.get(k) ?? null,
      setItem: (k, v) => storage.set(k, String(v)),
    },
    fetch: async () => { attempts.push("fetch"); return { ok: true }; },
  });
  context.window = context;
  for (const match of demoSource.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)) {
    const external = /\bsrc\s*=\s*["']([^"']+)["']/i.exec(match[1]);
    if (external) {
      // Resolve only bundled peer scripts; never interpret a URL as a local filename.
      assert.match(external[1], /^[\w-]+\.js$/, "standalone demo scripts must be bundled locally");
    }
    const code = external ? readFileSync(new URL(external[1], demoDir), "utf8") : match[2];
    vm.runInContext(code, context, { filename: external?.[1] ?? "standalone-demo:inline" });
  }
  return { el, template, click: (id) => el(id).onclick({ preventDefault() {} }) };
}

for (const origin of ["http://127.0.0.1:4747", "https://hosted.example"]) {
  test(`standalone demo at ${origin}: a complete local draft survives reload without memory requests`, async () => {
    const storage = new Map(), attempts = [];
    const h = bootStandalone(origin, storage, attempts);
    const active = () => {
      const catalog = JSON.parse(storage.get("beezilla-jobs-v1"));
      return catalog.jobs.find((j) => j.id === catalog.currentId);
    };
    assert.equal(active().screen, "jobs");
    h.click("talkLink"); // No template yet: the Talk shortcut starts a new job.
    assert.equal(active().screen, "pick");
    h.click("cancel");
    h.click("newjob"); // Explicit "New job" entry point.
    h.template.onclick();
    h.click("next");
    h.el("prob").value = "synthetic demo task";
    h.click("go");
    assert.equal(active().screen, "chat");
    h.click("draft");
    assert.equal(active().screen, "draft");
    h.click("talkLink");
    h.el("more").value = "";
    h.click("send");
    assert.equal(active().screen, "draft");
    h.click("talkLink");
    h.el("more").value = "synthetic follow-up";
    h.click("send");
    const draft = active();
    assert.equal(draft.version, 3);
    assert.equal(draft.approved, false);
    assert.equal(draft.problem, "synthetic demo task\n\nsynthetic follow-up");
    assert.deepEqual(draft.messages.filter((m) => m.who === "me").map((m) => m.text),
      ["synthetic demo task", "synthetic follow-up"]);
    h.click("jobsLink");
    const reload = bootStandalone(origin, storage, attempts);
    reload.click("talkLink");
    assert.equal(active().id, draft.id);
    assert.equal(active().screen, "chat");
    assert.match(reload.el("app").innerHTML, /synthetic follow-up/);
    await new Promise((resolve) => setImmediate(resolve)); // Flush chained mock fetch promises.
    assert.equal(attempts.length, 0, "local demo workflows must not attempt ambient uploads");
  });
}

// Local storage recovery is part of keeping private demo work local: a failed
// read must never overwrite the only recoverable copy with a fresh empty job.
const localKey = "beezilla-jobs-v1", oldKey = "beezilla-dana-v1";
const origin = "https://hosted.example";
const savedJob = { id: "saved-example", screen: "jobs", answers: {}, skipped: {}, q:0,
  problem:"synthetic existing job", messages:[], events:[], board:{Waiting:[],Working:[],"Needs you":[],Done:[]} };
const goodCatalog = JSON.stringify({currentId:savedJob.id,jobs:[savedJob],userId:"synthetic"});

for (const [description, key, bytes] of [
  ["truncated JSON", localKey, '{"jobs":[{"id":"synthetic saved job"'],
  ["unrecognized format", localKey, '{"version":99,"futureJobs":["preserve-me"]}'],
  ["unrecognized job row", localKey, '{"jobs":[{"futureId":"keep-this-row"}]}'],
  ["empty existing value", localKey, ""],
  ["unrecognized legacy data", oldKey, '{"futureSchema":"keep this record"}'],
  ["malformed legacy JSON", oldKey, '{"answers":{"what_happened":'],
]) test(`standalone storage: ${description} stays untouched across use and reload`, () => {
  const storage = new Map([[key, bytes]]), attempts = [];
  for (let run=0; run<2; run++) {
    const page = bootStandalone(origin, storage, attempts);
    assert.equal(storage.get(key), bytes);
    assert.equal(page.el("storageNotice").hidden, false);
    assert.match(page.el("storageNotice").textContent, /work in this tab won’t be saved/i);
    page.click("newjob"); page.template.onclick(); page.click("next");
    page.el("prob").value = "synthetic temporary work"; page.click("go");
    assert.match(page.el("app").innerHTML,/synthetic temporary work/);
    assert.equal(storage.get(key), bytes);
    assert.equal(storage.size, 1, "do not shadow old work or duplicate personal data under backup keys");
  }
  assert.equal(attempts.length,0);
});

test("standalone storage: transient read failure freezes all writes for that tab; fresh reload recovers", () => {
  const raw = new Map([[localKey,goodCatalog]]), attempts = [];
  let once = true;
  const storage = {
    get(k) { if (once) { once = false; throw Error("temporary storage read error"); } return raw.get(k); },
    set(k,v) { raw.set(k,v); },
  };
  const page = bootStandalone(origin, storage, attempts);
  assert.equal(raw.get(localKey),goodCatalog);
  page.click("newjob"); page.click("cancel");
  assert.equal(raw.get(localKey),goodCatalog);
  const recovered = bootStandalone(origin, storage, attempts);
  assert.match(recovered.el("app").innerHTML,/synthetic existing job/);
  assert.equal(recovered.el("storageNotice").hidden,true);
  assert.equal(JSON.parse(raw.get(localKey)).currentId,savedJob.id);
  assert.equal(attempts.length,0);
});

test("standalone storage: a failed write is visible and later successful save clears the warning", () => {
  const raw = new Map([[localKey,goodCatalog]]), attempts = [];
  let full = true;
  const storage = { get:k=>raw.get(k),set:(k,v)=>{if(full)throw Error("quota");raw.set(k,v);} };
  const page = bootStandalone(origin, storage, attempts);
  assert.equal(page.el("storageNotice").hidden,false);
  assert.match(page.el("storageNotice").textContent,/not saved/i);
  assert.equal(raw.get(localKey),goodCatalog);
  full=false; page.click("newjob");
  assert.equal(page.el("storageNotice").hidden,true);
  const saved = JSON.parse(raw.get(localKey));
  assert.ok(saved.jobs.some(j=>j.id===savedJob.id && j.problem===savedJob.problem));
  assert.ok(saved.jobs.some(j=>j.id===saved.currentId && j.screen==="pick"));
  assert.equal(attempts.length,0);
});

test("standalone storage: a recognized legacy record still migrates normally", () => {
  const raw = JSON.stringify({...savedJob, id:"old-id"}), storage = new Map([[oldKey,raw]]);
  const page = bootStandalone(origin, storage, []);
  assert.equal(page.el("storageNotice").hidden,true);
  assert.equal(storage.get(oldKey),raw);
  const migrated=JSON.parse(storage.get(localKey));
  assert.equal(migrated.currentId,"job_legacy");
  assert.equal(migrated.jobs[0].problem,savedJob.problem);
});


test("standalone storage: recognized catalogs retain unknown top-level metadata", () => {
  const input=JSON.parse(goodCatalog);
  input.futurePreference={localOnly:true, tags:["kept"]};
  const store=new Map([[localKey,JSON.stringify(input)]]);
  const page=bootStandalone(origin,store,[]);
  assert.match(page.el("app").innerHTML,/synthetic existing job/);
  page.click("newjob");
  assert.deepEqual(JSON.parse(store.get(localKey)).futurePreference,input.futurePreference);
  assert.equal(page.el("storageNotice").hidden,true);
});

test("standalone storage: a stale tab cannot restore answers cleared by another tab", () => {
  const initial = JSON.parse(goodCatalog);
  initial.jobs[0].answers = {what_happened:"synthetic private detail"};
  const storage = new Map([[localKey,JSON.stringify(initial)]]), attempts = [];
  const first = bootStandalone(origin,storage,attempts);
  const second = bootStandalone(origin,storage,attempts);
  first.click("memLink"); first.click("forgetJob");
  const cleared = storage.get(localKey);
  assert.deepEqual(JSON.parse(cleared).jobs[0].answers,{});
  second.click("talkLink");
  assert.equal(storage.get(localKey),cleared,"a snapshot from before the clear must not restore the previous answers");
  assert.match(second.el("storageNotice").textContent,/changed in another tab/i);
  const recovered=bootStandalone(origin,storage,attempts);
  recovered.click("memLink");
  assert.doesNotMatch(recovered.el("app").innerHTML,/synthetic private detail/);
  assert.equal(attempts.length,0);
});

test("standalone storage: an old tab cannot recreate a deleted or replaced catalog", () => {
  for (const replacement of [null, JSON.stringify({currentId:"other",jobs:[{...savedJob,id:"other"}]})]) {
    const storage=new Map([[localKey,goodCatalog]]), attempts=[];
    const old=bootStandalone(origin,storage,attempts);
    if (replacement===null) storage.delete(localKey);
    else storage.set(localKey,replacement);
    old.click("newjob");
    assert.equal(storage.get(localKey) ?? null,replacement);
    assert.match(old.el("storageNotice").textContent,/changed in another tab/i);
    old.click("cancel");
    assert.equal(storage.get(localKey) ?? null,replacement);
    assert.equal(attempts.length,0);
  }
});

test("standalone storage: failed check before a write leaves the saved catalog untouched", () => {
  const raw=new Map([[localKey,goodCatalog]]);
  let readsFail=false;
  const storage={get(k){if(readsFail)throw Error("unavailable");return raw.get(k);},set(k,v){raw.set(k,v);}};
  const page=bootStandalone(origin,storage,[]);
  const before=raw.get(localKey);
  readsFail=true;page.click("newjob");readsFail=false;
  assert.equal(raw.get(localKey),before);
  assert.equal(page.el("storageNotice").hidden,false);
  assert.match(page.el("storageNotice").textContent,/won’t be saved/i);
  page.click("cancel");
  assert.equal(raw.get(localKey),before,"no retry may silently overwrite an unverified copy");
});
