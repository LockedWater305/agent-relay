/**
 * Setting up BeeZilla by talking, beside the buttons (docs/beezilla/SETUP-TALK.md).
 *
 * The page (setup.html, setup.js) owns the steps and saves the choices, through
 * window.BeeZillaSetup. This file reads a step out, listens, and says what it understood:
 *   - nothing is heard or read before "Start talking" is pressed;
 *   - what you say is written down by BeeZilla's own route, POST /api/buzzy/transcribe. The
 *     browser's speech recognition is never used, in any mode: it sends sound to its maker;
 *   - steps are read with a voice that is on the device (localService). There is no route that
 *     reads a given text aloud, and a chat turn would make up words of its own;
 *   - the microphone is off while it reads, and let go on Stop, Esc, Pause, typing in a box,
 *     leaving, hiding the tab, and after a minute without words;
 *   - a mode or a level is suggested, and saved after a clear yes. Open needs a press;
 *   - answers come from the page's own words, never from a model. No text box is ever read.
 */
(function () {
  "use strict";

  if (window.BeeZillaSetupTalk) window.BeeZillaSetupTalk.destroy();   // the page was opened again

  var T = {
    loud: 0.02,        // the same floor the Talk page's recorder uses
    before: 400,       // ms kept from before the voice was noticed
    speech: 200,       // less than this is a click or a knock
    quiet: 900,        // a pause this long ends what you said
    longest: 15000,
    idle: 60000,       // a minute without words: the microphone is let go
    settle: 250,       // after reading, before listening: the room's echo
    move: 1500,        // how long the page may take to show another step
    write: 20000,
    voices: 1200,
  };
  var RATE = 16000;
  var MISSES = 3;

  var setup = null, match = null, root = null, el = {};
  var state = "off";             // off | notice | starting | listening | writing | saving | reading | paused
  var turn = 0;                  // goes up whenever what was going on is over; late answers look at it
  var accepted = false;          // the notice was read and "Start talking" pressed, on this page
  var mic = null, clip = null, asking = null;
  var pending = null;            // the choice waiting for a yes: { mode } or { level }
  var talkedAt = 0, misses = 0, stale = false, movedWhileSaving = false, readAt = "";
  var ticker = 0, gone = false;

  var WORDS = {
    starting: "One moment", listening: "Listening", writing: "Writing down what you said",
    saving: "Saving", reading: "Reading", paused: "Paused",
  };
  var BUTTONS_WORK = " The buttons work as before.";

  // ── The page's words ─────────────────────────────────────────────────────
  function data() { return setup.data() || {}; }
  function arr(v) { return Array.isArray(v) ? v : []; }
  function step() {
    var id = setup.at();
    return arr(data().steps).filter(function (s) { return s.id === id; })[0] || null;
  }
  function modeOf(mode) { return arr(data().modes).filter(function (m) { return m.mode === mode; })[0] || null; }
  function levelOf(level) { return arr(data().levels).filter(function (l) { return l.level === level; })[0] || null; }
  function sentence(t) { t = String(t || "").trim(); return !t || /[.!?]$/.test(t) ? t : t + "."; }
  function join(parts) { return parts.map(sentence).filter(Boolean).join(" "); }
  function being() { return data().building && typeof data().building === "string" ? data().building : "Being built"; }
  function nameOf(choice) {
    if (choice.mode) { var m = modeOf(choice.mode); return m ? m.name : choice.mode; }
    return choice.level + " percent";
  }
  function openIsOff() { return data().openAvailable === false; }
  function openSays() { return data().openSays || "Open isn't available here."; }
  function savedMode() { var m = data().mode; return m && m.saved ? m.mode : ""; }

  function sayPoint(p) { return join([p.name, p.text, p.building ? being() : "", p.later ? being() + ": " + p.later : ""]); }
  function sayMode(m) {
    return join([m.name + (m.recommended ? ", the one we recommend" : ""), m.line].concat(arr(m.does),
      arr(m.building).map(function (b) { return being() + ": " + b; }), ["Good to know: " + m.aware]));
  }
  function sayLevel(l) { return join([l.level + " percent, " + l.name, l.text, l.warning]); }

  function hint() {
    var s = step(), onward = isLast() ? '"next" to finish' : '"next" to go on';
    if (!s) return "Say " + onward + ".";
    if (s.id === "ai") return 'Never say a key out loud: it goes in the box on the screen. Say "next" when you\'re done, or to go on without one.';
    if (s.id === "mode" && !savedMode()) return "Say the name of the one you want, or ask what one means. The choice is yours.";
    if (s.id === "mode") return 'Say a name, ask what one means, or say ' + onward + " without changing it.";
    if (s.id === "background") return 'Say a number, like "ten percent", or say ' + onward + " without changing it.";
    return "Say " + onward + ', "say that again", or "stop".';
  }
  function wholeStep(s) {
    var parts = [s.title, s.lead].concat(arr(s.points).map(sayPoint));
    if (s.id === "mode") arr(data().modes).forEach(function (m) {
      parts.push(join([m.name + (m.recommended ? ", the one we recommend" : ""), m.mode === "open" && openIsOff() ? openSays() : m.line]));
    });
    if (s.id === "background") arr(data().levels).forEach(function (l) { parts.push(l.level + " percent: " + l.name); });
    parts.push(s.note);
    return join(parts);
  }
  /** Only ever BeeZilla's own written sentences: the page's, or the short answers that come with it. */
  function explanation(about) {
    var s = step(), m, l;
    if (about.answer === "google") return window.BeeZillaKeyCheck ? window.BeeZillaKeyCheck.GOOGLE : "Google's terms for its AI say what it does with what you send.";
    if (about.answer) return data().answers[about.answer];
    if (about.part && s) return join(about.part === "note" ? [s.note] : [s.lead]);
    if (about.about === "this" && pending) about = pending;
    if (about.mode && (m = modeOf(about.mode))) return sayMode(m);
    if (about.level !== undefined && (l = levelOf(about.level))) return sayLevel(l);
    if (about.point !== undefined && s && arr(s.points)[about.point]) return sayPoint(s.points[about.point]);
    if (about.about === "recommended") {
      m = s && s.id === "mode" ? arr(data().modes).filter(function (x) { return x.recommended; })[0] : null;
      return m ? sayMode(m) : "We don't recommend one here. It's up to you.";
    }
    if (s && s.id === "mode") return join(arr(data().modes).map(function (x) { return join([x.name, x.line, "Good to know: " + x.aware]); }));
    if (s && s.id === "background") return join(arr(data().levels).map(sayLevel));
    return s ? wholeStep(s) : "";
  }

  // ── What is on screen ────────────────────────────────────────────────────
  var MIC = '<svg class="st-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M9 3h6v11H9z"/><path d="M5 11v3l3 4h8l3-4v-3M12 18v3M8 21h8"/></svg>';

  function make(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text) n.textContent = text;
    return n;
  }
  function button(cls, text, on) {
    var b = make("button", cls, text);
    b.type = "button";
    b.addEventListener("click", on);
    return b;
  }
  function build() {
    root = make("section", "st");
    root.setAttribute("aria-label", "Set up by talking");

    el.open = button("st-open", "", press);
    el.open.innerHTML = MIC + "<span>Talk me through it</span>";

    el.notice = make("div", "st-notice");
    el.noticeText = make("div", "st-notice-text");
    el.noticeText.id = "setupTalkNotice";
    el.start = button("st-go", "Start talking", function () { accepted = true; begin(); });
    el.start.setAttribute("aria-describedby", "setupTalkNotice");
    el.notNow = button("st-no", "Not now", function () { show("off", ""); el.open.focus(); });
    var choice = make("div", "st-row");
    choice.appendChild(el.start);
    choice.appendChild(el.notNow);
    el.notice.appendChild(make("h2", "st-title", "Before the microphone turns on"));
    el.notice.appendChild(el.noticeText);
    el.notice.appendChild(choice);

    el.bar = make("div", "st-bar");
    el.state = make("p", "st-state");
    // The two controls belong to one talk, so they fold into each other (fold.css).
    var controls = make("div", "st-controls fold");
    el.toggle = button("st-toggle fold-item", "Pause", toggle);
    el.stop = button("st-stop fold-item", "Stop talking", function () { stop("Stopped. The microphone is off."); });
    controls.appendChild(el.toggle);
    controls.appendChild(el.stop);
    el.bar.appendChild(el.state);
    el.bar.appendChild(controls);

    // A screen reader hears what it wrote down. It hears an answer only when BeeZilla doesn't
    // say it aloud (tell), so nothing comes twice.
    el.heard = make("p", "st-heard");
    el.heard.setAttribute("aria-live", "polite");
    el.reply = make("p", "st-reply");
    el.reply.setAttribute("aria-live", "polite");

    [el.open, el.notice, el.bar, el.heard, el.reply].forEach(function (n) { root.appendChild(n); });
  }
  function show(next, reply) {
    state = next;
    root.setAttribute("data-state", next);
    var on = next !== "off" && next !== "notice";
    el.open.hidden = next !== "off";
    el.notice.hidden = next !== "notice";
    el.bar.hidden = !on;
    el.state.textContent = on ? WORDS[next] : "";
    el.toggle.textContent = next === "paused" ? "Continue" : next === "reading" ? "Skip reading" : "Pause";
    if (!on) heard("");
    if (reply !== undefined) tell(reply, false);
  }
  function heard(text) { el.heard.textContent = text; el.heard.hidden = !text; }
  function tell(text, aloud) {
    el.reply.setAttribute("aria-live", aloud ? "off" : "polite");
    el.reply.textContent = text || "";
    el.reply.hidden = !text;
  }

  /** Lockdown may leave no voice they chose (privacy.js bzVoiceOff, voiceAccount.ts): then nothing listens here either. */
  function voiceOff() { return (window.bzVoiceOff && window.bzVoiceOff()) || ""; }
  /** In Lockdown, also one the account hasn't got yet. */
  function locked() {
    var d = data();
    return !!(window.bzPrivacy && window.bzPrivacy() === "lockdown") || !!(d.mode && d.mode.mode === "lockdown");
  }

  function notice() {
    var d = data(), own = locked() && !!(d.facts && d.facts.ownKey);
    var lines = [
      own
        ? "When you speak, that piece of sound goes through BeeZilla to your own AI company, which turns it into words. BeeZilla doesn't keep the sound or the words. That company has rules of its own."
        : "When you speak, that piece of sound goes through BeeZilla to the AI company that turns it into words for us. BeeZilla doesn't keep the sound or the words. That company has rules of its own.",
      "Steps are read out by a voice that's already on this device. If it has none, you read along.",
      "The microphone is off while a step is read, and when you stop, leave, or say nothing for a minute.",
      "Never say a key or a password out loud.",
    ];
    if (d.facts && d.facts.local) lines.push("In the app, turning what you say into words counts toward your AI use.");
    if (locked()) lines.push("You're in Lockdown. Talking here still sends your voice out this way. The buttons don't.");
    el.noticeText.textContent = "";
    lines.forEach(function (t) { el.noticeText.appendChild(make("p", "", t)); });
    show("notice", "");
    el.start.focus();
  }

  // ── Starting, pausing, stopping ──────────────────────────────────────────
  function press() {
    var off = voiceOff();
    if (off) { show("off", off + BUTTONS_WORK); return; }
    if (accepted) begin(); else notice();
  }

  /** Talk's own microphone, in the header of the page: one of us at a time. */
  function talkIsOn() {
    try { return !!(window.BeeZillaVoice && window.BeeZillaVoice.state().mic); } catch (_) { return false; }
  }
  function begin() {
    if (talkIsOn()) { off("The Talk button at the top is listening already. Press it to stop, then try again."); return; }
    wakeVoice();
    misses = 0; pending = null; stale = false;
    withMic(function () { readStep(""); });
    el.stop.focus();
  }
  function withMic(then) {
    var mine = ++turn;
    show("starting", "");
    openMic(mine).then(function (got) {
      if (mine !== turn || !got) return;
      then();
    }, function (e) {
      if (mine === turn) off(micTrouble(e));
    });
  }
  function micTrouble(e) {
    var name = (e && e.name) || "";
    if (name === "NotAllowedError" || name === "SecurityError") return "The browser didn't let BeeZilla use the microphone." + BUTTONS_WORK;
    if (name === "NotFoundError" || name === "OverconstrainedError") return "There's no microphone here that BeeZilla can use." + BUTTONS_WORK;
    return "The microphone didn't open." + BUTTONS_WORK;
  }
  /** Ends whatever is going on: the voice, the microphone, and words on their way to be written. */
  function quiet() {
    turn++;
    hush();
    closeMic();
    if (asking) { try { asking.abort(); } catch (_) { /* already done */ } asking = null; }
  }
  function dropSuggestion() {
    var had = !!pending;
    pending = null;
    if (had) { try { setup.clearSuggestion(); } catch (_) { /* the page has gone */ } }
  }
  function off(why) {
    var inside = root.contains(document.activeElement);
    quiet();
    dropSuggestion();
    show("off", why || "");
    if (inside && !gone) el.open.focus();
  }
  function stop(why) { if (state !== "off") off(state === "notice" ? "" : why); }
  function pause(why) {
    quiet();
    show("paused", why || "The microphone is off. Press Continue to go on.");
  }
  function toggle() {
    if (state === "paused") {
      if (talkIsOn()) { off("The Talk button at the top is listening already. Press it to stop, then try again."); return; }
      misses = 0;
      wakeVoice();
      withMic(function () { if (stale) readStep(""); else { tell(hint(), false); listen(); } });
    } else if (state === "reading") { turn++; hush(); listen(); }
    else pause();
  }
  function isOn() { return state !== "off" && state !== "notice"; }

  // ── Reading aloud ────────────────────────────────────────────────────────
  // Only a voice the browser says is on this device: another one would send the words away.
  var synth = window.speechSynthesis || null, saying = null, voiceless = false;
  function localVoice() {
    if (!synth) return null;
    var lang = String(document.documentElement.lang || "en").slice(0, 2).toLowerCase();
    var mine = arr(Array.prototype.slice.call(synth.getVoices() || [])).filter(function (v) {
      return v.localService === true && String(v.lang || "").toLowerCase().indexOf(lang) === 0;
    });
    return mine.filter(function (v) { return v.default; })[0] || mine[0] || null;
  }
  /** iPhones only let a page speak later if it "spoke" during a press. */
  function wakeVoice() {
    if (!synth || !window.SpeechSynthesisUtterance) return;
    try { synth.speak(new window.SpeechSynthesisUtterance("")); } catch (_) { /* it stays silent */ }
  }
  function hush() {
    saying = null;
    if (synth) { try { synth.cancel(); } catch (_) { /* nothing was playing */ } }
  }
  /** Says it and calls done(true); done(false) at once when this device has no voice for it. */
  function speak(text, done) {
    var waited = false;
    function go() {
      var voice = localVoice();
      if (!voice && synth && !waited && !voiceless) { waited = true; setTimeout(function () { if (saying === job) go(); }, T.voices); return; }
      if (!voice || !window.SpeechSynthesisUtterance) { voiceless = true; saying = null; done(false); return; }
      // One sentence at a time: some browsers cut a long text off without saying so.
      var parts = (text.match(/[^.!?]+[.!?]+["')]*|[^.!?]+$/g) || [text]).map(function (p) { return p.trim(); }).filter(Boolean);
      (function next() {
        if (saying !== job) return;
        if (!parts.length) { saying = null; done(true); return; }
        var part = parts.shift(), u = new window.SpeechSynthesisUtterance(part), over = false, timer = 0;
        function end() { if (over) return; over = true; clearTimeout(timer); next(); }
        u.voice = voice; u.lang = voice.lang;
        u.onend = end; u.onerror = end;
        // A voice that never answers must not leave the person waiting.
        timer = setTimeout(function () { if (over) return; over = true; if (saying === job) { hush(); done(false); } }, 6000 + part.length * 200);
        job.now = u;                       // kept: Chrome loses the end of one that nothing holds
        synth.speak(u);
      })();
    }
    hush();
    var job = saying = {};
    go();
  }
  /** Says `aloud`, shows `shown`, then listens. The microphone hears nothing meanwhile. */
  function answer(aloud, shown) {
    var mine = ++turn;
    ears(false);
    show("reading");
    tell(shown === undefined ? aloud : shown, !!localVoice());
    speak(aloud, function (spoke) {
      if (mine !== turn) return;
      if (!spoke) tell(shown === undefined ? aloud : shown, false);
      setTimeout(function () { if (mine === turn) listen(); }, spoke ? T.settle : 0);
    });
  }
  function readStep(before) {
    var s = step();
    stale = false;
    pending = null;
    readAt = s ? s.id : "";
    if (!s) { off("The steps didn't load, so there's nothing to read." + BUTTONS_WORK); return; }
    answer(join([before, wholeStep(s), hint()]), join([before, hint()]));
  }

  // ── Listening ────────────────────────────────────────────────────────────
  function openMic(mine) {
    var md = navigator.mediaDevices, AC = window.AudioContext || window.webkitAudioContext;
    if (!md || !md.getUserMedia || !AC) return Promise.reject({ name: "NotFoundError" });
    var ctx = new AC();                    // made during the press, as iPhones ask
    if (ctx.state === "suspended") { try { ctx.resume(); } catch (_) { /* it wakes later */ } }
    return md.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } }).then(function (stream) {
      var tracks = stream.getTracks();
      if (mine !== turn) { tracks.forEach(function (t) { t.stop(); }); shut(ctx); return false; }   // stopped while the browser asked
      var src = ctx.createMediaStreamSource(stream), node = ctx.createScriptProcessor(2048, 1, 1);
      mic = { ctx: ctx, stream: stream, src: src, node: node };
      ears(false);
      node.onaudioprocess = function (ev) { frame(new Float32Array(ev.inputBuffer.getChannelData(0)), ctx.sampleRate); };
      src.connect(node);
      node.connect(ctx.destination);       // it plays nothing; it only runs when connected
      tracks.forEach(function (t) { t.onended = function () { if (mic && mic.stream === stream) off("The microphone was unplugged or switched off." + BUTTONS_WORK); }; });
      return true;
    }, function (e) { shut(ctx); throw e; });
  }
  function shut(ctx) { try { if (ctx.state !== "closed") ctx.close(); } catch (_) { /* already closed */ } }
  function closeMic() {
    var m = mic;
    mic = null; clip = null;
    if (!m) return;
    m.node.onaudioprocess = null;
    try { m.node.disconnect(); m.src.disconnect(); } catch (_) { /* already apart */ }
    m.stream.getTracks().forEach(function (t) { t.onended = null; t.stop(); });
    shut(m.ctx);
  }
  function ears(open) { if (mic) mic.stream.getTracks().forEach(function (t) { t.enabled = open; }); }
  function newClip() { clip = { chunks: [], ms: 0, loud: 0, still: 0, on: false }; }
  function listen(sameWait) {
    if (!mic) return;
    if (!sameWait) talkedAt = Date.now();
    newClip();
    ears(true);
    show("listening");
  }
  function frame(samples, rate) {
    if (state !== "listening" || !clip || !samples.length) return;
    var ms = samples.length / rate * 1000, sum = 0;
    for (var i = 0; i < samples.length; i++) sum += samples[i] * samples[i];
    var loud = Math.sqrt(sum / samples.length) > T.loud;
    clip.chunks.push(samples); clip.ms += ms;
    if (!clip.on && !loud) {
      while (clip.chunks.length > 1 && clip.ms > T.before) clip.ms -= clip.chunks.shift().length / rate * 1000;
      return;
    }
    clip.on = true;
    if (loud) { clip.loud += ms; clip.still = 0; } else clip.still += ms;
    if (clip.still < T.quiet && clip.ms < T.longest) return;
    if (clip.loud < T.speech) { newClip(); return; }
    var said = clip.chunks;
    clip = null;
    write(wav(said, rate));
  }
  // 16 kHz, 16-bit, one channel: what the Talk page's recorder sends too.
  function wav(chunks, rate) {
    var n = 0, at = 0;
    chunks.forEach(function (c) { n += c.length; });
    var all = new Float32Array(n);
    chunks.forEach(function (c) { all.set(c, at); at += c.length; });
    var ratio = Math.max(1, rate / RATE), out = Math.floor(n / ratio), hz = Math.round(rate / ratio);
    var view = new DataView(new ArrayBuffer(44 + out * 2));
    function tag(off, s) { for (var i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i)); }
    tag(0, "RIFF"); view.setUint32(4, 36 + out * 2, true); tag(8, "WAVEfmt "); view.setUint32(16, 16, true);
    view.setUint16(20, 1, true); view.setUint16(22, 1, true); view.setUint32(24, hz, true); view.setUint32(28, hz * 2, true);
    view.setUint16(32, 2, true); view.setUint16(34, 16, true); tag(36, "data"); view.setUint32(40, out * 2, true);
    for (var i = 0; i < out; i++) {
      var from = Math.floor(i * ratio), to = Math.max(from + 1, Math.min(n, Math.floor((i + 1) * ratio))), sum = 0;
      for (var j = from; j < to; j++) sum += all[j];
      var s = Math.max(-1, Math.min(1, sum / (to - from)));
      view.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    }
    return new Blob([view.buffer], { type: "audio/wav" });
  }
  function write(sound) {
    var mine = ++turn, stopper = new AbortController();
    ears(false);
    show("writing");
    asking = stopper;
    var timer = setTimeout(function () { stopper.abort(); }, T.write);
    fetch("/api/buzzy/transcribe" + (locked() ? "?privacy=lockdown" : ""), {
      method: "POST", credentials: "same-origin", headers: { "Content-Type": "audio/wav" }, body: sound, signal: stopper.signal,
    }).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (j) { return { status: res.status, ok: res.ok && !!j && j.ok === true, body: j || {} }; });
    }).catch(function () { return { status: 0, ok: false, body: {} }; }).then(function (r) {
      clearTimeout(timer);
      if (mine !== turn) return;
      asking = null;
      if (r.ok) { act(String(r.body.text || "").trim()); return; }
      if (r.status === 400 && r.body.code === "audio_too_short") { act(""); return; }
      if (r.status === 403 && r.body.error) { off(String(r.body.error) + BUTTONS_WORK); return; }   // Lockdown, with an own key that has no voice
      if (r.status === 401) { off("You're signed out, so BeeZilla can't listen. Sign in again to talk." + BUTTONS_WORK); return; }
      // The app on a computer gets its daily limit from the website, inside the route's own error.
      if (r.status === 429 || /\(429\)/.test(String(r.body.error || ""))) { off("That's all the listening for today." + BUTTONS_WORK); return; }
      off("BeeZilla can't write down what you say right now." + BUTTONS_WORK);
    });
  }

  // ── Doing what was meant ─────────────────────────────────────────────────
  function missed(text) {
    misses++;
    if (misses >= MISSES) { pause("I'm having trouble making out what you mean. Press Continue to try again." + BUTTONS_WORK); return; }
    answer(text + " " + hint());
  }
  /** On every step: a key by its shape (key-check.js), one spelled out, or words that go on after "my key is". */
  function keyLike(text, unclear) {
    var K = window.BeeZillaKeyCheck;
    return !!(K && K.looksLikeKey(text)) || /(?:^|\s)(?:sk|gsk|xai|hf|r8|ghp|AIza)[-_]?[A-Za-z0-9_-]{8,}/.test(text) && /\d/.test(text) ||
      unclear && /\b(?:key|password|passcode|token|secret)\s*(?:is|:|=)\s*\S|\bs[\s.-]?k[\s,-]+(?:dash|hyphen|minus)\b|(?:\b[a-z0-9]\b[\s,.-]*){6,}/i.test(text);
  }
  function act(text) {
    if (!text) {
      // Sound with no words in it. It doesn't count as talking, so the minute goes on.
      misses++;
      if (misses > MISSES) pause("I hear sound, but no words. Press Continue to try again." + BUTTONS_WORK);
      else listen(true);
      return;
    }
    var s = step(), id = s ? s.id : "", m = match.matchSay(id, text, data());
    if (keyLike(text, m.kind === "none")) {
      heard("");
      missed("That sounded like part of a key or a password, so I'm not showing it. Never say one out loud here.");
      return;
    }
    if (id === "ai" && m.kind === "none") {
      heard("");
      missed("I didn't follow that, and I'm not showing it, in case it was part of a key.");
      return;
    }
    heard("You said: " + text);
    if (m.kind === "none") {
      missed(m.why === "doubt" ? "Take your time." + (id === "background" ? " You can also go on without choosing." : "") : "I'm not sure what you meant.");
      return;
    }
    misses = 0;
    switch (m.kind) {
      case "stop": stop("Stopped. The microphone is off."); return;
      case "repeat": if (pending) ask(pending); else readStep(""); return;
      case "explain": answer(explanation(m) + " " + (pending ? question(pending) : hint())); return;
      case "back": leave(setup.back); return;
      case "goto": if (m.id === id) readStep(""); else if (id === "mode" && waits(m.id)) pickFirst(); else leave(function () { return setup.go(m.id); }); return;
      case "later":
        answer("To leave setup for now, press \"Later\" on the screen: what you saved is kept. To go past this step, say \"next\".");
        return;
      case "next": if (m.yes && pending) save(true); else forward(""); return;
      case "mode": case "level":
        if (m.yes && same(pending, m)) save(false); else ask(m);
        return;
      case "yes": yes(m); return;
      case "no": no(m); return;
    }
  }
  function same(a, b) { return !!a && a.mode === b.mode && a.level === b.level; }

  function question(choice) {
    if (choice.mode === "open") return "Open shares your boards with everyone signed in, so a spoken yes isn't enough for it. Press \"Use this\" on the screen, and answer the question there.";
    return "Shall I save " + nameOf(choice) + "? Say yes or no, or press \"Use this\".";
  }
  function ask(m) {
    var choice = m.mode ? { mode: m.mode } : { level: m.level }, about = m.mode ? modeOf(m.mode) : levelOf(m.level);
    if (!about) { missed("I'm not sure what you meant."); return; }
    if (choice.mode === "open" && openIsOff()) { dropSuggestion(); answer(sentence(openSays()) + " " + hint()); return; }
    if (choice.mode ? savedMode() === choice.mode : data().level === choice.level) {
      dropSuggestion();
      answer("You have " + nameOf(choice) + " already. " + hint());
      return;
    }
    pending = choice;
    setup.suggest(choice);
    answer(join(["I understood " + nameOf(choice), choice.mode ? about.aware : join([about.name, about.text, about.warning])]) + " " + question(choice));
  }
  function yes(m) {
    var s = step(), id = s ? s.id : "";
    if (pending) {
      if (m.soft && pending.mode !== "open") answer("Was that a yes? " + question(pending));
      else save(false);
      return;
    }
    if (id === "mode" || id === "background") { answer("Which one? " + hint()); return; }
    forward("");
  }
  function no(m) {
    var named = m.mode || m.level !== undefined;
    // "Not Open" while Lockdown waits for a yes leaves Lockdown waiting.
    if (named && pending && !same(pending, m)) { answer("All right, not " + nameOf(m) + ". " + question(pending)); return; }
    dropSuggestion();
    answer((named ? "All right, not " + nameOf(m) + "." : "All right.") + " Nothing has changed. " + hint());
  }
  function save(thenNext) {
    var choice = pending;
    if (choice.mode === "open") { answer(question(choice)); return; }   // never by voice
    var mine = ++turn, name = nameOf(choice);
    ears(false);
    show("saving", "");
    movedWhileSaving = false;
    Promise.resolve().then(function () { return setup.choose(choice); }).catch(function () { return { ok: false }; }).then(function (r) {
      if (mine !== turn) return;
      if (r && r.ok) {
        dropSuggestion();
        if (movedWhileSaving) readStep("Saved: " + name + ".");
        else if (thenNext) forward("Saved: " + name + ".");
        else answer("Saved: " + name + ". " + hint());
        return;
      }
      if (r && r.needsConfirm) { answer(join([r.confirm, "Press the button on the screen to answer that one"])); return; }
      answer(join([(r && r.error) || "That didn't save", "Say yes to try again, or press \"Use this\""]));
    });
  }
  function isLast() {
    var steps = arr(data().steps);
    return !!steps.length && steps[steps.length - 1].id === setup.at();
  }
  /** Setup doesn't go past the modes before one is picked (setup.js needsMode). */
  function waits(id) { return !!setup.needsMode && setup.needsMode(id); }
  function pickFirst() {
    if (pending) answer("Pick a mode first. " + question(pending));
    else answer("Pick a mode first. We recommend Advocate. " + hint());
  }
  /** On, or out: after the last step the page finishes and opens Talk, so talking ends first. */
  function forward(before) {
    var s = step();
    if (s && s.id === "mode" && !savedMode()) { pickFirst(); return; }
    if (isLast() && !pending && waits(setup.at())) { leave(setup.next, join([before, "Pick a mode first"])); return; }
    if (!isLast()) { leave(setup.next, before); return; }
    if (pending) { answer("One thing before you finish. " + question(pending)); return; }
    off(join([before, "Finishing setup"]));
    try { setup.next(); } catch (_) { /* the page says what went wrong */ }
  }
  var leaving = "";
  /** Asks the page for another step; onStep reads it when it is there. */
  function leave(go, before) {
    var mine = ++turn, from = setup.at();
    leaving = join([before, pending && !before ? "I didn't save " + nameOf(pending) : ""]);
    dropSuggestion();
    ears(false);
    show("starting", "");
    try { Promise.resolve(go.call(setup)).catch(function () { /* the page says what went wrong */ }); } catch (_) { /* the same */ }
    setTimeout(function () {
      if (mine !== turn) return;             // the step came, and is being read
      var said = leaving;
      leaving = "";
      if (setup.at() !== from) readStep(said);
      else answer(join([said, "That's as far as I can go from here. Use the buttons on the screen, or say \"stop\""]));
    }, T.move);
  }

  // ── What happens around it ───────────────────────────────────────────────
  function onStep() {
    if (gone || !root) return;
    put();
    if (!isOn() || (state !== "starting" && setup.at() === readAt)) return;   // the same step, drawn again
    if (state === "paused") { stale = true; heard(""); tell("The microphone is off. Press Continue to go on.", false); return; }
    if (state === "saving") { movedWhileSaving = true; return; }
    var said = leaving;
    leaving = "";
    if (state !== "starting" || mic) { heard(""); readStep(said); }
  }
  /** A press on another control may be another choice: a yes after it isn't for the old one. */
  function onPress(e) {
    if (!pending || !e.target || !e.target.closest || e.target.closest("#setupTalkSlot") || !e.target.closest("button, a, input, label, [role]")) return;
    pending = null;
    if (state === "listening") tell(hint(), false);
  }
  /** Typing, maybe a key, and maybe reading it out while typing: nothing listens then. */
  function onType(e) {
    var t = e.target;
    if (!isOn() || state === "paused" || !t || !t.matches || root.contains(t)) return;
    if (t.matches('textarea, [contenteditable="true"], input:not([type="radio"]):not([type="checkbox"]):not([type="button"]):not([type="submit"]):not([type="range"])')) {
      pause("The microphone is off while you type. Press Continue to go on.");
    }
  }
  function onKey(e) {
    if (e.key !== "Escape" || e.defaultPrevented || state === "off") return;
    e.preventDefault();
    if (state === "notice") { show("off", ""); el.open.focus(); }
    else stop("Stopped. The microphone is off.");
  }
  function onHide() { if (document.hidden && isOn()) off("I stopped listening when you left this page."); }
  /** Lockdown was chosen, or a key saved, and it leaves no voice: the microphone is let go at once. */
  function onVoice() {
    var why = voiceOff();
    if (why && root && !gone && state !== "off") off(why + BUTTONS_WORK);
  }
  function onLeave() { if (isOn()) off(""); }
  function onPage() { if (root && !root.isConnected) destroy(); }
  function tick() {
    if (!isOn()) return;
    if (!root.isConnected) { destroy(); return; }
    if (state !== "paused" && talkIsOn()) { off("The Talk button at the top is listening now, so I stopped here."); return; }
    if (state === "listening" && Date.now() - talkedAt > T.idle && !(clip && clip.loud >= T.speech)) {
      off("I heard no words for a minute, so the microphone is off. Press \"Talk me through it\" to go on.");
    }
  }

  function css(href) {
    if (document.querySelector('link[href="' + href + '"]')) return;
    var l = document.createElement("link");
    l.rel = "stylesheet"; l.href = href;
    document.head.appendChild(l);
  }
  function put() {
    var slot = setup.slot();
    if (slot && !slot.contains(root)) slot.appendChild(root);
  }
  function mount() {
    if (gone || root || !window.BeeZillaSetup || !window.BeeZillaSetupMatch) return;
    var s = window.BeeZillaSetup;
    if (!s.data() || !s.slot()) return;      // bz:setup-ready says when
    setup = s; match = window.BeeZillaSetupMatch;
    build();
    show("off", "");
    put();
    ticker = setInterval(tick, 500);
  }
  function destroy() {
    if (gone) return;
    if (root && isOn()) quiet();
    gone = true;
    clearInterval(ticker);
    window.removeEventListener("bz:setup-ready", mount);
    window.removeEventListener("bz:setup-step", onStep);
    window.removeEventListener("bz:page", onPage);
    window.removeEventListener("bz:privacy", onVoice);
    window.removeEventListener("bz:voice-off", onVoice);
    window.removeEventListener("pagehide", onLeave);
    document.removeEventListener("visibilitychange", onHide);
    document.removeEventListener("keydown", onKey);
    document.removeEventListener("input", onType);
    document.removeEventListener("click", onPress);
    if (root && root.parentNode) root.parentNode.removeChild(root);
    if (window.BeeZillaSetupTalk === api) window.BeeZillaSetupTalk = null;
  }

  var api = { destroy: destroy, state: function () { return { state: state, mic: !!mic, pending: pending }; } };
  window.BeeZillaSetupTalk = api;
  window.addEventListener("bz:setup-ready", mount);
  window.addEventListener("bz:setup-step", onStep);
  window.addEventListener("bz:page", onPage);
  window.addEventListener("bz:privacy", onVoice);
  window.addEventListener("bz:voice-off", onVoice);
  window.addEventListener("pagehide", onLeave);
  document.addEventListener("visibilitychange", onHide);
  document.addEventListener("keydown", onKey);
  document.addEventListener("input", onType);
  document.addEventListener("click", onPress);

  css("/buzzy/fold.css");
  css("/buzzy/setup-talk.css");
  if (window.BeeZillaSetupMatch) mount();
  else {
    var script = document.createElement("script");
    script.src = "/buzzy/setup-match.js";
    script.onload = mount;
    document.head.appendChild(script);
  }
})();
