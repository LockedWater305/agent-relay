#!/usr/bin/env node
/**
 * Regression tests for Talk's asynchronous speech ownership and diagnostic mic.
 * Run: node --test scripts/test-talk-voice-lifecycle.mjs
 * Optional TALK_CANDIDATE points to another talk.html for isolated review.
 * Only the shipped functions execute; all browser IO is deterministic and fake.
 * No browser, audio device, network, provider, dependencies or source snapshots.
 */
import { eventEndings, eventWire, writeEventBytes } from './sse-framing-fixtures.mjs';
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import test from "node:test";

const source = readFileSync(process.env.TALK_CANDIDATE ||
  new URL("../public/buzzy/talk.html", import.meta.url), "utf8");
function fn(name) {
  const match = source.match(new RegExp(`^    (?:async )?function ${name}\\([^]*?^    \\}`, "m"));
  assert.ok(match, `shipped function ${name} exists`);
  return match[0];
}
function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
async function settle() { for (let i = 0; i < 30; i++) await Promise.resolve(); }
function response(data = { ok: true, text: "spoken words" }, ok = true) {
  return { ok, status: ok ? 200 : 500, json: async () => data };
}
const ATTACHMENT_PREFLIGHT = "/api/buzzy/attachment-destination";
const ATTACHMENT_STAMP = "1780000000000." + "A".repeat(16) + "." + "A".repeat(43);
const ROTATED_STAMP = ATTACHMENT_STAMP.replaceAll("A", "B");

async function approveAttachment(request, destination, expected, returned = ATTACHMENT_STAMP) {
  assert.equal(request?.url, ATTACHMENT_PREFLIGHT);
  assert.equal(request.init.method ?? "GET", "GET");
  assert.equal(request.init.body, undefined, "no file or name sent to preflight");
  assert.deepEqual(Object.entries(request.init.headers), expected ? [["x-bz-attachment-context", expected]] : []);
  request.resolve(response({ ok: true, destination, context: returned }));
  await settle();
}
function element() {
  return { value: "", textContent: "", disabled: false, title: "", style: {}, listeners: {}, isConnected: true,
    classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
    setAttribute() {}, focus() {}, appendChild() {}, closest() { return null; },
    addEventListener(type, callback) { (this.listeners[type] ??= []).push(callback); },
  };
}
const senders = ["sendHeardTurn", "sendForTranscription"];
function speechHarness({ realSend = false, controller = true, wav = {} } = {}) {
  const requests = [], sent = [], timers = [], notes = [], rendered = [], storage = [];
  const nodes = new Map();
  const pageEvents = new Map();
  const node = (id) => { if (!nodes.has(id)) nodes.set(id, element()); return nodes.get(id); };
  const c = {
    chatNavigation: { generation: 0, pending: null, ensure: null, restore: 0, history: 0 },
    AbortController: controller ? AbortController : undefined,
    AbortSignal: { timeout: () => new AbortController().signal, any: signals => AbortSignal.any(signals) },
    voice: { mic: true, rec: null, sending: false, speaking: false, replies: false,
      note: "", speechGeneration: 0, speechRequest: null, turnSeq: 0, cutTurn: -1 },
    chatState: { sessionVerified: true, jobId: "original/job", sessionId: "original-session", boundCompanyId: "original-company",
      jobContext: { title: "Original Job" }, slots: {}, messages: [], _signedOut: false },
    document: { getElementById: node, createElement: element, querySelector: () => null, querySelectorAll: () => [],
      addEventListener() {}, removeEventListener() {} },
    window: { location: { pathname: "/buzzy/talk" }, addEventListener(type, callback) {
      const listeners = pageEvents.get(type) || [];
      listeners.push(callback); pageEvents.set(type, listeners);
    } },
    sessionStorage: { getItem: () => null },
    localStorage: { setItem: (...args) => storage.push(args), removeItem() {} },
    history: { replaceState() {} },
    fetch(url, init) { const request = deferred(); requests.push({ ...request, url, init }); return request.promise; },
    TextDecoder, btoa,
    performance: { now: () => 100 }, crypto: { randomUUID: () => "fake-id" },
    setTimeout(callback) { timers.push(callback); return timers.length; }, setInterval() { return 1; }, clearInterval() {},
    finishCapture: () => wav, jobNameFix: (s) => String(s || ""), brandName: (s) => String(s || ""),
    setAvatarState() {}, paintVoice() {},
    stageNote(text) { c.voice.note = text; notes.push(text); c.paintVoice(); },
    rearmListening() { timers.push("rearm"); }, micLog() {},
    cancelRecording() {}, preRollStop() {}, bargeDisarm() {}, dropCapture() {}, probeStop() {},
    startListening() {}, stopSpeaking() {}, saveListenPref() {}, saveVoicePref() {},
    srAvailable: () => true, voicePref: () => false, listenPref: () => false, mountAvatars() {},
    toggleVoiceReplies() {}, clipHasSpeech: () => false,
    PROBE_ON: false, capState: null,
    bzJobCtx: (s) => s, resetDraftGate() {}, setBackVisible() {}, updateChrome() {},
    restoreTranscript() {}, showRecentWork() {}, resetContextMeter() {}, setChatMascot() {},
    renderChatMessages() { rendered.push(c.chatState.messages.slice()); }, renderSlotChecklist() {},
    welcomeMessage: () => "Welcome", closeSessionsDrawer() {}, showChatScreen() {}, sessionsError() {},
    loadCompanyPaper() {}, loadSessions() {},
    activeCompanyId: () => c.chatState.boundCompanyId,
    selectedModel: () => "test-model", getAuthHeaders: () => ({}),
    pendingExecute: false, CHAT_BASE: "/chat", SESSIONS_BASE: "/sessions", paperBusy: false, paperLoad: 0, paperOperation: 0, cancelPaperOperation: null,
    paintContext() {}, logVoiceMetrics() {}, maybeSpeak() {}, renderPaper() {},
    setBriefEditWidth() {}, SLOT_LABELS: { challenge: "Challenge" },
    sendChatMessage(event, request) {
      sent.push({ jobId: c.chatState.jobId, sessionId: c.chatState.sessionId, text: node("chatInput").value });
      if (c.voice.speechRequest === request) c.voice.speechRequest = null;
    },
  };
  const names = ["chatContextSnapshot", "chatContextCurrent", "beginChatNavigation", "chatNavigationCurrent", "finishChatNavigation",
    "validChatSession", "storeChatSession", "selectChatSession", "showChatFailure", "invalidateSpeechRequest", "speechContextChanged", "beginSpeechRequest", "speechRequestCurrent", "finishSpeechRequest",
    "asrQueryString", "submitHeard", "sendHeardTurn", "sendForTranscription", "stopListening", "releaseMic", "toggleMic",
    "initVoice", "goBackToRecent", "newChatNow", "openSession", "startNewChat", "applyChatCompany", "paintVoice"];
  if (realSend) names.push("sendChatMessage", "ensureChatSession", "readThisBody", "submitPaper", "streamTextTurn", "streamVoiceTurn", "loadCompanyPaper", "loadContext", "postPaperLine", "saveSlotEdit", "submitMedia", "bytesToBase64", "readDroppedFile", "checkAuthAndEnableInput");
  if (realSend && source.includes("    function chatTerminalFrame(")) names.push("chatTerminalFrame", "releaseChatReader");
  if (realSend && source.includes("    function stoppedTalkProject(")) names.push("TalkStoppedProjectRefusal", "stoppedTalkProject");
  if (source.includes("    function keepUnsentHistoryDraft(")) names.push("keepUnsentHistoryDraft");
  if (realSend && source.includes("    function paintChatInputAvailability()")) names.push("paintChatInputAvailability");
  if (source.includes("    function invalidatePaperOperation()")) names.push("invalidatePaperOperation");
  if (source.includes("    function rememberTalkJobEntry(")) {
    names.push("activeTalkEntryMount", "rememberTalkJobEntry");
    c.talkEntryMount = c.document.getElementById("chatScreen");
  }
  runInNewContext(names.map(fn).join("\n"), c, { filename: "talk-speech-lifecycle.js" });
  const stageStart = source.indexOf("    var stagedPaper = null;");
  const stageEnd = source.indexOf('    document.getElementById("paperToggle").onclick', stageStart);
  assert.ok(stageStart >= 0 && stageEnd > stageStart, "shipped attachment picker/drop wiring");
  runInNewContext(source.slice(stageStart, stageEnd), c, { filename: "talk-file-entry.js" });
  c.initVoice();
  function start(sender = "sendForTranscription", text = "recognizer fallback") {
    c[sender](sender === "sendHeardTurn" ? text : { wav: true });
    return requests.at(-1);
  }
  return { c, requests, sent, timers, notes, node, rendered, storage, start,
    pageEvent(type) { for (const callback of pageEvents.get(type) || []) callback({ type }); },
    stop() { c.window.BeeZillaVoice.stop(); },
    openJob(id) { c.window.BeeZillaTalk.openJob(id); },
  };
}

for (const sender of senders) {
  test(`${sender}: unchanged context submits exactly once to the original conversation`, async () => {
    const h = speechHarness(); const request = h.start(sender);
    assert.equal(request.url, "/api/buzzy/transcribe?jobId=original%2Fjob&vocab=Original%20Job");
    request.resolve(response()); await settle();
    assert.deepEqual(h.sent, [{ jobId: "original/job", sessionId: "original-session", text: "spoken words" }]);
    assert.equal(h.c.voice.speechRequest, null);
  });
  for (const outcome of ["success", "failure", "bad-json", "refused"]) {
    test(`${sender}: Stop discards delayed ${outcome} without altering a new draft`, async () => {
      const h = speechHarness(); const request = h.start(sender);
      h.stop(); h.node("chatInput").value = "new typed draft";
      const notes = h.notes.length, timers = h.timers.length;
      assert.equal(request.init.signal.aborted, true);
      if (outcome === "failure") request.reject(new Error("offline"));
      else if (outcome === "bad-json") request.resolve({ ok: true, json: () => Promise.reject(new Error("bad json")) });
      else request.resolve(response(outcome === "refused" ? { ok: false, error: "refused" } : undefined));
      await settle();
      assert.deepEqual(h.sent, []);
      assert.equal(h.node("chatInput").value, "new typed draft");
      assert.equal(h.c.voice.sending, false);
      assert.equal(h.notes.length, notes, "stale callbacks do not paint errors");
      assert.equal(h.timers.length, timers, "stale callbacks do not rearm");
      assert.match(h.node("voiceStatus").textContent, /discarded.*Listen is off/i);
    });
  }
  test(`${sender}: Stop while response JSON is pending prevents late submission`, async () => {
    const h = speechHarness(); const request = h.start(sender); const body = deferred();
    request.resolve({ ok: true, json: () => body.promise }); await settle();
    h.stop(); h.c.voice.mic = true; h.node("chatInput").value = "new draft";
    body.resolve({ ok: true, text: "stale body" }); await settle();
    assert.deepEqual(h.sent, []); assert.equal(h.node("chatInput").value, "new draft");
  });
  test(`${sender}: A→B→A navigation cannot revive an old request`, async () => {
    const h = speechHarness(); const request = h.start(sender);
    h.openJob("new-job"); h.openJob("original/job");
    assert.equal(h.c.voice.sending, false);
    assert.match(h.node("voiceStatus").textContent, /discarded.*conversation changed/i);
    h.node("chatInput").value = "new conversation draft";
    request.resolve(response()); await settle();
    assert.deepEqual(h.sent, []); assert.equal(h.node("chatInput").value, "new conversation draft");
  });
  test(`${sender}: Stop→Listen on in the same job does not revive a pending request`, async () => {
    const h = speechHarness(); const request = h.start(sender);
    h.stop(); h.c.toggleMic(); request.resolve(response()); await settle();
    assert.deepEqual(h.sent, []); assert.equal(h.c.voice.mic, true);
  });
  test(`${sender}: completion checks job, session, company and context identity even outside navigation hooks`, async () => {
    for (const mutate of [
      (c) => { c.chatState.jobId = "other"; },
      (c) => { c.chatState.sessionId = "other"; },
      (c) => { c.chatState.boundCompanyId = "other"; },
      (c) => { c.chatState = { ...c.chatState }; },
    ]) {
      const h = speechHarness(); const request = h.start(sender); mutate(h.c);
      h.node("chatInput").value = "keep me"; request.resolve(response()); await settle();
      assert.deepEqual(h.sent, []); assert.equal(h.node("chatInput").value, "keep me");
      assert.equal(h.c.voice.sending, false); assert.equal(h.c.voice.speechRequest, null);
    }
  });
  test(`${sender}: older success/failure cannot clear a newer request or submit its fallback`, async () => {
    for (const failure of [false, true]) {
      for (const newFirst of [false, true]) {
        const h = speechHarness(); const old = h.start(sender, "old fallback");
        h.stop(); h.c.toggleMic(); const fresh = h.start(sender, "new fallback");
        const token = h.c.voice.speechRequest;
        const finishOld = async () => {
          if (failure) old.reject(new Error("old failure")); else old.resolve(response({ ok: true, text: "old result" }));
          await settle();
        };
        if (newFirst) { fresh.resolve(response({ ok: true, text: "new result" })); await settle(); }
        await finishOld();
        if (!newFirst) {
          assert.equal(h.c.voice.speechRequest, token); assert.equal(h.c.voice.sending, true);
          fresh.resolve(response({ ok: true, text: "new result" })); await settle();
        }
        assert.deepEqual(h.sent.map((s) => s.text), ["new result"]);
      }
    }
  });
  test(`${sender}: no AbortController still discards stale results`, async () => {
    const h = speechHarness({ controller: false }); const request = h.start(sender);
    h.stop(); h.c.toggleMic(); request.resolve(response()); await settle(); assert.deepEqual(h.sent, []);
  });
  test(`${sender}: a late caller cannot start a request while Listen is off`, () => {
    const h = speechHarness(); h.stop(); h.start(sender);
    assert.equal(h.requests.length, 0); assert.deepEqual(h.sent, []);
  });
}

test("a superseded request is aborted and cannot clear the direct replacement", async () => {
  const h = speechHarness(); const old = h.start(); const fresh = h.start();
  assert.equal(old.init.signal.aborted, true);
  old.resolve(response()); await settle(); assert.equal(h.c.voice.sending, true); assert.deepEqual(h.sent, []);
  fresh.resolve(response({ ok: true, text: "fresh" })); await settle(); assert.equal(h.sent[0].text, "fresh");
});
test("recognized text without a clip still submits only in a live Listen session", () => {
  const h = speechHarness({ wav: null }); h.start("sendHeardTurn", "no clip fallback");
  assert.equal(h.requests.length, 0); assert.equal(h.sent[0].text, "no clip fallback");
  h.stop(); h.start("sendHeardTurn", "do not send"); assert.equal(h.sent.length, 1);
});
test("active transcriber failures keep the existing fallback/error behavior and relinquish ownership", async () => {
  const sr = speechHarness(); sr.start("sendHeardTurn").reject(new Error("offline")); await settle();
  assert.equal(sr.sent[0].text, "recognizer fallback");
  for (const failure of ["offline", "refused", "empty"]) {
    const h = speechHarness(); const request = h.start();
    if (failure === "offline") request.reject(new Error("offline"));
    else request.resolve(response(failure === "refused" ? { ok: false, error: "refused" } : { ok: true, text: "" }));
    await settle(); assert.deepEqual(h.sent, []); assert.equal(h.c.voice.speechRequest, null);
    assert.equal(h.c.voice.sending, false); assert.equal(h.timers.at(-1), "rearm");
  }
});

for (const navigate of ["goBackToRecent", "newChatNow", "company", "openSession", "startNewChat"]) {
  test(`${navigate}: real navigation revokes pending speech at intent and async commit`, async () => {
    const h = speechHarness(); const pending = h.start();
    if (navigate === "company") h.c.applyChatCompany({ id: "new-company", name: "New company" });
    else if (navigate === "openSession") h.c.openSession({ id: "next-session" });
    else h.c[navigate]();
    assert.equal(pending.init.signal.aborted, true);
    pending.resolve(response()); await settle(); assert.deepEqual(h.sent, []);
    if (navigate === "openSession" || navigate === "startNewChat" || navigate === "newChatNow") {
      const navigation = h.requests[1]; const during = h.start();
      const session = { id: "next-session", companyId: "original-company", jobId: navigate === "startNewChat" ? "original/job" : null };
      navigation.resolve(response(navigate === "openSession" ? { messages: [], session } : { session }));
      await settle(); assert.equal(during.init.signal.aborted, true);
      during.resolve(response()); await settle(); assert.deepEqual(h.sent, []);
    }
  });
}

for (const sender of senders) {
  for (const action of ["stop", "job", "same-job"]) {
    test(`${sender}: ${action} during chat-session creation cannot retarget speech or install the old session`, async () => {
      const h = speechHarness({ realSend: true }); h.c.chatState.sessionId = null;
      h.start(sender).resolve(response()); await settle();
      assert.equal(h.requests[1].url, "/sessions");
      if (action === "stop") { h.stop(); h.c.toggleMic(); }
      else h.openJob(action === "job" ? "new-job" : "original/job");
      h.node("chatInput").value = "new draft";
      h.requests[1].resolve(response({ session: { id: "stale-created-session", companyId: "original-company" } }));
      await settle();
      assert.equal(h.c.chatState.sessionId, null);
      assert.equal(h.node("chatInput").value, "new draft");
      assert.equal(h.requests.length, 2, "no chat/paper POST after cancellation");
      assert.equal(h.storage.length, 0, "stale session not persisted");
    });
  }
  test(`${sender}: a newly created session continues the same spoken turn to the chat POST`, async () => {
    const h = speechHarness({ realSend: true }); h.c.chatState.sessionId = null;
    h.start(sender).resolve(response()); await settle();
    h.requests[1].resolve(response({ session: { id: "created-session", jobId: "original/job", companyId: "original-company" } }));
    await settle(); const chat = h.requests[2]; assert.equal(chat.url, "/chat");
    const body = JSON.parse(chat.init.body);
    assert.equal(body.jobId, "original/job"); assert.equal(body.sessionId, "created-session");
    assert.equal(body.message, "spoken words"); assert.equal(h.c.voice.speechRequest, null);
    chat.resolve(response({ ok: true, reply: "done" })); await settle();
    assert.equal(h.c.voice.sending, false);
  });
}

test("typed Send still accepts its DOM event without requiring a speech token", async () => {
  const h = speechHarness({ realSend: true }); h.c.voice.mic = false;
  h.node("chatInput").value = "typed words";
  const task = h.c.sendChatMessage({ type: "click" }); await settle();
  assert.equal(h.requests[0].url, "/chat");
  assert.equal(JSON.parse(h.requests[0].init.body).message, "typed words");
  h.requests[0].resolve(response({ ok: true, reply: "done" })); await task;
});
test("speech 'read this' handoff cannot submit a paper after Stop during session creation", async () => {
  const h = speechHarness({ realSend: true }); h.c.chatState.sessionId = null;
  h.start().resolve(response({ ok: true, text: "read this: original paper words" })); await settle();
  assert.equal(h.requests[1].url, "/sessions"); h.stop(); h.openJob("new-job");
  h.node("chatInput").value = "keep this";
  h.requests[1].resolve(response({ session: { id: "old-session" } })); await settle();
  assert.equal(h.requests.length, 2); assert.equal(h.c.chatState.sessionId, null);
  assert.equal(h.node("chatInput").value, "keep this"); assert.equal(h.c.paperBusy, false);
});
test("uncanceled speech 'read this' continues to the original paper POST", async () => {
  const h = speechHarness({ realSend: true }); h.c.chatState.sessionId = null;
  h.start().resolve(response({ ok: true, text: "read this: paper words" })); await settle();
  h.requests[1].resolve(response({ session: { id: "created-session", jobId: "original/job", companyId: "original-company" } })); await settle();
  await approveAttachment(h.requests[2], "server");
  assert.equal(h.requests[3].url, "/api/buzzy/papers");
  const body = JSON.parse(h.requests[3].init.body);
  assert.equal(body.jobId, "original/job"); assert.equal(body.sessionId, "created-session");
  assert.equal(body.text, "paper words");
  h.requests[3].resolve(response({ paper: {}, reply: "done" })); await settle();
  assert.equal(h.c.paperBusy, false); assert.equal(h.c.voice.speechRequest, null);
});

test("Stop before paper preflight resolves cannot POST captured spoken words", async () => {
  const h = speechHarness({ realSend: true });
  h.start().resolve(response({ ok: true, text: "read this: synthetic cancelable text" })); await settle();
  assert.equal(h.requests[1]?.url, ATTACHMENT_PREFLIGHT);
  h.stop();
  h.node("chatInput").value = "new unsent draft";
  await approveAttachment(h.requests[1], "server");
  assert.equal(h.requests.length, 2, "only the transcription and file-free policy check");
  assert.equal(h.requests[1].init.signal?.aborted, true, "Stop aborts pending preflight transport");
  assert.equal(h.c.chatState.messages.length, 0);
  assert.equal(h.node("chatInput").value, "new unsent draft");
  assert.equal(h.c.paperBusy, false);
});

function stream() {
  const tracks = [0, 1].map(() => ({ stops: 0, stop() { this.stops++; } }));
  return { tracks, getTracks: () => tracks };
}
function probeHarness({ on = true, mic = true, syncError = false } = {}) {
  const requests = [], rings = [];
  const c = { PROBE_ON: on, voice: { mic, probeStream: null, probeAcquiring: null, probeGaveUp: false },
    navigator: { mediaDevices: { getUserMedia(options) {
      if (syncError) throw new Error("sync failure");
      const request = deferred(); requests.push({ ...request, options }); return request.promise;
    } } },
    probeRingStart() { rings.push(c.voice.probeStream); }, probeRingStop() {}, aecSettings: () => ({ ec: false }),
  };
  runInNewContext(["probeStart", "probeStop"].map(fn).join("\n"), c);
  return { c, requests, rings };
}
test("probe is opt-in, Listen-only, and absent getUserMedia is harmless", () => {
  for (const options of [{ on: false }, { mic: false }]) {
    const h = probeHarness(options); h.c.probeStart(); assert.equal(h.requests.length, 0);
  }
  const h = probeHarness(); h.c.navigator.mediaDevices = null; h.c.probeStart(); assert.equal(h.requests.length, 0);
});
test("multiple pending probe starts share one acquisition and Stop releases every track", async () => {
  const h = probeHarness(); h.c.probeStart(); h.c.probeStart(); h.c.probeStart();
  assert.equal(h.requests.length, 1);
  assert.deepEqual(JSON.parse(JSON.stringify(h.requests[0].options)), {
    audio: { channelCount: 1, echoCancellation: false, noiseSuppression: false, autoGainControl: false },
  });
  const s = stream(); h.requests[0].resolve(s); await settle();
  assert.equal(h.c.voice.probeStream, s); assert.equal(h.c.voice.probeAcquiring, null);
  h.c.probeStart(); assert.equal(h.requests.length, 1);
  h.c.voice.mic = false; h.c.probeStop(); h.c.probeStop();
  assert.deepEqual(s.tracks.map((t) => t.stops), [1, 1]); assert.equal(h.c.voice.probeStream, null);
});
test("probe Stop before permission resolves releases the late stream without starting a ring", async () => {
  const h = probeHarness(); h.c.probeStart(); h.c.voice.mic = false; h.c.probeStop();
  const s = stream(); h.requests[0].resolve(s); await settle();
  assert.deepEqual(s.tracks.map((t) => t.stops), [1, 1]); assert.equal(h.rings.length, 0);
  assert.equal(h.c.voice.probeStream, null); assert.equal(h.c.voice.probeAcquiring, null);
});
test("probe rapid off/on releases obsolete streams in either resolution order", async () => {
  for (const order of [[0, 1], [1, 0]]) {
    const h = probeHarness(); h.c.probeStart(); h.c.probeStop(); h.c.probeStart(); h.c.probeStart();
    assert.equal(h.requests.length, 2); const streams = [stream(), stream()];
    for (const index of order) { h.requests[index].resolve(streams[index]); await settle(); }
    assert.equal(h.c.voice.probeStream, streams[1]); assert.equal(h.rings.length, 1);
    assert.deepEqual(streams[0].tracks.map((t) => t.stops), [1, 1]);
    assert.deepEqual(streams[1].tracks.map((t) => t.stops), [0, 0]);
    h.c.probeStop(); assert.deepEqual(streams[1].tracks.map((t) => t.stops), [1, 1]);
  }
});
test("obsolete probe rejection cannot poison a new session or clear its pending request", async () => {
  for (const newFirst of [false, true]) {
    const h = probeHarness(); h.c.probeStart(); h.c.probeStop(); h.c.probeStart();
    const token = h.c.voice.probeAcquiring; const s = stream();
    if (newFirst) { h.requests[1].resolve(s); await settle(); }
    h.requests[0].reject(new Error("obsolete denial")); await settle();
    assert.equal(h.c.voice.probeGaveUp, false); assert.equal(h.c.voice.probeErr || null, null);
    if (!newFirst) {
      assert.equal(h.c.voice.probeAcquiring, token);
      h.requests[1].resolve(s); await settle();
    }
    assert.equal(h.c.voice.probeStream, s); h.c.probeStop();
  }
});
test("current probe denial is one attempt per session, and Stop permits a fresh attempt", async () => {
  const h = probeHarness(); h.c.probeStart(); h.requests[0].reject(new Error("denied")); await settle();
  assert.equal(h.c.voice.probeAcquiring, null); assert.equal(h.c.voice.probeGaveUp, true);
  h.c.probeStart(); assert.equal(h.requests.length, 1);
  h.c.probeStop(); h.c.probeStart(); assert.equal(h.requests.length, 2);
  const s = stream(); h.requests[1].resolve(s); await settle(); h.c.probeStop();
  assert.deepEqual(s.tracks.map((t) => t.stops), [1, 1]);
});
test("synchronous probe permission failure relinquishes the acquisition token", () => {
  const h = probeHarness({ syncError: true }); assert.doesNotThrow(() => h.c.probeStart());
  assert.equal(h.c.voice.probeAcquiring, null); assert.equal(h.c.voice.probeGaveUp, true);
  h.c.probeStop(); assert.equal(h.c.voice.probeGaveUp, false);
});


test("successful recognized submission clears a prior cancellation note", async () => {
  const h = speechHarness(); h.c.voice.note = "Pending speech discarded";
  h.start("sendHeardTurn").resolve(response()); await settle();
  assert.equal(h.c.voice.note, "");
  assert.match(h.node("voiceStatus").textContent, /^Listening/);
});
test("terminal speech paper commands release ownership and busy state without posting", async () => {
  for (const reason of ["empty", "no-company", "paper-busy"]) {
    const h = speechHarness({ realSend: true });
    if (reason === "no-company") h.c.chatState.boundCompanyId = null;
    if (reason === "paper-busy") h.c.paperBusy = true;
    h.start().resolve(response({ ok: true, text: reason === "empty" ? "read this" : "read this: words" }));
    await settle();
    assert.equal(h.requests.length, 1); assert.equal(h.c.voice.speechRequest, null);
    assert.equal(h.c.voice.sending, false); assert.equal(h.timers.at(-1), "rearm");
  }
});

// Session selection also owns a turn already past transcription. These use
// the actual sender/navigation code, not a fabricated disabled-input state.
for (const selection of ["startNewChat", "openSession"]) {
  test(`${selection}: failed selection during a live turn leaves composer usable and ignores stale reply`, async () => {
    const h = speechHarness({ realSend: true });
    h.c.voice.mic = false;
    h.node("chatInput").value = "original question";
    const sending = h.c.sendChatMessage(); await settle();
    assert.equal(h.node("chatInput").disabled, true);
    assert.equal(h.node("chatSend").disabled, true);
    const selecting = selection === "openSession" ? h.c.openSession({ id: "other-session" }) : h.c.startNewChat();
    h.requests[1].resolve(response({ error: "offline" }, false)); await selecting;
    assert.equal(h.node("chatInput").disabled, false);
    assert.equal(h.node("chatSend").disabled, false);
    h.node("chatInput").value = "new draft retained";
    h.requests[0].resolve(response({ ok: true, reply: "obsolete reply" })); await sending;
    assert.equal(h.node("chatInput").value, "new draft retained");
    assert.equal(h.node("chatInput").disabled, false);
    assert.equal(h.node("chatSend").disabled, false);
    assert.equal(h.c.chatState.sessionId, "original-session");
    assert.equal(h.c.chatState.messages.some(m => m.content === "obsolete reply"), false);
  });
}

test("failed selection relinquishes voice turn busy state without stopping Listen", async () => {
  const h = speechHarness({ realSend: true });
  h.start().resolve(response()); await settle();
  assert.equal(h.c.voice.sending, true);
  const selecting = h.c.startNewChat();
  assert.equal(h.c.voice.sending, false);
  assert.equal(h.c.voice.mic, true);
  h.requests[2].resolve(response({ error: "offline" }, false)); await selecting;
  h.requests[1].resolve(response({ ok: true, reply: "obsolete voice reply" })); await settle();
  assert.equal(h.c.voice.sending, false);
  assert.equal(h.c.voice.mic, true);
  assert.equal(h.node("chatSend").disabled, false);
});

test("failed ensure keeps typed text and never starts a chat POST", async () => {
  const h = speechHarness({ realSend: true }); h.c.chatState.sessionId = null;
  h.node("chatInput").value = "unsent draft";
  const sending = h.c.sendChatMessage();
  h.requests[0].resolve(response({ error: "offline" }, false)); await sending;
  assert.equal(h.requests.length, 1);
  assert.equal(h.node("chatInput").value, "unsent draft");
  assert.equal(h.c.chatState.sessionId, null);
});

for (const lane of ["streamTextTurn", "streamVoiceTurn"]) {
  test(`${lane}: late stream chunks are cancelled without painting the newly selected conversation`, async () => {
    const h = speechHarness({ realSend: true }); const chunk = deferred(); let cancelled = 0;
    const task = h.c[lane]({}, {}, 0, 1);
    h.requests[0].resolve({ ok: true, headers: new Headers({ "content-type": "text/event-stream" }),
      body: { getReader: () => ({ read: () => chunk.promise, cancel: async () => { cancelled++; } }) } });
    await settle();
    h.c.goBackToRecent();
    const before = h.c.chatState.messages.slice();
    chunk.resolve({ done: false, value: new TextEncoder().encode('event: text\ndata: {"t":"stale words"}\n\n') });
    assert.equal(await task, null);
    assert.equal(cancelled, 1);
    assert.deepEqual(h.c.chatState.messages, before);
    assert.equal(h.rendered.length, 0);
  });
}

test("a company paper cannot retarget a selected empty session to its old job", async () => {
  const h = speechHarness({ realSend: true }); h.c.chatState.jobId = null;
  h.c.loadCompanyPaper("original-company");
  h.requests[0].resolve(response({ paper: { id: "old-paper", companyId: "original-company", jobId: "old-paper-job" } })); await settle();
  assert.equal(h.c.chatState.jobId, null);
  assert.equal(h.c.chatState.sessionId, "original-session");
});

test("an older context-meter response cannot paint a newer conversation", async () => {
  const h = speechHarness({ realSend: true }); const painted = [];
  h.c.paintContext = value => painted.push(value);
  h.c.loadContext(); h.c.goBackToRecent();
  h.requests[0].resolve(response({ ok: true, context: { pct: 90 } })); await settle();
  assert.deepEqual(painted, []);
});

test("repeated typed Send while ensure is pending submits exactly one turn", async () => {
  const h = speechHarness({ realSend: true }); h.c.voice.mic = false; h.c.chatState.sessionId = null;
  h.node("chatInput").value = "one question";
  const first = h.c.sendChatMessage(), repeated = h.c.sendChatMessage();
  assert.equal(h.requests.length, 1);
  h.requests[0].resolve(response({ session: { id: "created-session", jobId: "original/job", companyId: "original-company" } })); await settle();
  assert.equal(h.requests.length, 2, "one session POST and one chat POST");
  assert.equal(h.c.chatState.messages.filter(m => m.role === "user").length, 1);
  h.requests[1].resolve(response({ ok: true, reply: "one reply" })); await Promise.all([first, repeated]);
  assert.equal(h.c.chatState.messages.filter(m => m.content === "one reply").length, 1);
});

test("an unverified reload pointer cannot send before transcript metadata arrives", async () => {
  const h = speechHarness({ realSend: true }); h.c.chatState.sessionVerified = false;
  h.node("chatInput").value = "wait for metadata";
  await h.c.sendChatMessage();
  assert.equal(h.requests.length, 0);
  assert.equal(h.node("chatInput").value, "wait for metadata");
  assert.equal(h.c.chatState.messages.length, 0);
});

for (const outcome of ["response", "json", "error"]) {
  test(`paper POST late ${outcome} cannot change a new chat or clear its active paper operation`, async () => {
    const h = speechHarness({ realSend: true }); const body = deferred();
    const original = h.c.submitPaper({ text: "original paper" }); await settle();
    await approveAttachment(h.requests[0], "server");
    const oldPost = h.requests[1];
    assert.equal(oldPost.url, "/api/buzzy/papers");
    if (outcome === "json") { oldPost.resolve({ ok: true, status: 200, json: () => body.promise }); await settle(); }
    const selected = h.c.newChatNow();
    h.requests[2].resolve(response({ session: { id: "new-session", jobId: null, companyId: "original-company" } })); await selected;
    const next = h.c.submitPaper({ text: "new paper" }); await settle();
    await approveAttachment(h.requests[3], "server");
    const currentPost = h.requests[4];
    assert.equal(currentPost.url, "/api/buzzy/papers");
    assert.equal(h.c.paperBusy, true);
    const data = { paper: { id: "old-paper", jobId: "old-job", companyId: "original-company" }, reply: "obsolete paper reply" };
    if (outcome === "json") body.resolve(data);
    else if (outcome === "error") oldPost.reject(new Error("offline"));
    else oldPost.resolve(response(data));
    await original;
    assert.equal(h.c.chatState.jobId, null);
    assert.equal(h.c.chatState.sessionId, "new-session");
    assert.equal(h.c.chatState.messages.some(m => m.content === "obsolete paper reply"), false);
    assert.equal(h.c.paperBusy, true, "old finally cannot release the new operation");
    currentPost.resolve(response({ paper: { id: "new-paper", jobId: "new-job" }, reply: "new paper reply" })); await next;
    assert.equal(h.c.chatState.jobId, "new-job"); assert.equal(h.c.paperBusy, false);
  });
}

test("late paper edit response cannot restore the old paper after selection", async () => {
  const h = speechHarness({ realSend: true }); const painted = [];
  h.c.chatState.paper = { id: "old-paper" }; h.c.renderPaper = paper => painted.push(paper);
  h.c.postPaperLine("line", "edit", "changed");
  h.c.goBackToRecent(); const before = painted.length;
  h.requests[0].resolve(response({ paper: { id: "old-paper" } })); await settle();
  assert.equal(painted.length, before); assert.equal(h.c.paperBusy, false);
});

test("late slot edit cannot overwrite new slots or enable a new pending selection", async () => {
  const h = speechHarness({ realSend: true });
  h.c.saveSlotEdit("challenge", "old edit");
  const next = h.c.newChatNow();
  assert.equal(h.node("chatSend").disabled, true);
  h.requests[0].resolve(response({ ok: true, slots: { challenge: "obsolete result" } })); await settle();
  assert.notEqual(h.c.chatState.slots.challenge, "obsolete result");
  assert.equal(h.node("chatSend").disabled, true, "old finally cannot unlock pending selection");
  h.requests[1].resolve(response({ session: { id: "new-session", jobId: null, companyId: "original-company" } })); await next;
  assert.deepEqual(Object.keys(h.c.chatState.slots), []);
});

for (const failure of [false, true]) {
  test(`late media upload ${failure ? 'failure' : 'success'} cannot append to another conversation`, async () => {
    const h = speechHarness({ realSend: true });
    const file = { name: "old-file.png", type: "image/png", size: 2 };
    stageFile(h, "Chooser", file);
    assert.equal(h.requests.length, 0);
    const uploading = h.node("paperRead").onclick(); await settle();
    await approveAttachment(h.requests[0], "device");
    await approveAttachment(h.requests[1], "device", ATTACHMENT_STAMP);
    const oldPost = h.requests[2];
    assert.equal(oldPost.url, "/api/buzzy/talk-attachments/assets");
    assert.equal(oldPost.init.headers["x-bz-attachment-context"], ATTACHMENT_STAMP);
    assert.equal(oldPost.init.headers["x-bz-path"], file.name);
    assert.equal(oldPost.init.body, file);
    h.c.goBackToRecent();
    if (failure) oldPost.reject(new Error("offline"));
    else oldPost.resolve(response({ ok: true, id: "old-asset", bytes: 2 }));
    await uploading;
    assert.equal(h.c.chatState.messages.length, 0);
  });
}

test("failed selection removes only the interrupted turn's visible busy nodes", async () => {
  const h = speechHarness({ realSend: true }); h.c.voice.mic = false;
  h.node("chatInput").value = "original turn";
  const first = h.c.sendChatMessage(); await settle();
  const removed = [];
  h.c.document.querySelectorAll = selector => {
    assert.equal(selector, "#thinkingIndicator, #chatMessages .streaming");
    return [{ remove: () => removed.push("old spinner") }, { remove: () => removed.push("old partial reply") }];
  };
  const selecting = h.c.startNewChat();
  assert.deepEqual(removed, ["old spinner", "old partial reply"]);
  h.requests[1].resolve(response({ error: "offline" }, false)); await selecting;
  h.node("chatInput").value = "new turn";
  h.c.document.querySelectorAll = () => [{ remove: () => removed.push("new spinner") }];
  const next = h.c.sendChatMessage(); await settle();
  h.requests[0].resolve(response({ ok: true, reply: "obsolete reply" })); await first;
  assert.deepEqual(removed, ["old spinner", "old partial reply"]);
  assert.equal(h.node("chatSend").disabled, true);
  h.requests[2].resolve(response({ ok: true, reply: "current reply" })); await next;
});

function stageFile(h, entry, file) {
  if (entry === "Chooser") {
    const input = h.node("paperFile");
    input.files = [file];
    for (const callback of input.listeners.change) callback.call(input);
  } else {
    let prevented = false;
    for (const callback of h.node("paperDrop").listeners.drop) {
      callback({ preventDefault() { prevented = true; }, dataTransfer: { files: [file] } });
    }
    assert.equal(prevented, true, "native drop must not open the file on its own");
  }
}
function mockTalkShell(h, { wrapped = true } = {}) {
  const mount = h.node("paperDrop");
  const current = { active: wrapped, cache: wrapped };
  const shell = { busy: false, navigationEpoch: 0 };
  h.c.window.BeeZillaShell = shell;
  h.c.document.body = { contains: node => node === mount };
  h.c.document.getElementById = id => {
    if (id === "bzPage") return current.active ? { contains: node => node === mount } : null;
    if (id === "bzPageCache") return current.cache ? h.node(id) : null;
    return h.node(id);
  };
  return { mount, current, shell };
}
for (const entry of ["Chooser", "Drop"]) {
  for (const outcome of ["load", "error"]) {
    test(`${entry}: FileReader ${outcome} after New chat cannot submit old text or paint an old error`, async () => {
      const h = speechHarness({ realSend: true }); const readers = [];
      h.c.FileReader = class { constructor() { readers.push(this); } readAsText() {} };
      stageFile(h, entry, { name: "old-conversation.txt", type: "text/plain", size: 12 });
      assert.equal(readers.length, 0); assert.equal(h.requests.length, 0);
      assert.match(h.node("paperNote").textContent, /Not sent/);
      const reading = h.node("paperRead").onclick(); await settle();
      await approveAttachment(h.requests[0], "device");
      assert.equal(readers.length, 1);
      const selecting = h.c.newChatNow();
      assert.equal(h.requests[1].url, "/sessions");
      h.requests[1].resolve(response({ session: { id: "new-session", jobId: null, companyId: "original-company" } })); await selecting;
      h.node("paperNote").textContent = "new conversation note";
      if (outcome === "load") { readers[0].result = "old-only text"; readers[0].onload(); }
      else readers[0].onerror();
      await reading; await settle();
      assert.equal(h.requests.length, 2, "only the initial preflight and New chat; no old attachment POST");
      assert.equal(h.node("paperNote").textContent, "new conversation note");
      assert.equal(h.c.chatState.messages.length, 0);
    });
  }
}

test("Read: hosted confirmation reads the selected file only on the second click", async () => {
  const h = speechHarness({ realSend: true }); const readers = [];
  h.c.FileReader = class { constructor() { readers.push(this); } readAsText() {} };
  const file = { name: "current.txt", type: "text/plain", size: 12 };
  stageFile(h, "Chooser", file);
  assert.equal(h.requests.length, 0);
  const preparing = h.node("paperRead").onclick(); await settle();
  await approveAttachment(h.requests[0], "server");
  await preparing;
  assert.equal(readers.length, 0);
  assert.equal(h.requests.length, 1);
  assert.match(h.node("paperRead").textContent, /Send file to BeeZilla/);
  const reading = h.node("paperRead").onclick(); await settle();
  await approveAttachment(h.requests[1], "server", ATTACHMENT_STAMP);
  assert.equal(readers.length, 1);
  readers[0].result = "current-only text"; readers[0].onload(); await settle();
  await approveAttachment(h.requests[2], "server", ATTACHMENT_STAMP);
  assert.equal(h.requests.length, 4);
  const post = h.requests[3];
  assert.equal(post.url, "/api/buzzy/talk-attachments/papers");
  assert.equal(post.init.headers["x-bz-attachment-context"], ATTACHMENT_STAMP);
  assert.equal(JSON.parse(post.init.body).filename, file.name);
  assert.equal(JSON.parse(post.init.body).text, "current-only text");
  post.resolve(response({ paper: {}, reply: "read" })); await reading;
  assert.equal(h.c.paperBusy, false);
});

test("account/session rotation at confirm or final recheck cannot send PDF/text or its name", async () => {
  for (const cutoff of ["confirm", "final"]) {
    const h = speechHarness({ realSend: true }); const readers = [];
    h.c.FileReader = class {
      constructor() { readers.push(this); }
      readAsText() { this.kind = "text"; }
      readAsArrayBuffer() { this.kind = "binary"; }
    };
    const file = cutoff === "confirm"
      ? { name: "held.txt", type: "text/plain", size: 10 }
      : { name: "held.pdf", type: "application/pdf", size: 3 };
    stageFile(h, "Drop", file);
    const preparing = h.node("paperRead").onclick(); await settle();
    await approveAttachment(h.requests[0], "server"); await preparing;
    const reading = h.node("paperRead").onclick(); await settle();
    if (cutoff === "confirm") {
      await approveAttachment(h.requests[1], "server", ATTACHMENT_STAMP, ROTATED_STAMP);
      assert.equal(readers.length, 0);
    } else {
      await approveAttachment(h.requests[1], "server", ATTACHMENT_STAMP);
      assert.equal(readers.length, 1);
      assert.equal(readers[0].kind, "binary");
      readers[0].result = new Uint8Array([65, 66, 67]).buffer; readers[0].onload(); await settle();
      await approveAttachment(h.requests[2], "server", ATTACHMENT_STAMP, ROTATED_STAMP);
    }
    await reading;
    assert(h.requests.every(request => request.url === ATTACHMENT_PREFLIGHT && !request.init.body));
    assert.equal(h.c.stagedPaper, null, "the file must be selected again under the new session");
    assert.equal(h.c.chatState.messages.length, 0);
  }
});

test("first hosted refusal never starts FileReader or falls back to the legacy paper route", async () => {
  for (const denial of ["Local Only", "invalid response", "unreachable"]) {
    const h = speechHarness({ realSend: true }); let readAttempts = 0;
    h.c.FileReader = class { constructor() { readAttempts++; } readAsText() {} };
    stageFile(h, "Drop", { name: "private.txt", type: "text/plain", size: 10 });
    assert.equal(h.requests.length, 0);
    const reading = h.node("paperRead").onclick(); await settle();
    const preflight = h.requests[0];
    assert.equal(preflight.url, ATTACHMENT_PREFLIGHT);
    assert.equal(preflight.init.body, undefined);
    assert.deepEqual(Object.keys(preflight.init.headers), []);
    if (denial === "unreachable") preflight.reject(new Error("offline"));
    else if (denial === "invalid response") preflight.resolve({ ok: true, json: async () => null });
    else preflight.resolve({ ok: false, status: 403, json: async () => ({ ok: false, error: "Local Only is on." }) });
    await reading;
    assert.equal(h.requests.length, 1);
    assert.equal(readAttempts, 0);
    assert.equal(h.c.chatState.messages.length, 0);
    assert.doesNotMatch(h.node("paperRead").textContent, /Send file to BeeZilla/);
  }
});

test("hard-loaded Talk with installed shell stages and uploads without a pre-existing wrapper", async () => {
  const h = speechHarness({ realSend: true });
  mockTalkShell(h, { wrapped: false });
  const file = { name: "cold-native.png", type: "image/png", size: 2 };
  stageFile(h, "Drop", file);
  assert.match(h.node("paperNote").textContent, /Not sent/);
  assert.equal(h.requests.length, 0);
  const reading = h.node("paperRead").onclick(); await settle();
  await approveAttachment(h.requests[0], "device");
  await approveAttachment(h.requests[1], "device", ATTACHMENT_STAMP);
  const post = h.requests[2];
  assert.equal(post.url, "/api/buzzy/talk-attachments/assets");
  assert.equal(post.init.body, file);
  post.resolve(response({ ok: true, id: "native-asset" })); await reading;
  assert.equal(h.c.stagedPaper, null);
});

test("cached Talk, superseded navigation and pagehide retire staged paper before final transfer", async () => {
  for (const departure of ["cached", "superseded", "pagehide"]) {
    const h = speechHarness({ realSend: true }); const readers = [];
    const { mount, current, shell } = mockTalkShell(h);
    h.c.FileReader = class { constructor() { readers.push(this); } readAsText() {} };
    stageFile(h, "Drop", { name: "held.txt", type: "text/plain", size: 10 });
    const preparing = h.node("paperRead").onclick(); await settle();
    await approveAttachment(h.requests[0], "server"); await preparing;
    const reading = h.node("paperRead").onclick(); await settle();
    await approveAttachment(h.requests[1], "server", ATTACHMENT_STAMP);
    readers[0].result = "do not send after leave"; readers[0].onload(); await settle();
    assert.equal(h.requests.length, 3);
    if (departure === "cached") {
      assert.equal(mount.bzBeforeLeave(), true, "attachment does not block shell navigation");
      current.active = false; h.c.window.location.pathname = "/buzzy/library"; shell.navigationEpoch++;
    } else if (departure === "superseded") {
      shell.navigationEpoch += 2;
    } else {
      h.pageEvent("pagehide");
    }
    await approveAttachment(h.requests[2], "server", ATTACHMENT_STAMP);
    await reading;
    assert.equal(h.requests.length, 3);
    assert(h.requests.every(request => request.url === ATTACHMENT_PREFLIGHT && !request.init.body));
    assert.equal(h.c.chatState.messages.length, 0);
    assert.equal(h.c.stagedPaper, null);
    assert.equal(h.c.voice.mic, true, "leaving attachment flow does not stop Listen");
  }
});

test("an admitted paper reply whose body resolves after soft leave cannot paint hidden Talk", async () => {
  const h = speechHarness({ realSend: true }); const readers = [], painted = [];
  const { mount, current, shell } = mockTalkShell(h);
  h.c.FileReader = class { constructor() { readers.push(this); } readAsText() {} };
  h.c.renderPaper = paper => painted.push(paper);
  stageFile(h, "Drop", { name: "held.txt", type: "text/plain", size: 10 });
  const reading = h.node("paperRead").onclick(); await settle();
  await approveAttachment(h.requests[0], "device");
  readers[0].result = "synthetic data"; readers[0].onload(); await settle();
  await approveAttachment(h.requests[1], "device", ATTACHMENT_STAMP);
  const post = h.requests[2], body = deferred();
  assert.equal(post.url, "/api/buzzy/talk-attachments/papers");
  post.resolve({ ok: true, status: 200, json: () => body.promise }); await settle();
  const before = h.c.chatState.messages.length;
  assert.equal(mount.bzBeforeLeave(), true);
  current.active = false; h.c.window.location.pathname = "/buzzy/library"; shell.navigationEpoch++;
  body.resolve({ paper: { id: "placeholder", jobId: "obsolete-job" }, reply: "obsolete document reply" });
  await reading;
  assert.deepEqual(painted, []);
  assert.equal(h.c.chatState.messages.length, before);
  assert.equal(h.c.chatState.jobId, "original/job");
  assert.equal(h.c.stagedPaper, null);
  assert.equal(h.c.paperBusy, false);
  assert.equal(post.init.signal?.aborted, true, "departure cancels transport but cannot recall an admitted body");
});

for (const action of ["read this", "media"]) {
  test(`pending restore: ${action} cannot add local messages and strand session verification`, async () => {
    const h = speechHarness({ realSend: true }); h.c.chatState.jobId = null; h.c.chatState.sessionVerified = false;
    runInNewContext(fn("restoreTranscript"), h.c);
    const restoring = h.c.restoreTranscript();
    if (action === "read this") {
      h.node("chatInput").value = "read this";
      await h.c.sendChatMessage();
      assert.equal(h.node("chatInput").value, "read this");
    } else await h.c.submitMedia({ name: "pending.png", type: "image/png", size: 2 });
    assert.equal(h.requests.length, 1, "only the pending transcript request");
    assert.equal(h.c.chatState.messages.length, 0);
    h.requests[0].resolve(response({ session: { id: "original-session", jobId: "resolved-job", companyId: "original-company" },
      messages: [{ role: "user", content: "original question" }, { role: "assistant", content: "original reply" }], slots: {} }));
    await restoring;
    assert.equal(h.c.chatState.sessionVerified, true);
    assert.equal(h.c.chatState.jobId, "resolved-job");
    assert.equal(await h.c.ensureChatSession(), "original-session");
    assert.equal(h.requests.length, 1);
  });
}

// Auth is a separate asynchronous request. Its answer cannot
// take ownership of the composer from the active send or a newer selection.
function authHarness(cached = true) {
  const h = speechHarness({ realSend: true }); h.c.voice.mic = false;
  h.c.chatState._signedOut = false;
  h.c.window.localStorage = { getItem: () => cached ? JSON.stringify({ name: "Synthetic Owner" }) : null };
  return h;
}
function answerAuth(request, outcome) {
  if (outcome === "network error") request.reject(new Error("synthetic offline"));
  else if (outcome === "HTTP error") request.resolve(response({ error: "temporary" }, false));
  else if (outcome === "JSON error") request.resolve({ ok: true, status: 200, json: () => Promise.reject(new Error("synthetic JSON")) });
  else request.resolve(response({ user: { id: "synthetic-owner" } }));
}
for (const cached of [{ name: "Previous Account", email: "previous@example.invalid" }, { id: "previous-id" }, null]) {
  test(`fresh Talk cannot enable from stored identity during auth outage (${cached ? Object.keys(cached).join(",") : "none"})`, async () => {
    const h = authHarness(false);
    h.c.chatState._signedOut = undefined;
    h.c.window.localStorage = { getItem: () => JSON.stringify(cached) };
    const nav = h.c.beginChatNavigation("fixture", "fresh");
    h.c.finishChatNavigation(nav);
    const checking = h.c.checkAuthAndEnableInput();
    answerAuth(h.requests[0], "HTTP error");
    await checking;
    assert.equal(h.c.chatState._signedOut, undefined, "unavailable is neither signed in nor signed out");
    assert.equal(h.node("chatInput").disabled, true);
    assert.equal(h.node("chatSend").disabled, true);
    assert.match(h.node("chatInput").title, /hasn't been verified/);
  });
}

test("verified in-memory Talk survives an unexpected auth body and later gets an authoritative result", async () => {
  const h = authHarness(false);
  const unavailable = h.c.checkAuthAndEnableInput();
  h.requests[0].resolve(response({ unrelated: true }));
  await unavailable;
  assert.equal(h.c.chatState._signedOut, false);
  assert.equal(h.node("chatInput").disabled, false);
  const signOut = h.c.checkAuthAndEnableInput();
  h.requests[1].resolve(response(null));
  await signOut;
  assert.equal(h.c.chatState._signedOut, true);
  assert.equal(h.node("chatInput").disabled, true);
  const signIn = h.c.checkAuthAndEnableInput();
  answerAuth(h.requests[2], "success");
  await signIn;
  assert.equal(h.c.chatState._signedOut, false);
  assert.equal(h.node("chatSend").disabled, false);
});
for (const outcome of ["success", "HTTP error", "network error", "JSON error"]) {
  test(`auth ${outcome} during a live typed turn cannot unlock or duplicate Send`, async () => {
    const h = authHarness(); h.c.checkAuthAndEnableInput();
    h.node("chatInput").value = "first question";
    const first = h.c.sendChatMessage(); await settle();
    assert.equal(h.requests[1].url, "/chat");
    answerAuth(h.requests[0], outcome); await settle();
    const disabledDuringTurn = [h.node("chatInput").disabled, h.node("chatSend").disabled];
    h.node("chatInput").value = "second draft";
    const repeated = h.c.sendChatMessage(); await settle();
    const posts = h.requests.filter(r => r.url === "/chat");
    for (const request of posts) request.resolve(response({ ok: true, reply: "synthetic reply" }));
    await Promise.all([first, repeated]);
    assert.equal(posts.length, 1, "one active typed turn despite the auth callback");
    assert.deepEqual(disabledDuringTurn, [true, true], "auth must preserve live turn's composer lock");
    assert.equal(h.node("chatInput").value, "second draft", "blocked repeated Send retains typed text");
    assert.equal(h.node("chatInput").disabled, false);
    assert.equal(h.node("chatSend").disabled, false);
  });
}

test("auth success after typed completion leaves the composer usable", async () => {
  const h = authHarness(); h.c.checkAuthAndEnableInput();
  h.node("chatInput").value = "question"; const sending = h.c.sendChatMessage(); await settle();
  h.requests[1].resolve(response({ ok: true, reply: "reply" })); await sending;
  answerAuth(h.requests[0], "success"); await settle();
  assert.equal(h.node("chatInput").disabled, false); assert.equal(h.node("chatSend").disabled, false);
});

test("auth signed-out result during a live turn remains disabled after finish", async () => {
  const h = authHarness(); h.c.checkAuthAndEnableInput();
  h.node("chatInput").value = "question"; const sending = h.c.sendChatMessage(); await settle();
  h.requests[0].resolve(response({ user: null })); await settle();
  h.requests[1].resolve(response({ ok: true, reply: "reply" })); await sending;
  assert.equal(h.c.chatState._signedOut, true);
  assert.equal(h.node("chatInput").disabled, true); assert.equal(h.node("chatSend").disabled, true);
});

test("auth from an old selection cannot disable the newly selected session", async () => {
  const h = authHarness(); h.c.checkAuthAndEnableInput();
  const selecting = h.c.openSession({ id: "new-session" });
  h.requests[1].resolve(response({ session: { id: "new-session", jobId: null, companyId: "original-company" }, messages: [], slots: {} })); await selecting;
  h.requests[0].resolve(response({ user: null })); await settle();
  assert.equal(h.c.chatState.sessionId, "new-session");
  assert.equal(h.c.chatState._signedOut, false);
  assert.equal(h.node("chatInput").disabled, false); assert.equal(h.node("chatSend").disabled, false);
});

for (const outcome of ["success", "HTTP error"]) {
  test(`auth ${outcome} during ensure does not strand the composer when ensure fails`, async () => {
    const h = authHarness(); h.c.chatState.sessionId = null;
    h.c.checkAuthAndEnableInput();
    h.node("chatInput").value = "unsent question";
    const sending = h.c.sendChatMessage();
    assert.equal(h.requests[1].url, "/sessions");
    answerAuth(h.requests[0], outcome); await settle();
    const busy = h.node("chatSend").disabled;
    h.requests[1].resolve(response({ error: "session unavailable" }, false)); await sending;
    assert.equal(busy, true);
    assert.equal(h.requests.length, 2, "no chat POST after ensure failure");
    assert.equal(h.node("chatInput").value, "unsent question");
    assert.equal(h.node("chatInput").disabled, false); assert.equal(h.node("chatSend").disabled, false);
  });
}

test("auth error without cached identity leaves a live turn locked without inventing logout", async () => {
  const h = authHarness(false); h.c.checkAuthAndEnableInput();
  h.node("chatInput").value = "question"; const sending = h.c.sendChatMessage(); await settle();
  answerAuth(h.requests[0], "network error"); await settle();
  assert.equal(h.c.chatState._signedOut, false);
  assert.equal(h.node("chatInput").disabled, true); assert.equal(h.node("chatSend").disabled, true);
  h.requests[1].resolve(response({ ok: true, reply: "reply" })); await sending;
  assert.equal(h.node("chatInput").disabled, false); assert.equal(h.node("chatSend").disabled, false);
});

test("auth success during a turn error still releases only the finished turn", async () => {
  const h = authHarness(); h.c.checkAuthAndEnableInput();
  h.node("chatInput").value = "question"; const sending = h.c.sendChatMessage(); await settle();
  answerAuth(h.requests[0], "success"); await settle();
  h.requests[1].resolve({ ok: true, status: 200, json: () => Promise.reject(new Error("synthetic turn decode error")) }); await sending;
  assert.equal(h.node("chatInput").disabled, false); assert.equal(h.node("chatSend").disabled, false);
  h.node("chatInput").value = "retry"; const retry = h.c.sendChatMessage(); await settle();
  assert.equal(h.requests.length, 3);
  h.requests[2].resolve(response({ ok: true, reply: "retry reply" })); await retry;
});

for (const oldOutcome of ["success", "HTTP error", "network error"]) {
  test(`auth older ${oldOutcome} cannot overwrite a newer signed-out result`, async () => {
    const h = authHarness(); h.c.checkAuthAndEnableInput(); h.c.checkAuthAndEnableInput();
    h.requests[1].resolve(response({ user: null })); await settle();
    answerAuth(h.requests[0], oldOutcome); await settle();
    assert.equal(h.c.chatState._signedOut, true);
    assert.equal(h.node("chatInput").disabled, true); assert.equal(h.node("chatSend").disabled, true);
  });
}

test("auth older parsed JSON cannot change a newer selection", async () => {
  const h = authHarness(); const body = deferred();
  h.c.checkAuthAndEnableInput();
  h.requests[0].resolve({ ok: true, status: 200, json: () => body.promise }); await settle();
  const selecting = h.c.newChatNow();
  h.requests[1].resolve(response({ session: { id: "new-session", jobId: null, companyId: "original-company" } })); await selecting;
  body.resolve({ user: null }); await settle();
  assert.equal(h.c.chatState.sessionId, "new-session"); assert.equal(h.c.chatState._signedOut, false);
  assert.equal(h.node("chatSend").disabled, false);
});

for (const outcome of ["success", "HTTP error"]) {
  test(`auth ${outcome} cannot enable Send while New chat is pending`, async () => {
    const h = authHarness(); const selecting = h.c.newChatNow();
    h.c.checkAuthAndEnableInput(); answerAuth(h.requests[1], outcome); await settle();
    assert.equal(h.node("chatSend").disabled, true);
    assert.equal(h.node("chatInput").disabled, false, "typing may continue during selection");
    h.requests[0].resolve(response({ session: { id: "new-session", jobId: null, companyId: "original-company" } })); await selecting;
    assert.equal(h.node("chatInput").disabled, false); assert.equal(h.node("chatSend").disabled, false);
  });
}

for (const olderFirst of [true, false]) {
  test(`auth during speech interruption preserves latest turn ownership (older finishes ${olderFirst ? 'first' : 'last'})`, async () => {
    const h = authHarness(); h.c.voice.mic = true;
    h.c.checkAuthAndEnableInput();
    h.node("chatInput").value = "first typed question";
    const first = h.c.sendChatMessage(); await settle();
    const speech = h.start(); speech.resolve(response({ ok: true, text: "spoken follow up" })); await settle();
    assert.equal(h.requests[3].url, "/chat", "speech deliberately bypasses typed turn's lock");
    assert.equal(JSON.parse(h.requests[3].init.body).message, "spoken follow up");
    answerAuth(h.requests[0], "success"); await settle();
    assert.equal(h.node("chatSend").disabled, true);
    if (olderFirst) {
      h.requests[1].resolve(response({ ok: true, reply: "old typed reply" })); await first;
      assert.equal(h.node("chatSend").disabled, true, "old finally cannot unlock the newer speech turn");
      h.requests[3].resolve(response({ ok: true, reply: "latest spoken reply" })); await settle();
    } else {
      h.requests[3].resolve(response({ ok: true, reply: "latest spoken reply" })); await settle();
      assert.equal(h.node("chatSend").disabled, false, "latest completion is not held by an older draining turn");
      h.node("chatInput").value = "newer typed turn";
      const next = h.c.sendChatMessage(); await settle();
      assert.equal(h.requests[4].url, "/chat");
      h.requests[1].resolve(response({ ok: true, reply: "old typed reply" })); await first;
      assert.equal(h.node("chatSend").disabled, true, "old finally cannot release a third turn");
      h.requests[4].resolve(response({ ok: true, reply: "newest typed reply" })); await next;
    }
    assert.equal(h.c.voice.mic, true); assert.equal(h.c.voice.sending, false);
    assert.equal(h.node("chatInput").disabled, false); assert.equal(h.node("chatSend").disabled, false);
  });
}


test("auth turn ownership: Stop before the resolved ensure continuation leaves no orphaned turn", async () => {
  const h = authHarness(); h.c.voice.mic = true;
  const request = h.c.beginSpeechRequest(); h.c.voice.sending = true;
  h.node("chatInput").value = "cancelled speech";
  const sending = h.c.sendChatMessage(undefined, request);
  h.stop(); await sending;
  assert.ok(!h.c.chatNavigation.turn, "canceled speech never acquires turn ownership");
  assert.equal(h.requests.length, 0);
  h.node("chatInput").value = "typed retry";
  const retry = h.c.sendChatMessage(); await settle();
  assert.equal(h.requests.length, 1); assert.equal(h.requests[0].url, "/chat");
  h.requests[0].resolve(response({ ok: true, reply: "retry reply" })); await retry;
});

for (const outcome of ["Stop", "error", "empty"]) {
  test(`auth success during ASR preserves usable composer after ${outcome}`, async () => {
    const h = authHarness(); h.c.voice.mic = true; h.c.checkAuthAndEnableInput();
    const asr = h.start();
    assert.equal(h.c.voice.sending, true);
    answerAuth(h.requests[0], "success"); await settle();
    assert.equal(h.node("chatInput").disabled, false, "ASR is not a chat-turn lock");
    if (outcome === "Stop") { h.stop(); asr.resolve(response()); }
    else if (outcome === "error") asr.reject(new Error("synthetic ASR error"));
    else asr.resolve(response({ ok: true, text: "" }));
    await settle();
    assert.equal(h.c.voice.sending, false);
    assert.equal(h.node("chatInput").disabled, false); assert.equal(h.node("chatSend").disabled, false);
    h.node("chatInput").value = "typed retry";
    const retry = h.c.sendChatMessage(); await settle();
    assert.equal(h.requests[2].url, "/chat");
    h.requests[2].resolve(response({ ok: true, reply: "retry reply" })); await retry;
  });
}

// Real sender, renderer and stream functions against a small connected DOM.
// Unlike the general speech fixture, innerHTML detaches old children and an
// absent spinner ID really returns null. This reproduces the native error UI.
function thinkingHarness({ lane = "buffered" } = {}) {
  const h = authHarness();
  const all = [], intervals = new Map(); let nextInterval = 1;
  function domElement() {
    const el = element(); el.children = []; el.parentNode = null;
    el.removeChild = child => {
      const i = el.children.indexOf(child);
      if (i < 0) throw new Error("not a child");
      el.children.splice(i, 1); child.parentNode = null; return child;
    };
    el.remove = () => { if (el.parentNode) el.parentNode.removeChild(el); };
    el.appendChild = child => {
      child.remove(); el.children.push(child); child.parentNode = el; return child;
    };
    el.insertBefore = (child, next) => {
      child.remove(); const i = next ? el.children.indexOf(next) : el.children.length;
      assert.ok(i >= 0); el.children.splice(i, 0, child); child.parentNode = el; return child;
    };
    Object.defineProperty(el, "firstChild", { get: () => el.children[0] || null });
    let html = "";
    Object.defineProperty(el, "innerHTML", {
      get: () => html,
      set(value) {
        for (const child of [...el.children]) el.removeChild(child);
        html = value;
        // Only the four fixed indicator IDs need child-node lookup here.
        for (const match of String(value).matchAll(/id="([^"]+)"/g)) {
          const child = domElement(); child.id = match[1]; el.appendChild(child);
          if (child.id === "bzStageBar") { const fill = domElement(); fill.tagName = "I"; child.appendChild(fill); }
        }
      },
    });
    el.querySelector = selector => {
      function find(node,predicate){for(const ch of node.children){if(predicate(ch))return ch;const found=find(ch,predicate);if(found)return found;}return null;}
      if(selector==="#bzStageBar > i"){const bar=find(el,ch=>ch.id==="bzStageBar");return bar?.children[0]||null;}
      return selector[0]==="#" ? find(el,ch=>ch.id===selector.slice(1)):null;
    };
    el.querySelectorAll = () => [];
    all.push(el); return el;
  }
  const container = domElement(); container.id = "chatMessages";
  function connected(el) { return el === container || !!el.parentNode && connected(el.parentNode); }
  const busyIds = new Set(["thinkingIndicator", "thinkingElapsed", "bzStageLabel", "bzStageBar"]);
  const thinking = () => all.filter(el => el.id === "thinkingIndicator" && connected(el));
  const streaming = () => all.filter(el => /(?:^|\s)streaming(?:\s|$)/.test(el.className || "") && connected(el));
  h.c.document.createElement = domElement;
  h.c.document.querySelector = s => container.querySelector(s);
  h.c.document.getElementById = id => id === "chatMessages" ? container : busyIds.has(id)
    ? all.find(el => el.id === id && connected(el)) || null : h.node(id);
  h.c.document.querySelectorAll = selector => {
    assert.equal(selector, "#thinkingIndicator, #chatMessages .streaming");
    return [...thinking(), ...streaming()];
  };
  h.c.setInterval = callback => { const id = nextInterval++; intervals.set(id, callback); return id; };
  h.c.clearInterval = id => intervals.delete(id);
  h.c.shouldOfferWork = () => false;
  const renderer = ["renderMediaCard", "renderFileCard", "renderChatMessages"];
  if (source.includes("    function renderTurnFiles(")) renderer.push("renderTurnFiles");
  runInNewContext(renderer.map(fn).join("\n"), h.c);
  if (lane !== "buffered") h.c.ReadableStream = function () {};
  h.c.voice.mic = lane === "voice";
  return { ...h, container, thinking, streaming, intervals };
}
async function startThinking(h, text = "synthetic question") {
  h.node("chatInput").value = text;
  const sending = h.c.sendChatMessage(); await settle();
  assert.equal(h.requests.at(-1).url, "/chat");
  assert.equal(h.thinking().length, 1, "live turn has a real attached indicator");
  assert.equal(h.node("chatSend").disabled, true);
  return { sending, request: h.requests.at(-1), indicator: h.thinking()[0] };
}
function assertTurnSettled(h) {
  assert.equal(h.thinking().length, 0, "finished turn leaves no thinking indicator");
  assert.equal(h.streaming().length, 0, "finished turn leaves no in-progress partial bubble");
  assert.equal(h.intervals.size, 0, "elapsed clock has stopped");
  assert.ok(!h.c.chatNavigation.turn);
  assert.equal(h.node("chatInput").disabled, false);
  assert.equal(h.node("chatSend").disabled, false);
}
function streamFixture(request) {
  const reads = []; let cancelled = 0;
  request.resolve({ ok: true, headers: new Headers({ "content-type": "text/event-stream" }), body: {
    getReader: () => ({ read: () => { const next = deferred(); reads.push(next); return next.promise; },
      cancel: async () => { cancelled++; } }),
  } });
  return { reads, get cancelled() { return cancelled; },
    frame(event, data) { reads.at(-1).resolve({ done: false, value: new TextEncoder().encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`) }); },
  };
}
for(const lane of ['text','voice'])for(const [line,ends] of eventEndings)for(const bytewise of [false,true]){
 test('SSE framing: '+lane+' '+line+(bytewise?' byte-by-byte':' in one chunk')+' renders partial and final UTF-8',async()=>{
  const h=thinkingHarness({lane}),first=await startThinking(h);
  const stream=streamFixture(first.request);await settle();
  async function write(bytes){stream.reads.at(-1).resolve({done:false,value:bytes});await settle();}
  await writeEventBytes(write,eventWire('text',{t:'東京 🐝'},ends),bytewise);
  assert.equal(h.streaming().length,1);assert.equal(h.streaming()[0].textContent,'東京 🐝');
  await writeEventBytes(write,eventWire('done',{ok:true,reply:'Finished 🐝'},ends),bytewise);
  stream.reads.at(-1).resolve({done:true});await first.sending;
  assertTurnSettled(h);assert.match(h.container.innerHTML,/Finished 🐝/);
 });
}
for(const lane of ['text','voice'])test('SSE framing: '+lane+' ignores an incomplete final frame rather than inventing a reply',async()=>{
 const h=thinkingHarness({lane}),first=await startThinking(h),stream=streamFixture(first.request);await settle();
 stream.reads.at(-1).resolve({done:false,value:new TextEncoder().encode('event: done\r\ndata: {"ok":true,"reply":"incomplete reply"}\r\n')});await settle();
 stream.reads.at(-1).resolve({done:true});await first.sending;assertTurnSettled(h);assert.doesNotMatch(h.container.innerHTML,/incomplete reply/);
 assert.match(h.node('chatError').textContent,/reach/);
});

for (const outcome of ["JSON parse", "transport", "timeout", "abort"]) {
  test(`thinking cleanup: buffered ${outcome} releases its indicator and permits retry`, async () => {
    const h = thinkingHarness(); const first = await startThinking(h);
    if (outcome === "JSON parse") {
      first.request.resolve({ ok: true, status: 200, json: async () => { throw new SyntaxError("synthetic bad JSON"); } });
    } else {
      const error = new Error("synthetic failed request");
      error.name = outcome === "timeout" ? "TimeoutError" : outcome === "abort" ? "AbortError" : "TypeError";
      first.request.reject(error); await settle();
      assert.equal(h.requests.length, 2, "buffered transport retry remains bounded");
      assert.equal(h.requests[1].init.body, h.requests[0].init.body, "retry keeps the same attempt ID");
      h.requests[1].reject(error);
    }
    await first.sending;
    assert.match(h.node("chatError").textContent, outcome === "timeout" ? /too long/ : /Couldn't reach/);
    assertTurnSettled(h);
    const retry = await startThinking(h, "retry after error");
    retry.request.resolve(response({ ok: true, reply: "synthetic retry reply" })); await retry.sending;
    assertTurnSettled(h);
  });
}
for (const lane of ["text", "voice"]) {
  for (const outcome of ["SSE error", "reader rejection", "reader abort", "missing final reply"]) {
    test(`thinking cleanup: ${lane} ${outcome} removes spinner and its partial stream`, async () => {
      const h = thinkingHarness({ lane }); const first = await startThinking(h);
      const stream = streamFixture(first.request); await settle();
      stream.frame("text", { t: "partial synthetic text" }); await settle();
      assert.equal(h.streaming().length, 1, "actual stream function paints its partial bubble");
      if (outcome === "SSE error") stream.frame("error", { error: "synthetic stream error" });
      else if (outcome === "missing final reply") stream.reads.at(-1).resolve({ done: true });
      else {
        const error = new Error("synthetic reader failure");
        if (outcome === "reader abort") error.name = "AbortError";
        stream.reads.at(-1).reject(error);
      }
      await first.sending;
      assert.match(h.node("chatError").textContent, /Couldn't reach/);
      assert.equal(h.streaming().length, 0, "failed stream removes its unfinished partial bubble");
      assertTurnSettled(h);
    });
  }
  test(`thinking cleanup: successful ${lane} stream remains rendered as a completed reply`, async () => {
    const h = thinkingHarness({ lane }); const first = await startThinking(h);
    const stream = streamFixture(first.request); await settle();
    stream.frame("text", { t: "partial text" }); await settle();
    stream.frame("done", { ok: true, reply: "complete reply" }); await settle();
    stream.reads.at(-1).resolve({ done: true }); await first.sending;
    assertTurnSettled(h);
    assert.match(h.container.innerHTML, /complete reply/);
  });
  for (const outcome of ["late chunk", "late rejection"]) {
    test(`thinking cleanup: ${lane} selection cancellation and ${outcome} cannot remove a newer spinner`, async () => {
      const h = thinkingHarness({ lane }); const first = await startThinking(h);
      const stream = streamFixture(first.request); await settle();
      stream.frame("text", { t: "old partial" }); await settle();
      const selecting = h.c.startNewChat();
      assert.equal(h.thinking().length, 0, "selection removes old busy UI at intent");
      assert.equal(h.streaming().length, 0);
      h.requests.at(-1).resolve(response({ error: "synthetic selection failed" }, false)); await selecting;
      const next = await startThinking(h, "new question");
      if (outcome === "late chunk") stream.frame("text", { t: "old late text" });
      else stream.reads.at(-1).reject(new Error("old delayed failure"));
      await first.sending;
      assert.deepEqual(h.thinking(), [next.indicator], "older cleanup touches only its captured node");
      assert.equal(h.node("chatSend").disabled, true);
      assert.equal(h.intervals.size, 1, "new elapsed clock remains live");
      if (outcome === "late chunk") assert.equal(stream.cancelled, 1);
      const current = streamFixture(next.request); await settle();
      current.frame("done", { ok: true, reply: "current reply" }); await settle();
      current.reads.at(-1).resolve({ done: true }); await next.sending;
      assertTurnSettled(h);
    });
  }
}
for (const outcome of ["JSON parse", "transport"]) {
  test(`thinking cleanup: interrupted older ${outcome} cannot remove the newer speech turn's spinner`, async () => {
    const h = thinkingHarness(); const first = await startThinking(h);
    h.c.voice.mic = true;
    const speech = h.start(); speech.resolve(response({ ok: true, text: "spoken follow up" })); await settle();
    assert.equal(h.requests.at(-1).url, "/chat");
    const next = { request: h.requests.at(-1), indicator: h.thinking()[0] };
    assert.notEqual(next.indicator, first.indicator, "real render detaches the previous indicator");
    if (outcome === "JSON parse") first.request.resolve({ json: async () => { throw new SyntaxError("old invalid JSON"); } });
    else {
      first.request.reject(new Error("old transport")); await settle();
      h.requests.at(-1).reject(new Error("old retry transport"));
    }
    await first.sending;
    assert.deepEqual(h.thinking(), [next.indicator]);
    assert.equal(h.node("chatSend").disabled, true);
    assert.equal(h.intervals.size, 1);
    next.request.resolve(response({ ok: true, reply: "new speech reply" })); await settle();
    assertTurnSettled(h);
  });
}
for (const outcome of ["SSE error", "reader rejection"]) {
  test(`thinking cleanup: interrupted older ${outcome} preserves the newer stream's partial bubble and spinner`, async () => {
    const h = thinkingHarness({ lane: "text" }); const first = await startThinking(h);
    const oldStream = streamFixture(first.request); await settle();
    oldStream.frame("text", { t: "old partial" }); await settle();
    h.c.voice.mic = true;
    const speech = h.start(); speech.resolve(response({ ok: true, text: "spoken follow up" })); await settle();
    const currentIndicator = h.thinking()[0];
    assert.notEqual(currentIndicator, first.indicator);
    const currentStream = streamFixture(h.requests.at(-1)); await settle();
    currentStream.frame("text", { t: "new partial" }); await settle();
    const currentBubble = h.streaming()[0];
    assert.equal(h.streaming().length, 1);
    if (outcome === "SSE error") oldStream.frame("error", { error: "old failed stream" });
    else oldStream.reads.at(-1).reject(new Error("old failed reader"));
    await first.sending;
    assert.deepEqual(h.thinking(), [currentIndicator]);
    assert.deepEqual(h.streaming(), [currentBubble]);
    assert.equal(h.node("chatSend").disabled, true);
    assert.equal(h.intervals.size, 1);
    currentStream.frame("done", { ok: true, reply: "current speech reply" }); await settle();
    currentStream.reads.at(-1).resolve({ done: true }); await settle();
    assertTurnSettled(h);
  });
}
test("thinking cleanup: voice Stop keeps an accepted turn pending until its stream ends", async () => {
  const h = thinkingHarness({ lane: "voice" }); const first = await startThinking(h);
  const stream = streamFixture(first.request); await settle();
  stream.frame("text", { t: "pending reply" }); await settle();
  h.stop();
  assert.equal(h.c.voice.mic, false);
  assert.deepEqual(h.thinking(), [first.indicator], "Stop ends Listen, not an accepted chat request");
  assert.equal(h.node("chatSend").disabled, true);
  stream.reads.at(-1).reject(Object.assign(new Error("stream aborted"), { name: "AbortError" }));
  await first.sending;
  assertTurnSettled(h);
});

test("desktop Talk keeps spoken words and provider errors out of diagnostics", async () => {
  for (const kind of ["ok", "empty", "refusal"]) {
    const h = speechHarness();
    const logs = [];
    h.c.window.beezilla = { app: { log: (line) => logs.push(line) } };
    runInNewContext(fn("micLog"), h.c);
    const heard = kind === "empty" ? "" : "Synthetic private speech about my garden";
    const detail = "Synthetic provider detail about my garden";
    h.start().resolve(response(kind === "refusal"
      ? { ok: false, error: detail, context: heard }
      : { ok: true, text: heard, ms: 43.2, model: "fixture-internal-model-name" }));
    await settle();
    assert.deepEqual(h.sent.map(x => x.text), kind === "ok" ? [heard] : []);
    if (kind === "refusal") assert.deepEqual(h.notes, [detail]);
    assert.deepEqual(logs, [kind === "refusal" ? "voice: transcribe refused"
      : "voice: transcribe ok ms=43 hasText=" + (kind === "ok")]);
  }
});

test("desktop Talk logs track settings and microphone failure type without device or error text", async () => {
  for (const fail of [false, true]) {
    const logs = [], notes = [];
    const scope = {
      window: { beezilla: { app: { log: line => logs.push(line) } } },
      voice: { mic: true, micCtx: { state: "running", sampleRate: 48000,
        createMediaStreamSource: () => ({ connect() {} }), createScriptProcessor: () => ({ connect() {} }) } },
      navigator: { mediaDevices: { getUserMedia() {} } }, recState: null, recAcquiring: null,
      ensureMic: () => fail
        ? Promise.reject(Object.assign(new Error("Synthetic owner-named device detail"), { name: "NotAllowedError" }))
        : Promise.resolve({ getAudioTracks: () => [{ label: "Synthetic personal headset name",
            getSettings: () => ({ sampleRate: 48000, channelCount: 1 }) }] }),
      preRollPending: () => null, setTimeout() {}, stageNote: note => notes.push(note),
      setAvatarState() {}, paintVoice() {}, saveListenPref() {},
    };
    runInNewContext([fn("micLog"), fn("startRecording"), "startRecording();"].join("\n"), scope);
    await settle();
    assert.doesNotMatch(logs.join("\n"), /Synthetic/);
    if (fail) {
      assert.ok(logs.includes("voice: getUserMedia failed NotAllowedError"));
      assert.ok(notes.some(note => note.includes("Microphone blocked")));
    } else {
      assert.ok(logs.includes("voice: stream ok rate=48000 ch=1"));
      assert.ok(logs.includes("voice: recording at 48000 Hz"));
    }
  }
});

// Never run an actual tool or attach audio. Deliver the stages the production
// router already streams over its ordinary text and speech responses.
for(const lane of ["text","voice"]){
 test("turn progress: "+lane+" renders the stage in the active turn; a stage without an ETA clears the old animation",async()=>{
  const h=thinkingHarness({lane}),first=await startThinking(h),s=streamFixture(first.request);await settle();
  const label=first.indicator.querySelector("#bzStageLabel"),fill=first.indicator.querySelector("#bzStageBar > i");
  s.frame("stage",{phase:"art",label:"Drawing your image",etaMs:20000});await settle();
  assert.equal(label.textContent,"Drawing your image");assert.equal(fill.style.width,"6%");assert.equal(h.intervals.size,2);
  s.frame("stage",{phase:"saving",label:"Saving the file"});await settle();
  assert.equal(label.textContent,"Saving the file");assert.equal(fill.style.width,"0%");assert.equal(h.intervals.size,1);
  s.frame("done",{ok:true,reply:"Finished"});await settle();s.reads.at(-1).resolve({done:true});await first.sending;
  assertTurnSettled(h);assert.equal(h.c.window.__bzStage,undefined);
 });
 test("turn progress: completed "+lane+" stage leaves no ETA timer running after EOF",async()=>{
  const h=thinkingHarness({lane}),first=await startThinking(h),s=streamFixture(first.request);await settle();
  s.frame("stage",{label:"Composing audio",etaMs:30000});await settle();assert.equal(h.intervals.size,2);
  s.frame("done",{ok:true,reply:"Finished"});await settle();s.reads.at(-1).resolve({done:true});await first.sending;
  assertTurnSettled(h);assert.equal(h.c.window.__bzStageTimer,null);
 });
}
test("turn progress: typed tools show only announced running/done/failed states; malformed events leave the label alone",async()=>{
 const h=thinkingHarness({lane:"text"}),first=await startThinking(h),s=streamFixture(first.request);await settle();
 const label=first.indicator.querySelector("#bzStageLabel");
 s.frame("tool",{state:"running",name:"read_context"});await settle();assert.match(label.textContent,/read context/i);
 s.frame("tool",{state:"not-a-state",name:"ignored"});await settle();assert.match(label.textContent,/read context/i);
 s.frame("stage",null);await settle();assert.match(label.textContent,/read context/i);
 s.frame("tool",{state:"failed",name:"read_context"});await settle();assert.match(label.textContent,/failed/i);
 s.frame("tool",{state:"done",name:"read_context"});await settle();assert.match(label.textContent,/complete/i);
 s.frame("done",{ok:true,reply:"No further action"});await settle();s.reads.at(-1).resolve({done:true});await first.sending;
 assertTurnSettled(h);
});
test("turn progress: old callback and old ETA tick cannot label or animate a newer turn",async()=>{
 const h=thinkingHarness({lane:"voice"}),first=await startThinking(h),s=streamFixture(first.request);await settle();
 const old=h.c.window.__bzStage;s.frame("stage",{label:"First step",etaMs:1234});await settle();
 const oldTimer=[...h.intervals.values()].at(-1),selecting=h.c.startNewChat();h.requests.at(-1).resolve(response({error:"synthetic failed selection"},false));await selecting;
 const next=await startThinking(h,"next question"),current=streamFixture(next.request);await settle();
 current.frame("stage",{label:"New work",etaMs:1500});await settle();
 const label=next.indicator.querySelector("#bzStageLabel"),fill=next.indicator.querySelector("#bzStageBar > i");
 const before=fill.style.width;old({label:"Obsolete",etaMs:1000});oldTimer();
 assert.equal(label.textContent,"New work");assert.equal(fill.style.width,before);assert.equal(h.intervals.size,2);
 s.reads.at(-1).resolve({done:true});await first.sending;assert.equal(label.textContent,"New work");assert.equal(h.intervals.size,2);
 current.frame("done",{ok:true,reply:"Latest only"});await settle();current.reads.at(-1).resolve({done:true});await next.sending;assertTurnSettled(h);
});

// A terminal frame is sent after chatLoop has completed and persisted the turn.
// The voice server may still write metrics; neither a stall nor a disconnect
// in the transport tail should turn that completed chat into a retriable error.
for (const lane of ["text", "voice"]) {
  for (const tail of ["never closes", "read rejects", "trailing frames"]) {
    test("terminal result: " + lane + " completes exactly once when the transport " + tail, async () => {
      const h = thinkingHarness({ lane }), sent = await startThinking(h);
      const s = streamFixture(sent.request); await settle();
      s.frame("text", { t: "partial" }); await settle();
      let observed = false;
      sent.sending.then(() => { observed = true; });
      const value = eventWire("done", { ok: true, reply: "Already saved", artifacts: [] }, ["\n", "\n", "\n"]) +
        (tail === "trailing frames"
          ? eventWire("done", { ok: true, reply: "Do not substitute" }, ["\n", "\n", "\n"]) +
            eventWire("error", { error: "trailing synthetic failure" }, ["\n", "\n", "\n"])
          : "");
      s.reads.at(-1).resolve({ done: false, value: new TextEncoder().encode(value) });
      await settle();
      if (tail === "read rejects" && !observed) {
        s.reads.at(-1).reject(Object.assign(new Error("transport stopped after done"), { name: "AbortError" }));
        await settle();
      }
      assert.equal(observed, true, "the caller settled without EOF");
      await sent.sending;
      assertTurnSettled(h);
      assert.equal(s.reads.length, 2, "no read after the terminal frame");
      assert.equal(s.cancelled, 1, "reader released once");
      assert.deepEqual(h.c.chatState.messages.map(m => m.content), ["synthetic question", "Already saved"]);
      assert.equal(h.requests.length, 1);
    });
  }
  test("terminal result: " + lane + " ignores a malformed final and completes on a real final", async () => {
    const h = thinkingHarness({ lane }), sent = await startThinking(h);
    const s = streamFixture(sent.request); await settle();
    s.frame("done", { ok: true, reply: { invalid: true } }); await settle();
    assert.equal(h.node("chatSend").disabled, true);
    assert.equal(s.cancelled, 0);
    s.frame("done", { ok: false, reply: "", error: "synthetic completed refusal" }); await settle();
    assert.equal(h.node("chatSend").disabled, false, "valid explicit failure also ends this turn");
    await sent.sending;
    assertTurnSettled(h);
    assert.equal(h.node("chatError").textContent, "synthetic completed refusal");
    assert.equal(h.requests.length, 1);
  });
}

// These frames use the exact image/artifacts envelope emitted by chatLoop.
// No generator, document fetch, or image/audio request is run by the harness.
for (const lane of ["text", "voice"]) test("generated file cards: " + lane + " shows a finished image in its own reply", async () => {
  const h = thinkingHarness({ lane }), turn = await startThinking(h), stream = streamFixture(turn.request);
  await settle();
  stream.frame("done", {
    ok: true, reply: "The image is ready.",
    image: { url: "/api/buzzy/assets/19", name: "Quiet coastline.png", type: "image/png", bytes: 8192 },
    artifacts: [{ kind: "image", url: "/api/buzzy/assets/19", name: "Quiet coastline.png", contentType: "image/png", bytes: 8192 }],
  });
  await turn.sending;
  const html = h.container.innerHTML;
  assert.match(html, /The image is ready/);
  assert.match(html, /<img class="media-img" src="\/api\/buzzy\/assets\/19" alt="Quiet coastline\.png"/);
  assert.match(html, /href="\/api\/buzzy\/assets\/19" download="Quiet coastline\.png"/);
  assert.equal(h.requests.length, 1, "link presentation never re-runs the turn");
  assertTurnSettled(h);
});

test("generated file cards: duplicate modern and legacy descriptors render once without losing approval or audio", async () => {
  const h = thinkingHarness(), turn = await startThinking(h);
  const url = "/api/buzzy/jobs/job_abc/document?original=" + "a".repeat(64);
  turn.request.resolve(response({
    ok: true, reply: "Here are the files.",
    document: { filename: "Budget.xlsx", downloadUrl: url, bytes: 1024, approvalRequired: true, libraryUrl: "/buzzy/library?job=job_abc" },
    audio: { name: "Music.mp3", url: "/api/buzzy/assets/21", type: "audio/mpeg", bytes: 2048 },
    artifacts: [
      { kind: "document", url, name: "Budget.xlsx", bytes: 1024 },
      { kind: "audio", url: "/api/buzzy/assets/21", name: "Music.mp3", bytes: 2048 },
      { kind: "image", url: "/api/buzzy/assets/22", name: "First.png", bytes: 1024 },
      { kind: "image", url: "/api/buzzy/assets/22", name: "Repeated.png", bytes: 1024 },
      { kind: "image", url: "/api/buzzy/assets/23", name: "Second.png", bytes: 1024 },
    ],
  }));
  await turn.sending;
  const html = h.container.innerHTML;
  assert.equal((html.match(/href="\/api\/buzzy\/jobs\/job_abc\/document/g) || []).length, 1);
  assert.match(html, /Download original/);
  assert.match(html, /requires saved draft approval/);
  assert.match(html, /Open in Library/);
  assert.equal((html.match(/<audio class="media-audio"/g) || []).length, 1);
  assert.equal((html.match(/<img class="media-img"/g) || []).length, 2);
  assert.doesNotMatch(html, /Repeated\.png/);
});

test("generated file cards: artifact-only canonical files and pinned originals preserve the correct link and label", () => {
  const h = thinkingHarness();
  const original = "/api/buzzy/jobs/job_slide/document?original=" + "f".repeat(64);
  h.c.chatState.messages.push({role:"assistant",content:"Saved work.",artifacts:[
    {kind:"document",url:"/api/buzzy/documents/doc_outline?format=md",name:"Field notes & outline.md"},
    {kind:"presentation",url:original,name:"Slides.pptx",bytes:4096},
  ]});
  h.c.renderChatMessages();
  const html=h.container.innerHTML;
  assert.match(html, /Field notes &amp; outline\.md/);
  assert.match(html, /href="\/api\/buzzy\/documents\/doc_outline\?format=md" download/);
  assert.ok(html.includes('href="'+original+'" download'));
  assert.match(html, /Original file · download requires saved draft approval/);
  assert.match(html, /Download original/);
});

test("generated file cards: incomplete or unrecognized entries do not invent a file or make a third-party request", () => {
  const h = thinkingHarness();
  h.c.chatState.messages.push({role:"assistant",content:"A reference only.",artifacts:[
    null, {kind:"image"}, {kind:"image",url:"https://example.invalid/picture.png",name:"External"},
    {kind:"audio",url:"/api/buzzy/assets/42/more",name:"Not a saved asset"},
    {kind:"document",url:"/api/buzzy/documents/doc_one?format=html",name:"Unsupported format"},
    {kind:"presentation",url:"/api/buzzy/jobs/job_one/document",name:"No original pin"},
    {kind:"other",url:"/api/buzzy/assets/17",name:"Unknown type"},
  ]});
  h.c.renderChatMessages();
  assert.match(h.container.innerHTML, /A reference only/);
  assert.doesNotMatch(h.container.innerHTML, /file-card|<img|<audio|href=/);
  assert.equal(h.requests.length, 0);
});

// Focus is modeled explicitly (including the browser dropping focus on
// disabling the composer). The production sender and History drawer run;
// the synthetic reply only exercises normal UI cleanup.
function turnFocusFixture(lane="text") {
  const h=thinkingHarness({lane});
  const nodes=new Map();
  for (const id of ["chatInput","chatSend","chatDoIt","sessionsToggle","voiceToggle","body"]) {
    nodes.set(id,h.node(id));
  }
  const listeners=new Set(), restored=[];
  let active=nodes.get("chatInput");
  let drawerOpen=false;
  Object.defineProperty(h.c.document,"activeElement",{get:()=>active});
  h.c.document.body=nodes.get("body");
  h.c.document.addEventListener=(type,listener)=>{if(type==="focusin")listeners.add(listener);};
  h.c.document.removeEventListener=(type,listener)=>{if(type==="focusin")listeners.delete(listener);};
  const move=id=>{
    active=nodes.get(id);
    for(const listener of listeners)listener({target:active});
  };
  nodes.get("chatInput").focus=()=>{restored.push("chatInput");move("chatInput");};
  h.node("sessionsDrawer").classList.add=cls=>{if(cls==="open")drawerOpen=true;};
  h.node("sessionsDrawer").classList.contains=cls=>cls==="open"&&drawerOpen;
  Object.assign(h.c,{clearTimeout(){},sessionsCloseTimer:null,loadSessions(){}});
  runInNewContext(fn("openSessionsDrawer"),h.c);
  return {...h,nodes,listeners,move,restored,drawerOpen:()=>drawerOpen};
}
async function finishFocusedTurn(h,turn,lane="text") {
  if(lane==="buffered")turn.request.resolve(response({ok:true,reply:"Exact completed reply"}));
  else {
    const stream=streamFixture(turn.request);await settle();
    stream.frame("done",{ok:true,reply:"Exact completed reply"});
  }
  await turn.sending;
  assert.match(h.container.innerHTML,/Exact completed reply/);
  assert.equal(h.requests.length,1);
  assert.equal(h.listeners.size,0,"turn-specific focus tracking was removed");
  assertTurnSettled(h);
}
test("Talk turn focus: the completed reply keeps focus in the open History interaction",async()=>{
  const h=turnFocusFixture(),first=await startThinking(h);
  h.move("sessionsToggle");
  h.c.openSessionsDrawer();
  await finishFocusedTurn(h,first);
  assert.equal(h.drawerOpen(),true);
  assert.equal(h.c.document.activeElement,h.nodes.get("sessionsToggle"));
  assert.deepEqual(h.restored,[]);
});
test("Talk turn focus: if History opens with browser body focus, don't focus behind its drawer",async()=>{
  const h=turnFocusFixture(),first=await startThinking(h);
  h.move("body");
  h.c.openSessionsDrawer();
  await finishFocusedTurn(h,first);
  assert.equal(h.drawerOpen(),true);
  assert.equal(h.c.document.activeElement,h.c.document.body);
  assert.deepEqual(h.restored,[]);
});
test("Talk turn focus: another control taking focus remains respected even if it later blurs",async()=>{
  const h=turnFocusFixture(),first=await startThinking(h);
  h.move("voiceToggle");
  h.move("body");
  await finishFocusedTurn(h,first);
  assert.equal(h.c.document.activeElement,h.c.document.body);
  assert.deepEqual(h.restored,[]);
});
test("Talk turn focus: preserve a control already focused before the turn",async()=>{
  const h=turnFocusFixture("buffered");
  h.move("voiceToggle");
  const first=await startThinking(h);
  await finishFocusedTurn(h,first,"buffered");
  assert.equal(h.c.document.activeElement,h.nodes.get("voiceToggle"));
  assert.deepEqual(h.restored,[]);
});
test("Talk turn focus: restores the composer after implicit blur without another chosen control",async()=>{
  const h=turnFocusFixture(),first=await startThinking(h);
  h.move("body");
  await finishFocusedTurn(h,first);
  assert.deepEqual(h.restored,["chatInput"]);
  assert.equal(h.c.document.activeElement,h.nodes.get("chatInput"));
});
test("Talk turn focus: a refused turn also cleans up without stealing focus",async()=>{
  const h=turnFocusFixture(),first=await startThinking(h);
  h.move("voiceToggle");
  first.request.resolve(Response.json({ok:false,notSent:true,code:"no_inference_config",error:"Set up inference in Settings."},{status:503}));
  await first.sending;
  assertTurnSettled(h);
  assert.equal(h.listeners.size,0);
  assert.equal(h.c.document.activeElement,h.nodes.get("voiceToggle"));
  assert.equal(h.node("chatInput").value,"synthetic question");
  assert.match(h.node("chatError").textContent,/back in the composer/i);
});

test("Talk turn focus: repaint cannot convert a previously focused control into composer ownership",async()=>{
  const h=turnFocusFixture("buffered");
  h.move("voiceToggle");
  const render=h.c.renderChatMessages;
  let entered=false;
  h.c.renderChatMessages=(...args)=>{
    render(...args);
    if(!entered){entered=true;h.move("body");}
  };
  const first=await startThinking(h);
  assert.equal(h.c.document.activeElement,h.c.document.body);
  await finishFocusedTurn(h,first,"buffered");
  assert.deepEqual(h.restored,[]);
  assert.equal(h.c.document.activeElement,h.c.document.body);
});
