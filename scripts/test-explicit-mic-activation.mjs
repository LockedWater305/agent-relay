// Actual Talk boot/nav and Settings diagnostic event handlers, with only fake
// DOM, storage, media and fetch. No browser, microphone, network or provider.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Script, createContext } from "node:vm";
import test from "node:test";

const read = path => readFileSync(new URL("../public/buzzy/" + path, import.meta.url), "utf8");
const talk = read("talk.html"), nav = read("nav.js"), settings = read("settings.html");
const scriptlets = html => [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)]
  .filter(m => !/\bsrc\s*=/.test(m[1])).map(m => m[2]);
function fn(text, name, indent = "    ") {
  const m = text.match(new RegExp("^" + indent + "function " + name + "\\([^]*?^" + indent + "\\}", "m"));
  assert.ok(m, name);
  return m[0];
}
const diagnosticBegin = settings.indexOf("      // ── microphone diagnostics");
const diagnosticEnd = settings.indexOf("    </script>", diagnosticBegin);
assert.ok(diagnosticBegin >= 0 && diagnosticEnd > diagnosticBegin);
const diagnostic = settings.slice(diagnosticBegin, diagnosticEnd);
const titleStart = nav.indexOf("  var bzTitle = {");
const titleEnd = nav.indexOf("  function voiceDock(", titleStart);
assert.ok(titleStart >= 0 && titleEnd > titleStart);
const title = nav.slice(titleStart, titleEnd);
const deferred = () => {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
};
const flush = async () => { for (let i = 0; i < 30; i++) await Promise.resolve(); };
const eligibilityPath = "/api/buzzy/audio-input-capability";
const allowedMic = () => ({ ok: true, json: async () => ({ ok: true, version: 1, input: "guarded_server" }) });
const refusedMic = code => ({ ok: false, json: async () => ({ ok: false, input: "disabled", code, error: "synthetic diagnostics detail" }) });
function checkFileFree(url, options) {
  assert.equal(url, eligibilityPath);
  assert.equal(options.method, "GET");
  assert.equal(options.credentials, "same-origin");
  assert.equal(options.redirect, "error");
  assert.equal(options.cache, "no-store");
  assert.equal(options.body, undefined);
  assert.equal(options.headers, undefined);
}

function fakeDom() {
  const nodes = new Map();
  class Element {
    constructor() {
      this.events = new Map(); this.attributes = new Map(); this.classes = new Set();
      this.style = {}; this.textContent = ""; this.innerHTML = ""; this.value = ""; this.disabled = false;
      this.children = new Map(); this.isConnected = true;
      this.classList = { toggle: (k, on) => on ? this.classes.add(k) : this.classes.delete(k) };
    }
    set id(v) { nodes.set(v, this); }
    setAttribute(k, v) { this.attributes.set(k, v); }
    getAttribute(k) { return this.attributes.get(k) ?? null; }
    removeAttribute(k) { this.attributes.delete(k); }
    addEventListener(type, fn) {
      if (!this.events.has(type)) this.events.set(type, new Set());
      this.events.get(type).add(fn);
    }
    removeEventListener(type, fn) { this.events.get(type)?.delete(fn); }
    dispatchEvent(event) { return [...(this.events.get(event.type) ?? [])].map(fn => fn(event)); }
    dispatch(type, props = {}) { return this.dispatchEvent({ type, target: this, ...props }); }
    querySelector(selector) {
      if (!this.children.has(selector)) this.children.set(selector, new Element());
      return this.children.get(selector);
    }
    appendChild() {}
  }
  const doc = new Element();
  doc.title = "BeeZilla — Chat";
  doc.getElementById = id => nodes.get(id) ?? null;
  doc.createElement = () => new Element();
  const node = id => {
    if (!nodes.has(id)) { const x = new Element(); x.id = id; }
    return nodes.get(id);
  };
  return { doc, node, forget: id => nodes.delete(id) };
}

function talkHarness({ desktop = false, savedReply = false, holdEligibility = false, page = "talk" } = {}) {
  const { doc, node, forget } = fakeDom();
  for (const id of ["micBtn", "voiceToggle", "voiceStageEnd", "voiceStatus", "voiceStage", "voiceStageState"]) node(id);
  const activity = [], storage = new Map([["bz_listen_mode", "1"], ["bz_voice_replies", savedReply ? "1" : "0"]]);
  const eligibility = [], timers = new Map();
  let timeId = 0;
  class Recognition {
    constructor() { activity.push("recognizer"); }
    start() { activity.push("recognition"); }
    stop() { activity.push("recognition-stop"); }
  }
  const w = Object.assign(doc.createElement("window"), { SpeechRecognition: Recognition, ...(desktop ? { beezilla: {} } : {}) });
  const scope = createContext({
    document: doc, window: w, AbortController,
    localStorage: { getItem: k => storage.get(k), setItem: (k, v) => storage.set(k, v) },
    VOICE_KEY: "bz_voice_replies", LISTEN_KEY: "bz_listen_mode", PROBE_ON: false,
    voice: { armed: false, mic: false, rec: null, speaking: false, sending: false, note: "" }, capState: null, recState: null, recAcquiring: null,
    clipHasSpeech: () => false, startCapture: () => activity.push("browser-capture"),
    startRecording: () => activity.push("recorder"), invalidateSpeechRequest: () => activity.push("discard-transcription"),
    cancelRecording() {}, preRollStop() {}, mountAvatars() {}, setAvatarState() {}, toggleVoiceReplies() {}, stopSpeaking() {},
    releaseMic: () => activity.push("released"),
    section: () => typeof page === "function" ? page() : page, setInterval: () => 1, clearInterval() {},
    setTimeout: (f, ms) => {
      ++timeId;
      if (ms === 8000 || ms === 250) timers.set(timeId, Object.assign(f, { delay: ms }));
      return timeId;
    }, clearTimeout: id => timers.delete(id),
    fetch(url, init) {
      checkFileFree(url, init);
      const request = deferred();
      eligibility.push({ ...request, init });
      return holdEligibility ? request.promise : Promise.resolve(allowedMic());
    },
  });
  const names = ["voicePref", "saveVoicePref", "listenPref", "saveListenPref", "paintVoice", "srAvailable",
    "startListening", "stopListening", "stageNote", "cancelTalkMicAdmission", "toggleMic", "initVoice"];
  new Script(names.map(name => fn(talk, name)).join("\n") + "\n" + title + "\n" + fn(nav, "voiceDock", "  ") + "\ninitVoice(); voiceDock(document.createElement('span'));").runInContext(scope);
  return { activity, eligibility, timers, storage, doc, node, forget, scope, w };
}

test("affected inline scripts still parse", () => {
  for (const html of [talk, settings]) for (const s of scriptlets(html)) new Script(s);
});
test("stored Listen paints Resume and generic clicks/typing never activate either transcriber", () => {
  for (const desktop of [false, true]) {
    const h = talkHarness({ desktop });
    assert.equal(h.scope.voice.armed, true);
    assert.equal(h.scope.voice.mic, false);
    assert.equal(h.scope.voice.replies, false);
    assert.match(h.node("voiceStatus").textContent, /paused.*Resume/i);
    assert.equal(h.node("micBtn").attributes.get("aria-label"), "Resume listening");
    assert.equal(h.node("bzVoiceMic").querySelector(".bz-voice-label").textContent, "Resume");
    assert.equal(h.doc.title, "BeeZilla — Chat");
    h.w.BeeZillaTitle.setPage("BeeZilla — Settings");
    assert.equal(h.doc.title, "BeeZilla — Settings");
    h.doc.dispatch("pointerdown"); h.doc.dispatch("keydown");
    assert.deepEqual(h.activity, []);
    assert.deepEqual(h.eligibility, []);
    assert.equal(h.scope.voice.mic, false);
    assert.equal(h.scope.voice.replies, false);
    assert.equal(h.node("voiceStage").classes.has("hidden"), true);
    assert.equal(h.storage.get("bz_voice_replies"), "0");
  }
});
test("only the explicit Talk or nav Resume starts the chosen path; Stop still releases", async () => {
  for (const desktop of [false, true]) {
    const h = talkHarness({ desktop });
    h.node(desktop ? "micBtn" : "bzVoiceMic").dispatch("click");
    if (desktop) assert.deepEqual(h.activity, [], "no native permission request before the reply");
    await flush();
    assert.equal(h.eligibility.length, desktop ? 1 : 0);
    assert.equal(h.scope.voice.mic, true);
    assert.equal(h.scope.voice.armed, false);
    assert.equal(h.scope.voice.replies, true);
    assert.match(h.doc.title, /Listening/);
    h.w.BeeZillaTitle.setPage("BeeZilla — Library");
    assert.match(h.doc.title, /Listening/);
    assert.deepEqual(h.activity, desktop ? ["recorder"] : ["recognizer", "recognition", "browser-capture"]);
    h.node("bzVoiceStop").dispatch("click");
    assert.equal(h.scope.voice.mic, false);
    assert.equal(h.storage.get("bz_listen_mode"), "0");
    assert.ok(h.activity.includes("discard-transcription") && h.activity.includes("released"));
    assert.equal(h.doc.title, "BeeZilla — Library");
    h.doc.dispatch("pointerdown"); h.doc.dispatch("keydown");
    assert.equal(h.scope.voice.mic, false);
  }
});
test("a separately stored Speak replies preference stays available without activating the mic", () => {
  const h = talkHarness({ savedReply: true });
  assert.equal(h.scope.voice.replies, true);
  assert.equal(h.scope.voice.mic, false);
  assert.deepEqual(h.activity, []);
});

test("native Talk checks Local Only before enabling listening, and only an intentional retry can start", async () => {
  const h = talkHarness({ desktop: true, holdEligibility: true });
  h.node("micBtn").dispatch("click"); await flush();
  assert.equal(h.eligibility.length, 1);
  assert.equal(h.scope.voice.mic, false);
  assert.equal(h.node("micBtn").getAttribute("aria-label"), "Cancel microphone check");
  assert.deepEqual(h.activity, []);
  h.eligibility[0].resolve(refusedMic("audio_input_local_only")); await flush();
  assert.equal(h.scope.voice.mic, false);
  assert.match(h.node("voiceStatus").textContent, /Local Only.*typed chat/i);
  assert.deepEqual(h.activity, []);
  assert.equal(h.storage.get("bz_voice_replies"), "0");
  h.doc.dispatch("pointerdown"); h.doc.dispatch("keydown"); await flush();
  assert.equal(h.eligibility.length, 1, "refusal never retries automatically");
  h.node("micBtn").dispatch("click"); await flush();
  h.eligibility[1].resolve(allowedMic()); await flush();
  assert.equal(h.scope.voice.mic, true);
  assert.deepEqual(h.activity, ["recorder"]);
  assert.equal(h.node("micBtn").getAttribute("aria-busy"), "false");
});

test("native Talk Stop, mic cancellation, navigation, deadline and unavailable policy never open the device", async () => {
  for (const retire of ["mic", "stop", "nav", "timer", "unavailable", "network", "unrecognized"]) {
    const h = talkHarness({ desktop: true, holdEligibility: true });
    h.w.BeeZillaShell = { navigationEpoch: 1 };
    h.node("micBtn").dispatch("click"); await flush();
    const request = h.eligibility[0];
    if (retire === "mic") h.node("micBtn").dispatch("click");
    if (retire === "stop") h.w.BeeZillaVoice.stop();
    if (retire === "nav") h.w.BeeZillaShell.navigationEpoch++;
    if (retire === "timer") [...h.timers.values()][0]();
    if (retire === "unavailable") request.resolve(refusedMic("audio_input_policy_unavailable"));
    else if (retire === "network") request.reject(new Error("synthetic network detail"));
    else if (retire === "unrecognized") request.resolve({ ok: true, json: async () => ({ ok: true, version: 2, input: "guarded_server" }) });
    else request.resolve(allowedMic()); // even an already queued response must lose ownership
    await flush();
    assert.equal(h.scope.voice.mic, false);
    assert.ok(!h.activity.includes("recorder"));
    assert.equal(request.init.signal.aborted, true);
    assert.equal(h.timers.size, 0);
    assert.doesNotMatch(h.node("voiceStatus").textContent, /synthetic .*detail/);
    if (["timer", "unavailable", "network", "unrecognized"].includes(retire)) {
      assert.match(h.node("voiceStatus").textContent, /could not check.*typed chat.*try again/i);
    }
  }
});

test("the shell microphone reports a cached Talk refusal and offers cancellation outside Talk", async () => {
  const h = talkHarness({ desktop: true, holdEligibility: true, page: "library" });
  const mic = h.node("bzVoiceMic"), stop = h.node("bzVoiceStop"), notice = h.node("bzVoiceCheck");
  mic.dispatch("click"); await flush();
  assert.equal(mic.getAttribute("aria-label"), "Cancel microphone check");
  assert.equal(notice.hidden, false);
  assert.match(notice.textContent, /checking microphone/i);
  assert.equal(stop.getAttribute("aria-label"), "Cancel microphone check");
  assert.equal(stop.style.display, "");
  stop.dispatch("click");
  h.eligibility[0].resolve(allowedMic()); await flush();
  assert.deepEqual(h.activity.filter(item => item === "recorder"), []);
  assert.equal(notice.hidden, true);
  mic.dispatch("click"); await flush();
  h.eligibility[1].resolve(refusedMic("audio_input_local_only")); await flush();
  assert.equal(notice.getAttribute("role"), "status");
  assert.equal(notice.hidden, false);
  assert.match(notice.textContent, /Local Only.*typed chat/i);
  assert.equal(mic.getAttribute("aria-label"), "Listen");
});

function settingsHarness({ permission, enumerate, abort = true, holdEligibility = false } = {}) {
  const { doc, node, forget } = fakeDom();
  const w = doc.createElement("window");
  const opening = [], recorders = [], requests = [], contexts = [], timers = new Map(), frames = new Map();
  const eligibility = [];
  let id = 0;
  class AudioContext {
    constructor() { this.state = "running"; this.closed = 0; this.disconnected = 0; contexts.push(this); }
    createMediaStreamSource() { return { connect() {}, disconnect: () => { this.disconnected++; } }; }
    createAnalyser() { return { getFloatTimeDomainData: b => b.fill(0.05) }; }
    close() { this.state = "closed"; this.closed++; return Promise.resolve(); }
  }
  class MediaRecorder {
    static isTypeSupported() { return true; }
    constructor(stream, cfg) { this.stream = stream; this.mimeType = cfg.mimeType; this.state = "inactive"; this.stops = 0; recorders.push(this); }
    start() { this.state = "recording"; }
    stop() {
      assert.equal(this.state, "recording");
      this.state = "inactive"; this.stops++;
      this.ondataavailable?.({ data: new Blob(["synthetic marker"]) });
      this.onstop?.();
    }
  }
  const logs = [], copied = [];
  Object.assign(w, { AudioContext, MediaRecorder });
  const ctx = createContext({
    $: node, window: w, document: doc, MediaRecorder, Blob, AbortController: abort ? AbortController : undefined,
    appBridge: { log: text => logs.push(text) },
    say: (element, value) => { element.textContent = value; },
    navigator: { mediaDevices: {
      getUserMedia: constraints => {
        const d = deferred(); opening.push({ ...d, constraints }); return d.promise;
      },
      enumerateDevices: enumerate ?? (() => Promise.resolve([])),
    }, permissions: { query: () => permission ?? Promise.resolve({ state: "prompt" }) },
      clipboard: { writeText: async text => copied.push(text) } },
    setTimeout: f => { timers.set(++id, f); return id; }, clearTimeout: value => timers.delete(value),
    requestAnimationFrame: f => { frames.set(++id, f); return id; }, cancelAnimationFrame: value => frames.delete(value),
    fetch: (url, init) => {
      const d = deferred();
      if (url === eligibilityPath) {
        checkFileFree(url, init);
        eligibility.push({ ...d, init });
        return holdEligibility ? d.promise : Promise.resolve(allowedMic());
      }
      requests.push({ ...d, url, init });
      return d.promise;
    },
  });
  const ids = ["microphone", "mic-device", "mic-allow", "mic-test", "mic-status", "mic-meter", "mic-fill", "mic-result", "mic-copy", "mic-copy-status"];
  function mount() {
    for (const id of ids) { forget(id); node(id); }
    if (/<section id="microphone"[^>]*\bdata-bz-before-remove\b/.test(settings))
      node("microphone").setAttribute("data-bz-before-remove", "");
    node("mic-test").textContent = "Record 3 s & transcribe";
    const select = node("mic-device");
    select.value = "fixture-A";
    select.options = [];
    select.replaceChildren = (...options) => { select.options = options; };
    node("logs-path").textContent = "Log: /fixture-private-profile/support.log";
    new Script("(function(){\n" + diagnostic + "\n})();").runInContext(ctx);
  }
  mount();
  const emit = (id, type = "click") => node(id).dispatch(type);
  return { doc, node, w, activity: { opening, recorders, requests, contexts, timers, frames, logs, copied, eligibility }, emit, mount,
    select(value) { node("mic-device").value = value; emit("mic-device", "change"); },
    get button() { return node("mic-test"); } };
}

function fakeStream() {
  const tracks = Array.from({ length: 2 }, () => ({
    stops: 0, readyState: "live", label: "Fixture input", getSettings: () => ({ sampleRate: 16000 }),
    stop() { this.stops++; this.readyState = "ended"; },
  }));
  return { tracks, getAudioTracks: () => tracks, getTracks: () => tracks };
}
const fixtureResponse = text => ({ ok: true, json: async () => ({ ok: true, text, ms: 1, model: "fixture" }) });

test("selecting an input while idle never requests access; explicit Allow uses the chosen device", async () => {
  const gate = deferred(), h = settingsHarness({ permission: gate.promise });
  h.select("fixture-B"); h.select("fixture-C");
  gate.resolve({ state: "granted" }); await flush();
  assert.equal(h.activity.opening.length, 0);
  assert.match(h.node("mic-status").textContent, /Input changed/);
  h.emit("mic-allow");
  await flush();
  assert.equal(h.activity.opening.length, 1);
  assert.equal(h.activity.opening[0].constraints.audio.deviceId.exact, "fixture-C");
  h.activity.opening[0].resolve(fakeStream()); await flush();
  assert.equal(h.activity.contexts.length, 1);
  assert.equal(h.activity.recorders.length, 0);
  assert.equal(h.activity.requests.length, 0);
});

test("late permission after an input change is discarded without replacing a new stream", async () => {
  const h = settingsHarness();
  h.emit("mic-allow");
  await flush();
  h.select("fixture-B");
  assert.equal(h.activity.opening.length, 1);
  h.emit("mic-allow");
  await flush();
  const old = fakeStream(), active = fakeStream();
  h.activity.opening[1].resolve(active); await flush();
  h.activity.opening[0].resolve(old); await flush();
  assert.deepEqual(old.tracks.map(t => t.stops), [1, 1]);
  assert.deepEqual(active.tracks.map(t => t.stops), [0, 0]);
  assert.equal(h.activity.contexts.length, 1);
  assert.match(h.node("mic-status").textContent, /Microphone ready/);
});

test("input change during device enumeration drops the old stream before it can attach a meter", async () => {
  const slow = deferred();
  let reads = 0;
  const h = settingsHarness({ enumerate: () => ++reads === 2 ? slow.promise : Promise.resolve([]) });
  const [oldDone] = h.emit("mic-test"), old = fakeStream();
  await flush();
  h.activity.opening[0].resolve(old); await flush();
  assert.equal(h.activity.contexts.length, 0);
  h.select("fixture-B");
  assert.deepEqual(old.tracks.map(t => t.stops), [1, 1]);
  assert.equal(h.activity.opening.length, 1);
  h.emit("mic-allow");
  await flush();
  h.activity.opening[1].resolve(fakeStream()); await flush();
  slow.resolve([{ deviceId: "obsolete", kind: "audioinput" }]); await oldDone;
  assert.equal(h.activity.contexts.length, 1);
  assert.equal(h.activity.recorders.length, 0);
  assert.doesNotMatch(h.node("mic-device").innerHTML, /obsolete/);
});

test("an obsolete permission rejection cannot replace the current input's status", async () => {
  const h = settingsHarness(), [oldDone] = h.emit("mic-test");
  await flush();
  h.select("fixture-B");
  h.emit("mic-allow");
  await flush();
  h.activity.opening[1].resolve(fakeStream()); await flush();
  h.activity.opening[0].reject(new Error("old permission result")); await oldDone;
  assert.match(h.node("mic-status").textContent, /Microphone ready/);
  assert.equal(h.activity.recorders.length, 0);
  assert.equal(h.activity.requests.length, 0);
});

test("input change closes the current meter and recorder and discards queued old output", async () => {
  const h = settingsHarness(), [done] = h.emit("mic-test");
  await flush();
  const stream = fakeStream();
  h.activity.opening[0].resolve(stream); await flush();
  const old = h.activity.recorders[0], ondata = old.ondataavailable, onstop = old.onstop;
  const oldTimer = [...h.activity.timers.values()][0], oldFrame = [...h.activity.frames.values()][0];
  h.select("fixture-C");
  ondata({ data: new Blob(["obsolete fixture"]) }); onstop(); oldTimer(); oldFrame();
  await done;
  assert.equal(h.activity.opening.length, 1);
  assert.equal(h.activity.requests.length, 0);
  assert.equal(old.stops, 1);
  assert.deepEqual(stream.tracks.map(t => t.stops), [1, 1]);
  assert.equal(h.activity.contexts[0].disconnected, 1);
  assert.equal(h.activity.contexts[0].closed, 1);
  assert.equal(h.activity.timers.size, 0);
  assert.equal(h.activity.frames.size, 0);
  assert.equal(h.node("mic-meter").hidden, true);
  assert.equal(h.node("mic-fill").style.width, "0%");
  assert.equal(h.button.disabled, false);
  assert.match(h.node("mic-result").textContent, /Not tested on this input/);
});

test("changing inputs aborts an in-flight test and a late response cannot touch the replacement", async () => {
  for (const abort of [true, false]) {
    const h = settingsHarness({ abort });
    const [oldDone] = h.emit("mic-test");
    await flush();
    h.activity.opening[0].resolve(fakeStream()); await flush();
    [...h.activity.timers.values()][0](); await flush();
    const old = h.activity.requests[0], body = deferred();
    old.resolve({ ok: true, json: () => body.promise }); await flush();
    h.select("fixture-B");
    if (abort) assert.equal(old.init.signal.aborted, true);
    assert.equal(h.activity.opening.length, 1);
    const [newDone] = h.emit("mic-test");
    await flush();
    body.resolve({ ok: true, text: "obsolete fixture", model: "fixture" }); await oldDone;
    assert.equal(h.button.disabled, true);
    assert.match(h.node("mic-result").textContent, /Not tested on this input/);
    assert.doesNotMatch(h.activity.logs.join("\n"), /obsolete fixture/);
    h.activity.opening[1].resolve(fakeStream()); await flush();
    [...h.activity.timers.values()][0](); await flush();
    h.activity.requests[1].resolve(fixtureResponse("new fixture")); await newDone;
    assert.match(h.node("mic-result").textContent, /new fixture/);
    assert.equal(h.button.disabled, false);
  }
});

test("explicit Record still produces exactly one synthetic test and reuses an explicit Allow", async () => {
  const h = settingsHarness();
  h.emit("mic-allow");
  await flush();
  const [done] = h.emit("mic-test");
  await flush();
  const [repeat] = h.emit("mic-test");
  await repeat;
  assert.equal(h.activity.opening.length, 1);
  h.activity.opening[0].resolve(fakeStream()); await flush();
  assert.equal(h.activity.recorders.length, 1);
  [...h.activity.timers.values()][0](); await flush();
  assert.equal(h.activity.requests.length, 1);
  assert.equal(h.activity.requests[0].url, "/api/buzzy/transcribe");
  assert.equal(h.activity.requests[0].init.method, "POST");
  h.activity.requests[0].resolve(fixtureResponse("explicit fixture"));
  await done;
  assert.match(h.node("mic-result").textContent, /explicit fixture/);
  assert.equal(h.button.textContent, "Record 3 s & transcribe");
});

test("pagehide retires a pending permission, and BFCache only restores explicit controls", async () => {
  const h = settingsHarness(), [oldDone] = h.emit("mic-test"), old = fakeStream();
  await flush();
  h.w.dispatch("pagehide", { persisted: true });
  assert.equal(h.button.disabled, false);
  h.emit("mic-allow");  // even an old queued click while suspended cannot open
  assert.equal(h.activity.opening.length, 1);
  h.w.dispatch("pageshow", { persisted: true });
  assert.equal(h.activity.opening.length, 1, "restore must not request a stream");
  const [freshDone] = h.emit("mic-test");
  await flush();
  const fresh = fakeStream();
  h.activity.opening[1].resolve(fresh);
  h.activity.opening[0].resolve(old);
  await oldDone; await flush();
  assert.deepEqual(old.tracks.map(t => t.stops), [1, 1]);
  assert.deepEqual(fresh.tracks.map(t => t.stops), [0, 0]);
  assert.equal(h.activity.contexts.length, 1);
  assert.equal(h.activity.recorders.length, 1);
  assert.equal(h.button.disabled, true, "obsolete finally must not reset the new test");
  [...h.activity.timers.values()][0](); await flush();
  h.activity.requests[0].resolve(fixtureResponse("restored explicit test"));
  await freshDone;
  assert.match(h.node("mic-result").textContent, /restored explicit test/);
});

test("pagehide stops the active test and earlier queued timer, recorder and RAF cannot send", async () => {
  const h = settingsHarness(), [done] = h.emit("mic-test"), stream = fakeStream();
  await flush();
  h.activity.opening[0].resolve(stream); await flush();
  const rec = h.activity.recorders[0], ondata = rec.ondataavailable, onstop = rec.onstop;
  const timer = [...h.activity.timers.values()][0], frame = [...h.activity.frames.values()][0];
  h.w.dispatch("pagehide", { persisted: false });
  assert.deepEqual(stream.tracks.map(t => t.stops), [1, 1], "tracks stop before pagehide returns");
  assert.equal(rec.stops, 1);
  assert.equal(h.activity.contexts[0].closed, 1);
  assert.equal(h.activity.contexts[0].disconnected, 1);
  assert.equal(h.activity.timers.size + h.activity.frames.size, 0);
  ondata({ data: new Blob(["stale fixture"]) }); onstop(); timer(); frame();
  await done;
  assert.equal(h.activity.requests.length, 0);
  assert.equal(h.node("mic-meter").hidden, true);
  assert.match(h.node("mic-status").textContent, /Microphone is off/);
});

test("pagehide aborts the diagnostic POST and a late body cannot repaint restored Settings", async () => {
  for (const abort of [true, false]) {
    const h = settingsHarness({ abort }), [done] = h.emit("mic-test"), stream = fakeStream();
    await flush();
    h.activity.opening[0].resolve(stream); await flush();
    [...h.activity.timers.values()][0](); await flush();
    const request = h.activity.requests[0], body = deferred();
    request.resolve({ ok: true, json: () => body.promise }); await flush();
    h.w.dispatch("pagehide", { persisted: true });
    if (abort) assert.equal(request.init.signal.aborted, true);
    assert.deepEqual(stream.tracks.map(t => t.stops), [1, 1]);
    h.w.dispatch("pageshow", { persisted: true });
    body.resolve({ ok: true, text: "abandoned synthetic result" }); await done;
    assert.equal(h.activity.opening.length, 1);
    assert.equal(h.node("mic-result").textContent, "Not tested yet.");
    assert.doesNotMatch(h.activity.logs.join("\n"), /abandoned synthetic result/);
  }
});

// Keep the real go() promise/guard sequencing and stashCurrent()/restore()
// decisions. Only fetch, wrapping/importing the fixture DOM and rendering are
// stubs; no real browser, audio or network runs.
function shellHarness(h, { onTalk } = {}) {
  const SETTINGS = "/buzzy/settings", BASE = "https://fixture.invalid";
  let active, url = new URL(SETTINGS, BASE);
  const trace = [], held = new Map(), replacements = [];
  const hidden = {
    appendChild(page) { active = null; page.parentNode = hidden; trace.push(["keep-alive", page.key]); },
    removeChild(page) { assert.equal(page.parentNode, hidden); page.parentNode = null; },
  };
  function wrap(key) {
    const page = h.doc.createElement("div");
    page.key = key;
    page.id = "bzPage";
    page.setAttribute("data-bz-path", key);
    page.owner = key === SETTINGS ? h.node("microphone") : h.doc.createElement("main");
    page.querySelector = () => null;
    page.querySelectorAll = () => page.owner.attributes.has("data-bz-before-remove") ? [page.owner] : [];
    return page;
  }
  const lookup = h.doc.getElementById;
  h.doc.getElementById = id => id === "bzPage" ? active : id === "bzPageCache" ? hidden : lookup(id);
  h.doc.querySelectorAll = () => [];
  h.doc.body = {
    removeChild(page) {
      assert.equal(active, page);
      trace.push(["remove", page.key]);
      page.owner.isConnected = false;
      active = null;
    },
    insertBefore(page, container) {
      assert.equal(container, hidden);
      assert.equal(active, null);
      active = page;
      page.parentNode = this;
      trace.push(["mount", page.key]);
    },
  };
  active = wrap(SETTINGS);
  active.parentNode = h.doc.body;
  const context = createContext({
    URL, Event, location: { get href() { return url.href; }, origin: BASE,
      replace(path) { url = new URL(path, BASE); replacements.push(url.pathname); } },
    history: { pushState: (_, __, path) => { url = new URL(path, BASE); },
      replaceState: (_, __, path) => { url = new URL(path, BASE); } },
    window: h.w, document: h.doc,
    ensurePageWrapper: () => active, adoptStyles() {}, buildFromDoc: (_, key) => wrap(key),
    DOMParser: class { parseFromString() { return { title: "Synthetic destination" }; } },
    fetch(href) {
      const wait = held.get(new URL(href).pathname);
      return wait?.promise ?? Promise.resolve({ ok: true, text: async () => "fixture" });
    },
    runScripts(page) {
      if (page.key === SETTINGS) { h.mount(); page.owner = h.node("microphone"); }
      if (page.key === "/buzzy/talk") onTalk?.(page);
      return Promise.resolve();
    },
  });
  new Script(`var currentKey = "${SETTINGS}", currentReady = true, cache = {},
    busy = false, navigationId = 0, pendingNavigation = null, commitQueue = Promise.resolve(), draftNavNotice = null,
    KEEP_ALIVE = ["/buzzy/talk"];
    function finish(key) { currentKey = key; currentReady = true; }
    ${["keyOf", "isShellPath", "keepAlive", "stashCurrent", "restore", "hasUnsentTalkDraft", "clearDraftNavNotice", "offerDraftSafeRetry", "go"].map(name => fn(nav, name, "  ")).join("\n")}`).runInContext(context);
  return { go: path => context.go(path), trace, held, replacements,
    get active() { return active; }, get currentKey() { return context.currentKey; },
    get navigationEpoch() { return context.navigationId; }, get busy() { return context.busy; } };
}

function coldTalkHarness() {
  let shell;
  const h = talkHarness({ desktop: true, holdEligibility: true,
    page: () => shell?.active?.key === "/buzzy/talk" ? "talk" : "settings" });
  const engine = h.w.BeeZillaVoice, talkButton = h.node("micBtn");
  delete h.w.BeeZillaVoice;
  h.forget("micBtn");
  talkButton.click = () => talkButton.dispatch("click");
  shell = shellHarness(h, { onTalk: page => {
    talkButton.id = "micBtn";
    page.querySelector = selector => selector === "#micBtn" ? talkButton : null;
    h.w.BeeZillaVoice = engine;
  } });
  h.w.BeeZillaShell = shell;
  return Object.assign(h, {
    shell,
    click: () => h.node("bzVoiceMic").dispatch("click"),
    stop: () => h.node("bzVoiceStop").dispatch("click"),
    remountDock() {
      for (const id of ["bzVoiceDock", "bzVoiceMic", "bzVoiceStop", "bzVoiceCheck"]) h.forget(id);
      new Script("voiceDock(document.createElement('span'));").runInContext(h.scope);
    },
    delayed: () => [...h.timers.values()].filter(f => f.delay === 250),
    opens: () => h.activity.filter(x => x === "recorder").length,
    exposeTalkClick: () => talkButton.click(),
  });
}

test("cold desktop Listen starts only on its confirmed Talk mount; cached Listen still checks immediately", async () => {
  const h = coldTalkHarness();
  h.click();
  assert.equal(h.node("bzVoiceMic").getAttribute("aria-busy"), "true");
  assert.equal(h.node("bzVoiceStop").getAttribute("aria-label"), "Cancel microphone start");
  await flush();
  assert.equal(h.shell.active.key, "/buzzy/talk");
  assert.equal(h.eligibility.length, 0);
  assert.equal(h.delayed().length, 1);
  h.delayed()[0](); await flush();
  assert.equal(h.eligibility.length, 1);
  assert.equal(h.opens(), 0);
  h.eligibility[0].resolve(allowedMic()); await flush();
  assert.equal(h.opens(), 1);
  assert.equal(h.delayed().length, 0);
  await h.shell.go("/buzzy/library");
  h.stop(); h.click(); await flush();
  assert.equal(h.eligibility.length, 2);
  assert.equal(h.delayed().length, 0);
  h.eligibility[1].resolve(allowedMic()); await flush();
  assert.equal(h.opens(), 2);
});

test("the old cold Listen never starts after leaving, revisiting, or replacing the confirmed Talk mount", async () => {
  for (const action of ["leave", "revisit", "replace-button"]) {
    const h = coldTalkHarness(); h.click(); await flush();
    const timer = h.delayed()[0], mounted = h.shell.active;
    assert.ok(timer); assert.equal(mounted.key, "/buzzy/talk");
    if (action === "replace-button") mounted.querySelector = () => h.doc.createElement("button");
    else {
      assert.equal(await h.shell.go("/buzzy/library"), true);
      if (action === "revisit") {
        assert.equal(await h.shell.go("/buzzy/talk"), true);
        assert.equal(h.shell.active, mounted, "same cached mount, but a new navigation epoch");
      }
    }
    timer(); await flush();
    assert.equal(h.eligibility.length, 0);
    assert.equal(h.opens(), 0);
    assert.equal(h.delayed().length, 0);
  }
});

test("superseded or failed cold routing leaves no delayed activation and a deliberate retry works", async () => {
  for (const action of ["supersede", "failed"]) {
    const h = coldTalkHarness(), wait = deferred();
    h.shell.held.set("/buzzy/talk", wait);
    h.click(); await flush();
    if (action === "supersede") {
      assert.equal(await h.shell.go("/buzzy/library"), true);
      wait.resolve({ ok: true, text: async () => "late route" });
    } else wait.reject(new Error("synthetic unavailable route"));
    await flush();
    assert.equal(h.eligibility.length, 0);
    assert.equal(h.opens(), 0);
    assert.equal(h.delayed().length, 0);
    assert.equal(h.node("bzVoiceMic").getAttribute("aria-busy"), "false");
    if (action === "failed") assert.deepEqual(h.shell.replacements, ["/buzzy/talk"]);
    h.shell.held.delete("/buzzy/talk");
    h.click(); await flush(); h.delayed()[0](); await flush();
    assert.equal(h.eligibility.length, 1);
    h.eligibility[0].resolve(allowedMic()); await flush();
    assert.equal(h.opens(), 1);
  }
});

test("Stop, a second Listen click, and pagehide cancel even a queued cold mic start", async () => {
  for (const action of ["stop-while-loading", "remounted-stop", "click", "pagehide"]) {
    const h = coldTalkHarness(), wait = deferred();
    if (action === "stop-while-loading") h.shell.held.set("/buzzy/talk", wait);
    h.click(); await flush();
    const oldTimer = h.delayed()[0];
    if (action === "remounted-stop") {
      h.remountDock();
      assert.equal(h.node("bzVoiceStop").getAttribute("aria-label"), "Cancel microphone start");
    }
    if (action.includes("stop")) h.stop();
    else if (action === "click") h.click();
    else h.w.dispatch("pagehide");
    if (action === "stop-while-loading") wait.resolve({ ok: true, text: async () => "late route" });
    oldTimer?.(); await flush();
    assert.equal(h.eligibility.length, 0);
    assert.equal(h.opens(), 0);
    assert.equal(h.delayed().length, 0);
    h.click(); await flush();
    assert.equal(h.eligibility.length, 1);
    h.eligibility[0].resolve(allowedMic()); await flush();
    assert.equal(h.opens(), 1);
  }
});

test("an independent Talk-button start owns its pending check; the older cold timer cannot toggle it", async () => {
  const h = coldTalkHarness(); h.click(); await flush();
  const queued = h.delayed()[0];
  h.exposeTalkClick(); await flush();
  const request = h.eligibility[0];
  assert.ok(request);
  queued(); await flush();
  assert.equal(h.eligibility.length, 1);
  assert.equal(request.init.signal.aborted, false);
  request.resolve(allowedMic()); await flush();
  assert.equal(h.opens(), 1);
});

test("real shell commits Settings cleanup before replacement and preserves Talk keep-alive", async () => {
  const h = settingsHarness(), shell = shellHarness(h);
  const [done] = h.emit("mic-test"), stream = fakeStream(), pane = shell.active.owner;
  await flush();
  h.activity.opening[0].resolve(stream); await flush();
  const rec = h.activity.recorders[0], oldStop = rec.onstop;
  pane.addEventListener("bz:before-remove", () => {
    assert.equal(pane.isConnected, true);
    assert.deepEqual(stream.tracks.map(t => t.stops), [1, 1]);
    assert.equal(h.activity.frames.size, 0);
    shell.trace.push(["revoked", "/buzzy/settings"]);
  });

  const held = deferred();
  shell.held.set("/buzzy/library", held);
  const superseded = shell.go("/buzzy/library");
  assert.equal(await shell.go("/buzzy/settings"), true);
  held.resolve({ ok: true, text: async () => "stale destination" });
  assert.equal(await superseded, false);
  assert.deepEqual(shell.trace, []);
  assert.deepEqual(stream.tracks.map(t => t.stops), [0, 0], "a superseded hop leaves the actually mounted Settings alone");

  assert.equal(await shell.go("/buzzy/talk"), true);
  assert.deepEqual(shell.trace, [["revoked", "/buzzy/settings"], ["remove", "/buzzy/settings"], ["mount", "/buzzy/talk"]]);
  assert.equal(h.w.events.get("pagehide")?.size, 0);
  assert.equal(h.w.events.get("pageshow")?.size, 0);
  oldStop(); await done;
  assert.equal(h.activity.requests.length, 0);

  const cached = shell.active;
  cached.owner.setAttribute("data-bz-before-remove", "");
  cached.owner.addEventListener("bz:before-remove", () => assert.fail("Talk was discarded rather than cached"));
  assert.equal(await shell.go("/buzzy/settings"), true);
  assert.notEqual(shell.active.owner, pane);
  assert.equal(h.w.events.get("pagehide")?.size, 1);
  assert.equal(h.activity.opening.length, 1, "fresh Settings never resumes capture");
  assert.equal(await shell.go("/buzzy/talk"), true);
  assert.equal(shell.active, cached);
});

test("a Settings permission granted after real shell detach cannot attach to the reopened pane", async () => {
  const h = settingsHarness(), shell = shellHarness(h), [done] = h.emit("mic-test"), old = fakeStream();
  await flush();
  assert.equal(await shell.go("/buzzy/talk"), true);
  assert.equal(await shell.go("/buzzy/settings"), true);
  h.emit("mic-allow");
  await flush();
  const fresh = fakeStream();
  h.activity.opening[1].resolve(fresh); await flush();
  h.activity.opening[0].resolve(old); await flush();
  assert.deepEqual(old.tracks.map(t => t.stops), [1, 1]);
  assert.deepEqual(fresh.tracks.map(t => t.stops), [0, 0]);
  assert.equal(h.activity.contexts.length, 1);
  assert.equal(h.activity.recorders.length, 0);
  assert.equal(h.activity.requests.length, 0);
  assert.match(h.node("mic-status").textContent, /Microphone ready/);
  await done;
});

test("Settings microphone denial is actionable and keeps native details private", async () => {
  const h = settingsHarness({ permission: Promise.resolve({ state: "denied" }) });
  await flush();
  assert.match(h.node("mic-status").textContent, /access was denied.*privacy settings/i);
  assert.equal(h.activity.opening.length, 0);
  h.emit("mic-allow");
  await flush();
  const fault = new Error("fixture-native-device-detail");
  fault.name = "NotAllowedError";
  h.activity.opening[0].reject(fault); await flush();
  assert.match(h.node("mic-status").textContent, /access was denied.*privacy settings/i);
  assert.doesNotMatch(h.activity.logs.join("\n"), /fixture-native-device-detail|fixture-A/);
});

test("a muted device is not immediately reported ready", async () => {
  const h = settingsHarness(), stream = fakeStream();
  stream.tracks[0].muted = true;
  h.emit("mic-allow");
  await flush();
  h.activity.opening[0].resolve(stream); await flush();
  assert.match(h.node("mic-status").textContent, /opened but is muted/);
  assert.doesNotMatch(h.node("mic-status").textContent, /Microphone ready/);
});

test("Settings shows its explicit test transcript locally but keeps support diagnostics private", async () => {
  const h = settingsHarness({ enumerate: () => Promise.resolve([{ kind: "audioinput", label: "fixture-device-label", deviceId: "fixture-A" }]) });
  const [done] = h.emit("mic-test");
  await flush();
  const stream = fakeStream();
  stream.tracks[0].label = "fixture-device-label";
  h.activity.opening[0].resolve(stream); await flush();
  [...h.activity.timers.values()][0](); await flush();
  h.activity.requests[0].resolve(fixtureResponse("fixture-private-spoken-words"));
  await done;
  assert.match(h.node("mic-result").textContent, /fixture-private-spoken-words/);
  await h.emit("mic-copy")[0];
  const copied = h.activity.copied.at(-1);
  assert.match(copied, /last result: Transcribed/);
  assert.doesNotMatch(copied + h.activity.logs.join("\n"), /fixture-private-spoken-words|fixture-device-label|fixture-private-profile|fixture-A/);
});

test("after a Settings reload, a Local Only refusal explains what typed chat still needs", async () => {
  const h = settingsHarness();
  h.w.dispatch("pagehide"); h.mount();
  const [done] = h.emit("mic-test");
  await flush();
  h.activity.opening[0].resolve(fakeStream()); await flush();
  [...h.activity.timers.values()][0](); await flush();
  h.activity.requests[0].resolve({ ok: false, status: 409, json: async () => ({ ok: false,
    code: "transcription_local_only", error: "fixture-provider-account-detail" }) });
  await done;
  assert.match(h.node("mic-result").textContent, /Local Only.*Typed chat in Local Only needs a local inference service.*Base URL/i);
  await h.emit("mic-copy")[0];
  assert.doesNotMatch(h.node("mic-result").textContent + h.activity.copied.at(-1) + h.activity.logs.join("\n"), /fixture-provider-account-detail/);
});

test("Settings enumerates device names as text and retains only an available selection", async () => {
  const label = 'Sand & Stone "Input"';
  const h = settingsHarness({ enumerate: () => Promise.resolve([
    { kind: "audioinput", deviceId: "fixture-A", label },
    { kind: "audioinput", deviceId: "fixture-B", label: "" },
  ]) });
  await flush();
  const select = h.node("mic-device");
  assert.deepEqual(Array.from(select.options, ({ value, textContent }) => [value, textContent]), [
    ["", "System default"], ["fixture-A", label], ["fixture-B", "Microphone 2"],
  ]);
  assert.equal(select.value, "fixture-A");
  const missing = settingsHarness({ enumerate: () => Promise.resolve([
    { kind: "audioinput", deviceId: "fixture-replacement", label: "" },
  ]) });
  await flush();
  assert.equal(missing.node("mic-device").value, "");
});

test("Settings Allow and Record both wait for file-free eligibility and display refusal without capturing", async () => {
  for (const button of ["mic-allow", "mic-test"]) {
    const h = settingsHarness({ holdEligibility: true });
    const [done] = h.emit(button); await flush();
    const [first] = h.activity.eligibility;
    assert.ok(first);
    assert.equal(h.activity.opening.length, 0);
    first.resolve(refusedMic("audio_input_local_only"));
    await done; await flush();
    assert.equal(h.activity.opening.length, 0);
    assert.equal(h.activity.recorders.length, 0);
    assert.equal(h.activity.requests.length, 0);
    assert.match(h.node("mic-status").textContent, /Local Only.*typed chat/i);
    assert.equal(h.button.disabled, false);
    assert.doesNotMatch(h.node("mic-status").textContent, /synthetic diagnostics/);
    const [retry] = h.emit(button); await flush();
    assert.equal(h.activity.eligibility.length, 2);
    h.activity.eligibility[1].resolve(allowedMic()); await flush();
    assert.equal(h.activity.opening.length, 1);
    const denied = new Error("synthetic permission withheld"); denied.name = "NotAllowedError";
    h.activity.opening[0].reject(denied); await retry; await flush();
    assert.match(h.node("mic-status").textContent, /access was denied.*privacy settings/i);
    assert.equal(h.activity.requests.length, 0);
  }
});

test("Settings page/device cancellation and failed preflight discard even a later successful body", async () => {
  for (const [retire, abort] of [["input", true], ["pagehide", false], ["removed", true], ["deadline", false], ["offline", true]]) {
    const h = settingsHarness({ holdEligibility: true, abort });
    const [done] = h.emit("mic-test"); await flush();
    const [request] = h.activity.eligibility;
    assert.ok(request);
    if (retire === "input") h.select("fixture-B");
    if (retire === "pagehide") h.w.dispatch("pagehide", { persisted: true });
    if (retire === "removed") h.node("microphone").dispatch("bz:before-remove");
    if (retire === "deadline") [...h.activity.timers.values()][0]();
    if (retire === "offline") request.reject(new Error("synthetic network detail"));
    else request.resolve(allowedMic());
    await done; await flush();
    assert.equal(h.activity.opening.length, 0);
    assert.equal(h.activity.recorders.length, 0);
    assert.equal(h.activity.requests.length, 0);
    assert.equal(h.activity.timers.size, 0);
    assert.equal(h.button.disabled, false);
    if (abort && retire !== "offline") assert.equal(request.init.signal.aborted, true);
    if (retire === "deadline" || retire === "offline") assert.match(h.node("mic-status").textContent, /could not be checked.*try again/i);
    assert.doesNotMatch(h.node("mic-status").textContent, /synthetic network detail/);
  }
});

test("a later Settings Record rechecks an already opened meter and releases it on policy refusal", async () => {
  const h = settingsHarness({ holdEligibility: true });
  h.emit("mic-allow"); await flush();
  h.activity.eligibility[0].resolve(allowedMic()); await flush();
  const stream = fakeStream();
  h.activity.opening[0].resolve(stream); await flush();
  assert.equal(h.activity.contexts.length, 1);
  const [done] = h.emit("mic-test"); await flush();
  h.activity.eligibility[1].resolve(refusedMic("audio_input_local_only")); await done;
  assert.equal(h.activity.opening.length, 1);
  assert.equal(h.activity.requests.length, 0);
  assert.equal(h.activity.recorders.length, 0);
  assert.deepEqual(stream.tracks.map(track => track.stops), [1, 1]);
  assert.equal(h.node("mic-meter").hidden, true);
});
