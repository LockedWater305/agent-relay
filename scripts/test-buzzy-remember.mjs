// Run: npm run test:buzzy-remember. Entire page scripts, synthetic browser
// storage and inert responses. No real account, network transport, or deletion.
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";

const html = readFileSync(new URL("../public/buzzy/remember.html", import.meta.url), "utf8");
const CURRENT = "beezilla-jobs-v1", LEGACY = "beezilla-dana-v1";
const fact = "synthetic interview detail";
const makeJob = (id) => ({
  id, template: "technical", screen: "jobs",
  answers: { what_happened: fact }, skipped: { timing: true }, q: 2,
  problem: "keep this brief", messages: [{ who: "me", text: "keep this chat" }],
  documents: [{ id: "keep-doc" }], approved: true, futureJobField: "keep",
});
const original = (id = "target") => ({
  currentId: id, jobs: [makeJob(id), makeJob("other")], hideCompleted: false,
  userId: "synthetic-device", futureSetting: "keep",
});
const store = (saved = original()) => new Map([[CURRENT, JSON.stringify(saved)]]);
const read = (storage, key = CURRENT) => JSON.parse(storage.get(key));
const ok = (n) => ({ ok: true, status: 200, json: async () => ({ ok: true, forgotten: n }) });

const withoutWatermark = (job) => { const { _bzRememberRevision, ...rest } = job; return rest; };
function runRememberScript(page, context) {
  if (!page.includes('src="/buzzy/remember-details.js"')) return;
  const source = readFileSync(new URL("../public/buzzy/remember-details.js", import.meta.url), "utf8");
  vm.runInContext(source, context, { filename: "remember-details.js" });
}

function boot(storage, reply = () => ok(2), failWrite = false) {
  const elements = new Map(), calls = [];
  const el = (id) => {
    if (!elements.has(id)) elements.set(id, { innerHTML: "", textContent: "" });
    return elements.get(id);
  };
  const ctx = vm.createContext({
    location: { pathname: "/buzzy/remember" },
    // Auth/navigation UI are separate from the feature under test.
    document: { getElementById: el, querySelector: () => null, querySelectorAll: () => [] },
    localStorage: {
      getItem: (k) => storage.get(k) ?? null,
      setItem: (k,v) => { if (typeof failWrite === "function" ? failWrite(k) : failWrite) throw Error("unavailable"); storage.set(k, String(v)); },
    },
    fetch: async (url, opts) => {
      calls.push([url, opts.method, opts.credentials, JSON.parse(opts.body)]);
      return reply();
    },
  });
  ctx.window = ctx;
  runRememberScript(html, ctx);
  for (const match of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)) {
    if (!/\bsrc\s*=/.test(match[1])) vm.runInContext(match[2], ctx);
  }
  return { el, calls, click: () => el("forgetJob").onclick(), status: () => el("forgetStatus").textContent };
}

test("clearing survives reload; other jobs, transcript, work products, fresh tab changes stay", async () => {
  const storage = store(), page = boot(storage);
  assert.equal(page.calls.length, 0);
  assert.match(page.el("app").innerHTML, /synthetic interview detail/);
  const fresh = read(storage);
  fresh.currentId = "other"; // A different tab switched jobs.
  fresh.jobs[0].futureJobField = "new value";
  fresh.jobs[1].answers.what_happened = "other job updated"; fresh.jobs[1].otherChange = true;
  storage.set(CURRENT, JSON.stringify(fresh));
  await page.click();
  const after = read(storage), [target, other] = after.jobs;
  assert.deepEqual(withoutWatermark(target), {...fresh.jobs[0], answers:{}, skipped:{}, q:0});
  assert.deepEqual(other, fresh.jobs[1]);
  assert.deepEqual({...after,jobs:undefined}, {...fresh,jobs:undefined});
  assert.deepEqual(page.calls, [["/api/buzzy/memory", "DELETE", "same-origin", {jobId:"target"}]]);
  assert.match(page.status(), /Cleared this job’s interview answers in this browser/);
  assert.match(page.status(), /Cleared 2 saved account facts/);
  after.currentId = "target"; storage.set(CURRENT, JSON.stringify(after));
  assert.doesNotMatch(boot(storage).el("app").innerHTML, /synthetic interview detail/);
});

for (const [label, reply, expected] of [
  ["no matching account facts", () => ok(0), /No saved account facts/],
  ["signed out", () => ({ok:false,status:401}), /Sign in and retry/],
  ["server failure", () => ({ok:false,status:500}), /Could not confirm that account/],
  ["offline", () => {throw Error("offline");}, /Could not confirm that account/],
  ["unverified receipt", () => ({ok:true,status:200,json:async()=>({})}), /Could not confirm that account/],
]) test(`separate local and account outcomes: ${label}`, async () => {
  const storage=store(), page=boot(storage,reply);
  await page.click();
  assert.equal(page.calls.length,1);
  assert.deepEqual(read(storage).jobs[0].answers,{});
  assert.match(page.status(), /in this browser/);
  assert.match(page.status(),expected);
  assert.equal(page.el("forgetJob").disabled,false);
});

test("legacy job clears only its answer fields in both representations", async () => {
  const storage=store(original("job_legacy")), legacy=makeJob("arbitrary-old-id");
  storage.set(LEGACY,JSON.stringify(legacy));
  await boot(storage).click();
  assert.deepEqual(withoutWatermark(read(storage,LEGACY)),{...legacy,answers:{},skipped:{},q:0});
  assert.deepEqual(read(storage).jobs[0].answers,{});
  assert.deepEqual(read(storage).jobs[1],makeJob("other"));
  // No modern entry means the next load imports the real old record.
  storage.delete(CURRENT);
  assert.doesNotMatch(boot(storage).el("app").innerHTML,/synthetic interview detail/);
});

test("fresh legacy-only installation does not lose work or invent a current catalog", async () => {
  const old=makeJob("legacy-old"), storage=new Map([[LEGACY,JSON.stringify(old)]]);
  const page=boot(storage,()=>ok(1));
  await page.click();
  assert.equal(storage.has(CURRENT),false);
  assert.deepEqual(withoutWatermark(read(storage,LEGACY)),{...old,answers:{},skipped:{},q:0});
  assert.match(page.status(),/Cleared 1 saved account fact\./);
  assert.deepEqual(page.calls[0][3],{jobId:"job_legacy"});
});

test("unreadable or unwritable storage stays untouched and produces an honest partial result", async () => {
  for (const mode of ["corrupt","quota"]) {
    const storage=store(), page=boot(storage,()=>ok(1),mode==="quota");
    if (mode==="corrupt") storage.set(CURRENT,"broken fixture");
    const before=storage.get(CURRENT);
    await page.click();
    assert.equal(storage.get(CURRENT),before);
    assert.match(page.status(),/Could not confirm that all copies in this browser/);
    assert.match(page.status(),/Cleared 1 saved account fact/);
    assert.equal(page.calls.length,1);
  }
});

test("a job removed in another tab is not recreated and unrelated legacy data stays intact", async () => {
  const storage=store(), page=boot(storage), other=makeJob("other");
  const replacement={currentId:"other",jobs:[other]}, legacy=JSON.stringify(makeJob("different"));
  storage.set(CURRENT,JSON.stringify(replacement));storage.set(LEGACY,legacy);
  await page.click();
  assert.deepEqual(read(storage),replacement);assert.equal(storage.get(LEGACY),legacy);
  assert.match(page.status(),/No saved interview answers/);
});

test("missing job is inert; duplicate click while waiting does not submit again", async () => {
  const empty=boot(new Map());
  await empty.click();
  assert.equal(empty.calls.length,0);assert.equal(empty.el("forgetJob").disabled,true);
  let done; const pending=new Promise(r=>{done=r;});
  const page=boot(store(),()=>pending);const first=page.click();
  assert.equal(page.el("forgetJob").disabled,true);
  await page.click();
  assert.equal(page.calls.length,1);done(ok(1));await first;
  assert.equal(page.el("forgetJob").disabled,false);
});

// Isolated production controllers. The synthetic pages share only this Map,
// just like separate same-origin tabs share storage. Work takes the exact
// bundled state/intake routine bodies; the network and unrelated rendering are
// inert fixture adapters. No active account, cookies, provider, or listeners.
const WATERMARK_PREFIX = "beezilla-remember-clear-v1:";
const oldAnswer = "synthetic older task's forgotten interview answer";
const oldBudget = "777";
const sharedJob = {
  ...makeJob("selected"), template: null, problem: "Keep this job brief.",
  answers: { what_happened: oldAnswer, budget_range: oldBudget },
  skipped: { rough_size: true }, q: 4, pause: { question: "Older budget: $777" },
  screen: "jobs", events: [], version: 0, draftText: "Keep this draft.",
};
const actualList = existsSync(new URL("../public/buzzy/library.html", import.meta.url)) ? "library" : "index";
const storageWith = (job = sharedJob, currentId = job.id) => store({
  ...original(currentId), jobs: [structuredClone(job), {...makeJob("other"), answers: { what_happened: "Unrelated answer." }}],
});
const openSaved = (storage, id = sharedJob.id) => read(storage).jobs.find(job => job.id === id);
const noOld = (value) => assert.doesNotMatch(JSON.stringify(value), /forgotten interview answer|Older budget|"777"/i);
const runs = async () => new Promise(resolve => setImmediate(resolve));

function openWriter(name, storage, getRows = () => [], faults = {}) {
  const page = readFileSync(new URL(`../public/buzzy/${name}.html`, import.meta.url), "utf8");
  const nodes = new Map(), timers = [], writes = [], requests = [];
  const element = (id) => {
    if (!nodes.has(id)) nodes.set(id, { id, innerHTML: "", textContent: "", value: "", onclick: null,
      appendChild(node) { nodes.set(node.id, node); } });
    return nodes.get(id);
  };
  const context = vm.createContext({
    document: { getElementById: element, createElement: () => ({ setAttribute() {} }), querySelector: () => null },
    location: { pathname: name === "index" ? "/buzzy/library" : `/buzzy/${name}`, replace() {} },
    localStorage: {
      getItem(key) { if (faults.read) throw Error("disposed fixture storage"); return storage.get(key) ?? null; },
      setItem(key, value) { writes.push(key); storage.set(key, String(value)); },
    },
    setTimeout(fn) { timers.push(fn); return timers.length; },
    fetch: async (url, options = {}) => {
      assert.match(url, /^\/api\/buzzy\/jobs$/);
      requests.push({ url, method: options.method || "GET", body: options.body && JSON.parse(options.body) });
      return { ok: true, json: async () => ({ jobs: getRows() }) };
    },
  });
  context.window = context;
  runRememberScript(page, context);
  const start = page.indexOf("    const QUESTIONS = ["), end = page.indexOf("    function templateName(", start);
  const warning = page.indexOf("    function rememberSaveWarning(", end);
  const interview = warning >= 0 ? warning : page.indexOf("    function submitQ(", end);
  const afterInterview = page.indexOf("    function buildDraft(", interview);
  assert.ok(start > 0 && end > start && interview > end && afterInterview > interview, "exact production controller anchors");
  const handler = page.slice(start, end) + page.slice(interview, afterInterview) + `
    function render() { if (state.screen === "pause") goPause(); return saveState(); }
    function buildDraft() { state.version += 1; }
    globalThis.fixture = {
      save: saveState, submitQ,
      admit: () => { if (typeof serverMerged !== "undefined") serverMerged = true; },
      updateBrief: (value) => { state.problem = value; saveState(); },
      viewPause: () => { state.screen = "pause"; goPause(); },
      readState: () => state,
      merge: typeof mergeServerJobs === "function" ? mergeServerJobs : null,
    };
  `;
  function noopRenderer() {}
  context.goDocs = noopRenderer; context.goJobs = noopRenderer;
  vm.runInContext(handler, context, { filename: `${name}.html:work-catalog` });
  return { api: context.fixture, element, requests, writes, flush: () => timers.splice(0).forEach(fn => fn()),
    posts: () => requests.filter(request => request.method === "POST").map(request => request.body) };
}

test("already-open Library and Work saves cannot restore a cleared interview; the previously queued POST is scrubbed at dispatch", async () => {
  const storage = storageWith(), library = openWriter(actualList, storage), work = openWriter("talk", storage);
  const previousOther = openSaved(storage, "other");
  library.api.admit();
  library.api.updateBrief("Keep the edit that queued a save.");
  assert.equal(library.posts().length, 0);
  const remember = boot(storage);
  await remember.click();
  assert.deepEqual(openSaved(storage).answers, {});
  library.flush();
  assert.equal(library.posts().length, 1, "preserve the ordinary work write, not just block every save");
  const scheduled = library.posts()[0];
  noOld(scheduled);
  assert.deepEqual(scheduled.data.answers, {});
  assert.equal(scheduled.data.pause, null);
  assert.equal(scheduled.data.problem, "Keep the edit that queued a save.");
  assert.equal(Object.hasOwn(scheduled.data, "_bzRememberRevision"), false, "no new private metadata sent");
  work.api.updateBrief("Keep my Work tab edit.");
  const savedWork = openSaved(storage);
  noOld(savedWork);
  assert.equal(savedWork.problem, "Keep my Work tab edit.");
  assert.deepEqual(savedWork.messages, sharedJob.messages);
  assert.deepEqual(savedWork.documents, sharedJob.documents);
  assert.equal(savedWork.draftText, sharedJob.draftText);
  assert.deepEqual(openSaved(storage, "other"), previousOther);
  library.api.updateBrief("Keep my Library tab edit too.");
  library.flush();
  assert.equal(openSaved(storage).problem, "Keep my Library tab edit too.");
  assert.equal(library.posts().length, 2);
  noOld(library.posts());
  assert.doesNotMatch(boot(storage).el("app").innerHTML, /forgotten interview answer/i);
});

test("a write from another selected job cannot restore remembered fields in a non-current cached record", async () => {
  const storage = storageWith(sharedJob, "other"), work = openWriter("talk", storage);
  const onlySelected = read(storage); onlySelected.currentId = sharedJob.id;
  storage.set(CURRENT, JSON.stringify(onlySelected));
  await boot(storage).click();
  work.api.updateBrief("Keep another job's change.");
  assert.equal(openSaved(storage,"other").problem, "Keep another job's change.");
  assert.deepEqual(openSaved(storage).answers, {});
  noOld(openSaved(storage));
});

test("new answers deliberately typed after the clear survive both older tabs and an ordinary new save", async () => {
  const storage = storageWith(), older = openWriter(actualList, storage), work = openWriter("talk", storage);
  older.api.admit(); older.api.save();
  await boot(storage).click();
  // This older Work screen still showed question #5 at clear time. Entering text
  // is an explicit new edit to that specific question, not permission to reuse
  // earlier answers or attach the text to question #1.
  work.element("ans").value = "A truly new timeline.";
  work.api.submitQ(false, "timing", sharedJob.id);
  assert.deepEqual(openSaved(storage).answers, { timing: "A truly new timeline." });
  older.flush();
  assert.deepEqual(older.posts().at(-1).data.answers, { timing: "A truly new timeline." });
  const fresh = openWriter("talk", storage);
  fresh.element("ans").value = "A newly described request.";
  fresh.api.submitQ(false, "what_happened", sharedJob.id);
  work.api.updateBrief("Change the brief after a second new answer.");
  const expected = { timing: "A truly new timeline.", what_happened: "A newly described request." };
  assert.deepEqual(openSaved(storage).answers, expected);
  older.api.save(); older.flush();
  assert.deepEqual(older.posts().at(-1).data.answers, expected);
  noOld(older.posts());
});

test("a prefetched account copy cannot restore the old interview in this browser", async () => {
  const storage = storageWith(), active = openWriter(actualList, storage, () => [{ id: sharedJob.id, data: { ...sharedJob, draftText: "Synced work stays." } }]);
  await boot(storage).click();
  await active.api.merge(); await runs();
  const saved = openSaved(storage);
  assert.equal(saved.draftText, "Synced work stays.");
  assert.deepEqual(saved.answers, {}); noOld(saved);
  assert.ok(active.requests.some(request => request.method === "GET"));
});

test("a stale already-rendered budget choice cannot bring back the cleared amount", async () => {
  const storage = storageWith(), work = openWriter("talk", storage);
  work.api.viewPause();
  const oldButton = work.element("flex").onclick;
  assert.equal(typeof oldButton, "function");
  await boot(storage).click();
  oldButton();
  const saved = openSaved(storage);
  assert.deepEqual(saved.answers, {});
  assert.equal(saved.pause, null);
  assert.equal(saved.screen, "ask"); noOld(saved);
});

test("when the clear watermark is readable but the original record could not be scrubbed, no queued private fields are sent", async () => {
  const storage = storageWith(), faults = {}, active = openWriter(actualList, storage, undefined, faults);
  active.api.admit(); active.api.updateBrief("Keep this queued edit.");
  const remember = boot(storage, () => ok(1), key => key === CURRENT);
  await remember.click();
  assert.match(remember.status(), /Could not confirm that all copies in this browser/);
  assert.ok(storage.has(WATERMARK_PREFIX + sharedJob.id), "the visibility barrier was recorded before the failed write");
  assert.match(JSON.stringify(openSaved(storage).answers), /forgotten interview answer/);
  active.flush();
  assert.equal(active.posts().length, 1);
  noOld(active.posts().at(-1));
  active.api.save();
  noOld(openSaved(storage));
});

test("an unverifiable queued POST is held without overwriting the durable copy", async () => {
  const storage = storageWith(), faults = {}, active = openWriter(actualList, storage, undefined, faults);
  active.api.admit(); active.api.save();
  await boot(storage).click();
  const before = storage.get(CURRENT);
  faults.read = true;
  active.flush();
  assert.equal(active.posts().length, 0);
  active.api.updateBrief("Keep this text in the open tab.");
  assert.equal(active.api.readState().problem, "Keep this text in the open tab.");
  assert.equal(storage.get(CURRENT), before);
  faults.read = false;
  active.api.save(); active.flush();
  assert.equal(active.posts().length, 1);
  noOld(active.posts().at(-1));
  assert.equal(openSaved(storage).problem, "Keep this text in the open tab.");
});
