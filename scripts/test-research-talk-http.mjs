/**
 * Real Talk route and chatLoop, fake loopback model, and mocked auth/DB
 * (no network/deps, and every input is a synthetic fixture).
 * Does not establish offline mode or provider/Electron end-to-end parity.
 * Run: node --experimental-vm-modules --test scripts/test-research-talk-http.mjs
 */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { stripTypeScriptTypes } from "node:module";
import { test } from "node:test";
import vm from "node:vm";
import {createServer} from "node:http";
import {once} from "node:events";
import {createHash} from "node:crypto";

// The production Talk policy error uses a TypeScript constructor parameter property.
const root = new URL("../", import.meta.url);
const source = stripTypeScriptTypes(await readFile(new URL(process.env.BZ_RESEARCH_SERVER ?? "src/lib/buzzy/server.ts", root), "utf8"), { mode: "transform" });
const real = new Map([["./server", source], ["./route", stripTypeScriptTypes(await readFile(new URL("src/lib/buzzy/chat.nitro.ts", root), "utf8"), {mode:"transform"})]]);
for (const name of ["modelPrefs", "toolRegistry", "voiceTools"]) {
  real.set("./" + name, stripTypeScriptTypes(await readFile(new URL("src/lib/buzzy/" + name + ".ts", root), "utf8")));
}
const pure = {};
for (const name of ["intent", "context", "questions", "sanitizer", "calc"]) {
  pure[`./${name}`] = await import(new URL("src/lib/buzzy/" + name + ".ts", root));
}

async function harness(config = {}) {
  const calls = [];
  const sqlWrites = [];
  const summaryCalls = [];
  const toolEvents = [];
  const prefs = "rawPrefs" in config ? config.rawPrefs : { localOnly: config.localOnly ?? true };
  const sql = async (strings, ...values) => {
    const query = strings.join("?");
    sqlWrites.push(query);
    if (/select prefs from ar_operator_prefs/.test(query)) {
      assert.deepEqual(values, ["test-user"]);
      calls.push({ kind: "prefs" });
      if (config.prefsFailure) throw new Error("preferences unavailable");
      return [{ prefs }];
    }
    if (query.includes(" AS draft, title")) return [{ draft: "An existing trail brief", title: "Trail" }];
    return [];
  };
  const replies = [...(config.replies ?? [])];
  let base;
  const completion = () => ({
    content: "The result is four.", toolCalls: [], usage: null, latencyMs: 1,
    model: "local-model", finishReason: "stop", ...replies.shift(),
  });
  const recordCompletion = async (kind, messages, opts, onText) => {
    calls.push({ kind, messages, opts });
    if (kind === "extract") {
      if (config.extractFailure) throw new Error("local extraction unavailable");
      return "{}";
    }
    if (config.replyFailure) throw new Error("fixture model transport failure");
    const reply = await fetch(base+"/fixture-model", {method:"POST",body:JSON.stringify({kind,opts})});
    const result = await reply.json();
    onText?.(result.content);
    return result;
  };
  const schema = name => ({ type: "function", function: { name } });
  const syntheticPage = async () => {
    calls.push({ kind: "read_web_page" });
    return { ok: true, finalUrl: "https://fixture.example.invalid/", text: "The page reports 17 visits.", chars: 27, path: "browser" };
  };
  const deps = {
    ...pure,
    "h3": {defineEventHandler: (fn)=>fn, getMethod:e=>e.req.method, getHeader:(e,k)=>e.req.headers.get(k), setResponseStatus:(e,s)=>{e.status=s}, setResponseHeader:(e,k,v)=>e.headers.set(k,v)},
    "node:crypto": {createHash},
    "@/lib/auth/verify.server": {getSessionUserFromHeaders:async h=>h.get("x-fixture-owner")==="local-test"?{id:"test-user"}:null},
    "./entitlements": {checkQuota:async()=>({ok:true}),recordUsage:async()=>{}},
    "./telemetry": {recordTelemetry:async()=>{}},
    "@/lib/db": { getSql: async () => sql },
    "@/lib/runtime": { isLocalRuntime: () => true },
    "./llm": {
      resolveModel: (model) => model,
      resolveReasoningModel: (model) => model,
      chatCompletion: (messages, opts) => recordCompletion("extract", messages, opts),
      chatCompletionFull: (messages, opts) => recordCompletion("full", messages, opts),
      chatCompletionStream: (messages, opts, onText) => recordCompletion("stream", messages, opts, onText),
    },
    "./modelPolicy": { selectModel: (opts) => {
      calls.push({ kind: "policy", opts });
      return config.refused
        ? { refused: true, refusedReason: "no_local_models", reason: "No local models", model: "", phase: opts.phase }
        : { model: "local-model", label: "Local", reason: "Test selection", phase: opts.phase };
    } },
    "./memory": { DbMemory: class {
      async get_facts() { return []; }
      async remember() {}
    } },
    "./honcho": { ensurePeer: async () => {}, honchoAvailable: () => false },
    "./studio": { musicContextForAgent: async () => "" },
    "./music": { musicConfigured: () => false, GENERATE_MUSIC_TOOL: schema("generate_music") },
    "./art": { artConfigured: () => false },
    "./info": {
      shouldPlanFirst: () => false, PLAN_FIRST_INSTRUCTION: "",
      LOOKUP_MARKET_RATE_TOOL: schema("lookup_market_rate"), FETCH_WEBSITE_TOOL: schema("fetch_website"),
      SEARCH_KNOWLEDGE_TOOL: schema("search_knowledge"),
      fetchWebsitePage: async () => { calls.push({ kind: "fetch_website" }); return { ok: true, text: "Fixture result." }; },
      resolveKnowledgeScope: async (_sql, userId) => { assert.equal(userId, "test-user"); return { companyId: null, jobId: null, sessionId: "fixture-session" }; },
      searchScopedKnowledge: async () => { calls.push({ kind: "local_knowledge" }); return [{ label: "Fixture note" }]; },
    },
    "./search": {
      WEB_SEARCH_TOOL: schema("web_search"), searchAvailable: () => true,
      webSearch: async () => { calls.push({ kind: "web_search" }); return { ok: true, results: [{url:"https://fixture.example.invalid/", title:"Fixture lead", snippet:"Not confirmed"}] }; },
    },
    "./webpage": { READ_WEB_PAGE_TOOL: schema("read_web_page"), readWebPage: syntheticPage },
    "./playbooks": { playbookGuidance: () => "", playbookChecks: () => [] },
    "./voice": {
      voiceAvailable: () => true,
      VOICE_MODEL: "separate-audio-model",
      voiceCompletion: async (messages, opts) => {
        calls.push({ kind: "voice", messages, opts });
        return { text: "The result is four.", model: "separate-audio-model", totalMs: 1, ttftMs: 1, ttfaMs: 1 };
      },
    },
    "./sessions": { touchSession: async () => {}, maybeSummarizeSession: async (...args) => { summaryCalls.push(args); } },
    "./toolTelemetry": { recordToolCall: async (_sql, event) => { toolEvents.push(event); } },
    "./artifact": {
      parseToolArguments: JSON.parse, RENDER_DOCUMENT_TOOL: schema("render_document"),
      RENDER_PRESENTATION_TOOL: schema("render_presentation"), RENDER_SHEET_TOOL: schema("render_sheet"),
    },
  };
  const context = vm.createContext({
    Headers, Request, Response, URL, URLSearchParams, ReadableStream, TextEncoder, TextDecoder,
    fetch: () => {throw Error("Unexpected outbound network");},
    process: { env: { BZ_EXTRACT_MODEL: "cloud-fast-model" } },
    console: { log() {}, warn() {}, error() {} },
    // Extraction resolves immediately in these tests; do not hold the test
    // process open for the losing time-budget promise.
    setTimeout: (callback, ms) => setTimeout(callback, ms).unref(),
    clearTimeout,
  });
  const modules = new Map([...real].map(([id, text]) => [id, new vm.SourceTextModule(text, { context, identifier: id })]));
  const module = modules.get("./server");
  const link = (specifier, importer) => {
    if (modules.has(specifier)) return modules.get(specifier);
    const declaration = [...real.get(importer.identifier).matchAll(/import\s*\{([^}]+)\}\s*from\s*["']([^"']+)["']/g)]
      .find((match) => match[2] === specifier);
    assert.ok(declaration, `named imports required for ${specifier}`);
    const exports = declaration[1].split(",").map((name) => name.trim()).filter(Boolean);
    return new vm.SyntheticModule(exports, function () {
      for (const name of exports) {
        const value = deps[specifier]?.[name] ?? (() => { throw new Error(`Unmocked call: ${specifier}.${name}`); });
        this.setExport(name, value);
      }
    }, { context });
  };
  // Observe entry to the real pre-pass separately from a transport helper. A
  // voice turn without lookup intent must not enter the pre-pass in Local Only.
  const lookup = modules.get("./voiceTools");
  await lookup.link(link);
  await lookup.evaluate();
  modules.set("./voiceTools", new vm.SyntheticModule(["needsWebLookup", "buildVoiceWebContext"], function () {
    this.setExport("needsWebLookup", lookup.namespace.needsWebLookup);
    this.setExport("buildVoiceWebContext", (...args) => {
      calls.push({ kind: "lookup_helper" });
      return lookup.namespace.buildVoiceWebContext(...args);
    });
  }, { context }));
  await module.link(link);
  await module.evaluate();
  const request = {
    userId: "test-user", sessionId: "test-session", jobId: null,
    message: "Explain the number four.", mode: "chat", ...config.request,
  };
  const route = modules.get("./route");
  await route.link(link);
  await route.evaluate();
  const server = createServer(async (req,res) => {
    try {
      let data = "";
      for await (const chunk of req) data += chunk;
      if (req.url === "/fixture-model") {
        const {kind,opts} = JSON.parse(data);
        const n = calls.filter((call) => call.kind === "full").length;
        const result = kind==="full" && n===2 && !opts.tools?.length
          ? {...completion(), content:"No original page was opened.",toolCalls:[]}
          : completion();
        res.setHeader("content-type","application/json");res.end(JSON.stringify(result));return;
      }
      const e = {path:req.url,req:new Request(base+req.url,{method:req.method,headers:req.headers,body:data||undefined}),headers:new Headers(),status:200};
      const result = await route.namespace.default(e);
      res.statusCode = result instanceof Response ? result.status : e.status;
      (result instanceof Response ? result.headers : e.headers).forEach((v,k)=>res.setHeader(k,v));
      if (result instanceof Response) res.end(await result.text());
      else {res.setHeader("content-type","application/json");res.end(JSON.stringify(result));}
    } catch(e) {res.statusCode=500;res.end(String(e.stack??e));}
  }).listen(0, "127.0.0.1");
  await once(server,"listening");
  base="http://127.0.0.1:"+server.address().port;
  let result, raw;
  try {
    const before = await fetch(base+"/api/buzzy/chat",{method:"POST",body:"{}"});
    assert.equal(before.status,401,"fixture verifies actual route session gate");
    assert.deepEqual(calls,[],"unsigned request may not reach inference");
    const response=await fetch(base+"/api/buzzy/chat",{method:"POST",headers:{"x-fixture-owner":"local-test","content-type":"application/json"},body:JSON.stringify({...request,stream:config.stream})});
    raw=await response.text();
    assert.equal(response.status,200,raw);
    if (config.stream) {
      assert.match(response.headers.get("content-type"),/^text\/event-stream/);
      const frame=raw.split("\n\n").find(x=>x.startsWith("event: done\n"));
      assert.ok(frame,raw);
      assert.match(raw,/event: tool\ndata: .*"name":"read_web_page".*"state":"done"/);
      result=JSON.parse(frame.split("\ndata: ")[1]);
    } else result=JSON.parse(raw);
  } finally {
    await new Promise(resolve=>server.close(resolve));
  }
  return { result, calls, sqlWrites, summaryCalls, toolEvents, toolRegistry: modules.get("./toolRegistry").namespace };
}


const tool = (name, args) => ({id: name, name, arguments: JSON.stringify(args)});
for(const stream of [false,true]) test("Talk HTTP can read exactly a searched source before synthesizing ("+(stream?"SSE":"JSON")+")",async()=>{
 const original = "https://fixture.example.invalid/";
 const {result,calls,toolEvents}=await harness({stream,localOnly:false,replies:[
  {toolCalls:[tool("web_search",{query:"synthetic trail"})]},
  {toolCalls:[tool("read_web_page",{url:original})]},
  {content:"The page reports 17 visits. Source: " + original},
 ],request:{message:"Could you explain the trail?"}});
 assert.equal(result.ok,true,result.error);
 const routed = calls.filter(x=>x.kind==="full");
 assert.equal(routed.length,3);
 assert.deepEqual(Array.from(routed[1].opts.tools ?? [], spec=>spec.function.name),["read_web_page"]);
 assert.equal(routed[2].opts.tools,undefined);
 assert.match(routed[2].messages.map(m=>m.content).join("\n"),/The page reports 17 visits/);
 assert.deepEqual(toolEvents.map(x=>[x.tool,x.path]),[["web_search","search"],["read_web_page","browser"]]);
 assert.match(result.reply,/17 visits/);
});
