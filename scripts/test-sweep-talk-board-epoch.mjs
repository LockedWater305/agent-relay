import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import vm from "node:vm";

const source = readFileSync("public/buzzy/talk.html", "utf8");
function section(from, to) {
  const start = source.indexOf(from), end = source.indexOf(to, start + from.length);
  assert(start >= 0 && end > start, "Talk helpers moved: " + from);
  return source.slice(start, end);
}

const requests = [];
const stored = [];
const input = { value: "first", disabled: false };
const send = { disabled: false };
const state = { sessionId: null };
let board = 0;
const ctx = vm.createContext({
  chatState: state, bzAgent: null, pendingChoice: null, dict: { sendWhenDone: false },
  document: { getElementById: (id) => ({ chatInput: input, chatSend: send })[id] ?? null, querySelector: () => null },
  window: { __bzTurnStart() { board++; } },
  clearTalkClarification() {}, resetDictation() {}, localStorage: { setItem(k, v) { stored.push([k, v]); } },
  SESSIONS_BASE: "/sessions", activeCompanyId: () => null, bzTakeView: () => ({ board: "A" }), readThisBody: () => null,
  fetch: (url, options) => new Promise((resolve) => { requests.push({ url, options, resolve }); }),
});
vm.runInContext([
  section("    let chatEpoch = 0;", "    let chatState = {"),
  section("    var pendingChatSession = null;", "    // The first words said to a Zilla"),
  section("    var pendingExecute = false;", "    // ── Plan handed over from Orchestrate"),
].join("\n"), ctx);

const turn = ctx.sendChatMessage();
assert.equal(requests.length, 1, "first Send opened exactly one pending session");
assert.equal(requests[0].url, "/sessions");
assert.equal(requests[0].options.method, "POST");
assert.equal(JSON.parse(requests[0].options.body).fresh, true);
assert.equal(input.value, "", "only the submitted text is consumed");
assert.equal(send.disabled, true);

// Here the user opens a History row and starts their next draft while the old
// session creation is pending. The delayed reply owns neither of them.
ctx.advanceChatEpoch();
state.sessionId = "history";
input.value = "next draft";
requests[0].resolve({ ok: true, json: async () => ({ session: { id: "late-new-session" } }) });
await turn;

assert.equal(requests.length, 1, "a stale creation must not proceed to a chat request");
assert.equal(state.sessionId, "history", "old session creation cannot replace the visible one");
assert.deepEqual(stored, [], "old session creation cannot replace the persisted one");
assert.equal(board, 0, "old session creation cannot start a turn on the new board");
assert.equal(input.value, "next draft", "the draft typed after Send survives");
assert.equal(send.disabled, false);
console.log("PASS board epoch: delayed session creation cannot switch the board or consume the next draft");
