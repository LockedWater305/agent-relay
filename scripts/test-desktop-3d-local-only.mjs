/** Synthetic Node 24 regression for the exact desktop 3D route.
 * The fixture loads the 3D route and header helper byte-for-byte from the app
 * module, leaving only unrelated routes out. It runs the provider client, policy
 * and form JSON via two real HTTP sockets. No actual credentials or external I/O.
 * Run: node scripts/test-desktop-3d-local-only.mjs [--baseline].
 */
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { registerHooks, stripTypeScriptTypes } from "node:module";
import { readFile } from "node:fs/promises";

const baseline = process.argv.includes("--baseline");
const base = new URL("../src/lib/", import.meta.url);
const path = "/api/buzzy/model3d";
const task = "fixture-only-owned-3d-task";
const ownerAuth = "synthetic-local-owner";
const meshKey = "synthetic-mesh-provider-key";
const vendor = "https://api.meshy.ai";
const vendorPath = "/openapi/v2/text-to-3d";
const prevRuntime = process.env.BZ_RUNTIME;
const prevKey = process.env.BZ_MESHY_KEY;
process.env.BZ_RUNTIME = "local";
process.env.BZ_MESHY_KEY = meshKey;

const source = await readFile(new URL("buzzy/chat.nitro.ts", base), "utf8");
const heads = source.match(/function headersFromEvent\(event: any\): Headers \{[\s\S]*?\n\}/)?.[0];
const begin = source.indexOf('  if (path === "/api/buzzy/model3d"');
const end = source.indexOf('  // ── POST /api/buzzy/music', begin);
assert(heads && begin > 0 && end > begin);
const hook = registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "@/lib/db") {
      return { url: "data:text/javascript,export const getSql=async()=>globalThis[Symbol.for('bz.fixture.3d')].sql", shortCircuit: true };
    }
    return next(specifier, context);
  },
});
let prefs, prefError, fetches, external, stores, flipDuringPoll;
const appFixture = Symbol.for("bz.fixture.3d");
const sql = async (parts, ...values) => {
  const stmt = parts.join(" ? ").replace(/\s+/g, " ").toLowerCase();
  if (stmt.includes("select prefs from ar_operator_prefs")) {
    assert.equal(values[0], "local_owner");
    if (prefError) throw new Error("fixture preferences unavailable");
    return [{ prefs }];
  }
  if (stmt.includes("insert into buzzy_assets")) {
    assert.equal(values[0], "local_owner");
    stores++;
    return [{ id: 31 }];
  }
  throw new Error("Unexpected fixture SQL");
};
globalThis[appFixture] = { sql };
const getSql = async () => sql;
const getSessionUserFromHeaders = async (headers) =>
  headers.get("authorization") === "Bearer " + ownerAuth ? { id: "local_owner" } : null;
const models3d = await import(new URL("buzzy/models3d.ts", base).href);
const { readLocalOnlyPreference } = await import(new URL("buzzy/modelPrefs.ts", base).href);
const { isLocalRuntime } = await import(new URL("runtime.ts", base).href);
const setResponseStatus = (event, status) => { event.status = status; };
const code = stripTypeScriptTypes(`${heads}\nasync function selectedRoute(event) {
  const method = event.req.method;
  const path = new URL(event.req.url).pathname;
${source.slice(begin, end)}
};`, { mode: "strip" });
const handler = Function(
  "getSessionUserFromHeaders", "setResponseStatus", "isLocalRuntime", "getSql", "readLocalOnlyPreference",
  "createModelTask", "readModelTask", "storeModel", "threeDConfigured", code + "\nreturn selectedRoute;",
)(getSessionUserFromHeaders, setResponseStatus, isLocalRuntime, getSql, readLocalOnlyPreference,
  models3d.createModelTask, models3d.readModelTask, models3d.storeModel, models3d.threeDConfigured);

async function body(req) {
  const parts = [];
  for await (const chunk of req) parts.push(chunk);
  return Buffer.concat(parts);
}
async function start(server) {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return "http://127.0.0.1:" + server.address().port;
}
const provider = createServer(async (req, res) => {
  const raw = (await body(req)).toString("utf8");
  fetches.push({ method: req.method, url: req.url, raw, authorization: req.headers.authorization });
  if (req.url === vendorPath && req.method === "POST") {
    res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ result: task }));
  } else if (req.url === vendorPath + "/" + task && req.method === "GET") {
    if (flipDuringPoll) prefs.localOnly = true;
    res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({
      status: "SUCCEEDED", progress: 100, model_urls: { glb: providerOrigin + "/test-model.glb" },
    }));
  } else if (req.url === "/test-model.glb" && req.method === "GET") {
    res.writeHead(200, { "content-type": "model/gltf-binary" }).end("synthetic-3d-asset");
  } else {
    res.writeHead(404).end("fixture route not found");
  }
});
const providerOrigin = await start(provider);
const local = createServer(async (incoming, response) => {
  try {
    const headers = new Headers(incoming.headers);
    const req = new Request(appOrigin + incoming.url, { method: incoming.method, headers,
      body: incoming.method === "GET" ? undefined : await body(incoming) });
    const ev = { req, status: 200 };
    const data = await handler(ev);
    response.writeHead(ev.status, { "content-type": "application/json" }).end(JSON.stringify(data));
  } catch (err) {
    response.writeHead(500, { "content-type": "application/json" }).end(JSON.stringify({ error: err.message }));
  }
});
const appOrigin = await start(local);
const realFetch = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : input);
  if (url.origin === vendor && (url.pathname === vendorPath || url.pathname === vendorPath + "/" + task)) {
    return realFetch(providerOrigin + url.pathname, { ...init, redirect: "error" });
  }
  if ([appOrigin, providerOrigin].includes(url.origin)) return realFetch(input, { ...init, redirect: "error" });
  external.push(url.origin);
  throw new Error("fixture allows two loopback origins only");
};
function setup(localOnly) {
  prefs = { localOnly };
  prefError = false;
  fetches = [];
  external = [];
  stores = 0;
  flipDuringPoll = false;
}
async function request(operation, authorized = true) {
  const res = await fetch(appOrigin + path + (operation === "poll" ? "/" + task : ""), {
    method: operation === "create" ? "POST" : "GET",
    headers: { "content-type": "application/json", ...(authorized ? { authorization: "Bearer " + ownerAuth } : {}) },
    body: operation === "create" ? JSON.stringify({ prompt: "ordinary synthetic model brief" }) : undefined,
  });
  const data = await res.json();
  assert.deepEqual(external, []);
  return { ...data, status: res.status };
}
function denied(out, status = 403, code = "local_only") {
  assert.equal(out.status, status, JSON.stringify(out));
  assert.equal(out.code, code);
}
try {
  setup(true);
  const create = await request("create");
  if (baseline) {
    assert.equal(create.status, 200);
    assert.equal(create.taskId, task);
    assert.equal(fetches.length, 1);
    assert.equal(fetches[0].authorization, "Bearer " + meshKey);
    assert.equal(JSON.parse(fetches[0].raw).prompt, "ordinary synthetic model brief");
  } else {
    denied(create);
    assert.equal(fetches.length, 0);
  }
  console.log(baseline ? "BASELINE: Local Only still sent a synthetic 3D brief" : "PASS: no create request in Local Only");
  setup(true);
  const poll = await request("poll");
  if (baseline) {
    assert.equal(poll.status, 200);
    assert.equal(poll.asset?.id, 31);
    assert.equal(fetches.length, 2);
    assert.equal(stores, 1);
  } else {
    denied(poll);
    assert.equal(fetches.length, 0);
    assert.equal(stores, 0);
  }
  console.log(baseline ? "BASELINE: Local Only still polled and fetched the synthetic model" : "PASS: no status or model fetch in Local Only");
  if (!baseline) {
    setup(false);
    flipDuringPoll = true;
    denied(await request("poll"));
    assert.deepEqual(fetches.map(x => x.url), [vendorPath + "/" + task]);
    assert.equal(stores, 0);
    setup("true");
    denied(await request("create"), 503, "model_policy_error");
    assert.equal(fetches.length, 0);
    setup(false);
    prefError = true;
    denied(await request("poll"), 503, "model_policy_error");
    assert.equal(fetches.length, 0);
  }
  if (!baseline) {
    const ui = await readFile(new URL("../public/buzzy/talk.html", import.meta.url), "utf8");
    const condition = ui.match(/if \((p\.code === "local_only"[^\{]+)\) \{/);
    assert(condition, "the 3D UI should stop polling on explicit or unverifiable Local Only");
    const terminal = Function("p", "tries", "return " + condition[1]);
    assert.equal(terminal({ code: "local_only" }, 1), true);
    assert.equal(terminal({ code: "model_policy_error" }, 1), true);
    assert.equal(terminal({ status: "IN_PROGRESS" }, 1), false);
    assert.equal(terminal({ status: "FAILED" }, 1), true);
    assert.equal(terminal({ status: "IN_PROGRESS" }, 61), true);
    console.log("PASS: 3D UI stops polling and shows the Local Only error");
  }
  setup(true);
  assert.equal((await request("config")).status, 200);
  assert.equal(fetches.length, 0);
  assert.equal((await request("create", false)).status, 401);
  assert.equal(fetches.length, 0);
  setup(false);
  assert.equal((await request("create")).status, 200);
  assert.equal((await request("poll")).asset?.id, 31);
  assert.equal(fetches.length, 3);
  setup(true);
  process.env.BZ_RUNTIME = "cloud";
  assert.equal((await request("create")).status, 200);
  assert.equal(fetches.length, 1);
  console.log("PASS: local mode off and hosted preserved; configuration and signed-out checks perform no provider I/O");
} finally {
  globalThis.fetch = realFetch;
  delete globalThis[appFixture];
  hook.deregister();
  if (prevRuntime === undefined) delete process.env.BZ_RUNTIME;
  else process.env.BZ_RUNTIME = prevRuntime;
  if (prevKey === undefined) delete process.env.BZ_MESHY_KEY;
  else process.env.BZ_MESHY_KEY = prevKey;
  await Promise.all([new Promise(resolve => provider.close(resolve)), new Promise(resolve => local.close(resolve))]);
}
