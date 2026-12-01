// Run: npm run test:buzzy-remember. Entire page scripts, synthetic browser
// storage and inert responses. No real account, network transport, or deletion.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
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
      setItem: (k,v) => { if (failWrite) throw Error("unavailable"); storage.set(k, String(v)); },
    },
    fetch: async (url, opts) => {
      calls.push([url, opts.method, opts.credentials, JSON.parse(opts.body)]);
      return reply();
    },
  });
  ctx.window = ctx;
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
  assert.deepEqual(target, {...fresh.jobs[0], answers:{}, skipped:{}, q:0});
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
  assert.deepEqual(read(storage,LEGACY),{...legacy,answers:{},skipped:{},q:0});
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
  assert.deepEqual(read(storage,LEGACY),{...old,answers:{},skipped:{},q:0});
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
