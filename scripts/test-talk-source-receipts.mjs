import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import vm from "node:vm";

const route = readFileSync(new URL("../src/lib/buzzy/chat.nitro.ts", import.meta.url), "utf8");
const talk = readFileSync(new URL("../public/buzzy/talk.html", import.meta.url), "utf8");
const between = (source, start, end) => source.slice(source.indexOf(start), source.indexOf(end, source.indexOf(start)));
const project = vm.runInNewContext(stripTypeScriptTypes(between(route,
  "function talkReplyWithSourceReceipts", "export default defineEventHandler") + "\ntalkReplyWithSourceReceipts", { mode: "strip" }), { URL });
const clone = result => JSON.parse(JSON.stringify(result));

test("server projects only status and hostname without exposing URL details", () => {
  const r = clone(project({ ok: true, reply: "untouched", sourceReceipts: [
    { status: "search-lead", url: "https://docs.example.com/other" },
    { status: "opened", url: "https://docs.example.com/path", title: "irrelevant" },
    { status: "opened", url: "https://docs.example.com/another" },
    { status: "unverified", url: "https://unsupported.example.com/" },
    { status: "opened", url: "https://account.example.com/?fixture=query" },
    { status: "opened", url: "https://account.example.com/#fixture" },
    { status: "opened", url: "not a URL" },
  ] }));
  assert.deepEqual(r, { ok: true, reply: "untouched", sourceReceipts: [
    { host: "docs.example.com", status: "opened" },
    { host: "docs.example.com", status: "search-lead" },
  ] });
});

test("strict PNG and receipt-free responses retain their existing fields", () => {
  const strict = { ok: true, reply: "Image ready", asset: { url: "/image.png", name: "image.png" }, artifacts: [{ kind: "image" }] };
  assert.deepEqual(clone(project(strict)), strict);
  assert.deepEqual(clone(project({ ...strict, sourceReceipts: [] })), strict);
});

test("Talk builds non-clickable text nodes and drops incomplete or unknown receipt rows", () => {
  const tags = [];
  function node(tag) {
    tags.push(tag);
    return { children: [], get childElementCount() { return this.children.length; },
      setAttribute(name) { assert.equal(name, "aria-label"); },
      appendChild(child) { this.children.push(child); },
      set innerHTML(value) { assert.fail("receipt markup not permitted"); },
    };
  }
  const render = vm.runInNewContext(between(talk, "    function renderSourceReceiptStatus",
    "    function renderChatMessages") + "\nrenderSourceReceiptStatus", { document: { createElement: node } });
  const root = node("div");
  render(root, [
    { host: "docs.example.com", status: "opened" },
    { host: "learn.example.com", status: "search-lead" },
    { host: "https://docs.example.com/path", status: "opened" },
    { host: "other.example.com", status: "unverified" },
  ]);
  assert.deepEqual(tags, ["div", "ul", "li", "li"]);
  assert.deepEqual(root.children[0].children.map(child => child.textContent),
    ["HTTP response read: docs.example.com", "Search result only: learn.example.com"]);
});

test("fresh chat result is common to two SSE done lanes and JSON; old message state contains no receipts", () => {
  const handler = between(route, "    const turnStarted = Date.now();", "  // ── Voice + turn latency metrics");
  assert.equal((handler.match(/send\("done", result\)/g) || []).length, 2);
  assert.equal((handler.match(/await runTurn\(/g) || []).length, 3);
  assert.match(handler, /return talkReplyWithSourceReceipts\(result\)/);
  assert.match(handler, /return result;/);
  const send = between(talk, "    async function sendChatMessage", "    document.getElementById(\"chatSend\").onclick");
  assert.match(send, /currentSourceReceiptReply = null;\s*currentSourceReceipts = null;/);
  assert.match(send, /currentSourceReceiptReply = assistantReply;\s*currentSourceReceipts = Array.isArray\(data.sourceReceipts\) \? data.sourceReceipts : null;\s*chatState.messages.push\(assistantReply\);/);
  assert.doesNotMatch(between(send, "const assistantReply = {", "currentSourceReceiptReply = assistantReply"), /sourceReceipts/);
});
