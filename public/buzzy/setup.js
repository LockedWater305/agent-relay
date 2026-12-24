/**
 * Setting up BeeZilla (/buzzy/setup): eight steps that fold into each other, one shown at a time.
 *
 * The words come from GET /api/buzzy/setup (src/lib/buzzy/setupSteps.ts). What a person decides is
 * saved when they decide it: the mode through BeeZillaMode.choose (privacy.js), the background
 * amount and the step they are on through PUT /api/buzzy/setup, an AI key through
 * /api/buzzy/ai-key. A failed save is said in words and never shown as done.
 *
 * Talking your way through setup (setup-talk.js) works through window.BeeZillaSetup:
 *   data()             the last answer of GET /api/buzzy/setup, or null before it arrived
 *   at()               the step on screen
 *   go(id) next() back()
 *   suggest({mode?|level?})   marks that choice and offers "Use this". Saves nothing.
 *   clearSuggestion()
 *   choose({mode?, level?, confirmed?})   saves as a press does; resolves
 *                      { ok, needsConfirm, confirm, error }. Open needs confirmed: true, which only
 *                      someone's yes to `confirm` may pass.
 *   slot()             the empty element for its controls
 * and window events: "bz:setup-ready", and "bz:setup-step" with detail { id }.
 */
(function () {
  "use strict";
  var root = document.getElementById("setupPage");
  if (!root || root.hasAttribute("data-on")) return;
  root.setAttribute("data-on", "");

  var API = "/api/buzzy/setup";
  var $ = function (id) { return document.getElementById(id); };
  var nav = $("setupSteps"), where = $("setupWhere"), title = $("setupTitle"), lead = $("setupLead"),
    body = $("setupBody"), note = $("setupNote"), says = $("setupSays"), foot = $("setupFoot"),
    backBtn = $("setupBack"), nextBtn = $("setupNext"), laterBtn = $("setupLater");

  var data = null;       // the server's answer, kept up to date with what was saved since
  var at = "";           // the step on screen
  var tip = null;        // a suggested choice: { mode } or { level }
  var asking = "";       // the question Open asks, while it is on screen
  var saving = false;    // one choice at a time
  var leaving = false;

  // ── small helpers ─────────────────────────────────────────────────────────
  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined && text !== null) n.textContent = text;
    return n;
  }
  var ICONS = {
    tick: '<svg class="su-tick" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12.5l5 5L20 6.5"/></svg>',
    lockdown: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="11" width="14" height="10"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>',
    advocate: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l7 3v5c0 4.5-3 8.3-7 10-4-1.7-7-5.5-7-10V6z"/><path d="M9 12l2 2 4-4"/></svg>',
    open: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="11" width="14" height="10"/><path d="M8 11V7a4 4 0 0 1 7.6-1.7"/></svg>',
  };
  function say(text) { says.textContent = text || ""; }
  function button(label, cls, onClick) {
    var b = el("button", "su-btn" + (cls ? " " + cls : ""), label);
    b.type = "button";
    b.addEventListener("click", onClick);
    return b;
  }
  function call(method, url, send) {
    return fetch(url, {
      method: method, credentials: "same-origin",
      headers: send ? { "content-type": "application/json" } : {},
      body: send ? JSON.stringify(send) : undefined,
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (j) {
        return { ok: r.ok && !!j && j.ok === true, status: r.status, body: j || {}, error: (j && typeof j.error === "string" && j.error) || "" };
      });
    }).catch(function () { return { ok: false, status: 0, body: {}, error: "BeeZilla couldn't be reached." }; });
  }
  // One write after another, so the step saved last is the step the person is on.
  var line = Promise.resolve();
  function put(change) {
    var mine = line.then(function () { return call("PUT", API, change); });
    line = mine;
    return mine;
  }
  function tell(name, detail) {
    try { window.dispatchEvent(new CustomEvent(name, { detail: detail || {} })); } catch (e) { /* old browsers */ }
  }

  function indexOf(id) { for (var i = 0; data && i < data.steps.length; i++) if (data.steps[i].id === id) return i; return -1; }
  function modeOf(id) { return data.modes.filter(function (m) { return m.mode === id; })[0] || null; }
  function levelOf(n) { return data.levels.filter(function (l) { return l.level === n; })[0] || null; }

  // ── the row of steps ──────────────────────────────────────────────────────
  function buildNav() {
    nav.textContent = "";
    data.steps.forEach(function (s, i) {
      var b = el("button", "fold-item");
      b.type = "button";
      b.setAttribute("data-step", s.id);
      b.innerHTML = ICONS.tick;
      b.appendChild(el("span", "su-num", String(i + 1)));
      b.appendChild(el("span", "su-name", s.short));
      b.addEventListener("click", function () { go(s.id); });
      nav.appendChild(b);
    });
    nav.hidden = false;
  }
  function paintNav() {
    var here = indexOf(at), total = data.steps.length;
    Array.prototype.forEach.call(nav.children, function (b, i) {
      var isHere = i === here, done = !isHere && (i < here || data.finished === true);
      b.classList.toggle("is-here", isHere);
      b.classList.toggle("is-done", done);
      b.classList.toggle("is-ahead", !isHere && !done);
      b.style.setProperty("--su-far", String(Math.max(0, i - here)));
      if (isHere) b.setAttribute("aria-current", "step"); else b.removeAttribute("aria-current");
      b.setAttribute("aria-label", "Step " + (i + 1) + " of " + total + ": " + data.steps[i].short + ", " + (isHere ? "you are here" : done ? "done" : "still to come"));
    });
  }
  nav.addEventListener("keydown", function (e) {
    var items = Array.prototype.slice.call(nav.children), i = items.indexOf(document.activeElement);
    if (i < 0) return;
    var to = e.key === "ArrowRight" ? i + 1 : e.key === "ArrowLeft" ? i - 1 : e.key === "Home" ? 0 : e.key === "End" ? items.length - 1 : -1;
    if (to < 0 || to >= items.length) return;
    e.preventDefault();
    items[to].focus();
  });

  // ── a step ────────────────────────────────────────────────────────────────
  function render() {
    var i = indexOf(at), step = data.steps[i], total = data.steps.length;
    paintNav();
    where.textContent = "Step " + (i + 1) + " of " + total;
    title.textContent = step.title;
    lead.textContent = step.lead;
    note.textContent = step.note || "";
    note.hidden = !step.note;
    body.textContent = "";
    if (step.points.length) body.appendChild(points(step.points));
    if (at === "ai") {
      if (inApp()) body.appendChild(appAi());
      if (!inApp() || data.facts.ownKey) body.appendChild(keyForm()); // a key saved here before can still be removed
    }
    if (at === "mode") modeStep();
    if (at === "background") levelStep();
    backBtn.disabled = i === 0;
    nextBtn.removeAttribute("data-anyway");
    if (at !== "mode") nextBtn.removeAttribute("aria-disabled");
    laterBtn.removeAttribute("data-anyway");
    nextBtn.textContent = i === total - 1 ? "Start with BeeZilla" : "Next";
    foot.hidden = false;
  }
  function points(list) {
    var ul = el("ul", "su-points");
    list.forEach(function (p) {
      var li = el("li"), h = el("h2", "", p.name);
      if (p.building) { h.appendChild(document.createTextNode(" ")); h.appendChild(el("span", "su-tag", data.building)); }
      li.appendChild(h);
      li.appendChild(el("p", "", p.text));
      ul.appendChild(li);
    });
    return ul;
  }

  function go(id) {
    if (!data || leaving || indexOf(id) < 0) return false;
    if (id === at) return true;
    if (needsMode(id)) return pickFirst();
    at = id;
    tip = null;
    asking = "";
    say("");
    render();
    data.at = id;
    try { history.replaceState(history.state, "", location.pathname + location.search + "#" + id); } catch (e) { /* the address stays */ }
    var top = nav.getBoundingClientRect().top;
    if (top < 0 || top > window.innerHeight * 0.6) nav.scrollIntoView({ block: "start" });
    title.focus({ preventScroll: true });
    put({ step: id }).then(function (r) {
      if (!r.ok && root.isConnected && at === id) say("BeeZilla couldn't save which step you're on. You can go on; if you come back later, you may start a little earlier.");
    });
    tell("bz:setup-step", { id: id });
    return true;
  }
  // The mode is the one choice setup asks for: nothing after it opens, and setup doesn't finish,
  // before the person has picked one. Which one is theirs; Advocate is only marked as recommended.
  // Later leaves without picking, and changes nothing.
  function needsMode(id) { return !!data && !data.mode.saved && indexOf(id) > indexOf("mode"); }
  function pickFirst() {
    if (at !== "mode") go("mode");
    say("Pick a mode first. It's your choice, and you can change it any time.");
    if (!asking) focusChoice(modeCards, function (c) { return modeOf(c.mode).recommended; });
    return false;
  }
  function next() {
    if (!data) return false;
    var i = indexOf(at);
    if (at !== "mode" && needsMode(at)) return pickFirst();   // the last step, opened from Settings
    if (i < data.steps.length - 1) return go(data.steps[i + 1].id);
    leave({ finished: true, step: data.steps[0].id }, nextBtn);
    return true;
  }
  function back() {
    var i = data ? indexOf(at) : 0;
    return i > 0 ? go(data.steps[i - 1].id) : false;
  }

  // Finished, or later: saved first, then on to Talk. If that save fails it is said, and the same
  // button pressed again goes anyway, so nobody is stuck here.
  function leave(change, btn) {
    if (leaving) return;
    var toTalk = function () {
      location.href = "/buzzy/talk";   // a page of its own, so Talk loads for real
    };
    if (btn.hasAttribute("data-anyway")) { leaving = true; toTalk(); return; }
    leaving = true;
    say("Saving…");
    put(change).then(function (r) {
      if (!root.isConnected) return;
      if (r.ok) { say(""); toTalk(); return; }
      leaving = false;
      btn.setAttribute("data-anyway", "");
      say("That didn't save. Press the button again to go on to Talk anyway.");
    });
  }
  backBtn.addEventListener("click", back);
  nextBtn.addEventListener("click", next);
  laterBtn.addEventListener("click", function () { if (data) leave({ later: true }, laterBtn); });

  // ── choices: one radio group, used by the modes and the amounts ───────────
  // The arrows only move between the choices; Space, Enter or a press chooses, because choosing
  // saves at once.
  function choices(cls, labelId, cards) {
    var group = el("div", "su-choices" + (cls ? " " + cls : ""));
    group.setAttribute("role", "radiogroup");
    group.setAttribute("aria-labelledby", labelId);
    cards.forEach(function (c) { group.appendChild(c.box); });
    group.addEventListener("keydown", function (e) {
      var picks = Array.prototype.slice.call(group.querySelectorAll('[role="radio"]')), i = picks.indexOf(e.target);
      if (i < 0) return;
      var step = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
      if (step) {
        e.preventDefault();
        var to = picks[(i + step + picks.length) % picks.length];
        picks.forEach(function (p) { p.tabIndex = p === to ? 0 : -1; });
        to.focus();
      } else if (e.key === " " || e.key === "Enter") {
        e.preventDefault();
        cards[i].choose();
      }
    });
    cards.forEach(function (c) {
      c.box.addEventListener("click", function (e) {
        if (e.target.closest("button, .su-ask")) return;
        c.choose();
      });
    });
    return group;
  }
  var ids = 0;
  /** `head` is what the radio is called, `about` what describes it. */
  function card(head, about, more, choose) {
    var box = el("div", "su-choice"), pick = el("div", "su-pick"), top = el("div", "su-top"), slot = el("div", "su-slot");
    var on = el("span", "su-on", "Chosen");
    var names = [], says = [];
    head.forEach(function (n) { if (n.nodeName !== "svg") { n.id = "suC" + (++ids); names.push(n.id); } top.appendChild(n); });
    on.hidden = true;
    top.appendChild(on);
    pick.appendChild(top);
    about.forEach(function (n) { n.id = "suC" + (++ids); says.push(n.id); if (!n.parentNode) pick.appendChild(n); });
    pick.setAttribute("role", "radio");
    pick.setAttribute("aria-checked", "false");
    pick.setAttribute("aria-labelledby", names.join(" "));
    pick.setAttribute("aria-describedby", says.join(" "));
    pick.tabIndex = -1;
    box.appendChild(pick);
    if (more) box.appendChild(more);
    box.appendChild(slot);
    return { box: box, pick: pick, on: on, slot: slot, choose: choose };
  }
  function mark(cards, isOn, isTipped) {
    var stop = -1;
    cards.forEach(function (c, i) {
      var on = isOn(c);
      c.pick.setAttribute("aria-checked", on ? "true" : "false");
      c.on.hidden = !on;
      c.box.classList.toggle("is-on", on);
      c.box.classList.toggle("is-tipped", isTipped(c));
      if (on) stop = i;
    });
    if (cards.some(function (c) { return c.pick === document.activeElement; })) {
      cards.forEach(function (c) { c.pick.tabIndex = c.pick === document.activeElement ? 0 : -1; });
    } else cards.forEach(function (c, i) { c.pick.tabIndex = i === Math.max(0, stop) ? 0 : -1; });
  }
  function useThis(slot, name, act) {
    slot.textContent = "";
    var p = el("p", "su-tip", "BeeZilla suggests this one. Nothing changes until you press the button.");
    var b = button("Use this", "su-main", act);
    // In the button's own words, not an aria-label: shapes.css takes a label with "close" in it
    // ("A close look") for an icon button.
    b.appendChild(el("span", "su-hid", ": " + name));
    slot.appendChild(p);
    slot.appendChild(b);
  }

  // ── the mode ──────────────────────────────────────────────────────────────
  var modeCards = [], modeAfter = null;
  function modeName() { var m = modeOf(data.mode.mode); return m ? m.name : "Advocate"; }
  function why() { return data.openSays || "Open isn't available here."; }
  function modeStep() {
    modeCards = data.modes.map(function (m) {
      var pic = el("span"); pic.innerHTML = ICONS[m.mode];
      var head = [pic.firstChild, el("span", "su-cname", m.name)];
      if (m.recommended) head.push(el("span", "su-tag", "Recommended"));
      var off = m.mode === "open" && !data.openAvailable;
      if (off) head.push(el("span", "su-tag", "Not here"));
      var more = el("div", "su-more"), ul = el("ul");
      m.does.forEach(function (t) { ul.appendChild(el("li", "", t)); });
      m.building.forEach(function (t) {
        var li = el("li", "", t + " ");
        li.appendChild(el("span", "su-tag", data.building));
        ul.appendChild(li);
      });
      var aware = el("p", "su-aware");
      aware.appendChild(el("strong", "", off ? "Not here: " : "Good to know: "));
      aware.appendChild(document.createTextNode(off ? why() : m.aware));
      more.appendChild(ul);
      more.appendChild(aware);
      var c = card(head, [el("p", "", m.line), aware], more, function () { chooseMode(m.mode, false); });
      c.mode = m.mode;
      c.box.setAttribute("data-mode", m.mode);
      if (off) { c.pick.setAttribute("aria-disabled", "true"); c.box.classList.add("is-off"); }
      return c;
    });
    body.appendChild(choices("su-modes", "setupTitle", modeCards));
    modeAfter = el("p", "su-after");
    body.appendChild(modeAfter);
    if (data.where) body.appendChild(whereLine(data.where));
    paintModes();
  }
  // The app and the website each keep a mode: which one this is, and where the other is changed.
  function whereLine(w) {
    var p = el("p", "su-after su-where-mode", w.says);
    if (w.link && /^https?:\/\//.test(w.link.url)) {
      var a = el("a", "", w.link.label);
      a.href = w.link.url; a.target = "_blank"; a.rel = "noopener noreferrer";
      p.appendChild(document.createTextNode(" "));
      p.appendChild(a);
    }
    return p;
  }
  function paintModes() {
    if (at !== "mode") return;
    mark(modeCards, function (c) { return data.mode.saved && c.mode === data.mode.mode; }, function (c) { return !!tip && tip.mode === c.mode; });
    modeCards.forEach(function (c) {
      if (c.mode === "open" && asking) return askOpen(c);
      if (tip && tip.mode === c.mode) return useThis(c.slot, modeOf(c.mode).name, function () { chooseMode(c.mode, false); });
      c.slot.textContent = "";
    });
    modeAfter.textContent = data.mode.saved
      ? "Your mode is " + modeName() + "."
      : "Pick one to go on. We recommend Advocate, and the choice is yours. Until you pick, your account stays on " + modeName() + ".";
    if (data.mode.saved) nextBtn.removeAttribute("aria-disabled"); else nextBtn.setAttribute("aria-disabled", "true");
  }
  // Open asks first, in the server's own words. Only its Yes shares anything.
  function askOpen(c) {
    if (c.slot.querySelector(".su-ask")) return;
    c.slot.textContent = "";
    var box = el("div", "su-ask"), h = el("h2", "", "Share your boards with everyone?"), p = el("p", "", asking), acts = el("div", "su-acts");
    h.id = "setupAskTitle"; h.tabIndex = -1; p.id = "setupAskText";
    h.setAttribute("aria-describedby", p.id);
    box.setAttribute("role", "group");
    box.setAttribute("aria-labelledby", h.id);
    acts.appendChild(button("Yes, share my boards", "su-main", function () { chooseMode("open", true); }));
    acts.appendChild(button("Not now", "", notNow));
    box.appendChild(h); box.appendChild(p); box.appendChild(acts);
    c.slot.appendChild(box);
    h.focus();
  }
  function notNow() {
    asking = "";
    paintModes();
    say("Nothing is shared. Your mode is still " + modeName() + ".");
    focusChoice(modeCards, function (c) { return c.mode === "open"; });
  }
  function focusChoice(cards, is) {
    cards.forEach(function (c) { c.pick.tabIndex = is(c) ? 0 : -1; if (is(c)) c.pick.focus(); });
  }
  function chooseMode(mode, yes) {
    if (!data || !modeOf(mode)) return Promise.resolve({ ok: false, error: "There is no such mode." });
    if (mode === "open" && !data.openAvailable) { say(why()); return Promise.resolve({ ok: false, error: why() }); }
    if (saving) return Promise.resolve({ ok: false, error: "The last choice is still being saved." });
    var name = modeOf(mode).name, api = window.BeeZillaMode;
    if (data.mode.saved && data.mode.mode === mode) {
      tip = null; asking = "";
      paintModes();
      say("Your mode is " + name + ".");
      return Promise.resolve({ ok: true });
    }
    if (!api) { say("That didn't save, so your mode is still " + modeName() + ". Please load the page again."); return Promise.resolve({ ok: false, error: "The mode can't be changed from this page right now." }); }
    if (mode === "open" && yes !== true) return Promise.resolve(question(api.info().confirm));
    var hadFocus = !!document.activeElement && !!document.activeElement.closest && !!document.activeElement.closest(".su-ask, .su-slot");
    saving = true;
    say("Saving…");
    // After the account's own answer has arrived: it would otherwise land on top of this choice.
    return Promise.resolve(api.ready).then(function () { return api.choose(mode, yes === true); }).then(function (r) {
      saving = false;
      if (r.ok) {
        data.mode = { mode: mode, saved: true };
        tip = null; asking = "";
        if (root.isConnected) {
          say("Saved. Your mode is " + name + ".");
          paintModes(); paintLevels();
          if (hadFocus && at === "mode") focusChoice(modeCards, function (c) { return c.mode === mode; });
        }
        return { ok: true };
      }
      if (r.confirmNeeded) return question(r.confirm);
      var error = r.error || "BeeZilla couldn't be reached.";
      if (root.isConnected) say("That didn't save, so your mode is still " + modeName() + ". " + error + " Please try again.");
      return { ok: false, error: error };
    });
  }
  function question(words) {
    asking = words || "Open shares your boards with everyone signed in to BeeZilla.";
    tip = null;
    var said = asking;
    if (at !== "mode") { go("mode"); asking = said; }
    say("");
    paintModes();
    return { ok: false, needsConfirm: true, confirm: said };
  }
  root.addEventListener("keydown", function (e) {
    if (e.key === "Escape" && asking && !saving) { e.preventDefault(); notNow(); }
  });

  // ── the background amount ─────────────────────────────────────────────────
  var levelCards = [], levelAfter = null, levelLock = null;
  function levelStep() {
    levelCards = data.levels.map(function (l) {
      var c = card([el("span", "su-pct", l.level + "%"), el("span", "su-cname", l.name)], [el("p", "", l.text)], null, function () { chooseLevel(l.level); });
      c.level = l.level;
      return c;
    });
    body.appendChild(choices("su-levels", "setupTitle", levelCards));
    levelAfter = el("p", "su-strong");
    levelAfter.setAttribute("aria-live", "polite");
    levelLock = el("p", "su-after", "Your mode is Lockdown. The plan is for background work to stay off in Lockdown, whatever you choose here.");
    body.appendChild(levelAfter);
    body.appendChild(levelLock);
    paintLevels();
  }
  function paintLevels() {
    if (at !== "background") return;
    mark(levelCards, function (c) { return c.level === data.level; }, function (c) { return !!tip && tip.level === c.level; });
    levelCards.forEach(function (c) {
      if (tip && tip.level === c.level) useThis(c.slot, c.level + " percent, " + levelOf(c.level).name, function () { chooseLevel(c.level); });
      else c.slot.textContent = "";
    });
    var l = levelOf(data.level), words = l ? l.warning || l.thanks || "" : "";
    if (levelAfter.textContent !== words) levelAfter.textContent = words;
    levelAfter.hidden = !words;
    levelLock.hidden = data.mode.mode !== "lockdown";
  }
  function chooseLevel(level) {
    if (!data || !levelOf(level)) return Promise.resolve({ ok: false, error: "There is no such amount." });
    if (saving) return Promise.resolve({ ok: false, error: "The last choice is still being saved." });
    var hadFocus = !!document.activeElement && !!document.activeElement.closest && !!document.activeElement.closest(".su-slot");
    saving = true;
    say("Saving…");
    return put({ level: level }).then(function (r) {
      saving = false;
      if (!r.ok) {
        var was = levelOf(data.level), error = r.error || "BeeZilla couldn't be reached.";
        if (root.isConnected) say("That didn't save, so " + (was ? "your choice is still " + was.level + "%" : "nothing is chosen yet") + ". " + error + " Please try again.");
        return { ok: false, error: error };
      }
      data.level = level;
      tip = null;
      if (root.isConnected) {
        paintLevels();
        say("Saved: " + level + "%, " + levelOf(level).name + ".");
        if (hadFocus && at === "background") focusChoice(levelCards, function (c) { return c.level === level; });
      }
      return { ok: true };
    });
  }

  // ── connecting an AI in the app: its own Settings window has the account and the key ─────
  // No key is typed on this page there. The window is the app's (desktop/preload.cjs); when the
  // person comes back from it, the step looks again at what is connected.
  function inApp() { return !!(data.facts.local && window.beezilla && window.beezilla.app && window.beezilla.app.openSettings); }
  var AI_NOW = {
    beezilla: "Connected: your BeeZilla account.", own: "Connected: your own AI key.",
    expired: "Your account's sign-in has run out.", none: "Nothing is connected yet.",
  };
  function appAi() {
    var box = el("div", "su-key"), now = el("p", "su-key-now"), acts = el("div", "su-acts"), msg = el("p", "su-key-msg");
    now.id = "setupAiNow";
    now.setAttribute("aria-live", "polite");
    now.textContent = AI_NOW[data.facts.ai] || AI_NOW.none;
    msg.setAttribute("role", "status");
    acts.appendChild(button("Open the app's Settings", "su-main", function () {
      msg.textContent = "";
      Promise.resolve(window.beezilla.app.openSettings()).then(function (r) { return !!(r && r.ok); }, function () { return false; }).then(function (ok) {
        msg.textContent = ok ? "Come back here when you're done." : "Settings didn't open. It's also in the BeeZilla menu.";
      });
    }));
    box.appendChild(now); box.appendChild(acts); box.appendChild(msg);
    return box;
  }
  // Saving there starts BeeZilla's engine again, so the first answers may fail: a few tries.
  function lookAtAi(left) {
    if (!data || at !== "ai" || !inApp() || !root.isConnected) return;
    call("GET", API).then(function (r) {
      if (at !== "ai" || !root.isConnected) return;
      if (!r.ok) { if (left > 0) setTimeout(function () { lookAtAi(left - 1); }, 2000); return; }
      data.facts = r.body.facts; data.steps = r.body.steps; data.modes = r.body.modes;
      lead.textContent = data.steps[indexOf("ai")].lead;
      var now = $("setupAiNow");
      if (now) now.textContent = AI_NOW[data.facts.ai] || AI_NOW.none;
    });
  }

  // ── connecting an AI: the same calls as "Your AI key" on the Talk bar ─────
  // The key is typed into a password box, sent once, and the box is emptied when it is saved. It is
  // never kept in this page, its address, the browser's storage or a log.
  function keyForm() {
    var form = el("form", "su-key");
    form.noValidate = true;
    form.setAttribute("aria-label", "Your AI key");
    var now = el("p", "su-key-now"), msg = el("p", "su-key-msg"), google = el("p", "su-key-google");
    now.setAttribute("aria-live", "polite");
    msg.setAttribute("role", "status"); msg.setAttribute("aria-live", "polite");
    google.setAttribute("aria-live", "polite");
    function field(label, input, attrs) {
      var l = el("label"); l.appendChild(el("span", "", label));
      Object.keys(attrs || {}).forEach(function (k) { input.setAttribute(k, attrs[k]); });
      l.appendChild(input);
      return l;
    }
    var sel = el("select"), address = el("input"), key = el("input"), model = el("input");
    var custom = field("Address (https://…)", address, { name: "baseUrl", type: "url", autocomplete: "off", spellcheck: "false", placeholder: "https://api.example.com/v1" });
    form.appendChild(now);
    form.appendChild(field("Provider", sel, { name: "provider" }));
    form.appendChild(custom);
    var secret = field("API key", key, { name: "apiKey", type: "password", autocomplete: "off", spellcheck: "false", placeholder: "Paste your key" });
    form.appendChild(secret);
    form.appendChild(google);
    var which = field("Model (optional)", model, { name: "model", type: "text", autocomplete: "off", spellcheck: "false", placeholder: "The model name your provider uses" });
    form.appendChild(which);
    var acts = el("div", "su-acts"), save = el("button", "su-btn su-main", "Test and save"), forget = button("Remove my key", "", remove), skip = button("Skip for now", "su-quiet", next);
    save.type = "submit";
    acts.appendChild(save); acts.appendChild(forget); acts.appendChild(skip);
    form.appendChild(msg);
    form.appendChild(acts);

    // Where no key can be kept (setup.ts keysOff), none is asked for: only what is so, and the way on.
    if (data.keysOff) [sel.parentNode, secret, which, save].forEach(function (n) { n.hidden = true; });

    function isCustom() { return !data.keysOff && sel.value === "custom"; }
    function look() {
      custom.hidden = !isCustom();
      var K = window.BeeZillaKeyCheck, words = K && !data.keysOff ? K.googleLine(isCustom() ? address.value : "", key.value) : "";
      if (google.textContent !== words) google.textContent = words;
      google.hidden = !words;
    }
    function paint(k) {
      var saved = !!(k && k.saved);
      now.textContent = saved
        ? "In use: your key ending " + k.hint + (k.model ? ", model " + k.model : "") + "."
        : data.keysOff ? data.keysOff
        : data.facts.local ? "No key of yours is saved yet." : "No key of yours is saved. BeeZilla's AI answers you until you add one.";
      forget.hidden = !saved;
      skip.hidden = saved;
      if (saved) {
        if (k.provider) sel.value = k.provider;
        if (k.provider === "custom" && k.baseUrl) address.value = k.baseUrl;
        model.value = k.model || "";
      }
      look();
    }
    // What the step says depends on whether a key is saved: ask again, and change the words only.
    function refresh() {
      window.dispatchEvent(new CustomEvent("bz:ai-key")); // what Lockdown does to voice may change (privacy.js)
      return call("GET", API).then(function (r) {
        if (!r.ok) return;
        data.facts = r.body.facts; data.steps = r.body.steps; data.modes = r.body.modes;
        if (at === "ai" && form.isConnected) lead.textContent = data.steps[indexOf("ai")].lead;
      });
    }
    sel.addEventListener("change", look);
    address.addEventListener("input", look);
    key.addEventListener("input", look);
    function options(list) {
      sel.textContent = "";
      list.concat([{ id: "custom", label: "Another provider (OpenAI-compatible)" }]).forEach(function (p) {
        var o = el("option", "", p.label); o.value = p.id; sel.appendChild(o);
      });
    }
    options([]);
    paint({ saved: false });
    now.textContent = "Looking up your key…";
    call("GET", "/api/buzzy/ai-key").then(function (r) {
      if (!r.ok) { now.textContent = ""; msg.textContent = "BeeZilla couldn't look up your key. " + (r.error || "Please try again in a moment."); return; }
      options(r.body.providers || []);
      paint(r.body.key);
    });
    form.addEventListener("submit", function (e) {
      e.preventDefault();
      if (data.keysOff) return;
      if (!key.value.trim()) { msg.textContent = "Paste your API key first."; key.focus(); return; }
      if (isCustom() && !address.value.trim()) { msg.textContent = "Type your provider's address first."; address.focus(); return; }
      msg.textContent = "Checking the key with your provider…";
      save.disabled = true;
      call("PUT", "/api/buzzy/ai-key", { provider: sel.value, baseUrl: address.value.trim(), apiKey: key.value.trim(), model: model.value.trim(), test: true }).then(function (r) {
        save.disabled = false;
        if (!r.ok) { msg.textContent = "That key wasn't saved. " + (r.error || "Please try again."); return; }
        key.value = "";
        paint(r.body.key);
        msg.textContent = r.body.works === false
          ? "Saved, but it didn't work yet. " + (r.body.problem || "The provider said no.") + " BeeZilla keeps using it until you fix or remove it."
          : "Saved and working. BeeZilla now answers on your key.";
        refresh();
      });
    });
    function remove() {
      forget.disabled = true;
      call("DELETE", "/api/buzzy/ai-key").then(function (r) {
        forget.disabled = false;
        if (!r.ok) { msg.textContent = "Your key wasn't removed. " + (r.error || "Please try again."); return; }
        paint({ saved: false });
        msg.textContent = "Removed.";
        key.focus();
        refresh();
      });
    }
    return form;
  }

  // ── starting ──────────────────────────────────────────────────────────────
  function failed(words, act) {
    lead.textContent = words;
    body.textContent = "";
    body.appendChild(act);
  }
  function load() {
    lead.textContent = "Loading the steps…";
    body.textContent = "";
    return call("GET", API).then(function (r) {
      if (!root.isConnected) return;
      if (r.status === 401) {
        var a = el("a", "su-btn", "Sign in");
        a.href = "/buzzy/login?next=%2Fbuzzy%2Fsetup";
        return failed("Sign in to set up BeeZilla. Your choices are kept with your account.", a);
      }
      if (!r.ok) return failed("The steps couldn't be loaded. " + (r.error || "Please try again in a moment."), button("Try again", "su-main", load));
      data = r.body;
      var wanted = location.hash.replace(/^#/, "");
      at = indexOf(wanted) >= 0 ? wanted : needsMode(data.at) ? "mode" : indexOf(data.at) >= 0 ? data.at : data.steps[0].id;
      data.at = at;
      buildNav();
      render();
      if (window.BeeZillaMode && window.BeeZillaMode.ready) window.BeeZillaMode.ready.then(function () {
        // Only an answer the account gave, or a choice this browser is carrying up to it.
        if (window.BeeZillaMode.saved() || !data.mode.saved) followMode(window.BeeZillaMode.get());
      });
      tell("bz:setup-ready");
      tell("bz:setup-step", { id: at });
    });
  }
  // The mode can also be changed in the bar above while this page is open.
  function followMode(mode) {
    if (!data || saving || !root.isConnected || !modeOf(mode) || mode === data.mode.mode) return;
    data.mode = { mode: mode, saved: true };
    if (mode === "open") asking = "";
    paintModes();
    paintLevels();
  }

  // Leaving by the shell takes the page out of the document but keeps this script: let go then.
  var on = [];
  function listen(name, fn) { window.addEventListener(name, fn); on.push([name, fn]); }
  var api = {
    data: function () { return data; },
    at: function () { return at; },
    go: go, next: next, back: back,
    needsMode: needsMode,
    suggest: function (what) {
      what = what || {};
      var isMode = what.mode !== undefined;
      if (!data || leaving) return false;
      if (isMode ? !modeOf(what.mode) || (what.mode === "open" && !data.openAvailable) : !levelOf(what.level)) return false;
      if (!go(isMode ? "mode" : "background")) return false;
      tip = isMode ? { mode: what.mode } : { level: what.level };
      asking = "";
      if (isMode) paintModes(); else paintLevels();
      return true;
    },
    clearSuggestion: function () { tip = null; if (data) { paintModes(); paintLevels(); } },
    choose: function (what) {
      what = what || {};
      if (what.mode !== undefined) {
        return chooseMode(what.mode, what.confirmed === true).then(function (r) {
          return r.ok && what.level !== undefined ? chooseLevel(what.level) : r;
        });
      }
      return chooseLevel(what.level);
    },
    slot: function () { return $("setupTalkSlot"); },
  };
  window.BeeZillaSetup = api;
  listen("bz:privacy", function (e) { if (e.detail) followMode(e.detail.mode); });
  listen("hashchange", function () { if (root.isConnected) go(location.hash.replace(/^#/, "")); });
  listen("focus", function () { lookAtAi(10); });
  listen("bz:page", function () {
    if (root.isConnected) return;
    on.forEach(function (x) { window.removeEventListener(x[0], x[1]); });
    if (window.BeeZillaSetup === api) delete window.BeeZillaSetup;
  });

  load();
})();
