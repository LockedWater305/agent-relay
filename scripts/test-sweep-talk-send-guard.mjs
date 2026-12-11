import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import vm from "node:vm";

const source = readFileSync("public/buzzy/talk.html", "utf8");
const start = source.indexOf("    var pendingExecute = false;");
const end = source.indexOf("    // ── Plan handed over from Orchestrate", start);
assert(start >= 0 && end > start, "Talk composer helpers moved");
const input = { value: "hello", disabled: false };
const send = { disabled: false };
const status = { textContent: "", classList: { toggle() {} } };
const error = { textContent: "", classList: { remove() {} } };
const elements = { chatInput: input, chatSend: send, chatSendStatus: status, chatError: error };
const sessions = [];
const ctx = vm.createContext({
  document: { getElementById: (id) => elements[id] ?? null },
  chatEpoch: 0, chatState: { sessionId: null }, pendingChoice: null,
  dict: { sendWhenDone: false }, bzTakeView: () => null, readThisBody: () => null,
  ensureChatSession: () => new Promise((resolve) => { sessions.push(resolve); }),
});
vm.runInContext(source.slice(start, end), ctx);

const submitted = ctx.sendChatMessage();
assert.equal(sessions.length, 1);
assert.equal(input.value, "");
assert.equal(input.disabled, false);
assert.equal(send.disabled, true);
assert.match(status.textContent, /type your next message/i);
input.value = "next draft";
await ctx.sendChatMessage();
assert.equal(sessions.length, 1, "a second Send must not start another request");
assert.equal(input.value, "next draft", "a blocked Send must not consume text");

// The start did not get a session. Both the original and later text are
// still useful, and neither was posted to Talk.
sessions[0](null);
await submitted;
assert.equal(input.value, "hello\n\nnext draft");
assert.match(error.textContent, /nothing was sent/i);
assert.equal(send.disabled, false);
assert.equal(status.textContent, "");

for (const gate of ["dictation", "decision", "signed-out"]) {
  ctx.dict.sendWhenDone = gate === "dictation";
  ctx.briefSendInFlight = gate === "decision";
  input.disabled = gate === "signed-out";
  ctx.paintSendAvailability();
  assert.equal(send.disabled, true, gate);
  await ctx.sendChatMessage();
  assert.equal(sessions.length, 1, gate + " must not start another request");
  assert.equal(input.value, "hello\n\nnext draft");
}
console.log("PASS send-guard: duplicates and unavailable Sends leave editable drafts intact");
