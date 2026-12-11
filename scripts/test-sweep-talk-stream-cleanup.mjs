import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import vm from "node:vm";

const source = readFileSync("public/buzzy/talk.html", "utf8");
const start = source.indexOf("    function mountLiveBubble(");
const end = source.indexOf("    function draftBodyEl()", start);
assert(start >= 0 && end > start, "Talk stream helpers moved");
const fixture = source.slice(start, end);
const bytes = (text) => new TextEncoder().encode(text);
function response(read) {
  return {
    ok: true, headers: { get: () => "text/event-stream" },
    body: { getReader: () => ({ read }) },
  };
}
function harness(res) {
  const nodes = [], timers = new Set();
  const calls = { stages: 0, flow: 0, removed: 0, settled: 0, sent: [] };
  let nextTimer = 0;
  const log = {
    scrollTop: 17, querySelector: () => null,
    appendChild(node) { nodes.push(node); node.parentNode = this; },
    removeChild(node) {
      const index = nodes.indexOf(node);
      assert(index >= 0, "cleanup must remove a mounted bubble");
      nodes.splice(index, 1);
      node.parentNode = null;
      calls.removed++;
    },
  };
  const ctx = vm.createContext({
    CHAT_BASE: "/chat", TextDecoder, AbortController, chatEpoch: 0,
    getAuthHeaders: () => ({}), performance: { now: () => 50 },
    fetch: async (_url, options) => { calls.sent.push(JSON.parse(options.body)); return res; },
    setTimeout() { const id = ++nextTimer; timers.add(id); return id; }, clearTimeout(id) { timers.delete(id); },
    document: {
      getElementById: (id) => id === "chatMessages" ? log : null,
      createElement: () => ({ remove() { if (this.parentNode) this.parentNode.removeChild(this); } }),
    },
    paintBoardReply(node, text) { node.textContent = text; },
    settleLiveTalk() { calls.settled++; },
    window: { __bzStage() { calls.stages++; }, __bzFlow() { calls.flow++; } },
  });
  vm.runInContext(fixture, ctx);
  return { ctx, nodes, timers, calls };
}

for (const mode of ["text", "voice"]) {
  const call = ({ ctx }, isCurrent, late) => mode === "voice"
    ? ctx.streamVoiceTurn({ sessionId: "origin" }, {}, 0, 1, isCurrent, late)
    : ctx.streamTextTurn({ sessionId: "origin" }, {}, 0, isCurrent, late);

  for (const failure of ["event", "reader"]) {
    let reads = 0, release;
    const pending = new Promise((resolve, reject) => { release = failure === "event" ? resolve : reject; });
    const h = harness(response(() => ++reads === 1
      ? Promise.resolve({ value: bytes('event: text\ndata: {"t":"hello"}\n\n') })
      : pending));
    const done = call(h, () => true);
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(h.nodes.length, 1);
    assert.equal(h.nodes[0].textContent, "hello", "the live reply mounted before the failure");
    assert.equal(h.timers.size, 1);
    assert.equal(h.calls.sent[0][mode === "voice" ? "voice" : "stream"], true);
    if (failure === "event") release({ value: bytes('event: error\ndata: {"error":"failed"}\n\n') });
    else release(new Error("disconnected"));
    await assert.rejects(done, { message: failure === "event" ? "failed" : "disconnected" });

    assert.equal(h.nodes.length, 0, mode + " removed its failed live reply");
    assert.equal(h.calls.removed, 1);
    assert.equal(h.timers.size, 0, mode + " cancelled its deadline");
    if (failure === "event") assert.equal(h.calls.settled, 1);
  }

  let reads = 0;
  const frames = bytes('event: stage\ndata: {"label":"old"}\n\nevent: text\ndata: {"t":"old reply"}\n\nevent: flow\ndata: {"id":"output:old"}\n\nevent: done\ndata: {"ok":true}\n\n');
  const h = harness(response(async () => ++reads === 1 ? { value: frames } : { done: true }));
  const late = [];
  assert.equal((await call(h, () => false, late)).ok, true);
  assert.equal(h.calls.stages, 0);
  assert.equal(h.calls.flow, 0);
  assert.equal(h.nodes.length, 0);
  assert.deepEqual(late.map(({ id }) => id), ["output:old"], mode + " carries the late result back to its origin");
  assert.equal(h.timers.size, 0);
}
console.log("PASS stream-cleanup: both lanes remove failed live replies and keep stale frames off the current board");
