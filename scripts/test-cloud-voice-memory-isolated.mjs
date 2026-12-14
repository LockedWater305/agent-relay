// Isolated review fixture. Drive the real memory gate, settled reply, reader
// and final banner guard with a simulated save result and a fake speaker.
import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes as strip } from "node:module";
import { isFileRequest, isExecuteCommand, isDraftRequest, isExplicitDocumentRequest } from "../src/lib/buzzy/intent.ts";
import { extractRememberedFact, refusalReply } from "../src/lib/buzzy/remember.ts";
import { readAloud } from "../src/lib/buzzy/voiceReadout.ts";

const server = readFileSync(new URL("../src/lib/buzzy/server.ts", import.meta.url), "utf8");
function slice(start, end) {
  const a = server.indexOf(start), b = server.indexOf(end, a);
  assert.ok(a >= 0 && b > a, start);
  return server.slice(a, b);
}
const code = [
  slice("  const DRAFT_NOUN_ASK =", "  // ── Build system prompt"),
  slice("  if (memoryOnlySaveAsk) requestedDraft = false;", "  // Does this turn make"),
  slice("  let refusedSaveRequest = false;", "  if (leaksJargon(sanitizedReply))"),
  slice("  const refusedSaveTurn =", "    // response.done is left alone:"),
  "  }",
  "  return { requestedDraft, saveTurnNoDelivery, cleanReply, response, voiceIncomplete };",
].join("\n");
const fixtures = {
  isFileRequest, isExecuteCommand, isDraftRequest, isExplicitDocumentRequest, readAloud, refusalReply,
  voiceAvailable: () => true, surface: "voice", spokeThisTurn: false, turnUnreportedCalls: 0,
  renderedDocText: null, renderedDocument: null, renderedInfographic: null, renderedAudio: null, renderedImage: null,
  calTurnNoDraft: false, audioOnly: false,
  // Deliberately force the delivery flag on to exercise the final save guard,
  // even if an earlier draft request has already been cleared.
  deliversThisTurn: true, requestedDraft: true, voiceIncomplete: false, step: { kind: "go" },
  carry: false, oneState: null, goHow: "fresh",
};
const fact = "remember that my project name is Violet, I told you during this session, QA752-BDAY";
const compound = "remember that I'm vegetarian, and also draft me a payment reminder for invoice 1042";
const long = "I saved that project name. Here is a long explanation about the project. ".repeat(22) + "Do you want a reminder?";
async function play(message, { refused = false, mismatch = false } = {}) {
  const seen = [], spoken = [], frames = [];
  const rememberAttempt = extractRememberedFact(message);
  assert.ok(rememberAttempt?.ok);
  const scope = {
    ...fixtures, message, rememberAttempt, wantsLibraryFile: isFileRequest(message),
    response: {}, turnMainLedger: [],
    rememberedThisTurn: refused ? null : { key: "fixture", value: rememberAttempt.value },
    rememberRefusal: refused ? "I could not save that." : null,
    cleanReply: refused ? "WRONG: it was saved." : long,
    req: { speech: { onText: text => seen.push(text), onAudio: chunk => frames.push(chunk) } },
    async voiceCompletion(msgs, opts, sink) {
      const text = msgs[1].content;
      spoken.push(text);
      sink.onAudio("AAA=", "pcm16");
      return { usage: null, audioBytes: 2, finishReason: "stop",
        transcript: mismatch && spoken.length === 1 ? "Summary." : text };
    },
  };
  const run = new Function(...Object.keys(scope),
    strip("async function checkTurn() {\n" + code + "\n}") + "\nreturn checkTurn();");
  const got = await run(...Object.values(scope));
  assert.deepEqual(seen, [got.cleanReply]);
  assert.equal(spoken.join(""), got.cleanReply);
  assert.equal(frames.length, spoken.length);
  assert.equal(got.voiceIncomplete, mismatch);
  if (!refused) assert.ok(spoken.length > 3);
  return got;
}
test("narrated memory-only save: long answer read in full without an approval banner", async () => {
  assert.equal(isExecuteCommand(fact), true);
  const got = await play(fact);
  assert.equal(got.cleanReply, long);
  assert.equal(got.requestedDraft, false);
  assert.equal(got.saveTurnNoDelivery, true);
  assert.deepEqual(got.response, {});
});
test("a refused save speaks only the settled refusal, with no false saved prefix", async () => {
  const got = await play(fact, { refused: true });
  assert.equal(got.cleanReply, "I could not save that.");
  assert.equal(got.saveTurnNoDelivery, true);
  assert.deepEqual(got.response, {});
});
test("a separate draft ask stays eligible for approval and gets complete readback", async () => {
  const got = await play(compound);
  assert.equal(got.requestedDraft, true);
  assert.equal(got.saveTurnNoDelivery, false);
  assert.deepEqual(got.response, { draft: true });
});
test("an abridged audio transcript leaves the written memory acknowledgement whole", async () => {
  const got = await play(fact, { mismatch: true });
  assert.equal(got.cleanReply, long);
  assert.equal(got.saveTurnNoDelivery, true);
  assert.deepEqual(got.response, {});
});
