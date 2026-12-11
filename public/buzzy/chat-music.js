/* Music made in a Talk or board conversation turn. One result, one board card. */
(function () {
  "use strict";
  var key = /^out:music:[A-Za-z0-9_-]{1,64}$/;
  var assetPath = /^\/api\/buzzy\/assets\/[1-9]\d{0,14}$/;
  function validId(id) { return key.test(String(id || "")); }
  function fromFlow(step) {
    if (!step || step.kind !== "output" || !validId(step.id) || !/^(running|done|failed)$/.test(step.state)) return null;
    var url = step.state === "done" && assetPath.test(String(step.url || "")) ? step.url : "";
    var state = step.state === "done" && !url ? "failed" : step.state;
    return {
      kind: "output", id: String(step.id), parent: "agent",
      state: state, title: "Music", contentType: "audio/mpeg", url: url,
      detail: String(step.detail || (state === "running" ? "Composing your track…" : state === "failed" ? "No playable track came back." : "Track ready.")).slice(0, 400),
      name: String(step.name || "Music track").slice(0, 120),
      durationMs: Number(step.durationMs) || 0,
    };
  }
  function fromDone(data, live) {
    var m = data && data.music;
    if (m && validId(m.flowId) && typeof m.ok === "boolean") {
      var a = data.audio && data.audio.url === m.url ? data.audio : {};
      return fromFlow({ kind: "output", id: m.flowId, state: m.ok ? "done" : "failed",
        url: m.url, detail: m.error, name: a.name, durationMs: m.durationMs });
    }
    // Older replies and explicitly requested web music may have only a saved
    // audio receipt. Never infer a track from prose, uploads, or external URLs.
    var audio = data && data.audio;
    if (!data || !data.ok || !audio || !/^audio\//i.test(String(audio.type || "")) ||
        !assetPath.test(String(audio.url || ""))) return null;
    return fromFlow({ kind: "output", id: live && validId(live.id) ? live.id : "out:music:asset-" + audio.url.split("/").pop(),
      state: "done", url: audio.url, name: audio.name, durationMs: audio.durationMs });
  }
  // Keep the same DOM when the final response repeats the identical ready track.
  // A real player is mounted only after an authenticated Library asset came back.
  function paint(card, m) {
    if (!card) {
      card = document.createElement("div");
      card.className = "file-card media-card bz-music-card";
      card.setAttribute("role", "group");
      card.setAttribute("aria-label", "Music");
      card.dataset.bzMusic = m.id;
    }
    if (card.dataset.musicState === m.state && card.dataset.musicUrl === m.url) {
      if (m.state === "done") {
        // The final envelope may know the file name and studio job; update
        // their labels without restarting a player the user already pressed.
        var title0 = card.querySelector(".file-name");
        var download0 = card.querySelector("a[download]");
        var studio0 = card.querySelector(".studio-link");
        if (title0) title0.textContent = m.name;
        if (download0) download0.download = m.name;
        if (studio0 && m.studioURL) studio0.href = m.studioURL;
        return card;
      }
      if (card.dataset.musicDetail === m.detail) return card;
    }
    card.dataset.musicState = m.state;
    card.dataset.musicUrl = m.url;
    card.dataset.musicDetail = m.detail;
    card.textContent = "";
    var meta = document.createElement("div"); meta.className = "file-meta";
    var title = document.createElement("span"); title.className = "file-name";
    title.textContent = m.state === "done" ? m.name : "Music";
    meta.appendChild(title);
    var status = document.createElement("div");
    status.className = "file-sub";
    status.setAttribute("role", "status");
    status.textContent = m.detail;
    meta.appendChild(status);
    if (m.state === "running" && window.BeeZillaWave) {
      // The visible status above is also the accessible status; just the
      // existing lightweight waveform animation is decorative here.
      var wave = window.BeeZillaWave.placeholder();
      var label = wave.querySelector("span");
      if (label) label.remove();
      wave.setAttribute("aria-hidden", "true");
      meta.appendChild(wave);
    }
    if (m.state === "done") {
      if (window.BeeZillaWave) meta.appendChild(window.BeeZillaWave.player(m.url, { title: m.name }));
      else {
        var audio = document.createElement("audio");
        audio.controls = true; audio.preload = "metadata"; audio.src = m.url;
        meta.appendChild(audio);
      }
      var download = document.createElement("a");
      download.href = m.url; download.download = m.name; download.textContent = "Download";
      var studio = document.createElement("a");
      studio.className = "studio-link"; studio.href = m.studioURL || "/buzzy/studio"; studio.textContent = "Open studio →";
      card.append(meta, download, studio);
    } else card.appendChild(meta);
    return card;
  }
  window.BeeZillaChatMusic = { fromFlow: fromFlow, fromDone: fromDone, paint: paint };
})();
