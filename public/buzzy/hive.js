/**
 * The Hive window's views (the window itself is agents.js openHive).
 *
 * A row of three, folded into each other: Offers, Trades and Agents. "Agents" is the list agents.js
 * has always shown; hive-offers.js and hive-trades.js add the other two with BeeZillaHive.addView. This
 * file asks the server what is there (hive-data.js) every few seconds while the window is open, and hands the
 * same picture to the view on screen, so no two parts of the window can disagree.
 *
 * In Lockdown nothing goes to the Hive and nothing comes from it: the row and both views are gone, nothing
 * is asked of the server, and the window says so in one line (agents.js hiveSays).
 *
 *   BeeZillaHive.addView(id, { label, order, build(box, tools), paint(box, market, tools) })
 *   BeeZillaHive.open({ view, offerId, offer })   opens the window there; offer: the form for something the
 *                                                 person makes, filled in with { skill, honey, days }
 */
(function () {
  "use strict";
  if (window.BeeZillaHive) return;

  var EVERY = 4000;
  var LS_VIEW = "bz.hive.view";
  var FIRST = "offers";
  var Data = function () { return window.BeeZillaHiveData; };
  var views = {};
  var win = null, isLocked = null, bar = null, live = null, timer = 0, seq = 0, busy = false;
  var market = null, seen = "", goTo = null;
  var current = FIRST;

  function el(tag, cls, attrs) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (attrs) Object.keys(attrs).forEach(function (k) { if (attrs[k] !== undefined && attrs[k] !== null && attrs[k] !== false) n.setAttribute(k, attrs[k] === true ? "" : attrs[k]); });
    return n;
  }
  function words(tag, cls, t) { var n = el(tag, cls); n.textContent = t == null ? "" : String(t); return n; }
  function button(label, cls, onPress, attrs) {
    var b = el("button", "bzx-btn" + (cls ? " " + cls : ""), Object.assign({ type: "button" }, attrs || {}));
    b.textContent = label;
    b.addEventListener("click", function (e) { onPress(b, e); });
    return b;
  }
  // Controls that belong together, folded into each other (shapes.css).
  function fold(label, kids) { var g = el("div", "bz-fold", { role: "group", "aria-label": label }); kids.filter(Boolean).forEach(function (k) { g.appendChild(k); }); return g; }
  // Honey here is made up, and every amount says so to a screen reader too.
  function honey(n) {
    var trial = !market || market.trial !== false, s = el("span", "bzx-honey");
    s.appendChild(words("span", "", n === 0 ? "Free" : "\u25c8 " + Number(n).toLocaleString()));
    if (n !== 0) s.appendChild(words("span", "bzx-sr", trial ? " trial honey" : " honey"));
    return s;
  }
  // "No. 7402913": a throwaway number, a new one each time. Never a name, never a picture.
  function who(n) { return n ? "No. " + n : "Someone"; }
  function day(at) { var d = new Date(at); return isNaN(d) ? "" : d.toLocaleDateString([], { month: "short", day: "numeric" }); }
  // One line read out to a screen reader and shown at the foot of the window: what just happened.
  function say(t, bad) { if (!live) return; live.textContent = ""; live.classList.toggle("is-bad", !!bad); live.textContent = t || ""; }

  // Repaint a box without losing the person's place: the control in focus (by its data-key) gets focus
  // back, and what was scrolled stays where it was.
  function keep(box, draw) {
    var at = document.activeElement, key = at && box.contains(at) ? at.getAttribute("data-key") : null, top = box.scrollTop, had = !!at && box.contains(at);
    draw();
    box.scrollTop = top;
    if (!had || (document.activeElement && box.contains(document.activeElement))) return;
    var again = key ? Array.prototype.filter.call(box.querySelectorAll("[data-key]"), function (n) { return n.getAttribute("data-key") === key; })[0] : null;
    (again || box).focus({ preventScroll: true });
  }

  // Yes, no, or this kind from now on: the same three everywhere something waits for the person.
  // opts: { key, yes, canBeGeneral, always (the sentence that says what "from now on" means),
  //         limit (true: a monthly honey limit goes with it), byNumber (approved on the Approvals page), about (what it is for, read out),
  //         across(question): puts the "from now on" question somewhere wider than these answers,
  //         answer(what, limitHoney) → the hive-data.js call }
  function answers(opts) {
    var box = el("div", "bzx-answers"), sure = null;
    function mine(n) { return box.contains(n) || !!sure && sure.contains(n); }
    function presses() { return [box, sure].filter(Boolean).reduce(function (all, n) { return all.concat(Array.prototype.slice.call(n.querySelectorAll("button, input"))); }, []); }
    function done(what, limitHoney) {
      // The pressed button is switched off while the answer is on its way; the view keeps the keyboard's place.
      var at = document.activeElement, home = box.closest(".bzx-pane");
      if (at && mine(at) && home) home.focus({ preventScroll: true }); else at = null;
      presses().forEach(function (n) { n.disabled = true; });
      opts.answer(what, limitHoney).then(function (r) {
        if (r.ok) { say(what === "no" ? "No. That won\u2019t be asked again." : what === "always" ? "Yes, and from now on for this kind. You can take it back in Approvals." : r.trade ? "Yes. You can follow it in Trades." : "Yes."); return load(true); }
        presses().forEach(function (n) { n.disabled = false; });
        if (at && at.isConnected) at.focus({ preventScroll: true });
        say(r.error, true);
      });
    }
    var about = opts.about ? ": " + opts.about : "";
    box.appendChild(fold("Your answer" + about, [
      button(opts.yes || "Yes", "is-yes", function () { done("yes"); }, { "data-key": opts.key + ":yes", "aria-label": (opts.yes || "Yes") + about }),
      button("No", "", function () { done("no"); }, { "data-key": opts.key + ":no", "aria-label": "No" + about }),
    ]));
    // Work for other people is approved by a number a month, which is set on the Approvals page.
    if (!opts.canBeGeneral || opts.byNumber) {
      box.appendChild(words("p", "bzx-hint", opts.canBeGeneral ? "To approve this kind from now on, set how many a month in Settings, under Approvals." : "BeeZilla asks about this kind each time."));
      return box;
    }
    var from = button("Approve this kind from now on", "is-quiet", function () {
      if (sure) return shut();
      sure = el("div", "bzx-sure", { "data-open": "1", role: "group", "aria-label": "From now on" + about });
      if (opts.across && opts.about) sure.appendChild(words("p", "bzx-sure-of", opts.about));
      sure.appendChild(words("p", "", opts.always || "From now on BeeZilla says yes to this kind by herself and tells you afterwards. You can take it back in Approvals."));
      var limit = null;
      if (opts.limit) {
        var row = el("label", "bzx-field");
        row.appendChild(words("span", "", "At most this much honey a month"));
        limit = el("input", "", { type: "number", inputmode: "numeric", min: "1", step: "1", value: String(opts.limitStart || 50), "data-key": opts.key + ":limit" });
        row.appendChild(limit);
        sure.appendChild(row);
      }
      sure.appendChild(fold("From now on", [
        button("Approve", "is-yes", function () {
          var n = limit ? Math.round(Number(limit.value)) : null;
          if (limit && !(n >= 1)) { say("Put in how much honey a month, 1 or more.", true); limit.focus(); return; }
          done("always", n);
        }, { "data-key": opts.key + ":sure" }),
        button("Not now", "", function () { shut(); }, { "data-key": opts.key + ":notnow" }),
      ]));
      if (opts.across) { sure.classList.add("is-across"); opts.across(sure); } else box.appendChild(sure);
      window.addEventListener("keydown", onKey, true);
      from.setAttribute("aria-expanded", "true");
      sure.querySelector("button, input").focus({ preventScroll: true });
      if (sure.scrollIntoView) sure.scrollIntoView({ block: "nearest" });
    }, { "data-key": opts.key + ":always", "aria-expanded": "false", "aria-label": "Approve this kind from now on" + about });
    // Esc answers this question first ("Not now"), before the window's own Esc (agents.js onHiveKey).
    function onKey(e) {
      if (!sure || !box.isConnected) { window.removeEventListener("keydown", onKey, true); return; }
      if (e.key !== "Escape" || !sure.contains(document.activeElement)) return;
      e.preventDefault(); e.stopPropagation(); shut();
    }
    function shut() { window.removeEventListener("keydown", onKey, true); if (!sure) return; sure.remove(); sure = null; from.setAttribute("aria-expanded", "false"); from.focus({ preventScroll: true }); }
    box.appendChild(from);
    return box;
  }

  var tools = { el: el, words: words, button: button, fold: fold, honey: honey, who: who, day: day, say: say, keep: keep, answers: answers,
    data: Data, reload: function () { return load(true); }, show: show, market: function () { return market; } };

  function locked() { return !!(isLocked && isLocked()) || !!(Data() && Data().locked()) || !!(market && market.locked); }
  function ids() { return Object.keys(views).sort(function (a, b) { return views[a].order - views[b].order; }).concat("agents"); }
  function pane(id) { return win && win.querySelector('[data-hive-view="' + id + '"]'); }

  function addView(id, v) { views[id] = Object.assign({ order: 9 }, v); if (win) build(); }
  function build() {
    if (!win) return;
    if (bar) bar.remove();
    bar = el("div", "bz-fold bzx-views", { role: "tablist", "aria-label": "The Hive" });
    ids().forEach(function (id) {
      var label = id === "agents" ? "Agents" : views[id].label;
      var t = el("button", "bzx-view", { type: "button", role: "tab", id: "bzxTab-" + id, "aria-controls": "bzxPane-" + id, "data-view": id });
      t.appendChild(words("span", "", label));
      t.addEventListener("click", function () { show(id); });
      bar.appendChild(t);
      if (id !== "agents" && !pane(id)) {
        var p = el("div", "bzh-pane bzx-pane", { "data-hive-view": id, tabindex: "-1", hidden: true });
        win.insertBefore(p, live);
        if (views[id].build) views[id].build(p, tools);
      }
      var box = pane(id);
      box.id = "bzxPane-" + id;
      box.setAttribute("role", "tabpanel");
      box.setAttribute("aria-labelledby", "bzxTab-" + id);
    });
    bar.addEventListener("keydown", function (e) {
      var tabs = Array.prototype.slice.call(this.children), i = tabs.indexOf(document.activeElement);
      var to = e.key === "ArrowRight" ? i + 1 : e.key === "ArrowLeft" ? i - 1 : e.key === "Home" ? 0 : e.key === "End" ? tabs.length - 1 : -9;
      if (i < 0 || to === -9) return;
      e.preventDefault();
      var next = tabs[(to + tabs.length) % tabs.length];
      show(next.getAttribute("data-view"));
      next.focus({ preventScroll: true });
    });
    win.insertBefore(bar, win.querySelector(".bzh-pane"));
    paint();
  }
  function show(id) {
    if (id !== "agents" && !views[id]) id = "agents";
    current = id;
    try { localStorage.setItem(LS_VIEW, id); } catch { /* private mode */ }
    seen = "";
    paint();
  }
  // Which view is on screen, how many things wait in each, and the view itself.
  function paint() {
    if (!win || !bar) return;
    var shut = locked(), on = shut ? "agents" : views[current] ? current : "agents";
    bar.hidden = shut;
    live.hidden = shut;
    ids().forEach(function (id) {
      var p = pane(id), t = bar.querySelector('[data-view="' + id + '"]');
      p.hidden = id !== on;
      t.setAttribute("aria-selected", id === on ? "true" : "false");
      t.tabIndex = id === on ? 0 : -1;
      var n = market && !shut ? waiting(id) : 0, badge = t.querySelector(".bzx-count");
      if (badge) badge.remove();
      if (n) { badge = words("span", "bzx-count", n); badge.appendChild(words("span", "bzx-sr", " waiting for you")); t.appendChild(badge); }
      if (shut && id !== "agents") tell(p, "");       // nothing of the Hive stays on the page
    });
    if (shut || on === "agents") return;
    var box = pane(on);
    if (!market) { if (!box.hasAttribute("data-says")) tell(box, "Loading the Hive\u2026"); return; }
    if (box.hasAttribute("data-says")) { box.removeAttribute("data-says"); box.textContent = ""; if (views[on].build) views[on].build(box, tools); seen = ""; }
    var now = on + JSON.stringify(market);
    if (now === seen) return;                       // nothing new: the person's place is left alone
    // An open "from now on" question or a half-filled form is never painted over: the next picture waits.
    if (!goTo && box.querySelector('[data-open="1"], [data-dirty="1"]')) return;
    seen = now;
    keep(box, function () { views[on].paint(box, market, tools, goTo); });
    goTo = null;
  }
  function waiting(id) {
    if (id === "offers") return market.asks.filter(function (a) { return !a.tradeId && (!a.offerId || market.offers.some(function (o) { return o.id === a.offerId && o.state === "waiting"; })); }).length;
    if (id === "trades") {
      var of = {};
      market.trades.forEach(function (t) { if (t.turn === "you" && !t.paused) of[t.id] = 1; });
      market.asks.forEach(function (a) { if (a.tradeId) of[a.tradeId] = 1; });
      return Object.keys(of).length;
    }
    return 0;
  }
  function load(again) {
    if (!win || !Data()) return Promise.resolve();
    if (Data().locked()) { market = null; seen = ""; paint(); return Promise.resolve(); }
    if (busy && !again) return Promise.resolve();
    var mine = ++seq;
    busy = true;
    return Data().market().then(function (r) {
      if (mine !== seq || !win) return;
      busy = false;
      if (r.ok) { market = r; if (again) release(); paint(); return; }
      if (!market) ids().forEach(function (id) {
        if (id !== "agents") tell(pane(id), r.code === "off" ? "Trading in the Hive isn\u2019t switched on here yet." : r.code === "signed_out" ? "Sign in to see what\u2019s in the Hive." : r.error);
      });
    });
  }
  // An answer went through: whatever was open for it is done, so the new picture may take its place.
  function release() { Array.prototype.forEach.call(win.querySelectorAll('[data-open="1"], [data-dirty="1"]'), function (n) { n.removeAttribute("data-open"); n.removeAttribute("data-dirty"); }); }
  // A view that has nothing to show yet says why, in one line; the view is built afresh after it.
  function tell(p, line) { p.textContent = ""; p.setAttribute("data-says", ""); if (line) p.appendChild(words("p", "bzx-none", line)); }

  function mount(node, lockedNow) {
    win = node; isLocked = lockedNow; market = null; seen = ""; busy = false;
    var was = null;
    try { was = localStorage.getItem(LS_VIEW); } catch { /* private mode */ }
    current = goTo && goTo.view ? goTo.view : was || FIRST;
    live = el("p", "bzx-live", { role: "status", "aria-live": "polite" });
    win.appendChild(live);
    build();
    load();
    timer = setInterval(function () { if (!document.hidden) load(); }, EVERY);
  }
  function unmount() { clearInterval(timer); timer = 0; seq++; busy = false; win = bar = live = null; market = null; seen = ""; }
  function open(where) {
    goTo = where || null;
    seen = "";
    if (win) { if (goTo && goTo.view) show(goTo.view); else paint(); load(); win.focus({ preventScroll: true }); return; }
    if (window.BeeZillaAgents && window.BeeZillaAgents.hive) window.BeeZillaAgents.hive();
  }
  window.addEventListener("bz:privacy", function () { if (win) { market = null; seen = ""; load(true); paint(); } });

  window.BeeZillaHive = { addView: addView, mount: mount, unmount: unmount, paint: paint, open: open, tools: tools };
})();
