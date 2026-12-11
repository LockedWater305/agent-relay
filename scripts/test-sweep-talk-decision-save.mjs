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
  section("    var pendingExecute = false;", "    async function sendChatMessage()"),
  section("    function saveSlotEdit(", "    // ── Voice: optional"),
].join("\n");

for (const outcome of ["401", "network", "success", "stale"]) {
  const requests = [];
  let renders = 0, closes = 0;
  const state = { slots: { scope: "old" }, messages: [], sessionId: "one" };
  const error = { hidden: true, textContent: "", classList: { remove() { error.hidden = false; }, add() { error.hidden = true; } } };
  const input = { value: "ongoing draft", disabled: false };
  const send = { disabled: false };
  const els = { chatInput: input, chatSend: send, chatError: error };
  const ctx = vm.createContext({
    chatState: state, chatEpoch: 0, dict: { sendWhenDone: false },
    document: { getElementById: (id) => els[id] ?? null },
    setBriefEditWidth(on) { if (!on) closes++; }, renderSlotChecklist() { renders++; }, renderChatMessages() {},
    SLOT_LABELS: { scope: "Scope" }, CHAT_BASE: "/chat", activeCompanyId: () => null, selectedModel: () => null,
    fetch: (url, options) => new Promise((resolve, reject) => { requests.push({ url, options, resolve, reject }); }),
  });
  vm.runInContext(code, ctx);
  ctx.saveSlotEdit("scope", "new");
  assert.equal(requests.length, 1, "a ready editor saves through Talk");
  assert.equal(requests[0].url, "/chat");
  assert.equal(requests[0].options.credentials, "same-origin");
  assert.equal(JSON.parse(requests[0].options.body).sessionId, "one");
  assert.equal(JSON.parse(requests[0].options.body).message, 'Update: Scope is now "new".');
  assert.equal(state.slots.scope, "old", "unconfirmed edit must not appear saved");
  assert.equal(send.disabled, true);
  ctx.saveSlotEdit("scope", "second");
  assert.equal(requests.length, 1, "another edit cannot start until the pending save settles");
  if (outcome === "stale") {
    ctx.chatEpoch++;
    ctx.chatState = { slots: { scope: "other conversation" }, messages: [], sessionId: "two" };
  }

  const ok = outcome === "success" || outcome === "stale";
  if (outcome === "network") requests[0].reject(new Error("offline"));
  else requests[0].resolve({
    ok, status: ok ? 200 : 401,
    json: async () => ok ? { ok: true, slots: { scope: "new" } } : { error: "Sign in required", code: "signed_out" },
  });
  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(send.disabled, false, "the real composer guard is released on every outcome");
  assert.equal(input.value, "ongoing draft", "saving a decision never consumes the chat draft");
  if (outcome === "success") {
    assert.equal(state.slots.scope, "new");
    assert.equal(state.messages.length, 1);
    assert.equal(renders, 1);
    assert.equal(closes, 1);
    assert.equal(error.hidden, true);
  } else {
    assert.equal(state.slots.scope, "old");
    assert.equal(state.messages.length, 0);
    assert.equal(renders, 0);
    assert.equal(closes, 0);
    if (outcome === "stale") {
      assert.equal(ctx.chatState.slots.scope, "other conversation");
      assert.equal(ctx.chatState.messages.length, 0);
      assert.equal(error.hidden, true);
    } else {
      assert.equal(error.hidden, false);
      assert.match(error.textContent, /not saved/i);
      if (outcome === "401") assert.match(error.textContent, /sign in/i);
    }
  }
}
console.log("PASS decision save: only a confirmed current-conversation edit is applied");
