import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import vm from "node:vm";

const source = readFileSync("public/buzzy/talk.html", "utf8");
function section(from, to) {
  const start = source.indexOf(from), end = source.indexOf(to, start + from.length);
  assert(start >= 0 && end > start, "Talk helpers moved: " + from);
  return source.slice(start, end);
}
const code = [
  section("    var pendingChatSession = null;", "    // The first words said to a Zilla"),
  section("    function longTurnClock(", "    function draftBodyEl()"),
  section("    var pendingExecute = false;", "    // ── Plan handed over from Orchestrate"),
].join("\n");

for (const mode of ["text", "voice"]) for (const status of [401, 402, 429]) {
  const requests = [], timers = new Set();
  const input = { value: "please help", disabled: false }, send = { disabled: false };
  const errorBox = { textContent: "", children: [], classList: { remove() {} }, appendChild(a) { this.children.push(a); } };
  let removed = 0, nextTimer = 0;
  const container = { insertBefore(node) { node.parentNode = this; }, removeChild(node) { removed++; node.parentNode = null; } };
  const elements = { chatInput: input, chatSend: send, chatMessages: container, chatError: errorBox };
  const codeName = status === 401 ? "signed_out" : "quota";
  const ctx = vm.createContext({
    document: { getElementById: (id) => elements[id] ?? null, createElement: () => ({}) },
    window: {}, chatEpoch: 0, chatState: { sessionId: "session", messages: [] },
    dict: { sendWhenDone: false }, bzAgent: null, pendingChoice: null,
    bzTakeView: () => null, readThisBody: () => null, clearTalkClarification() {},
    setChatMascot() {}, renderChatMessages() {}, announceChatReply() {},
    setTimeout() { const id = ++nextTimer; timers.add(id); return id; },
    clearTimeout(id) { timers.delete(id); },
    setInterval() { const id = ++nextTimer; timers.add(id); return id; },
    clearInterval(id) { timers.delete(id); },
    voice: { turnSeq: 0, replies: mode === "voice" }, chatMusicTurn: null,
    crypto: { randomUUID: () => "attempt" }, activeCompanyId: () => null, selectedModel: () => null,
    performance: { now: () => 0 }, AbortController, ReadableStream, getAuthHeaders: () => ({}), CHAT_BASE: "/chat",
    fetch: async (url, options) => {
      requests.push({ url, options });
      return { ok: false, status, headers: { get: () => "application/json" }, json: async () => ({ error: "specific", code: codeName }) };
    },
  });
  vm.runInContext(code, ctx);

  // Preserve the response detail at the streaming boundary and exercise the
  // actual composer with the same transport. No manually thrown UI error.
  const stream = mode === "voice" ? ctx.streamVoiceTurn : ctx.streamTextTurn;
  await assert.rejects(stream({}, {}, 0), (e) => e.status === status && e.code === codeName && e.message === "specific");
  assert.equal(timers.size, 0);
  requests.length = 0;
  await ctx.sendChatMessage();

  assert.equal(requests.length, 1, mode + " must not retry a rejected HTTP request");
  assert.equal(requests[0].url, "/chat");
  assert.equal(requests[0].options.credentials, "same-origin");
  const body = JSON.parse(requests[0].options.body);
  assert.equal(body.sessionId, "session");
  assert.equal(body.message, "please help");
  assert.equal(body[mode === "voice" ? "voice" : "stream"], true);
  assert.equal(input.value, "please help");
  assert.equal(input.disabled, status === 401);
  assert.equal(send.disabled, status === 401);
  assert.match(errorBox.textContent, status === 401 ? /sign in/i : /Honey Drops/);
  assert.equal(errorBox.children[0].href, status === 401 ? "/buzzy/landing" : "/buzzy/wallet");
  assert.equal(removed, 1, "remove the thinking indicator after the failure");
  assert.equal(timers.size, 0, "release both the stream deadline and thinking timer");
}
console.log("PASS http-errors: 401, 402, and 429 reach the right typed and spoken recovery path");
