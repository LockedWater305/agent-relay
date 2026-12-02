/**
 * Synthetic integration test for the real Music Studio handler, renderer,
 * persisted preference parser and managed music HTTP client.
 * Node 24+: node scripts/test-desktop-music-local-only.mjs [--baseline]
 * Auth and SQL boundaries are fixtures. Every HTTP request is loopback-only.
 */
import { strict as assert } from "node:assert";
import { createServer } from "node:http";
import { once } from "node:events";
import { registerHooks } from "node:module";

const baseline = process.argv.includes("--baseline");
const owner = "local_owner";
const unknownOwner = "other_fixture";
const jobId = "fixture-studio-job";
const apiAuth = "fixture-studio-auth";
const gatewayAuth = "fixture-managed-music-auth";
const previousEnv = Object.fromEntries(
  ["BZ_RUNTIME", "BZ_ELEVEN_KEY", "BZ_MUSIC_VIA_GATEWAY", "BZ_CHAT_KEY"].map((k) => [k, process.env[k]]),
);
process.env.BZ_RUNTIME = "local";
delete process.env.BZ_ELEVEN_KEY;
process.env.BZ_CHAT_KEY = gatewayAuth;

let state;
let providerCalls = [];
let blockedNetwork = [];
let testQuota = async () => ({ ok: true });
const checkQuota = (...args) => testQuota(...args);
const recordUsage = async () => { state.usage++; };
const sql = async (parts, ...params) => {
  const stmt = parts.join(" ? ").replace(/\s+/g, " ").trim().toLowerCase();
  if (stmt.includes("select prefs from ar_operator_prefs")) {
    assert.equal(params[0], owner);
    state.prefReads++;
    if (state.prefError) throw new Error("fixture DB unavailable");
    return [{ prefs: state.prefs }];
  }
  if (stmt.startsWith("select id, title, status, data from buzzy_jobs")) {
    if (params[0] !== jobId || params[1] !== owner) return [];
    return [{ id: jobId, title: "Fixture score", status: "Draft", data: { music: state.plan } }];
  }
  if (stmt.startsWith("select id") && stmt.includes("from buzzy_assets")) return [];
  if (stmt.startsWith("select id, actor") && stmt.includes("from buzzy_music_edits")) return [];
  if (stmt.startsWith("update buzzy_jobs")) {
    state.plan = JSON.parse(params[0]);
    return [];
  }
  if (stmt.startsWith("insert into buzzy_assets")) {
    state.assets++;
    return [{ id: 31, rel_path: "fixture.mp3" }];
  }
  if (stmt.startsWith("insert into buzzy_music_edits") || stmt.startsWith("update buzzy_assets")) return [];
  throw new Error("Unexpected fixture SQL: " + stmt);
};
const session = async (headers) => {
  const bearer = headers.get("authorization");
  return bearer === `Bearer ${apiAuth}` ? { id: owner }
    : bearer === "Bearer other-fixture" ? { id: unknownOwner } : null;
};

const fixture = Symbol.for("bz.desktop-music-local-only-test");
globalThis[fixture] = {
  sql, session, checkQuota, recordUsage,
  async h3ReadBody(event) { return JSON.parse(await streamedBody(event.node.req)); },
};
const fixtureGlobal = 'globalThis[Symbol.for("bz.desktop-music-local-only-test")]';
const virtual = {
  h3: `const f = ${fixtureGlobal}; export const defineEventHandler = h => h;
       export const getMethod = e => e.node.req.method;
       export const readBody = f.h3ReadBody;`,
  "@/lib/db": `export const getSql = async () => ${fixtureGlobal}.sql;`,
  "@/lib/auth/verify.server": `export const getSessionUserFromHeaders = ${fixtureGlobal}.session;`,
  "./entitlements": `const f = ${fixtureGlobal}; export const checkQuota = f.checkQuota; export const recordUsage = f.recordUsage;`,
};
const base = new URL("../src/lib/", import.meta.url);
const hook = registerHooks({
  resolve(specifier, context, next) {
    if (Object.hasOwn(virtual, specifier)) {
      return { url: "data:text/javascript," + encodeURIComponent(virtual[specifier]), shortCircuit: true };
    }
    if (specifier === "@/lib/runtime" || specifier === "../runtime") {
      return next(new URL("runtime.ts", base).href, context);
    }
    if (specifier.startsWith("./") && specifier !== "./entitlements" &&
        ["./studio", "./music", "./modelPrefs"].includes(specifier)) {
      return next(specifier + ".ts", context);
    }
    return next(specifier, context);
  },
});

async function streamedBody(incoming) {
  const chunks = [];
  for await (const chunk of incoming) chunks.push(chunk);
  return Buffer.concat(chunks).toString("utf8");
}
async function start(server) {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return "http://127.0.0.1:" + server.address().port;
}
const fakeGateway = createServer(async (req, res) => {
  providerCalls.push({
    path: req.url, auth: req.headers.authorization, payload: JSON.parse(await streamedBody(req)),
  });
  res.writeHead(200, { "content-type": "audio/mpeg" }).end(Buffer.from("synthetic audio only"));
});
const fakeGatewayOrigin = await start(fakeGateway);
process.env.BZ_MUSIC_VIA_GATEWAY = fakeGatewayOrigin;
const handler = (await import("../src/lib/buzzy/studio.nitro.ts")).default;
const localApp = createServer(async (req, res) => {
  try {
    const out = await handler({ path: req.url, node: { req } });
    res.writeHead(out.status, Object.fromEntries(out.headers)).end(Buffer.from(await out.arrayBuffer()));
  } catch (error) {
    res.writeHead(500).end(error.message);
  }
});
const localOrigin = await start(localApp);
const nativeFetch = globalThis.fetch;
globalThis.fetch = async (target, opts) => {
  const url = new URL(target instanceof Request ? target.url : target);
  if (![fakeGatewayOrigin, localOrigin].includes(url.origin)) {
    blockedNetwork.push(url.origin);
    throw new Error("Fixture permits loopback connections only");
  }
  return nativeFetch(target, opts);
};
function reset(prefs) {
  state = {
    prefs, prefReads: 0, usage: 0, assets: 0, prefError: false,
    plan: { prompt: "clearly-synthetic-plan", lyrics: "clearly-synthetic-test-lyrics",
      instruments: [], sections: [], seconds: 8 },
  };
  providerCalls = [];
  blockedNetwork = [];
  testQuota = async () => ({ ok: true });
}
async function request(action, auth = apiAuth) {
  const query = action === "read" ? "?job=" + jobId : "";
  const response = await fetch(localOrigin + "/api/buzzy/studio" + query, {
    method: action === "read" ? "GET" : "POST",
    headers: { authorization: "Bearer " + auth, "content-type": "application/json" },
    body: action === "read" ? undefined : JSON.stringify({ action, jobId,
      ...(action === "edit" && { fromMs: 500, toMs: 2500, instruction: "synthetic-region-change" }),
      ...(action === "save" && { plan: { prompt: "saved offline" } }),
    }),
  });
  const json = await response.json();
  assert.deepEqual(blockedNetwork, []);
  return { status: response.status, json };
}
function rendered(result, action) {
  assert.equal(result.status, 200);
  assert.equal(providerCalls.length, 1);
  assert.equal(providerCalls[0].path, "/music");
  assert.equal(providerCalls[0].auth, "Bearer " + gatewayAuth);
  assert.match(providerCalls[0].payload.prompt, /clearly-synthetic-/);
  if (action === "edit") assert.match(providerCalls[0].payload.prompt, /synthetic-region-change/);
}
function rejected(result, status, code) {
  assert.equal(result.status, status);
  assert.equal(result.json.code, code);
  assert.equal(providerCalls.length, 0);
  assert.equal(state.assets, 0);
  assert.equal(state.usage, 0);
}
try {
  for (const action of ["render", "edit"]) {
    reset({ localOnly: true });
    const result = await request(action);
    if (baseline) rendered(result, action);
    else rejected(result, 403, "local_only");
    console.log(`${baseline ? "BASELINE sent synthetic music payload" : "PASS zero provider requests"}: ${action}`);
  }
  if (!baseline) {
    reset({ localOnly: "true" });
    rejected(await request("render"), 503, "model_policy_error");
    reset({ localOnly: true }); state.prefError = true;
    rejected(await request("edit"), 503, "model_policy_error");
    reset({ localOnly: false });
    testQuota = async () => { state.prefs.localOnly = true; return { ok: true }; };
    rejected(await request("render"), 403, "local_only");
    reset({ localOnly: false });
    testQuota = async () => ({ ok: false, code: "quota_exhausted", error: "fixture quota" });
    assert.equal((await request("render")).status, 429);
    assert.equal(providerCalls.length, 0);
  }
  reset({ localOnly: true });
  let result = await request("read");
  assert.equal(result.status, 200);
  result = await request("save");
  assert.equal(result.status, 200);
  assert.equal(result.json.plan.prompt, "saved offline");
  assert.equal(providerCalls.length, 0);
  reset({ localOnly: true });
  assert.equal((await request("render", "invalid")).status, 401);
  assert.equal((await request("render", "other-fixture")).status, 404);
  assert.equal(providerCalls.length, 0);
  reset({ localOnly: false });
  rendered(await request("render"), "render");
  reset({ localOnly: true });
  process.env.BZ_RUNTIME = "cloud";
  rendered(await request("render"), "render");
  console.log("PASS read/save, owner scope, ordinary desktop provider use, and unchanged hosted Studio");
} finally {
  hook.deregister();
  delete globalThis[fixture];
  globalThis.fetch = nativeFetch;
  for (const [k, value] of Object.entries(previousEnv)) {
    if (value === undefined) delete process.env[k];
    else process.env[k] = value;
  }
  await Promise.all([new Promise(resolve => fakeGateway.close(resolve)), new Promise(resolve => localApp.close(resolve))]);
}
