/** Node 24 offline test: node scripts/test-chat-http-png-opt-in.mjs */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { stripTypeScriptTypes } from "node:module";

const load = async (path) => readFile(new URL(path, import.meta.url), "utf8");
const moduleUrl = (source) => "data:text/javascript;base64," + Buffer.from(stripTypeScriptTypes(source)).toString("base64");
const fromSource = async (source) => import(moduleUrl(source));
const source = await load("../src/lib/buzzy/chat.nitro.ts");
const server = await load("../src/lib/buzzy/server.ts");
const intent = await load("../src/lib/buzzy/intent.ts");
const match = intent.match(/export function isImageRequest\([\s\S]*?\n}/);
assert.ok(match, "image intent available");
const imported = /^import\s+[\s\S]*?;\n/gm;
// Use exact production route and resolver, substitute only module dependencies.
const serverUrl = moduleUrl(server.replace(imported, "") + "\n" + match[0]);
const route = await fromSource(`
  import { createHash } from "node:crypto";
  import { resolveChatImagePlan } from ${JSON.stringify(serverUrl)};
  const defineEventHandler = (handle) => handle;
  const getMethod = (event) => event.req.method;
  const setResponseStatus = (event, status) => { event.status = status; };
  const getSessionUserFromHeaders = async (headers) => headers.get("authorization") === "fixture" ? { id: "owner" } : null;
  const calls = [];
  const getSql = async () => { calls.push({ db: true }); return async () => []; };
  const checkQuota = async () => ({ok: true});
  const recordUsage = async () => {};
  const recordTelemetry = async () => {};
  const chatLoop = async (request) => {
    calls.push({ request });
    if (request.imageRequirements?.minimumHeight === 941) {
      return { ok: true, reply: "No PNG was attached: the fixture image was only 940 pixels high.", artifacts: [] };
    }
    return {ok: true, reply: "regular fixture reply"};
  };
  export { calls };
` + source.replace(imported, ""));
const call = async (input, auth = "fixture") => {
  const event = {path:"/api/buzzy/chat",status:200,req:new Request("https://fixture.invalid/api/buzzy/chat",{
    method:"POST",headers:{authorization:auth,"content-type":"application/json"},body:JSON.stringify(input)
  })};
  return {data:await route.default(event),status:event.status};
};
const requirements = {format:"png",minimumWidth:1672,minimumHeight:941};
assert.equal((await call({message:"hello",imageRequirements:requirements}, "")).status, 401);
assert.equal(route.calls.length, 0);
for(const wrong of [null, "PNG", { ...requirements, format:"jpeg"}, {...requirements, minimumWidth:"1672"}, {...requirements, minimumHeight:0}]) {
  const invalid=await call({message:"hello",imageRequirements:wrong});
  assert.equal(invalid.status, 400);
  assert.equal(invalid.data.code,"invalid_image_requirements");
}
assert.equal((await call({message:"   ",imageRequirements:requirements})).status,400);
assert.equal(route.calls.length, 0); // No DB/turn/provider work on bad or unauthenticated inputs.
assert.equal((await call({message:"Make me a picture",attemptId:"a-1"})).status,200);
const regular=route.calls.at(-1).request;
assert.equal(regular.attemptId,"a-1");
assert.ok(!Object.hasOwn(regular,"imageRequirements"));

const rejected=await call({message:"Bethlehem",attemptId:"a-1",imageRequirements:{...requirements,ignored:"extra"}});
const strict=route.calls.at(-1).request;
assert.deepEqual(strict.imageRequirements,requirements);
assert.notEqual(strict.attemptId,regular.attemptId);
assert.equal(rejected.status,200);
assert.deepEqual(rejected.data.artifacts,[]);
assert.equal(rejected.data.image,undefined);

await call({message:"Bethlehem",attemptId:"a-1",imageRequirements:requirements});
assert.equal(route.calls.at(-1).request.attemptId,strict.attemptId);
await call({message:"Bethlehem",attemptId:"a-1",imageRequirements:{...requirements,minimumHeight:1440}});
assert.notEqual(route.calls.at(-1).request.attemptId,strict.attemptId);
console.log("Authenticated chat HTTP PNG contract fixture passed");
