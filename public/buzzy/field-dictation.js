/* Spoken words fill an explicitly opted-in draft, never a command or submit.
 * No automatic recording, browser speech service, or conversation/voice turn. */
(function (win, doc) {
  "use strict";
  if (win.BeeZillaFieldDictation) return;
  var MARK = "[data-bz-dictate]";
  var bound = new WeakSet();
  var active = null;
  var BYTES = 2 * 1024 * 1024;
  var RECORD_MS = 45000; // Stop with a click before this limit; never upload on a timer.
  var TYPES = ["audio/webm;codecs=opus", "audio/ogg;codecs=opus", "audio/webm", "audio/ogg", "audio/wav", "audio/mpeg"];
  var PRIVATE = /password|passcode|credential|secret|api[-_ ]?key|access[-_ ]?key|token|one-time-code|current-password|new-password|cc-/i;

  function safe(field) {
    if (!field || !field.matches(MARK) || field.id === "chatInput") return false;
    if (field.tagName !== "TEXTAREA" && (field.tagName !== "INPUT" || field.type !== "text")) return false;
    return !PRIVATE.test([field.id, field.name, field.autocomplete, field.getAttribute("aria-label"), field.getAttribute("data-bz-dictate")].join(" ")) &&
      !field.closest("[data-bz-no-dictation]") && !(field.form && field.form.querySelector('input[type="password"]'));
  }
  function available(field) {
    return safe(field) && field.isConnected && !field.disabled && !field.readOnly &&
      !field.closest("[hidden], [inert]") && field.getClientRects().length > 0;
  }
  function recordingType() {
    if (!win.isSecureContext || !win.navigator.mediaDevices || !win.navigator.mediaDevices.getUserMedia ||
      typeof win.MediaRecorder !== "function" || typeof win.MediaRecorder.isTypeSupported !== "function") return "";
    return TYPES.find(function (type) { return win.MediaRecorder.isTypeSupported(type); }) || "";
  }
  function buttonText(button, field, event) {
    button.textContent = event;
    button.setAttribute("aria-label", event === "Speak" ? "Dictate: " + field.getAttribute("data-bz-dictate") : event + " dictation");
  }
  function talkActive() {
    var voice = win.bzVoice;
    return voice && (voice.mic || voice.armed || voice.speaking);
  }
  function release(state) {
    if (!state.stream) return;
    state.stream.getTracks().forEach(function (track) { track.stop(); });
    state.stream = null;
  }
  function reset(state, reason) {
    if (active !== state) return;
    active = null;
    win.clearTimeout(state.timer);
    if (state.request) state.request.abort();
    if (state.recorder && state.recorder.state !== "inactive") {
      try { state.recorder.stop(); } catch (_) { /* already stopped */ }
    }
    release(state);
    buttonText(state.button, state.field, "Speak");
    state.button.setAttribute("aria-pressed", "false");
    state.note.textContent = reason || "";
  }
  function cancel() {
    if (active) reset(active, "Dictation cancelled. No words were inserted.");
  }
  function insert(state, raw) {
    var field = state.field;
    var text = typeof raw === "string" ? raw.trim() : "";
    if (field.tagName === "INPUT") text = text.replace(/\s+/g, " ");
    if (!text) { reset(state, "No speech heard. Try again or type here."); return; }
    // Respect any concurrent typing. Replace only the original selection if
    // the draft has not changed; otherwise append to what they have now.
    var old = field.value;
    var start = old === state.original ? state.start : old.length;
    var end = old === state.original ? state.end : old.length;
    var left = old.slice(0, start), right = old.slice(end);
    var room = field.maxLength >= 0 ? field.maxLength - left.length - right.length : 100000;
    if (left && !/\s$/.test(left) && !/^\s/.test(text)) text = " " + text;
    if (right && !/^\s/.test(right) && !/\s$/.test(text)) text += " ";
    text = text.slice(0, Math.max(0, room));
    if (!text.trim()) { reset(state, "This draft is full. Make room or select text to replace first."); return; }
    field.setRangeText(text, start, end, "end");
    reset(state, "Words inserted. Review them, then use the usual button to continue.");
    // Only opted-in local drafts receive this event. No change, Enter, submit
    // or click is dispatched; the actual next action must be the person's.
    field.dispatchEvent(new Event("input", { bubbles: true }));
    if (doc.activeElement === state.button) field.focus({ preventScroll: true });
  }
  function transcribe(state) {
    release(state);
    if (active !== state || state.phase !== "transcribing" || !available(state.field) || talkActive()) {
      if (active === state) reset(state, "Dictation cancelled. No words were inserted.");
      return;
    }
    var type = (state.recorder.mimeType || state.mime).split(";")[0];
    if (!/^audio\/(?:webm|ogg|wav|mpeg)$/.test(type)) { reset(state, "This recording format is not supported."); return; }
    var audio = new win.Blob(state.chunks, { type: type });
    state.chunks = [];
    if (audio.size < 1200 || audio.size > BYTES) { reset(state, "That clip was too short or too long. Try a short sentence."); return; }
    state.request = new win.AbortController();
    state.timer = win.setTimeout(function () { reset(state, "Transcription took too long. Try again or type here."); }, 25000);
    win.fetch("/api/buzzy/transcribe", {
      method: "POST", credentials: "same-origin", redirect: "error",
      headers: { "Content-Type": type }, body: audio, signal: state.request.signal,
    }).then(function (response) {
      if (!response.ok) throw new Error(response.status === 401 ? "sign-in" : "transcription");
      return response.json();
    }).then(function (result) {
      if (active !== state) return;
      if (!available(state.field) || talkActive()) { reset(state, "Dictation cancelled. No words were inserted."); return; }
      if (!result || result.ok !== true) { reset(state, "Could not transcribe. Try again or type here."); return; }
      insert(state, result.text);
    }).catch(function (error) {
      reset(state, error && error.message === "sign-in" ? "Sign in to use dictation." : "Could not transcribe. Try again or type here.");
    });
  }

  function toggle(e, field, button, note) {
    if (!e.isTrusted || !available(field)) return;
    if (active && active.field === field) {
      var s = active;
      if (s.phase !== "recording") { cancel(); return; }
      // A real Stop click ends the recording and hands this clip to ASR.
      s.phase = "transcribing";
      win.clearTimeout(s.timer);
      buttonText(button, field, "Cancel");
      button.setAttribute("aria-pressed", "false");
      note.textContent = "Transcribing this clip…";
      try { s.recorder.stop(); } catch (_) { reset(s, "Couldn't finish this recording."); }
      return;
    }
    cancel();
    if (talkActive()) { note.textContent = "Pause Talk before using this field's microphone."; return; }
    var mime = recordingType();
    if (!mime) { note.textContent = "Field dictation isn't available in this browser. You can still type."; return; }
    var state = active = {
      field: field, button: button, note: note, mime: mime, phase: "permission", chunks: [], bytes: 0,
      original: field.value, start: field.selectionStart ?? field.value.length, end: field.selectionEnd ?? field.value.length,
    };
    buttonText(button, field, "Cancel");
    note.textContent = "Waiting for browser microphone permission…";
    var permission;
    try { permission = win.navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true }, video: false }); }
    catch (_) { reset(state, "Microphone unavailable. Check this site's microphone permission, or type here."); return; }
    permission.then(function (stream) {
      if (!stream) return;
      state.stream = stream;
      if (active !== state) { release(state); return; }
      if (!available(field) || talkActive()) { reset(state, "Dictation cancelled. No words were inserted."); return; }
      var rec = state.recorder = new win.MediaRecorder(stream, { mimeType: mime });
      rec.ondataavailable = function (event) {
        if (active !== state || !event.data || !event.data.size) return;
        state.bytes += event.data.size;
        if (state.bytes > BYTES) { reset(state, "Recording limit reached. Try a shorter clip."); return; }
        state.chunks.push(event.data);
      };
      rec.onstop = function () { transcribe(state); };
      rec.onerror = function () { reset(state, "Recording stopped. Try again or type here."); };
      rec.start(250);
      state.phase = "recording";
      buttonText(button, field, "Stop & fill");
      button.setAttribute("aria-pressed", "true");
      note.textContent = "Recording. Stop & fill sends the clip to BeeZilla for transcription only.";
      state.timer = win.setTimeout(function () { reset(state, "45-second limit reached. Try a shorter clip."); }, RECORD_MS);
    }).catch(function () {
      reset(state, "Microphone unavailable. Check this site's microphone permission, or type here.");
    });
  }

  function bind(field) {
    if (!safe(field) || bound.has(field) || !field.parentNode) return;
    bound.add(field);
    var controls = doc.createElement("span");
    controls.className = "bz-field-dictation";
    var button = doc.createElement("button");
    button.type = "button";
    button.className = "bz-field-mic";
    buttonText(button, field, "Speak");
    button.title = "Dictate into this field only. Stop & fill transcribes the clip. Nothing is submitted.";
    button.setAttribute("aria-pressed", "false");
    var note = doc.createElement("span");
    note.className = "bz-field-mic-note";
    note.setAttribute("role", "status");
    controls.append(button, note);
    field.insertAdjacentElement("afterend", controls);
    button.addEventListener("click", function (e) { toggle(e, field, button, note); });
  }
  function scan(root) {
    Array.from((root || doc).querySelectorAll(MARK)).forEach(bind);
  }
  doc.addEventListener("focusin", function (e) {
    var field = e.target;
    if (field && field.matches && field.matches(MARK)) {
      if (active && active.field !== field) cancel();
      bind(field);
    }
  });
  // Starting the separate Talk mic never leaves a field capture running.
  doc.addEventListener("click", function (e) {
    if (active && e.target.closest && e.target.closest("#micBtn, #vsMic, #bzMicCut")) cancel();
  }, true);
  // A tab/page switch cancels, rather than uploading background sound or
  // writing the result into a draft the person has left.
  win.addEventListener("pagehide", cancel);
  doc.addEventListener("visibilitychange", function () { if (doc.hidden) cancel(); });
  win.addEventListener("bz:page", function () { cancel(); scan(); });
  // An editor that closes or moves owns only the capture inside its own DOM.
  // It must not stop or consume a recording in another editor.
  function cancelWithin(root) {
    if (active && root && root.contains(active.field)) cancel();
  }
  win.BeeZillaFieldDictation = { scan: scan, cancelWithin: cancelWithin };
  if (doc.readyState === "loading") doc.addEventListener("DOMContentLoaded", function () { scan(); }, { once: true });
  else scan();
})(window, document);
