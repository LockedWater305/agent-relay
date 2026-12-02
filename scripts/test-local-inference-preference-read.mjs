#!/usr/bin/env node
/**
 * Stored local-only preferences through the real chat loop, model policy and
 * LLM request construction. DB, providers and other services are in-memory
 * mocks: no sockets, process lifecycle, real credentials or settings writes.
 * Run directly (no test-runner child):
 * node --experimental-vm-modules scripts/test-local-inference-preference-read.mjs
 * An optional source root allows the same assertions to test a pre-fix tree.
 */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import vm from "node:vm";

const root = process.argv[2] || fileURLToPath(new URL("../", import.meta.url));
const require = createRequire(import.meta.url);
const ts = require("typescript");
const realModules = new Set([
  "server", "modelPrefs", "modelPolicy", "llm", "intent", "context", "questions", "sanitizer", "calc",
]);
const sources = new Map();
for (const name of realModules) {
  const source = await readFile(resolve(root, `src/lib/buzzy/${name}.ts`), "utf8");
  sources.set(name, ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
  }).outputText);
}

async function harness({ prefs = {}, missingRow = false, endpoint = "https://cloud.example.invalid/v1", stream = false, policyFixture, providerFixture, desktop = true, voice = false, factsFixture } = {}) {
  let factsReads = 0;
  const requests = [], queries = [], auxiliary = [];
  const sql = async (strings, ...values) => {
    const query = strings.join("?");
    queries.push({ query, values });
    if (/select prefs from ar_operator_prefs/.test(query)) {
      assert.equal(values[0], "fixture-user", "preferences stay scoped to the turn owner");
      if (policyFixture) return policyFixture();
      return missingRow ? [] : [{ prefs }];
    }
    if (/coalesce\(sum\(cost_usd\)/.test(query)) return [{ usd: 0 }];
    return [];
  };
  const context = vm.createContext({
    process: { env: {
      BZ_CHAT_BASE_URL: endpoint,
      BZ_CHAT_KEY: "synthetic-key-never-sent",
      BZ_CHAT_MODEL: "fixture-model",
      BZ_EXTRACT_MODEL: "fixture-fast-model",
      // Deliberately untrusted catalog metadata: locality comes from the URL.
      BZ_CHAT_MODELS: JSON.stringify([{ label: "Fixture", model: "fixture-model", local: true }]),
    } },
    URL, TextDecoder, Date, console: { log() {}, warn() {}, error() {} },
    // Extractor time budgets never retain the process; no real lifecycle work.
    setTimeout: (callback, ms) => setTimeout(callback, ms).unref(),
    fetch: async (url, init) => {
      const body = JSON.parse(init.body);
      const sent = { url: String(url), redirect: init.redirect, body };
      requests.push(sent);
      if (providerFixture) {
        const result = await providerFixture(sent);
        if (result) return result;
      }
      const content = body.max_tokens === 200 ? "{}" : "The number four is even.";
      if (body.stream) {
        return new Response(`data: ${JSON.stringify({ model: body.model, choices: [{ delta: { content }, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`);
      }
      return new Response(JSON.stringify({ model: body.model, choices: [{ message: { content }, finish_reason: "stop" }] }));
    },
  });
  const deps = {
    "@/lib/db": { getSql: async () => sql },
    "@/lib/runtime": { isLocalRuntime: () => desktop },
    "./money": { budgetVerdict() { throw new Error("Budget is outside this fixture"); } },
    "./memory": { DbMemory: class { async get_facts() { return factsFixture ? factsFixture(++factsReads) : []; } async remember() {} } },
    "./honcho": { ensurePeer: async () => {}, honchoAvailable: () => false },
    "./studio": { musicContextForAgent: async () => "" },
    "./music": { musicConfigured: () => false },
    "./art": { artConfigured: () => false },
    "./info": { shouldPlanFirst: () => false, PLAN_FIRST_INSTRUCTION: "" },
    "./playbooks": { playbookGuidance: () => "", playbookChecks: () => [] },
    "./voiceTools": { needsWebLookup: () => false, buildVoiceWebContext: async () => ({ calls: [], block: "" }) },
    "./voice": {
      voiceAvailable: () => true, VOICE_MODEL: "fixture-voice-model",
      voiceCompletion: async () => { auxiliary.push("voice"); throw new Error("Unexpected voice route"); },
    },
    "./sessions": { touchSession: async () => {}, maybeSummarizeSession: async () => { auxiliary.push("summary"); } },
    "./toolRegistry": {
      offeredTools: () => [], refusalFor: () => null,
      policyFor: () => ({ gate: "always" }),
      withToolBudget: async (_name, callback) => ({ ok: true, value: await callback(), ms: 1 }),
    },
    "./toolTelemetry": { recordToolCall: async () => {} },
    "./artifact": { parseToolArguments: JSON.parse },
  };
  const modules = new Map();
  function sourceModule(name) {
    if (!modules.has(name)) modules.set(name, new vm.SourceTextModule(sources.get(name), { context, identifier: name }));
    return modules.get(name);
  }
  const entry = sourceModule("server");
  await entry.link((specifier, importer) => {
    const name = specifier.replace(/^\.\//, "");
    if (realModules.has(name)) return sourceModule(name);
    const declaration = [...sources.get(importer.identifier).matchAll(/import\s*\{([^}]+)\}\s*from\s*["']([^"']+)["']/g)]
      .find((match) => match[2] === specifier);
    assert.ok(declaration, `mock requires a named import: ${specifier}`);
    const exports = declaration[1].split(",").map((item) => item.trim()).filter(Boolean);
    return new vm.SyntheticModule(exports, function () {
      for (const exported of exports) {
        this.setExport(exported, deps[specifier]?.[exported] ?? (() => { throw new Error(`Unmocked call: ${specifier}.${exported}`); }));
      }
    }, { context });
  });
  await entry.evaluate();
  const result = await entry.namespace.chatLoop({
    userId: "fixture-user", sessionId: "fixture-session", jobId: null,
    message: "Explain the number four.", mode: "chat",
    ...(stream ? { onText() {} } : {}),
    ...(voice ? { surface: "voice", speech: { onAudio() {} } } : {}),
  });
  return { result, requests, queries, auxiliary };
}

for (const [label, value] of [
  ["string true", "true"], ["string false", "false"], ["number one", 1],
  ["number zero", 0], ["null", null], ["empty string", ""], ["object", {}], ["array", []],
]) {
  test(`malformed stored localOnly (${label}) refuses before all inference`, async () => {
    const actual = await harness({ prefs: { localOnly: value } });
    assert.equal(actual.result.code, "model_policy_error");
    assert.match(actual.result.error, /local-only preference is invalid/);
    assert.match(actual.result.reply, /Nothing was sent/);
    assert.equal(actual.requests.length, 0);
    assert.deepEqual(actual.auxiliary, []);
    assert.ok(actual.queries.some(({ query }) => /INSERT INTO buzzy_chat_messages/.test(query)), "the refused user turn is retained");
  });
}

test("absent localOnly and explicit false preserve ordinary configured routing", async () => {
  for (const options of [{ missingRow: true }, { prefs: {} }, { prefs: { localOnly: false } }]) {
    const actual = await harness(options);
    assert.equal(actual.result.ok, true, actual.result.error);
    assert.ok(actual.requests.length >= 2);
    assert.ok(actual.requests.every((request) => request.url === "https://cloud.example.invalid/v1/chat/completions"));
    assert.equal(actual.requests[0].body.model, "fixture-fast-model");
  }
});

test("valid local-only preference refuses remote routing despite claimed local metadata", async () => {
  const actual = await harness({ prefs: { localOnly: true } });
  assert.equal(actual.result.code, "no_local_models");
  assert.equal(actual.requests.length, 0);
  assert.deepEqual(actual.auxiliary, []);
});

test("saved local-only preference reaches buffered and streaming loopback requests", async () => {
  for (const stream of [false, true]) {
    const actual = await harness({ prefs: { localOnly: true }, endpoint: "http://127.0.0.1:11434/v1", stream });
    assert.equal(actual.result.ok, true, actual.result.error);
    assert.ok(actual.requests.length >= 2);
    for (const request of actual.requests) {
      assert.equal(request.url, "http://127.0.0.1:11434/v1/chat/completions");
      assert.equal(request.body.model, "fixture-model");
      assert.equal(request.redirect, "error");
    }
    assert.deepEqual(actual.auxiliary, []);
  }
});

test("an unsupported saved provider refuses instead of selecting the loopback default", async () => {
  const actual = await harness({ prefs: { localOnly: true, provider: "retired-provider" }, endpoint: "http://127.0.0.1:11434/v1" });
  assert.equal(actual.result.code, "unknown_provider");
  assert.equal(actual.requests.length, 0);
});

test("ambiguous endpoint authorities cannot satisfy the saved local-only preference", async () => {
  for (const endpoint of [
    "https://localhost.example.invalid/v1", "http://localhost@cloud.example.invalid/v1",
    "http://user:password@localhost/v1", "http://0.0.0.0/v1", "file:///localhost/v1",
  ]) {
    const actual = await harness({ prefs: { localOnly: true }, endpoint });
    assert.equal(actual.result.code, "no_local_models", endpoint);
    assert.equal(actual.requests.length, 0, endpoint);
  }
});

// Exercise the shipped preferences branch and the same strict reader used by
// chat/ASR. Only disposable in-memory records and verification outcomes; no
// sockets, microphone, operating-system profile, or external provider.
const agentSource = await readFile(resolve(root, "src/lib/agent-api.server.ts"), "utf8");
const prefsStart = agentSource.indexOf("// GET|POST /me/prefs");
const prefsEnd = agentSource.indexOf("// GET /  — catalog", prefsStart);
assert.ok(prefsStart >= 0 && prefsEnd > prefsStart, "test the shipped preference route");
const prefsBranch = ts.transpileModule(
  "globalThis.handlePrefs = async (req, body) => { const parts = ['me', 'prefs'];\n" +
  agentSource.slice(prefsStart, prefsEnd) + "\n};",
  { compilerOptions: { target: ts.ScriptTarget.ES2022 } },
).outputText;

const runtimeOwner = "fixture-device", previewOperator = "fixture-preview", hostedOwner = "fixture-hosted";
async function routeFixture(options = {}) {
  const rows = new Map();
  const writes = [], reads = [], verifies = [];
  const state = {
    local: true, launch: "synthetic-launch", owner: runtimeOwner,
    operator: previewOperator, authRequired: false, ...options,
  };
  const row = id => structuredClone(rows.get(id) ?? { userId: id, theme: null, prefs: {} });
  const seed = (id, theme, prefs) => rows.set(id, { userId: id, theme, prefs });
  const response = (data, status = 200) => Response.json(data, { status });
  const sql = async (strings, id) => {
    assert.match(strings.join("?"), /select prefs from ar_operator_prefs/);
    reads.push(id);
    if (state.policyUnreadable) throw new Error("synthetic policy unavailable");
    return rows.has(id) ? [{ prefs: row(id).prefs }] : [];
  };
  const ctx = vm.createContext({
    LOCAL_OWNER_ID: runtimeOwner, DEV_USER_ID: previewOperator,
    localToken: () => state.launch,
    isLocalRuntime: () => state.local,
    getSessionUserFromHeaders: async headers => {
      verifies.push(headers);
      return state.owner ? { id: state.owner } : null;
    },
    requireOperatorCap: async (_req, cap) => {
      assert.equal(cap, "read");
      return state.denied ? response({ ok: false, code: "forbidden" }, 403) : null;
    },
    loadOperatorContext: async () => ({
      user: state.operator ? { id: state.operator } : null,
      authRequired: state.authRequired,
    }),
    boardOps: {
      getOperatorPrefs: async id => row(id),
      setOperatorPrefs: async (id, patch) => {
        writes.push(id);
        const prior = row(id);
        seed(id, patch.theme === undefined ? prior.theme : patch.theme, { ...prior.prefs, ...patch.prefs });
        if (id === runtimeOwner && state.readBackMismatch) rows.get(id).prefs.localOnly = false;
        return row(id);
      },
    },
    str: value => typeof value === "string" || typeof value === "number" ? String(value) : undefined,
    getSql: async () => sql,
    json: response,
    err: (status, error, code) => response({ ok: false, error, code }, status),
  });
  const model = new vm.SourceTextModule(sources.get("modelPrefs"), { context: ctx });
  await model.link(() => assert.fail("privacy reader fixture must not import dependencies"));
  await model.evaluate();
  Object.assign(ctx, model.namespace);
  vm.runInContext(prefsBranch, ctx);
  async function request(body) {
    const req = new Request("http://localhost/api/agent/me/prefs", { method: body === undefined ? "GET" : "POST" });
    const res = await ctx.handlePrefs(req, body ?? {});
    if (verifies.length && state.local && state.launch && !state.denied && state.operator) {
      assert.equal(verifies.at(-1), req.headers, "device owner came from this request");
    }
    return { status: res.status, data: await res.json() };
  }
  return { state, row, seed, writes, reads, verifies, request };
}

test("desktop reads actual Local Only and writes only the verified device policy, without migrating a fallback", async () => {
  const f = await routeFixture();
  f.seed(previewOperator, "old-theme", { density: "compact", localOnly: true });
  f.seed(runtimeOwner, "native-theme", { provider: "unchanged" });
  const before = await f.request();
  assert.equal(before.status, 200);
  assert.deepEqual(before.data, { ok: true, userId: previewOperator, theme: "old-theme", prefs: { density: "compact", localOnly: false } });
  assert.deepEqual(f.writes, []);
  const enable = await f.request({ prefs: { localOnly: true } });
  assert.equal(enable.status, 200);
  assert.equal(enable.data.prefs.localOnly, true);
  assert.equal((await f.request()).data.prefs.localOnly, true);
  const disable = await f.request({ prefs: { localOnly: false, density: "standard" }, theme: "new-theme" });
  assert.equal(disable.status, 200);
  assert.equal(disable.data.prefs.localOnly, false);
  assert.deepEqual(f.writes, [runtimeOwner, runtimeOwner, previewOperator]);
  assert.ok(f.reads.every(id => id === runtimeOwner));
  assert.deepEqual(f.row(previewOperator), { userId: previewOperator, theme: "new-theme", prefs: { density: "standard", localOnly: true } });
  assert.deepEqual(f.row(runtimeOwner), { userId: runtimeOwner, theme: "native-theme", prefs: { provider: "unchanged", localOnly: false } });
});

test("a matched signed-in device operator still saves in one row and can keep its theme", async () => {
  const f = await routeFixture({ operator: runtimeOwner, authRequired: true });
  f.seed(runtimeOwner, "keep-theme", { density: "compact" });
  const saved = await f.request({ prefs: { localOnly: true, density: "standard" } });
  assert.equal(saved.status, 200);
  assert.deepEqual(saved.data, { ok: true, userId: runtimeOwner, theme: "keep-theme", prefs: { density: "standard", localOnly: true } });
  assert.deepEqual(f.writes, [runtimeOwner]);
});

test("unverified, mismatched, and denied requests cannot change the device policy", async () => {
  for (const [options, status] of [
    [{ owner: null }, 401], [{ launch: null }, 401], [{ owner: hostedOwner }, 401],
    [{ operator: null }, 401], [{ operator: hostedOwner, authRequired: true }, 401],
    [{ operator: hostedOwner, authRequired: false }, 401], [{ denied: true }, 403],
  ]) {
    const f = await routeFixture(options);
    f.seed(runtimeOwner, "native-theme", { localOnly: true });
    f.seed(previewOperator, "ordinary-theme", { localOnly: true });
    const read = await f.request();
    assert.notEqual(read.data.prefs?.localOnly, true, "a fallback must not claim the device setting");
    const write = await f.request({ theme: "mixed-edit", prefs: { localOnly: false } });
    assert.equal(write.status, status);
    assert.equal(f.row(runtimeOwner).prefs.localOnly, true);
    assert.equal(f.row(previewOperator).theme, "ordinary-theme");
    assert.deepEqual(f.writes, []);
    assert.deepEqual(f.reads, []);
  }
});

test("ordinary operator-only saves and cloud subjects remain unchanged", async () => {
  const device = await routeFixture({ owner: null });
  device.seed(previewOperator, "old", { localOnly: true });
  const ordinary = await device.request({ theme: "new", prefs: { density: "standard" } });
  assert.deepEqual(ordinary.data, { ok: true, userId: previewOperator, theme: "new", prefs: { density: "standard" } });
  assert.deepEqual(device.writes, [previewOperator]);
  assert.deepEqual(device.reads, []);
  for (const authRequired of [false, true]) {
    const operator = authRequired ? hostedOwner : previewOperator;
    const hosted = await routeFixture({ local: false, operator, authRequired });
    const saved = await hosted.request({ theme: "", prefs: { localOnly: true, density: "standard" } });
    assert.equal(saved.status, 200);
    assert.deepEqual(saved.data, { ok: true, userId: operator, theme: null, prefs: { localOnly: true, density: "standard" } });
    assert.deepEqual((await hosted.request()).data, saved.data);
    assert.deepEqual(hosted.writes, [operator]);
    assert.deepEqual(hosted.reads, []);
    assert.deepEqual(hosted.verifies, []);
  }
});

test("desktop rejects malformed or unverified Local Only write receipts", async () => {
  const malformed = await routeFixture();
  assert.equal((await malformed.request({ prefs: { localOnly: "true" } })).status, 400);
  assert.deepEqual(malformed.writes, []);
  const unreachable = await routeFixture({ policyUnreadable: true });
  const ordinary = await unreachable.request();
  assert.equal(ordinary.status, 200);
  assert.equal(Object.hasOwn(ordinary.data.prefs, "localOnly"), false);
  assert.equal((await unreachable.request({ prefs: { localOnly: true } })).data.code, "model_policy_unavailable");
  const mismatch = await routeFixture({ readBackMismatch: true });
  assert.equal((await mismatch.request({ prefs: { localOnly: true } })).data.code, "model_policy_changed");
});


function pause() {
  let release;
  const pending = new Promise(resolve => { release = resolve; });
  return { pending, release };
}

for (const scenario of ["buffered after extraction", "streaming after extraction", "retry after transport error", "follow-up after tool echo", "follow-up after local calculator"]) {
  test("desktop Local Only stops new inference: " + scenario, async () => {
    const started = pause();
    const finishSent = pause();
    let localOnly = false;
    let sentAtSwitch = null;
    let sent = 0;
    const blockingExtraction = scenario.endsWith("after extraction");
    const run = harness({
      stream: scenario.startsWith("streaming"),
      policyFixture: () => [{ prefs: { localOnly } }],
      providerFixture: async ({ body }) => {
        sent++;
        const extract = body.max_tokens === 200;
        if (sentAtSwitch === null && extract === blockingExtraction) {
          sentAtSwitch = sent;
          started.release();
          await finishSent.pending;
          if (scenario.startsWith("retry")) return new Response("synthetic busy", { status: 500 });
          if (scenario === "follow-up after local calculator") {
            return new Response(JSON.stringify({ choices: [{ message: { content: "", tool_calls: [{
              id: "fixture-calc", type: "function", function: { name: "calculate", arguments: '{"expression":"2+2"}' },
            }] } }] }));
          }
          if (scenario === "follow-up after tool echo") {
            return new Response(JSON.stringify({ choices: [{ message: { content: "web_search: fixture only" } }] }));
          }
        }
      },
    });
    await started.pending;
    localOnly = true;
    finishSent.release();
    const actual = await run;
    // The harness observes but never sends model traffic. An already started
    // request stays in the trace; nothing new may be admitted after the change.
    assert.equal(actual.requests.length, sentAtSwitch);
    assert.equal(actual.result.code, "model_policy_changed");
    assert.match(actual.result.reply, /Local Only/);
  });
}

test("desktop follow-up fails closed if saved privacy becomes unreadable", async () => {
  let unreadable = false;
  const actual = await harness({
    policyFixture: () => {
      if (unreadable) throw new Error("Synthetic policy storage unavailable");
      return [{ prefs: { localOnly: false } }];
    },
    providerFixture: ({ body }) => {
      if (body.max_tokens === 200) unreadable = true;
    },
  });
  assert.equal(actual.requests.length, 1);
  assert.equal(actual.result.code, "model_policy_error");
  assert.match(actual.result.reply, /couldn't check your model settings/i);
});

test("hosted turns do not acquire desktop rechecks", async () => {
  let reads = 0;
  const actual = await harness({
    desktop: false,
    policyFixture: () => {
      if (++reads > 1) throw new Error("Hosted policy unexpectedly rechecked");
      return [{ prefs: { localOnly: false } }];
    },
  });
  assert.equal(actual.result.ok, true);
  assert.equal(reads, 1);
  assert.ok(actual.requests.length >= 2);
});


test("desktop voice reply does not start after the pending extractor and a Local Only change", async () => {
  const started = pause();
  const finishSent = pause();
  let localOnly = false;
  let policyObserved = false;
  const run = harness({
    voice: true,
    policyFixture: () => {
      policyObserved = true;
      return [{ prefs: { localOnly } }];
    },
    factsFixture: async () => {
      if (policyObserved) await finishSent.pending;
      return [];
    },
    providerFixture: async ({ body }) => {
      if (body.max_tokens === 200) {
        started.release();
        await finishSent.pending;
      }
    },
  });
  await started.pending;
  localOnly = true;
  finishSent.release();
  const actual = await run;
  assert.equal(actual.requests.length, 1);
  assert.deepEqual(actual.auxiliary, [], "the audio model must not be called after the change");
  assert.equal(actual.result.code, "model_policy_changed");
});
