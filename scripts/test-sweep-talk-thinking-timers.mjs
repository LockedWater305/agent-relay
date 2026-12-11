import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import vm from "node:vm";

const source = readFileSync("public/buzzy/talk.html", "utf8");
function section(from, to) {
  const start = source.indexOf(from), end = source.indexOf(to, start + from.length);
  assert(start >= 0 && end > start, "Talk helpers moved: " + from);
  return source.slice(start, end);
}
const timers = new Set();
const requests = [];
let nextTimer = 0, indicator = null;
const input = { value: "", disabled: false };
const send = { disabled: false };
const error = { textContent: "", classList: { remove() {}, add() {} }, appendChild() {} };
const stage = { textContent: "" }, fill = { style: {} };
const container = {
  insertBefore(node) { assert.equal(indicator, null, "the previous indicator was removed"); indicator = node; node.parentNode = this; },
  removeChild(node) { assert.equal(indicator, node); indicator = null; node.parentNode = null; },
};
const els = { chatInput: input, chatSend: send, chatMessages: container, chatError: error, bzStageLabel: stage };
const state = { sessionId: "session", messages: [] };
const ctx = vm.createContext({
  document: { getElementById: (id) => els[id] ?? null, createElement: () => ({}), querySelector: () => fill },
  window: {}, chatEpoch: 0, chatState: state, dict: { sendWhenDone: false },
  bzTakeView: () => null, readThisBody: () => null, ensureChatSession: async () => state.sessionId,
  bzAgent: null, pendingChoice: null, clearTalkClarification() {},
  setChatMascot() {}, paintContext() {}, firstImageArtifact: () => null,
  renderSlotChecklist() {}, logVoiceMetrics() {}, renderChatMessages() {}, announceChatReply() {},
  setInterval(_fn, ms) { assert(ms > 0); const id = ++nextTimer; timers.add(id); return id; },
  clearInterval(id) { timers.delete(id); },
  voice: { turnSeq: 0 }, crypto: { randomUUID: () => "attempt" }, activeCompanyId: () => null,
  selectedModel: () => null, performance: { now: () => 0 }, ReadableStream,
  streamTextTurn: (body) => new Promise((resolve, reject) => { requests.push({ body, resolve, reject }); }),
});
vm.runInContext([
  section("    var chatMusicTurn = null;", "    function paintLiveMusic("),
  section("    var pendingExecute = false;", "    // ── Plan handed over from Orchestrate"),
].join("\n"), ctx);

for (const failure of [false, true, false]) {
  input.value = "hello";
  const before = requests.length;
  const turn = ctx.sendChatMessage();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(requests.length, before + 1);
  assert.equal(requests.at(-1).body.message, "hello");
  assert.equal(indicator?.id, "thinkingIndicator");
  assert.equal(timers.size, 1, "thinking clock armed during the stream");
  ctx.window.__bzStage({ label: "Working", etaMs: 500 });
  assert.equal(stage.textContent, "Working");
  assert.equal(timers.size, 2, "the stage clock is armed as well");
  if (failure) requests.at(-1).reject(new Error("offline"));
  else requests.at(-1).resolve({ ok: true, reply: "done" });
  await turn;
  assert.equal(indicator, null);
  assert.equal(timers.size, 0, "both clocks stop on success and failure");
  assert.equal(ctx.window.__bzStageTimer, null);
  assert.equal(send.disabled, false);
  if (failure) {
    assert.match(error.textContent, /connection/i);
    assert.equal(input.value, "hello");
  } else {
    assert.equal(state.messages.at(-1).content, "done");
    assert.equal(input.value, "");
  }
}
console.log("PASS thinking timers: both real clocks stop after success, disconnect, and retry");
