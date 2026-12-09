/**
 * Production chatLoop source, actual registry/policy helpers, and mocked providers/DB
 * (no network/deps, and every input is a synthetic fixture).
 * Does not establish offline mode or provider/Electron end-to-end parity.
 * Run: node --experimental-vm-modules --test scripts/test-research-chatloop.mjs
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
for (const name of ["modelPrefs", "toolRegistry", "voiceTools", "source-receipts"]) {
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
    return { ok: true, finalUrl: "https://fixture.example.invalid/", text: "The page reports 17 visits.", chars: 27, path: "browser", ...config.page };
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
    "./music": { musicConfigured: () => false, GENERATE_MUSIC_TOOL: schema("generate_music") },
    "./art": { artConfigured: () => !!config.imageQuotaRefused },
    "./entitlements": { checkQuota: async () => ({ok:false,code:"fixture_quota_refusal",error:"Fixture refused the image."}) },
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
      webSearch: async () => { calls.push({ kind: "web_search" }); return { ok: true, results: config.searchHits ?? [{url:"https://fixture.example.invalid/", title:"Fixture lead", snippet:"Not confirmed"}] }; },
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
    URL,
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


const tool = (name, args) => ({id: name, name, arguments: JSON.stringify(args)});
test("Talk chatLoop can read exactly a searched source before synthesizing",async()=>{
 const original = "https://fixture.example.invalid/";
 const {result,calls,toolEvents}=await harness({localOnly:false,replies:[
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

test("public source receipts come only from this turn's guarded reads and search results",async()=>{
  const opened = "https://public-fixture.com/public/notice";
  const lead = "https://public-fixture.org/lead";
  const invented = "https://public-fixture.net/invented";
  const unsafe = [
    "https://public-fixture.com/document?signature=sensitive",
    "https://public-fixture.com/document#token=sensitive",
    "https://user:secret@example.com/document",
    "http://127.0.0.1/admin",
    "https://dashboard.example.internal/department",
    "https://public-fixture.com/private/document",
    "https://public-fixture.com/reset/opaque",
  ];
  const {result,toolEvents} = await harness({localOnly:false,searchHits:[opened,lead,...unsafe].map(url=>({url,title:"Synthetic result",snippet:"Unverified"})),page:{path:"http",finalUrl:opened},replies:[
    {toolCalls:[tool("web_search",{query:"synthetic trail"})]},
    {toolCalls:[tool("read_web_page",{url:opened})]},
    {content:"The page reports 17 visits. Here are links: "+opened+" and "+invented},
  ],request:{message:"Could you explain the trail?"}});
  assert.equal(result.ok,true,result.error);
  assert.deepEqual(JSON.parse(JSON.stringify(result.sourceReceipts)),[
    {url:opened,status:"opened"},{url:lead,status:"search-lead"},
  ]);
  assert.ok(result.reply.includes(invented),"model prose is unchanged, separate from the trusted receipts");
  assert.ok(result.tools.every(entry=>!Object.hasOwn(entry,"sourceEvidence")));
  assert.ok(toolEvents.every(event=>!Object.hasOwn(event,"sourceEvidence") && !Object.hasOwn(event,"url")));
});

test("managed browser fallback is not promoted without a public destination receipt",async()=>{
  const lead = "https://public-fixture.org/lead";
  const {result} = await harness({localOnly:false,searchHits:[{url:lead,title:"Synthetic",snippet:"Unverified"}],page:{path:"browser",finalUrl:lead},replies:[
    {toolCalls:[tool("web_search",{query:"synthetic trail"})]},
    {toolCalls:[tool("read_web_page",{url:lead})]},
    {content:"The page reports 17 visits."},
  ],request:{message:"Could you explain the trail?"}});
  assert.equal(result.ok,true,result.error);
  assert.deepEqual(JSON.parse(JSON.stringify(result.sourceReceipts)),[{url:lead,status:"search-lead"}]);
});

test("a successful read of a query-bearing link produces no public receipt",async()=>{
  const link="https://public-fixture.com/notice?credential=sensitive";
  const {result,toolEvents}=await harness({localOnly:false,page:{path:"http",finalUrl:link},replies:[
    {toolCalls:[tool("read_web_page",{url:link})]},
    {content:"The page reports 17 visits."},
  ],request:{message:"Could you explain the trail?"}});
  assert.equal(result.ok,true,result.error);
  assert.equal(result.sourceReceipts,undefined);
  assert.deepEqual(toolEvents.map(row=>[row.tool,row.ok]),[["read_web_page",true]]);
  assert.doesNotMatch(JSON.stringify(toolEvents),/credential|sensitive/);
});

test("a clean-looking owner-provided path is not a public source receipt", async () => {
  const link = "https://public-fixture.com/workspaces/team-a/draft-17";
  const {result,toolEvents} = await harness({localOnly:false,page:{path:"http",finalUrl:link},replies:[
    {toolCalls:[tool("read_web_page",{url:link})]},
    {content:"The page reports 17 visits."},
  ],request:{message:"Could you explain this page? "+link}});
  assert.equal(result.ok,true,result.error);
  assert.equal(result.sourceReceipts,undefined);
  assert.ok(toolEvents.some(event=>event.tool==="read_web_page" && event.ok));
});

for (const attestFinal of [false,true]) {
  test(`guarded redirect ${attestFinal ? "promotes only separately searched final" : "does not expose unmatched final"}`, async () => {
    const lead = "https://public-fixture.com/start";
    const final = "https://public-fixture.com/workspaces/team-a/draft-17";
    const {result,toolEvents} = await harness({localOnly:false,
      searchHits:(attestFinal?[lead,final]:[lead]).map(url=>({url,title:"Synthetic source",snippet:"Search evidence only"})),
      page:{path:"http",finalUrl:final},replies:[
        {toolCalls:[tool("web_search",{query:"synthetic trail"})]},
        {toolCalls:[tool("read_web_page",{url:lead})]},
        {content:"The page reports 17 visits."},
      ],request:{message:"Could you explain the trail?"}});
    assert.equal(result.ok,true,result.error);
    assert.deepEqual(toolEvents.map(event=>[event.tool,event.ok]),[["web_search",true],["read_web_page",true]]);
    assert.deepEqual(JSON.parse(JSON.stringify(result.sourceReceipts)),[
      {url:lead,status:"search-lead"},
      ...(attestFinal?[{url:final,status:"opened"}]:[]),
    ]);
  });
}

const researchedUrl = "https://fixture-source.org/public/notice";
const searchableHit = {url:researchedUrl,title:"Synthetic",snippet:"Unconfirmed"};
const modelLink = "https://fixture-source.org/only-in-model-prose";

test("chat response keeps same-turn typed prepass receipts when the model does not call tools", async () => {
  const {result,calls,toolEvents}=await harness({localOnly:false,searchHits:[searchableHit],
    page:{path:"http",finalUrl:researchedUrl},
    request:{message:"Look up the permit fee"},
    replies:[{content:"Read this: "+modelLink}],
  });
  assert.equal(result.ok,true,result.error);
  assert.equal(calls.filter(x=>x.kind==="web_search").length,1);
  assert.equal(calls.filter(x=>x.kind==="read_web_page").length,1);
  assert.deepEqual(JSON.parse(JSON.stringify(result.sourceReceipts)),[{url:researchedUrl,status:"opened"}]);
  assert.ok(!JSON.stringify(toolEvents).includes(researchedUrl));
});

test("prepass opened evidence wins over a duplicate model-loop search lead", async () => {
  const {result,calls}=await harness({localOnly:false,searchHits:[searchableHit],
    page:{path:"http",finalUrl:researchedUrl},
    request:{message:"Look up the permit fee"},
    replies:[
      {toolCalls:[tool("web_search",{query:"synthetic second search"})]},
      {content:"Current information from the prepass."},
    ],
  });
  assert.equal(result.ok,true,result.error);
  assert.equal(calls.filter(x=>x.kind==="web_search").length,2);
  assert.equal(calls.filter(x=>x.kind==="read_web_page").length,1);
  assert.deepEqual(JSON.parse(JSON.stringify(result.sourceReceipts)),[{url:researchedUrl,status:"opened"}]);
});

test("strict PNG is image-only even with lookup terms and a URL", async () => {
  const {result,calls,toolEvents}=await harness({localOnly:false,imageQuotaRefused:true,
    request:{message:"Generate an image and look up the cost at " + researchedUrl,
      imageRequirements:{format:"png",minimumWidth:1672,minimumHeight:941}},
  });
  assert.equal(result.code,"fixture_quota_refusal");
  assert.equal(result.sourceReceipts,undefined);
  assert.ok(!calls.some(x=>["lookup_helper","web_search","read_web_page","full","voice"].includes(x.kind)));
  assert.ok(!toolEvents.length);
});
