// Setting up BeeZilla by talking (public/buzzy/setup-talk.js), run whole in a made-up page: a
// hand-made document, microphone, voice, clock and network. It holds the promises that matter:
// nothing listens before "Start talking"; the microphone is let go on every way out; a choice is
// saved after a clear yes and Open never by voice; a key is never read, shown or sent; and when
// something fails there is one plain sentence and the buttons go on working.
//
// usage: node scripts/test-sweep-setup-talk.mjs
import { readFileSync } from "node:fs";
import * as nodeModule from "node:module";
import vm from "node:vm";

const read = (p) => readFileSync(new URL("../" + p, import.meta.url), "utf8");
const talkSrc = read("public/buzzy/setup-talk.js"), matchSrc = read("public/buzzy/setup-match.js"), keySrc = read("public/buzzy/key-check.js");
const words = typeof nodeModule.stripTypeScriptTypes === "function"
  ? await import("data:text/javascript," + encodeURIComponent(nodeModule.stripTypeScriptTypes(read("src/lib/buzzy/setupSteps.ts"), { mode: "strip" })))
  : await import("../src/lib/buzzy/setupSteps.ts");

let failures = 0, ran = 0;
function check(name, ok, detail) {
  ran++;
  if (ok) return;
  failures++;
  console.log(`FAIL  ${name}${detail === undefined ? "" : "  (" + (typeof detail === "string" ? detail : JSON.stringify(detail)) + ")"}`);
}

// ── A page small enough to read ────────────────────────────────────────────
class Target {
  constructor() { this.on = {}; }
  addEventListener(t, f) { (this.on[t] ||= new Set()).add(f); }
  removeEventListener(t, f) { this.on[t]?.delete(f); }
  emit(t, e = {}) { for (const f of [...(this.on[t] || [])]) f(e); }
}
/** A node and everything it stands in, innermost first. */
const up = (n) => (n ? [n, ...up(n.parentNode)] : []);
class El extends Target {
  constructor(doc, tag) { super(); this.doc = doc; this.tagName = tag.toUpperCase(); this.children = []; this.attrs = {}; this.parentNode = null; this.hidden = false; this.text = ""; this.className = ""; this.id = ""; }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  getAttribute(k) { return this.attrs[k] ?? null; }
  appendChild(n) { if (n.parentNode) n.parentNode.removeChild(n); n.parentNode = this; this.children.push(n); if (n.src && n.onload) this.doc.loads.push(n); return n; }
  removeChild(n) { this.children = this.children.filter((c) => c !== n); n.parentNode = null; }
  set textContent(v) { this.children.forEach((c) => { c.parentNode = null; }); this.children = []; this.text = String(v); }
  get textContent() { return this.text + this.children.map((c) => c.textContent).join(" "); }
  set innerHTML(v) { this.textContent = v.replace(/<[^>]*>/g, ""); }
  contains(n) { for (; n; n = n.parentNode) if (n === this) return true; return false; }
  get isConnected() { return this.doc.body.contains(this); }
  get shown() { return up(this).every((n) => !n.hidden); }
  matches(sel) {
    if (sel.startsWith("textarea")) return this.tagName === "TEXTAREA" || (this.tagName === "INPUT" && !["radio", "checkbox", "button", "submit", "range"].includes(this.type));
    return sel.split(",").some((s) => { s = s.trim(); return s.startsWith("#") ? this.id === s.slice(1) : s === "[role]" ? "role" in this.attrs : this.tagName === s.toUpperCase(); });
  }
  closest(sel) { return up(this).find((n) => n.matches(sel)) || null; }
  focus() { this.doc.activeElement = this; }
  click() { const e = { target: this }; this.emit("click", e); this.doc.emit("click", e); }
  find(cls) { if (this.className.split(" ").includes(cls)) return this; for (const c of this.children) { const f = c.find(cls); if (f) return f; } return null; }
}

function page(opts = {}) {
  const facts = { local: false, ownKey: !!opts.ownKey };
  const log = { fetches: [], suggested: [], chosen: [], spoken: [], streams: [], recognisers: 0, finished: 0, valueReads: 0, cleared: 0 };
  const doc = new Target();
  Object.assign(doc, { loads: [], hidden: false, links: [] });
  doc.body = new El(doc, "body"); doc.head = new El(doc, "head"); doc.documentElement = { lang: "en" };
  doc.activeElement = doc.body;
  doc.createElement = (t) => new El(doc, t);
  doc.querySelector = () => null;
  const slot = new El(doc, "div"); slot.id = "setupTalkSlot"; doc.body.appendChild(slot);
  const other = new El(doc, "button"); doc.body.appendChild(other);
  const keyBox = new El(doc, "input"); keyBox.type = "password"; doc.body.appendChild(keyBox);
  Object.defineProperty(keyBox, "value", { get() { log.valueReads++; return "sk-secret"; } });

  // A clock that moves only when told to.
  let now = 1000, ids = 0; const timers = new Map();
  const FakeDate = class extends Date { static now() { return now; } };
  const add = (f, ms, every) => { timers.set(++ids, { f, at: now + (ms || 0), every }); return ids; };
  const settle = async () => { for (let i = 0; i < 40; i++) await Promise.resolve(); await new Promise((r) => setImmediate(r)); };
  async function wait(ms) {
    const until = now + ms;
    for (;;) {
      await settle();
      const due = [...timers].filter(([, t]) => t.at <= until).sort((a, b) => a[1].at - b[1].at)[0];
      if (!due) break;
      const [id, t] = due;
      now = Math.max(now, t.at);
      if (t.every) t.at = now + t.every; else timers.delete(id);
      t.f();
    }
    now = until;
    await settle();
  }

  const win = new Target();
  const steps = words.setupSteps(facts), d = {
    facts, steps, modes: words.modeChoices(facts), levels: words.LEVEL_CHOICES, building: words.BEING_BUILT, answers: words.setupAnswers(facts),
    at: opts.at || "what", level: null, mode: { mode: opts.mode || "advocate", saved: !!opts.saved }, openAvailable: opts.openAvailable !== false, openSays: "Open works on the website only.",
  };
  const order = steps.map((s) => s.id);
  const to = (id) => { if (!id || id === d.at) return; d.at = id; win.emit("bz:setup-step", { detail: { id } }); };
  const setup = {
    data: () => d, at: () => d.at, slot: () => slot,
    needsMode: (id) => !d.mode.saved && order.indexOf(id) > order.indexOf("mode"),
    go: (id) => to(setup.needsMode(id) ? "mode" : id),
    next: () => { if (setup.needsMode(d.at) || (d.at === "mode" && !d.mode.saved)) to("mode"); else if (d.at === order.at(-1)) log.finished++; else to(order[order.indexOf(d.at) + 1]); }, back: () => to(order[order.indexOf(d.at) - 1]),
    suggest: (c) => log.suggested.push({ ...c }), clearSuggestion: () => { log.cleared++; },
    choose: async (c) => {
      log.chosen.push({ ...c });
      if (opts.chooseFails) return { ok: false, error: "It didn't reach your account." };
      if (c.mode === "open" && !c.confirmed) return { ok: false, needsConfirm: true, confirm: "Share your boards?" };
      if (c.mode) d.mode = { mode: c.mode, saved: true }; else d.level = c.level;
      return { ok: true };
    },
  };

  // What privacy.js says: why Lockdown leaves this person no voice, or "".
  win.bzPrivacy = () => d.mode.mode;
  // The real key-check.js looks; its Google words are swapped for some that can't come from anywhere else.
  vm.runInNewContext(keySrc, { window: win, URL, String, document: doc });
  win.BeeZillaKeyCheck.GOOGLE = "GOOGLE'S TERMS, AS KEY-CHECK HAS THEM.";
  win.bzVoiceOff = () => (d.mode.mode === "lockdown" && opts.voiceOff) || "";

  class Ctx {
    constructor() { this.sampleRate = 48000; this.state = "running"; this.destination = {}; log.ctx = this; }
    createMediaStreamSource() { return { connect() {}, disconnect() {} }; }
    createScriptProcessor() { return (this.node = { connect() {}, disconnect() {}, onaudioprocess: null }); }
    close() { this.state = "closed"; }
  }
  const navigator = { mediaDevices: opts.noMedia ? undefined : {
    getUserMedia: async () => {
      if (opts.micError) throw Object.assign(new Error("no"), { name: opts.micError });
      if (opts.slowMic) await new Promise((r) => add(r, 5000));
      const track = { enabled: true, live: true, stop() { this.live = false; } };
      const stream = { track, getTracks: () => [track] };
      log.streams.push(stream);
      return stream;
    },
  } };
  let playing = null;
  const synth = {
    getVoices: () => opts.voices || [{ lang: "en-US", name: "On this device", localService: true, default: true }, { lang: "en-US", name: "Far away", localService: false }],
    speak(u) { if (!u.text) return; log.spoken.push(u); playing = u; if (!opts.stuckVoice) add(() => { if (playing === u) { playing = null; u.onend(); } }, 100); },
    cancel() { playing = null; },
  };
  const Recogniser = function () { log.recognisers++; };
  const heard = [];
  const fetch = async (url, o) => {
    log.fetches.push({ url, o });
    const r = heard.length ? heard.shift() : { text: "" };
    if (r === "down") throw new TypeError("network");
    if (r === "never") return new Promise((_, no) => o.signal.addEventListener("abort", () => no(new Error("aborted"))));
    const status = r.status || 200;
    return { ok: status < 300, status, json: async () => (r.status ? { ok: false, error: r.error, code: r.code } : { ok: true, text: r.text }) };
  };
  Object.assign(win, {
    BeeZillaSetup: opts.late ? undefined : setup, AudioContext: Ctx, SpeechRecognition: Recogniser, webkitSpeechRecognition: Recogniser,
    speechSynthesis: opts.noSynth ? undefined : synth, SpeechSynthesisUtterance: class { constructor(t) { this.text = t; } },
  });
  const box = vm.createContext({
    window: win, document: doc, navigator, fetch, Blob, AbortController, DataView, ArrayBuffer, Float32Array, console, Promise,
    Date: FakeDate, setTimeout: (f, ms) => add(f, ms), clearTimeout: (i) => timers.delete(i),
    setInterval: (f, ms) => add(f, ms, ms), clearInterval: (i) => timers.delete(i),
  });
  vm.runInContext(talkSrc, box);
  vm.runInContext(matchSrc, box);          // it asked for this file; the page has loaded it
  doc.loads.splice(0).forEach((s) => s.onload());

  const p = {
    log, doc, win, setup, d, slot, other, keyBox, wait, opts, heard,
    root: () => slot.children[0],
    el: (cls) => p.root().find("st-" + cls),
    state: () => win.BeeZillaSetupTalk?.state().state,
    reply: () => p.el("reply").textContent,
    playing: () => playing,
    live: () => log.streams.filter((s) => s.track.live).length,
    said: () => log.spoken.map((u) => u.text).join(" "),
    press: async (cls) => { const b = p.el(cls); if (!b || !b.shown) throw new Error("no such button on screen: " + cls); b.click(); await settle(); },
    listening: async () => { for (let i = 0; i < 400 && p.state() !== "listening"; i++) await wait(100); return p.state() === "listening"; },
    start: async () => { await p.press("open"); await p.press("go"); return p.listening(); },
    // Sound at the microphone, 2048 samples a time, the way the browser hands it over.
    sound: async (ms, loud) => {
      for (let t = 0; t < ms; t += 2048 / 48) {
        const data = new Float32Array(2048).fill(loud);
        log.ctx?.node?.onaudioprocess?.({ inputBuffer: { getChannelData: () => data } });
      }
      await settle();
    },
    say: async (text) => {
      if (!(await p.listening())) throw new Error(`not listening when "${JSON.stringify(text)}" was said: ${p.state()}`);
      heard.push(typeof text === "string" ? { text } : text.reply);
      await p.sound(600, 0.2);
      await p.sound(1000, 0);
    },
  };
  return p;
}
const run = async (name, opts, f) => {
  try { await f(page(opts)); } catch (e) { check(name, false, e.stack.split("\n").slice(0, 3).join(" ")); }
};

// ── Before "Start talking" ─────────────────────────────────────────────────
await run("before", { mode: "lockdown" }, async (p) => {
  await p.wait(5000);
  check("a button to start with", p.el("open").shown && /Talk me through it/.test(p.el("open").textContent));
  check("nothing is read, heard or sent on opening", !p.log.streams.length && !p.log.spoken.length && !p.log.fetches.length);
  await p.press("open");
  const says = p.el("notice").textContent;
  check("the notice says where the sound goes", p.el("notice").shown && /goes through BeeZilla to the AI company/.test(says), says);
  check("and that it isn't kept, and to keep keys out of it", /doesn't keep the sound or the words/.test(says) && /Never say a key/.test(says));
  check("in Lockdown it says the voice still goes out", /You're in Lockdown/.test(says));
  check("no microphone while the notice is up", !p.log.streams.length && !p.log.spoken.length);
  await p.press("no");
  check("Not now goes back to the button, focus with it", p.state() === "off" && p.doc.activeElement === p.el("open") && !p.log.streams.length);
});
// ── Lockdown and an AI key of their own ────────────────────────────────────
const NO_VOICE = "With your own AI key in Lockdown voice is off. Typing works.";
await run("lockdown, own key without voice", { mode: "lockdown", ownKey: true, voiceOff: NO_VOICE }, async (p) => {
  await p.press("open");
  check("where Lockdown leaves no voice, a press says why and nothing opens", p.state() === "off" && p.root().textContent.includes(NO_VOICE) && !p.el("notice").shown && !p.log.streams.length && !p.log.fetches.length, p.root().textContent);
});
await run("lockdown, own key with voice", { mode: "lockdown", ownKey: true }, async (p) => {
  await p.press("open");
  check("the notice says the sound goes to their own AI company", /to your own AI company/.test(p.el("notice").textContent) && !/words for us/.test(p.el("notice").textContent), p.el("notice").textContent);
  await p.press("go"); await p.say("stop");
  check("the clip says it was Lockdown, also when the account doesn't know yet", p.log.fetches[0]?.url === "/api/buzzy/transcribe?privacy=lockdown", p.log.fetches[0]?.url);
});
await run("lockdown while listening", { ownKey: true, voiceOff: NO_VOICE }, async (p) => {
  await p.start();
  check("outside Lockdown it listens", p.live() === 1);
  p.d.mode = { mode: "lockdown", saved: true };
  p.win.emit("bz:privacy", { detail: { mode: "lockdown" } });
  check("Lockdown lets the microphone go at once and says why", p.live() === 0 && p.state() === "off" && p.root().textContent.includes(NO_VOICE), p.root().textContent);
});
await run("the server knows first", { ownKey: true }, async (p) => {
  await p.start();
  await p.say({ reply: { status: 403, error: NO_VOICE, code: "lockdown_voice" } });
  check("a refused clip is told in the server's words", p.live() === 0 && p.state() === "off" && p.root().textContent.includes(NO_VOICE), p.root().textContent);
});
await run("late page", { late: true }, async (p) => {
  check("without the page's steps nothing is shown", !p.slot.children.length);
  p.win.BeeZillaSetup = p.setup;
  p.win.emit("bz:setup-ready");
  check("it comes when the page says it is ready", p.slot.children.length === 1 && p.el("open").shown);
  p.win.emit("bz:setup-ready");
  check("once", p.slot.children.length === 1);
});

// ── Reading, listening, moving ─────────────────────────────────────────────
await run("walk", {}, async (p) => {
  await p.press("open"); await p.press("go");
  check("the first step is read", p.state() === "reading", p.state());
  check("the microphone is off while it reads", p.log.streams.length === 1 && p.log.streams[0].track.enabled === false);
  await p.sound(2000, 0.3); await p.sound(1500, 0);
  check("so it can't hear itself", p.log.fetches.length === 0);
  check("then it listens", (await p.listening()) && p.log.streams[0].track.enabled === true && p.el("state").textContent === "Listening");
  const s = p.d.steps[0];
  check("title, lead and points were said", [s.title, "It remembers", "Being built"].every((t) => p.said().includes(t)), p.said());
  check("only with a voice on this device", p.log.spoken.every((u) => u.voice.localService === true));
  check("what it says aloud isn't announced again", p.el("reply").getAttribute("aria-live") === "off" && p.el("heard").getAttribute("aria-live") === "polite");
  await p.say("Next, please.");
  check("the clip goes to BeeZilla's own route as WAV", p.log.fetches[0].url === "/api/buzzy/transcribe" && p.log.fetches[0].o.headers["Content-Type"] === "audio/wav");
  check("next goes on at once", p.d.at === "privacy", p.d.at);
  const wav = Buffer.from(await p.log.fetches[0].o.body.arrayBuffer());
  check("16 kHz, one channel, 16 bits", wav.toString("latin1", 0, 4) === "RIFF" && wav.readUInt32LE(24) === 16000 && wav.readUInt16LE(22) === 1 && wav.readUInt16LE(34) === 16 && wav.length > 1200);
  await p.listening();
  check("the next step is read by itself", p.said().includes("Privacy comes first"));
  await p.say("Say that again.");
  check("the words heard are on screen", p.el("heard").textContent === "You said: Say that again.", p.el("heard").textContent);
  await p.say("go back");
  check("back goes back", p.d.at === "what");
  await p.say("go to step seven");
  check("and any step by its number", p.d.at === "mode");
  await p.listening();
  p.setup.back();
  check("a press on the page's own button is followed", p.state() === "reading" && p.d.at === "ai");
  check("the browser's own speech recognition was never made", p.log.recognisers === 0 && !/SpeechRecognition/.test(talkSrc));
});
await run("last step", { at: "background", saved: true }, async (p) => {
  await p.start(); await p.say("three percent"); await p.say("next");
  check("it doesn't finish over a question that is still open", p.log.finished === 0 && /Shall I save 3 percent/.test(p.reply()), p.reply());
  await p.say("Yes, next.");
  check("yes, next: saved, then finished, with the microphone off", p.log.chosen[0]?.level === 3 && p.log.finished === 1 && p.live() === 0 && p.state() === "off", p.log);
});
await run("first step", {}, async (p) => {
  await p.start(); await p.say("go back"); await p.wait(2000);
  check("before the first step it points at the buttons", /Use the buttons on the screen/.test(p.reply()), p.reply());
  await p.say("later");
  check("\"later\" says how to leave, and leaves nothing by itself", p.d.at === "what" && /press "Later" on the screen/.test(p.reply()), p.reply());
});

// ── Choosing ───────────────────────────────────────────────────────────────
await run("a mode", { at: "mode" }, async (p) => {
  await p.start();
  await p.say("Lockdown, please");
  check("a mode is suggested", p.log.suggested.length === 1 && p.log.suggested[0].mode === "lockdown");
  check("and nothing is saved yet", p.log.chosen.length === 0);
  check("with the thing to know about it", p.reply().includes(p.d.modes[0].aware) && /Yes|yes/.test(p.reply()), p.reply());
  await p.say("Okay.");
  check("\"okay\" may only mean I heard you", p.log.chosen.length === 0 && /Was that a yes/.test(p.reply()), p.reply());
  await p.say("I'm not sure");
  check("nor does doubt save", p.log.chosen.length === 0);
  await p.say("Yes.");
  check("a clear yes saves it, once", p.log.chosen.length === 1 && p.log.chosen[0].mode === "lockdown" && !("confirmed" in p.log.chosen[0]));
  check("and says so", /^Saved: Lockdown\./.test(p.reply()), p.reply());
  await p.say("yes");
  check("another yes saves nothing", p.log.chosen.length === 1);
});
await run("turned down", { at: "mode" }, async (p) => {
  await p.start();
  await p.say("the first one"); await p.say("No, not that one");
  check("no clears the suggestion", p.log.cleared === 1 && p.log.chosen.length === 0 && /Nothing has changed/.test(p.reply()));
  await p.say("yes");
  check("and a yes after it saves nothing", p.log.chosen.length === 0);
  await p.say("Lockdown"); p.other.click(); await p.say("yes");
  check("a press on another control ends the question too", p.log.chosen.length === 0, p.log.chosen);
  await p.say("Lockdown"); await p.say("next");
  check("next waits for a mode: nothing is saved, and the question stands", p.log.chosen.length === 0 && p.d.at === "mode" && /Pick a mode first\. Shall I save Lockdown/.test(p.reply()), p.reply());
  await p.say("no"); await p.say("next");
  check("also with none named", p.d.at === "mode" && /Pick a mode first\. We recommend Advocate/.test(p.reply()) && !/without changing it/.test(p.reply()), p.reply());
  await p.say("go to step eight");
  check("and there is no other way past it by voice", p.d.at === "mode" && /Pick a mode first/.test(p.reply()), p.reply());
  await p.say("Lockdown"); await p.say("Yes, next.");
  check("yes, next: saved, then on", p.log.chosen.length === 1 && p.d.at === "background", p.d.at);
  await p.say("go back"); await p.say("Advocate"); await p.say("next");
  check("with one saved, going on without a yes keeps it, and says so", p.log.chosen.length === 1 && p.d.at === "background" && /I didn't save Advocate/.test(p.reply()), p.reply());
});
await run("the last step before a mode is picked", { at: "background" }, async (p) => {
  await p.start(); await p.say("next"); await p.wait(2000);
  check("finishing goes to the modes first", p.log.finished === 0 && p.d.at === "mode" && p.said().includes("Pick a mode first"), p.reply());
});
await run("open", { at: "mode" }, async (p) => {
  await p.start();
  await p.say("I don't want open");
  check("\"I don't want open\" suggests nothing", p.log.suggested.length === 0);
  await p.say("Open.");
  check("Open is only suggested", p.log.suggested.length === 1 && /isn't enough/.test(p.reply()), p.reply());
  for (const t of ["Yes.", "yes, open", "Yes, please, use it", "yes, next"]) await p.say(t);
  check("no spoken yes saves Open", p.log.chosen.length === 0 && p.d.mode.mode === "advocate", p.log.chosen);
  check("it asks for the press", /Press "Use this" on the screen/.test(p.reply()), p.reply());
});
await run("open is off here", { at: "mode", openAvailable: false }, async (p) => {
  await p.start(); await p.say("open");
  check("where Open can't be, it says why", p.log.suggested.length === 0 && p.reply().includes("Open works on the website only."), p.reply());
});
await run("a level", { at: "background" }, async (p) => {
  await p.start();
  await p.say("ten percent");
  check("a level is suggested, not saved", p.log.suggested[0]?.level === 10 && p.log.chosen.length === 0);
  await p.say("nothing in the background");
  check("another takes its place, with its warning", p.log.suggested[1]?.level === 0 && p.reply().includes("won't look out for you"), p.reply());
  await p.say("yes please");
  check("0 can be saved", p.log.chosen.length === 1 && p.log.chosen[0].level === 0);
});
await run("save fails", { at: "mode", chooseFails: true }, async (p) => {
  await p.start(); await p.say("lockdown"); await p.say("yes");
  check("a save that failed is said, not called saved", /didn't reach your account/.test(p.reply()) && !/Saved/.test(p.reply()), p.reply());
});
await run("explain", { at: "mode" }, async (p) => {
  await p.start(); await p.say("What does Advocate mean?");
  const m = p.d.modes[1];
  check("an explanation is the page's own words", [m.line, m.aware, ...m.does].every((t) => p.reply().includes(t)), p.reply());
  check("and makes no other call", p.log.fetches.every((f) => f.url === "/api/buzzy/transcribe"));
  await p.say("Lockdown"); await p.say("Is my stuff private there?");
  check("\"there\" is the one just named", p.reply().includes(p.d.modes[0].aware) && /Shall I save Lockdown/.test(p.reply()), p.reply());
});

// ── The key ────────────────────────────────────────────────────────────────
await run("the key step", { at: "ai" }, async (p) => {
  await p.start();
  check("it says never to say a key", /Never say a key out loud/.test(p.said()));
  await p.say("s k dash a b c one two three");
  check("words that could be a key are not shown", !p.root().textContent.includes("a b c") && /part of a key/.test(p.reply()), p.root().textContent);
});
for (const at of ["what", "privacy", "mode", "background"]) await run("a key said on " + at, { at }, async (p) => {
  await p.start();
  const said = ["my key is sk-proj-abcdef123456", "AIza" + "SyD4x9Q2".repeat(5), "s k dash proj dash a b c one", "A I z a S y D 4 5", "the password is hunter two"];
  for (const t of said) {
    await p.say(t);
    check(`[${at}] "${t.slice(0, 12)}…" is not shown, and nothing is done with it`, !p.root().textContent.includes(t) && !/You said/.test(p.root().textContent) && /sounded like part of a key/.test(p.reply()) && p.d.at === at && !p.log.chosen.length, p.root().textContent);
    if (p.state() === "paused") await p.press("toggle"); else { await p.say("What does that mean?"); check(`[${at}] a plain question is still shown`, /You said: What does that mean/.test(p.root().textContent), p.root().textContent); }
  }
});
await run("ordinary questions", { at: "ai" }, async (p) => {
  await p.start();
  for (const [q, re] of [["How does BeeZilla make money?", /plans.*trial honey/s], ["Do you sell my data?", /No part of BeeZilla sells it/], ["Where is my data stored?", /In your BeeZilla account/],
    ["Can I use my ChatGPT subscription?", /API key/], ["Does Google train on my data?", /GOOGLE'S TERMS, AS KEY-CHECK HAS THEM/], ["What is BeeZilla?", /works for you/], ["Which one should I pick?", /BeeZilla's AI/]]) {
    await p.say(q);
    check(`"${q}" gets its answer`, re.test(p.reply()), p.reply());
  }
  await p.listening();
  const sent = p.log.fetches.length;
  p.doc.emit("input", { target: p.keyBox });
  check("typing lets the microphone go", p.state() === "paused" && p.live() === 0);
  await p.sound(2000, 0.3); await p.sound(1500, 0); await p.wait(5000);
  check("nothing is sent while they type", p.log.fetches.length === sent);
  check("the box is never read", p.log.valueReads === 0 && !/\.value\b/.test(talkSrc));
  await p.press("toggle");
  check("Continue listens again", (await p.listening()) && p.live() === 1);
});

// ── Every way out lets the microphone go ───────────────────────────────────
const outs = {
  "the Stop button": (p) => p.press("stop"),
  "Esc": (p) => p.doc.emit("keydown", { key: "Escape", defaultPrevented: false, preventDefault() {} }),
  "hiding the tab": (p) => { p.doc.hidden = true; p.doc.emit("visibilitychange"); },
  "leaving the page": (p) => p.win.emit("pagehide"),
  "opening another page of the site": (p) => { p.doc.body.removeChild(p.slot); p.win.emit("bz:page", {}); },
  "a page that is swapped out without a word": async (p) => { p.doc.body.removeChild(p.slot); await p.wait(600); },
  "saying stop": (p) => p.say("Stop."),
  "a minute without words": async (p) => { await p.sound(3000, 0); await p.wait(61000); },
  "the Talk button at the top": async (p) => { p.win.BeeZillaVoice = { state: () => ({ mic: true }) }; await p.wait(600); },
  "Pause": (p) => p.press("toggle"),
  "a microphone that goes away": (p) => p.log.streams[0].track.onended(),
};
for (const [name, leave] of Object.entries(outs)) await run(name, {}, async (p) => {
  await p.start();
  check(`${name}: the microphone was on`, p.live() === 1);
  await leave(p); await p.wait(100);
  check(`${name} lets the microphone go`, p.live() === 0 && p.log.ctx.state === "closed", p.state());
  const said = p.log.spoken.length, sent = p.log.fetches.length;
  await p.sound(2000, 0.3); await p.sound(1500, 0); await p.wait(10000);
  check(`${name}: nothing is said or sent after it`, p.log.spoken.length === said && p.log.fetches.length === sent);
});
await run("stop while reading", {}, async (p) => {
  await p.press("open"); await p.press("go"); await p.wait(50);
  const said = p.log.spoken.length;
  p.doc.emit("keydown", { key: "Escape", defaultPrevented: false, preventDefault() {} });
  await p.wait(20000);
  check("Esc in the middle of reading ends the reading", p.log.spoken.length === said && p.state() === "off" && p.live() === 0 && !p.playing());
});
await run("stop while the browser asks", { slowMic: true }, async (p) => {
  await p.press("open"); await p.press("go");
  await p.press("stop"); await p.wait(6000);
  check("a microphone granted after Stop is let go at once", p.log.streams.length === 1 && p.live() === 0 && p.state() === "off");
});
await run("stop while writing", {}, async (p) => {
  await p.start(); await p.say({ reply: "never" });
  check("it says it is writing", p.state() === "writing");
  await p.press("stop");
  check("words on their way are dropped", p.log.fetches[0].o.signal.aborted && p.state() === "off");
});
await run("noise", {}, async (p) => {
  await p.start();
  for (let i = 0; i < 4; i++) await p.say("");
  check("sound without words ends in a pause, not in endless sending", p.state() === "paused" && p.live() === 0 && p.log.fetches.length === 4, p.state());
});
await run("a noisy minute", {}, async (p) => {
  await p.start();
  await p.wait(25000); await p.say(""); await p.wait(25000); await p.say(""); await p.wait(12000);
  check("a noise doesn't start the minute again", p.state() === "off" && p.live() === 0, p.state());
});
await run("a click", {}, async (p) => {
  await p.start(); await p.sound(80, 0.4); await p.sound(1500, 0);
  check("a knock is not sent", p.log.fetches.length === 0 && p.state() === "listening");
});

// ── When something fails ───────────────────────────────────────────────────
const fails = [
  ["the microphone is refused", { micError: "NotAllowedError" }, null, /didn't let BeeZilla use the microphone/],
  ["there is no microphone", { micError: "NotFoundError" }, null, /no microphone here/],
  ["the browser has no microphone support", { noMedia: true }, null, /no microphone here/],
  ["the writing-down fails", {}, { status: 502, code: "transcribe_failed", error: "transcription failed (500): <html>" }, /can't write down what you say right now/],
  ["the network is gone", {}, "down", /can't write down what you say right now/],
  ["the day's limit is reached", {}, { status: 429 }, /all the listening for today/],
  ["the app's limit is reached", {}, { status: 502, error: "transcription failed (429): quota" }, /all the listening for today/],
  ["they are signed out", {}, { status: 401 }, /signed out/],
];
for (const [name, opts, reply, says] of fails) await run(name, opts, async (p) => {
  if (reply === null) { await p.press("open"); await p.press("go"); await p.wait(1000); } else { await p.start(); await p.say({ reply }); }
  check(`${name}: one plain sentence`, says.test(p.reply()) && /The buttons work as before\.$/.test(p.reply()), p.reply());
  check(`${name}: nothing of the server's own error is shown`, !/html|502|quota|NotAllowed/.test(p.root().textContent));
  check(`${name}: it is announced, the microphone is off and the button is back`, p.el("reply").getAttribute("aria-live") === "polite" && p.live() === 0 && p.state() === "off" && p.el("open").shown);
  p.setup.next();
  check(`${name}: the page's own buttons go on`, p.d.at === "privacy" && p.state() === "off");
});
for (const [name, opts] of [["no voice at all", { noSynth: true }], ["only a voice that isn't on this device", { voices: [{ lang: "en-US", localService: false }] }]]) await run(name, opts, async (p) => {
  await p.press("open"); await p.press("go");
  check(`${name}: it listens without reading`, (await p.listening()) && p.log.spoken.length === 0);
  check(`${name}: what it would say is announced instead`, p.el("reply").getAttribute("aria-live") === "polite" && /Say "next"/.test(p.reply()));
});
await run("a voice that hangs", { stuckVoice: true }, async (p) => {
  await p.press("open"); await p.press("go"); await p.wait(60000);
  check("a voice that never ends doesn't leave them waiting", p.log.streams[0].track.enabled || p.state() === "off", p.state());
});

// ── The words ──────────────────────────────────────────────────────────────
const strings = [...talkSrc.matchAll(/"((?:[^"\\\n]|\\.)*)"/g)].map((m) => m[1]).join("\n");
check("no em dash in words people read", !/[\u2013\u2014]/.test(strings));
check("no emoji", !/\p{Extended_Pictographic}/u.test(talkSrc));

console.log(failures ? `\n${failures} of ${ran} failed` : `setup-talk: ${ran} checks passed`);
process.exit(failures ? 1 : 0);
