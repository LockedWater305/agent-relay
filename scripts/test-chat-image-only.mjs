/**
 * Exact production chatLoop with synthetic model/art/DB and typed image options.
 * Verify unrelated features do not run on a strict image-only turn.
 * Run: node --experimental-vm-modules --test scripts/test-chat-image-only.mjs
 */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { stripTypeScriptTypes } from "node:module";
import { test } from "node:test";
import vm from "node:vm";

// The production Talk policy error uses a TypeScript constructor parameter property.
const root = new URL("../", import.meta.url);
const source = stripTypeScriptTypes(await readFile(new URL(process.env.BZ_RESEARCH_SERVER ?? "src/lib/buzzy/server.ts", root), "utf8"), { mode: "transform" });
const real = new Map([["./server", source]]);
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
    if (kind === "full" && calls.filter((call) => call.kind === "full").length === 2 && !opts.tools?.length) {
      return { ...completion(), content: "No original page was opened.", toolCalls: [] };
    }
    const result = completion();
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
    "./entitlements": {
      checkQuota: async ({scope}) => {
        calls.push({kind:"quota",scope});
        return config.artQuota === false ? {ok:false,code:"quota",error:"Image quota reached"} : {ok:true};
      },
      recordUsage: async () => {},
    },
    "./music": {
      musicConfigured: () => { calls.push({kind:"music_configuration"}); return !!config.musicConfigured; },
      gatedMusic: async () => { calls.push({kind:"music_generation"}); return {ok:false}; },
      GENERATE_MUSIC_TOOL: schema("generate_music"),
    },
    "./art": {
      artConfigured: () => config.artConfigured !== false,
      imageModel: () => "fixture-image-model",
      generateImage: async (prompt, opts) => {
        calls.push({kind:"image_generate",prompt,opts});
        if (config.providerThrows) throw new Error("fixture image provider disconnected");
        if (config.artFailure) return {ok:false,code:"image_too_small",error:"The PNG was 1672×940, below the requested minimum"};
        return {ok:true,bytes:new Uint8Array([1,2,3]),contentType:"image/png"};
      },
      storeImage: async (_user, bytes) => {
        calls.push({kind:"image_store"});
        if (config.storeThrows) throw new Error("fixture storage credentials must not be shown");
        return {id:17,bytes:bytes.length};
      },
    },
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
  const result = await module.namespace.chatLoop(request);
  return { result, calls, sqlWrites, summaryCalls, toolEvents, toolRegistry: modules.get("./toolRegistry").namespace };
}

const options = {format:"png",minimumWidth:1672,minimumHeight:941};
const scene = "Draw a morning oak grove. Use the provided colour reference https://fixture.example.invalid/colour as text guidance.";
const otherWork = [
  "lookup_helper","web_search","read_web_page","fetch_website","local_knowledge","music_generation",
  "extract","full","stream","policy",
];

test("Strict PNG returns a stored artifact and never invokes general tools", async()=>{
  const text=[];
  const {result,calls,sqlWrites,summaryCalls,toolEvents}=await harness({
    replyFailure:true,musicConfigured:true,
    request:{imageRequirements:options,message:scene,execute:true,onText:t=>text.push(t)},
  });
  assert.equal(result.ok,true);
  assert.equal(result.reply,"Your PNG is attached.");
  assert.deepEqual(text,[result.reply]);
  assert.equal(result.artifacts?.length,1);
  assert.equal(result.artifacts?.[0]?.kind,"image");
  assert.equal(result.artifacts?.[0]?.contentType,"image/png");
  assert.equal(result.image?.url,"/api/buzzy/assets/17");
  assert.deepEqual(calls.find(c=>c.kind==="image_generate")?.prompt,scene);
  // Values originate in another VM realm.
  assert.equal(JSON.stringify(calls.find(c=>c.kind==="image_generate")?.opts),JSON.stringify({minimumPngDimensions:{width:1672,height:941}}));
  assert.equal(calls.filter(c=>c.kind==="image_store").length,1);
  assert.ok(sqlWrites.some(q=>q.includes("INSERT INTO buzzy_chat_messages")));
  assert.ok(!calls.some(c=>otherWork.includes(c.kind)));
  assert.equal(summaryCalls.length,0);
  assert.equal(toolEvents.length,0);
});

test("A mixed strict turn explicitly defers web research and never starts music", async()=>{
  const {result,calls}=await harness({
    musicConfigured:true,
    request:{imageRequirements:options,message:"Draw a harp and generate an audio track; then research the maker.",surface:"voice"},
  });
  assert.equal(result.artifacts?.length,1);
  assert.match(result.reply,/No web research was run in this image-only turn/);
  assert.ok(!calls.some(c=>otherWork.includes(c.kind)));
});

test("Strict provider failure, quota denial and storage failure never claim an image", async()=>{
  const cases=[
    [{artFailure:true},"image_too_small",/1672×940/],
    [{artQuota:false},"quota",/Image quota reached/],
    [{storeThrows:true},"image_delivery_failed",/could not be generated or attached/],
    [{providerThrows:true},"image_delivery_failed",/could not be generated or attached/],
    [{artConfigured:false},"image_not_configured",/not configured/],
  ];
  for(const [flags,code,message] of cases){
    const {result,calls}=await harness({...flags,request:{imageRequirements:options,message:scene}});
    assert.equal(result.code,code);
    assert.match(result.reply,message);
    assert.equal(result.image,undefined);
    assert.ok(!result.artifacts?.length);
    assert.ok(!calls.some(c=>otherWork.includes(c.kind)));
    assert.doesNotMatch(result.reply,/storage credentials/);
  }
});

test("A normal chat turn still routes through the ordinary reply model", async()=>{
  const {result,calls}=await harness({request:{message:"Explain the number four."}});
  assert.equal(result.ok,true);
  assert.match(result.reply,/four/);
  assert.ok(calls.some(c=>c.kind==="full"));
  assert.ok(!calls.some(c=>c.kind==="image_generate"));
});
