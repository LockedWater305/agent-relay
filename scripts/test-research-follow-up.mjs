/**
 * Isolated regression for the text research dispatcher. Runs the production
 * loop with fake providers and in-memory receipts; no server or keys needed.
 * Run with Node 22.13+ (node scripts/test-research-follow-up.mjs).
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";

const source = readFileSync(new URL("../src/lib/buzzy/server.ts", import.meta.url), "utf8");
const start = source.indexOf("    // Keep the evidence in the same bounded turn.");
const end = source.indexOf("    // ── Guard: a tool name is not an answer");
assert.ok(start >= 0 && end > start, "production dispatcher not found");
const dispatch = new Function("return " + stripTypeScriptTypes(
  "function fixtureDispatch(deps) {\n" +
  "const { messages, loopTools, toolMax, policyFor, req, refusalFor, toolCtx, parseToolArguments, " +
  "withToolBudget, webSearch, readWebPage, clampResult, chatCompletionFull, recordToolCall } = deps;" +
  'let reply = deps.initial; const renderedDocument = null, routedModel = "fixture", toolLog = [], ' +
  'sql = null, userId = "fixture", jobId = null, sessionId = null;' +
  "return (async () => {\n" + source.slice(start, end) + "\nreturn reply;\n})();\n}",
))();

const first = "https://example.com/learned";
const foreign = "https://example.org/not-a-lead";
const readSchema = { type: "function", function: { name: "read_web_page" } };
const priceSchema = { type: "function", function: { name: "lookup_market_rate" } };
const call = (name, args) => ({ name, arguments: JSON.stringify(args) });
const response = (content, ...toolCalls) => ({ content, toolCalls });

async function fixture(pageCalls, { provideSchema = true, successfulSearch = true } = {}) {
  const opened = [], turns = [], receipts = [];
  const reply = await dispatch({
    initial: response("", call("web_search", { query: "read the original source" })),
    messages: [{ role: "user", content: "Find the original source." }],
    loopTools: provideSchema ? [priceSchema, readSchema] : [priceSchema],
    toolMax: 3, policyFor: () => ({ schema: readSchema }),
    req: {}, refusalFor: () => null, toolCtx: {}, parseToolArguments: JSON.parse,
    withToolBudget: async (_, fn) => ({ ok: true, value: await fn() }),
    webSearch: async () => ({ ok: true, results: successfulSearch ? [{ url: first, snippet: "unverified claim" }] : [] }),
    readWebPage: async (url) => {
      opened.push(url);
      return { ok: true, path: "browser", finalUrl: url, text: "A fact found only in the page body." };
    },
    clampResult: (_, value) => value,
    recordToolCall: async (_, receipt) => { receipts.push(receipt); },
    chatCompletionFull: async (messages, opts) => {
      turns.push({ messages: [...messages], tools: opts.tools });
      if (opts.tools?.length) return response("", ...pageCalls);
      return response("Final answer", call("read_web_page", { url: foreign }));
    },
  });
  return { opened, turns, receipts, reply };
}

const good = await fixture([
  call("lookup_market_rate", { service: "ignored" }),
  call("read_web_page", { url: foreign }),
  call("read_web_page", { url: first }),
  call("read_web_page", { url: first }),
]);
assert.deepEqual(good.opened, [first], "rejected other tools, unknown URLs, and duplicate leads");
assert.equal(good.turns.length, 2);
assert.deepEqual(good.turns[0].tools, [readSchema]);
assert.equal(good.turns[1].tools, undefined);
const evidence = good.turns[1].messages.map((m) => m.content).join("\n");
assert.match(evidence, /unverified claim/);
assert.match(evidence, /A fact found only in the page body/);
assert.match(evidence, /rendered in a browser/);
assert.deepEqual(good.receipts.map((x) => [x.tool, x.path]), [
  ["web_search", "search"], ["read_web_page", "browser"],
]);
assert.equal(good.reply.content, "Final answer");

for (const config of [{ successfulSearch: false }, { provideSchema: false }]) {
  const bad = await fixture([call("read_web_page", { url: first })], config);
  assert.deepEqual(bad.opened, []);
  assert.equal(bad.turns.length, 1);
  assert.equal(bad.turns[0].tools, undefined);
}
console.log("Passed: bounded source opening, retained evidence, no action/schema expansion, empty/withheld cases");
