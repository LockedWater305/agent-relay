// Real Talk send/stream/state functions, with fake SSE, audio, mic and timers only.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const html = readFileSync("public/buzzy/talk.html", "utf8");
assert.match(html, /<p id="voiceStatus"[^>]+role="status"/);
const replyWarning = "Voice was unavailable for this reply. You can read it in chat.";
function snippet(from, to) {
  const a = html.indexOf(from);
  const b = html.indexOf(to, a + from.length);
  assert(a >= 0 && b > a, "Talk source anchor: " + from);
  return html.slice(a, b);
}
const code = [
  snippet("    function advanceChatEpoch()", "    let chatState ="),
  snippet("    var dict = { base:", "    // ── Context meter"),
  snippet("    function voicePref()", "    /**\n     * There is exactly ONE voice"),
  snippet("    function stageNote(msg)", "    // The product's own name"),
  snippet("    function maybeSpeak(", "    function initVoice()"),
  snippet("    function releaseMic()", "    // ── Voice barge-in"),
  snippet("    function playPcm(", "    function finishSpeaking()"),
  snippet("    function mountLiveBubble(", "    function draftBodyEl()"),
  snippet("    var pendingExecute = false;", "    // ── Plan handed over from Orchestrate"),
].join("\n");
assert.match(html, /document\.getElementById\("chatSend"\)\.onclick = sendFromBox;/);
assert.match(html, /m\.addEventListener\("click", toggleMic\)/);

const encoder = new TextEncoder();
function setup() {
  const nodes = new Map(), timers = new Map(), store = new Map(), turns = [];
  let notices = 0, micReleased = 0, listens = 0, played = 0, count = 0;
  function element(id = "") {
    const css = new Set(), children = [];
    return {
      id, style: {}, textContent: "", value: "", disabled: false, parentNode: null,
      selectionStart: 0, selectionEnd: 0, selectionDirection: "none",
      classList: {
        add: (k) => css.add(k), remove: (k) => css.delete(k), contains: (k) => css.has(k),
        toggle(k, on = !css.has(k)) { if (on) css.add(k); else css.delete(k); },
      },
      setAttribute() {}, setSelectionRange() {},
      get firstChild() { return children[0] ?? null; },
      get firstElementChild() { return children[0] ?? null; },
      appendChild(c) { this.insertBefore(c, null); },
      insertBefore(c, before) {
        const i = children.indexOf(before);
        if (i === -1) children.push(c);
        else children.splice(i, 0, c);
        c.parentNode = this;
        if (c.id) nodes.set(c.id, c);
      },
      removeChild(c) {
        const i = children.indexOf(c);
        if (i !== -1) children.splice(i, 1);
        c.parentNode = null;
        if (c.id) nodes.delete(c.id);
      },
      remove() { this.parentNode?.removeChild(this); },
      querySelector(selector) {
        return selector === ".tb-label" && id === "micBtn" ? nodes.get("micLabel") : null;
      },
    };
  }
  for (const id of ["voiceReplyStatus", "voiceStatus", "voiceStage", "voiceStageState", "voiceStageLat", "voiceStageEnd", "micBtn", "micLabel", "chatInput", "chatMessages", "chatSend", "chatSendStatus", "chatError"]) {
    nodes.set(id, element(id));
  }
  const gains = () => ({ connect() {}, disconnect() {} });
  const audio = {
    currentTime: 1, createGain: gains,
    createBuffer(_mono, n, sampleRate) {
      const samples = new Float32Array(n);
      return { duration: n / sampleRate, getChannelData: () => samples };
    },
    createBufferSource() { return { connect() {}, start() { played++; } }; },
  };
  const voice = {
    replies: false, mic: false, armed: false, rec: null, paused: false, sending: false,
    speaking: false, active: 0, nextTime: 0, cutTurn: -1, turnSeq: 0, note: "",
    ctx: audio, gain: gains(), analyser: {}, micStream: null,
  };
  const fakeTimer = (fn, ms) => { timers.set(++count, { fn, ms }); return count; };
  const ctx = vm.createContext({
    voice, window: {},
    document: {
      createElement: () => element(),
      getElementById: (id) => nodes.get(id) ?? null,
      querySelector: () => null,
    },
    CHAT_BASE: "/api/buzzy/chat", VOICE_KEY: "voice", LISTEN_KEY: "listen",
    chatEpoch: 0, chatMusicTurn: null, pendingChoice: null, chatState: { sessionId: "fixture-chat", slots: {}, messages: [] },
    recState: null, capState: null, pendingMic: null, micEpoch: 0, avatars: [],
    performance, atob, AbortController, DOMException, TextDecoder, ReadableStream, crypto: { randomUUID: () => "fake-attempt" },
    localStorage: { getItem: (k) => store.get(k), setItem: (k, v) => store.set(k, v) },
    setTimeout: fakeTimer, clearTimeout: (id) => timers.delete(id),
    setInterval: fakeTimer, clearInterval: (id) => timers.delete(id),
    getAuthHeaders: () => ({}), ensureChatSession: async () => ctx.chatState.sessionId,
    activeCompanyId: () => null, selectedModel: () => null, bzAgent: null,
    bzTakeView: () => null, bzBoard: () => null, bzFreezeView() {}, readThisBody: () => null,
    renderChatMessages() {}, announceChatReply(t) { if (t) notices++; }, renderSlotChecklist() {}, setChatMascot() {}, paintContext() {},
    logVoiceMetrics() { nodes.get("voiceStageLat").textContent = "0.1s turn · voice lane"; },
    musicFromDone: () => null, firstImageArtifact: () => null, settleLiveTalk() {}, showLiveTalk() {}, paintLiveMusic() {},
    paintBoardReply(bubble, text) { bubble.textContent = text; },
    b64ToBytes: (s) => Uint8Array.from(Buffer.from(s, "base64")),
    setAvatarState() {}, talkWho: () => "BeeZilla",
    dropCapture() {}, preRollStop() {}, probeStop() {}, bargeDisarm() {}, bargeArm() {}, startLevelLoop() {},
    ensureAudio: () => audio, ensureMic: () => null, stopListening() { voice.rec = null; },
    startListening() {
      listens++;
      if (!voice.micStream) voice.micStream = { getTracks: () => [{ stop() { micReleased++; } }] };
      // Recorder fallback clears stale input notes when opening a new capture window.
      voice.note = "";
      ctx.paintVoice();
    },
    rearmListening() {},
    fetch: async (url, options) => {
      assert.equal(url, "/api/buzzy/chat");
      assert.equal(options.method, "POST");
      const body = JSON.parse(options.body);
      const stream = new ReadableStream({
        start(controller) {
          turns.push({
            body,
            complete(done, { pcm = false } = {}) {
              const send = (event, payload) => controller.enqueue(encoder.encode("event: " + event + "\ndata: " + JSON.stringify(payload) + "\n\n"));
              if (done.reply) send("text", { t: done.reply });
              if (pcm) send("audio", { b64: "AQI=", format: "pcm16" });
              send("done", done);
              controller.close();
            },
          });
        },
      });
      return { ok: true, headers: { get: () => "text/event-stream" }, body: stream };
    },
  });
  vm.runInContext(code, ctx);
  const nativeSend = ctx.sendChatMessage;
  let fault;
  ctx.sendChatMessage = (...args) => nativeSend(...args).catch((err) => { fault = err; });
  const state = nodes.get("voiceReplyStatus");
  const input = nodes.get("chatInput");
  const ready = async (pred, why) => {
    for (let i = 0; i < 50; i++) {
      if (fault) throw fault;
      if (pred()) return;
      await new Promise((resolve) => setImmediate(resolve));
    }
    assert.fail(why + ": " + nodes.get("chatError").textContent);
  };
  const status = () => state.textContent;
  ctx.paintVoice();
  return {
    ctx, voice, turns, status, state, input, inputStatus: nodes.get("voiceStatus"),
    get notices() { return notices; }, get played() { return played; }, get listens() { return listens; }, get micReleased() { return micReleased; },
    async begin(text = "Deliberate user message.") {
      const expected = turns.length + 1;
      input.value = text;
      ctx.sendFromBox();
      await ready(() => turns.length === expected, "one deliberate Send starts one SSE turn");
      return turns.at(-1);
    },
    async settle(turn, done = { ok: true, reply: "Written reply." }, options) {
      turn.complete(done, options);
      await ready(() => !ctx.chatSendInFlight, "stream settles");
    },
    async noAudio() {
      ctx.toggleMic();
      const call = await this.begin();
      assert.equal(call.body.voice, true);
      await this.settle(call);
    },
    tick(ms) {
      for (const [id, task] of [...timers]) {
        if (task.ms !== ms) continue;
        timers.delete(id);
        task.fn();
      }
    },
  };
}

const cases = [
  ["no-audio voice reply tells the user in the accessible status and survives a relisten", async () => {
    const f = setup();
    await f.noAudio();
    assert.equal(f.notices, 1);
    assert.equal(f.played, 0);
    assert.equal(f.status(), replyWarning);
    assert.equal(f.state.classList.contains("hidden"), false);
    const before = f.listens;
    f.tick(600);
    f.tick(1200);
    assert(f.listens > before, "normal relisten still happens");
    assert.equal(f.status(), replyWarning);
    f.ctx.stageNote("Microphone blocked.");
    assert.equal(f.status(), "", "no output notice covers an input error");
    assert.equal(f.inputStatus.textContent, "Microphone blocked.");
  }],
  ["intentional next send clears the old notice and valid PCM is not called silent", async () => {
    const f = setup();
    await f.noAudio();
    assert.equal(f.status(), replyWarning);
    const next = await f.begin("Another deliberate message.");
    assert.notEqual(f.status(), replyWarning, "clears even before the new reply arrives");
    await f.settle(next, { ok: true, reply: "A spoken reply." }, { pcm: true });
    assert.equal(f.played, 1);
    assert.equal(f.notices, 2);
    assert.notEqual(f.status(), replyWarning);
  }],
  ["End, Pause, and conversation changes clear the settled notice", async () => {
    for (const action of ["end", "pause", "new conversation"]) {
      const f = setup();
      await f.noAudio();
      assert.equal(f.status(), replyWarning);
      if (action === "end") f.ctx.endVoice();
      else if (action === "pause") f.ctx.toggleMic();
      else f.ctx.advanceChatEpoch();
      assert.notEqual(f.status(), replyWarning);
      if (action === "end") { assert.equal(f.voice.mic, false); assert.equal(f.voice.replies, false); }
    }
  }],
  ["Pause cuts the current turn: skip late PCM, keep the written reply, and stay off mic", async () => {
    const f = setup();
    f.ctx.toggleMic();
    const req = await f.begin();
    f.ctx.toggleMic();
    const listens = f.listens;
    await f.settle(req, { ok: true, reply: "Written reply." }, { pcm: true });
    assert.equal(f.played, 0, "valid late PCM on the cut turn is not scheduled");
    assert.equal(f.notices, 1, "the written assistant reply still settles");
    assert.equal(f.ctx.chatState.messages.at(-1).content, "Written reply.");
    assert.notEqual(f.status(), replyWarning);
    assert.equal(f.voice.mic, false);
    assert.equal(f.micReleased, 1);
    f.tick(600);
    f.tick(1200);
    assert.equal(f.listens, listens);
  }],
  ["Pause settles the words already in the draft without sending or reopening the mic", async () => {
    const f = setup();
    f.ctx.toggleMic();
    f.voice.uttId = 7;
    let micAtStop;
    const recorder = { stop() { micAtStop = f.voice.mic; } };
    f.voice.rec = recorder;
    f.input.value = "Typed first.";
    f.ctx.dictLive(7, "Then these dictated words.");
    assert.equal(f.input.value, "Typed first. Then these dictated words.");
    f.ctx.toggleMic();
    assert.equal(micAtStop, true, "finish the current window before disabling capture");
    assert.equal(recorder._bzStale, true, "the ended recognizer cannot discard its old results");
    assert.equal(f.ctx.dict.closed[7], true, "the real dictation window committed the words");
    assert.equal(f.ctx.dictBusy(), false);
    f.ctx.dictFinal(7, "A stale recognizer callback must not change it.");
    assert.equal(f.input.value, "Typed first. Then these dictated words.");
    assert.equal(f.turns.length, 0, "only an explicit Send submits the draft");
    assert.equal(f.voice.mic, false);
  }],
  ["a reply in a conversation already left shows no warning in its replacement", async () => {
    const f = setup();
    f.ctx.toggleMic();
    const req = await f.begin();
    f.ctx.advanceChatEpoch();
    f.ctx.chatState.sessionId = "another-conversation";
    await f.settle(req);
    assert.equal(f.notices, 0);
    assert.notEqual(f.status(), replyWarning);
  }],
  ["a typed turn stays a typed turn even if the mic is enabled before the text arrives", async () => {
    for (const midTurn of [false, true]) {
      const f = setup();
      const req = await f.begin();
      assert.equal(req.body.voice, undefined);
      if (midTurn) f.ctx.toggleMic();
      await f.settle(req);
      assert.notEqual(f.status(), replyWarning);
    }
  }],
  ["blank successful or unsuccessful replies do not claim there is an answer to read", async () => {
    for (const done of [{ ok: true, reply: "   " }, { ok: false, reply: "", error: "That turn didn't finish." }]) {
      const f = setup();
      f.ctx.toggleMic();
      const req = await f.begin();
      await f.settle(req, done);
      assert.notEqual(f.status(), replyWarning);
    }
  }],
];
let errors = 0;
for (const [label, run] of cases) {
  try { await run(); console.log("PASS", label); }
  catch (err) { errors++; console.error("FAIL", label, "\n", err.stack); }
}
console.log(cases.length - errors, "passed;", errors, "failed");
if (errors) process.exitCode = 1;
