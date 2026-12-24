/**
 * The bar in which BeeZilla raises one thing first: a one-line question at the very top of the page.
 *
 * One question at a time, from hive-data.js question(). It moves the page down and covers nothing: its
 * height is --bzask-h on <html>, and ask-bar.css makes the header (and every panel fixed to the top) that
 * much lower while html.bz-asking is set. With no question neither is there and nothing has moved.
 *
 * What a press means:
 *   OK        only ever shows more. For something BeeZilla wants to do it sends nothing at all. For
 *             something she only wants to talk about it opens the chat with her, with the question there in
 *             full (talk.html raise), and tells the server "ok", which there means no more than "go on, I'm
 *             listening": it agrees to nothing, and no AI is asked before the person answers.
 *   Yes       in the detail, is the yes, and the only thing here that is one.
 *   No        is a no, and this is never asked again.
 *   Not today asks again another day.
 *   X or Esc  puts it away. That isn't an answer, so nothing is sent: a small "1 question" button stays
 *             with BeeZilla, in the strip and (on a phone, where the strip is a drawer) beside the name.
 *
 * What BeeZilla noticed in the person's own work (notice.ts) comes the same way. A yes to an offer opens
 * the Hive's form, filled in, and sends nothing; a yes to a look tells here what came back.
 *
 * It comes when somebody arrives, after a reply, when something changes in the Hive, and otherwise looks
 * once a minute; and it waits while BeeZilla is answering, and while the person types, talks, presses
 * something or has a window open.
 * In Lockdown there is no bar, no button and no request.
 */
(function () {
  "use strict";
  if (window.BeeZillaAsk) return;
  try { if (window.top !== window.self) return; } catch { return; }   // a page shown inside another has no bar of its own

  // Where she asks: "bar", across the top of the page, or "bubble", hovering beside her in the strip. The
  // same element, the same presses; the look of each is in ask-bar.css. window.bzAskWhere is for the checks.
  var WHERE = "bar";
  var where = window.bzAskWhere === "bar" || window.bzAskWhere === "bubble" ? window.bzAskWhere : WHERE;

  var ARRIVE = 1500;      // after the page is in
  var EVERY = 60000;      // how often the server is asked when nothing else says to look
  var RELOOK = 2000;      // while a question waits for a quiet moment: looks at the page only, never at the server
  var STILL = 800;        // no key or press for this long before the page may move
  var THANKS = 2600;
  var GLIDE = 160;
  var SS_AWAY = "bz.ask.away";
  var SS_RAISED = "bz.ask.raised";                          // on its way to a Talk that has to load first

  var root = document.documentElement;
  var q = null;           // the question, on screen or put away
  var mode = "";          // "" not on screen · "up" · "busy" sending · "told" a talk that was heard · "thanks"
  var parts = null;       // the bar's elements while it is on screen
  var live = null, stripBtn = null, headBtn = null, stripHad = false;
  var seq = 0, asking = false, again = false, off = false;
  var soonTimer = 0, lookTimer = 0, thanksTimer = 0, raf = 0;
  var pressed = false, dragging = false, lastAct = 0;
  var byHerFace = false;  // the person asked for it: it stays under the mouse
  var cameFrom = null, ro = null, now = 0, aim = 0, leaving = null, away = null, sayTimer = 0;

  function Data() { return window.BeeZillaHiveData; }
  function el(tag, cls, attrs, t) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    Object.keys(attrs || {}).forEach(function (k) { n.setAttribute(k, attrs[k]); });
    if (t != null) n.textContent = t;
    return n;
  }
  function button(label, cls, onPress, attrs) {
    var b = el("button", cls, Object.assign({ type: "button" }, attrs || {}), label);
    b.addEventListener("click", onPress);
    return b;
  }
  function fold(label, kids) { var g = el("div", "bz-fold", { role: "group", "aria-label": label }); kids.forEach(function (k) { g.appendChild(k); }); return g; }
  function shows(n) { return !!n && n.isConnected && n.getClientRects().length > 0 && getComputedStyle(n).visibility !== "hidden"; }
  function calm() { return !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches); }
  function locked() { return !Data() || Data().locked(); }
  function allowed() {
    var p = location.pathname.replace(/\.html$/, "").replace(/\/+$/, "");
    return /^\/buzzy(\/|$)/.test(p) && !/^\/buzzy\/(landing|login|shared|join|device)$/.test(p);
  }
  function awayId() { try { return sessionStorage.getItem(SS_AWAY) || away; } catch { return away; } }
  function setAway(id) { away = id; try { if (id) sessionStorage.setItem(SS_AWAY, id); else sessionStorage.removeItem(SS_AWAY); } catch { /* private mode */ } }
  // One polite line for a screen reader; the bar itself never takes the focus when it comes.
  function announce(t) {
    if (!live || !live.isConnected) { live = el("p", "bzask-sr bz-talk-own", { id: "bzAskLive", role: "status", "aria-live": "polite" }); document.body.appendChild(live); }
    live.textContent = "";
    clearTimeout(sayTimer);
    if (t) sayTimer = setTimeout(function () { live.textContent = t; }, 60);
  }

  // ── is this a good moment? ───────────────────────────────────────────────
  var WINDOWS = '[role="dialog"], [role="alertdialog"], [aria-modal="true"], dialog[open], .insp-overlay, .sh-root';
  function windowOpen() {
    if (root.classList.contains("bz-agents-drawer")) return true;
    return Array.prototype.some.call(document.querySelectorAll(WINDOWS), function (n) {
      if (!shows(n) || n.matches("#bzFeedback.min")) return false;      // folded to its pill, it is out of the way
      var r = n.getBoundingClientRect();
      return r.right > 0 && r.bottom > 0 && r.left < window.innerWidth && r.top < window.innerHeight;
    });
  }
  // Esc is only the bar's when nothing else could want it: also no side panel, open board or menu.
  function somethingOpen() {
    return windowOpen() || ["bz-agent-panel", "bz-hive-panel", "bz-workshop-open", "bz-sessions-open", "ob-open", "bz-focus"].some(function (c) { return root.classList.contains(c); })
      || Array.prototype.some.call(document.querySelectorAll('[aria-haspopup][aria-expanded="true"], .account-menu'), shows);
  }
  function isField(n) { return !!n && (/^(INPUT|TEXTAREA|SELECT)$/.test(n.tagName) || n.isContentEditable); }
  function typing() {
    var n = document.activeElement;
    if (!n) return false;
    if (n.tagName === "IFRAME") return true;                // what is typed in there can't be seen from here
    if (n.isContentEditable) return !!n.textContent.trim();
    if (n.tagName === "INPUT" && /^(checkbox|radio|range|button|submit|reset|color|file|image)$/.test(n.type)) return false;
    return (n.tagName === "INPUT" || n.tagName === "TEXTAREA") && !!n.value;
  }
  function talking() {
    try { var st = window.BeeZillaVoice && window.BeeZillaVoice.state ? window.BeeZillaVoice.state() : null; return !!(st && (st.mic || st.speaking)); } catch { return false; }
  }
  // What they asked for comes first, in full.
  function answering() { try { return !!window.bzAnswering && window.bzAnswering(); } catch { return false; } }
  function quiet() {
    return !answering() && !document.hidden && !pressed && !dragging && Date.now() - lastAct >= STILL && !document.fullscreenElement
      && !root.classList.contains("bz-focus") && !typing() && !talking() && !windowOpen();
  }

  // ── asking the server ────────────────────────────────────────────────────
  function check() {
    if (off || !allowed() || locked()) return;
    if (asking) { again = true; return; }
    var mine = ++seq;
    asking = true;
    Data().question().then(function (r) {
      if (mine !== seq) return;
      asking = false;
      if (!allowed() || locked()) return;
      if (r.ok) take(r.question);
      else if (r.code === "off") off = true;                // this server has no questions: stop looking
      if (again) { again = false; soon(); }
    });
  }
  function soon(ms) { clearTimeout(soonTimer); soonTimer = setTimeout(check, ms || 250); }
  function take(next) {
    if (mode === "busy" || mode === "told" || mode === "thanks") return;        // finish this one first
    if (next && q && next.id === q.id) { if (!mode) settle(); return; }
    if (mode) leave();                                      // answered somewhere else: it is no longer a question
    q = next;
    settle();
  }
  // A question that isn't on screen: put away it is a small button, otherwise it waits for a quiet moment.
  function settle() {
    clearTimeout(lookTimer);
    if (mode) return;
    if (q && awayId() === q.id) { mark(); return; }
    unmark();
    if (!q || locked() || !allowed()) return;
    if (quiet()) show(false);
    else lookTimer = setTimeout(settle, RELOOK);
  }
  // Lockdown, or a page that has no bar: gone at once, and whatever was on its way is not listened to.
  function clear() {
    seq++;
    asking = again = false;
    clearTimeout(soonTimer); clearTimeout(lookTimer);
    leave(true);
    q = null;
    unmark();
    announce("");
  }

  // ── the bar ──────────────────────────────────────────────────────────────
  function build() {
    var p = {};
    p.bar = el("section", "bz-talk-own", { id: "bzAsk", role: "region", "aria-label": "BeeZilla asks", "data-where": where });
    p.inner = el("div", "bzask-in");
    var row = p.row = el("div", "bzask-row");
    var face = el("span", "bzask-face", { "aria-hidden": "true" });
    var img = el("img", "", { alt: "", draggable: "false" });
    face.appendChild(window.BeeZillaAgents && window.BeeZillaAgents.beeStill ? window.BeeZillaAgents.beeStill(img) : img);
    row.appendChild(face);
    p.line = el("p", "bzask-line", {}, q.line);
    row.appendChild(p.line);
    p.ok = button("OK", "bzask-btn is-yes", onOk, { "aria-expanded": "false", "aria-controls": "bzAskMore", "aria-label": "OK, tell me more" });
    p.no = button("No", "bzask-btn", function () { answer("no"); });
    p.fold = fold("Your answer", [p.ok, p.no]);
    row.appendChild(p.fold);
    var x = button(null, "bzh-x bzask-x", putAway, { "aria-label": "Put it away for now" });
    var ns = "http://www.w3.org/2000/svg", s = document.createElementNS(ns, "svg"), d = document.createElementNS(ns, "path");
    s.setAttribute("viewBox", "0 0 24 24"); s.setAttribute("aria-hidden", "true");
    d.setAttribute("d", "M6 6l12 12M18 6L6 18");
    s.appendChild(d); x.appendChild(s);
    row.appendChild(x);
    p.inner.appendChild(row);
    p.more = el("div", "bzask-more", { id: "bzAskMore", role: "group", "aria-label": "More about this", tabindex: "-1" });
    p.more.hidden = true;
    p.inner.appendChild(p.more);
    p.said = el("p", "bzask-said");
    p.said.hidden = true;
    p.inner.appendChild(p.said);
    p.bar.appendChild(p.inner);
    // The bubble hovers over the page, so it may never be in the way: the mouse coming near, or a tap on it
    // beside its buttons, sends it to her. Brought back by hand it stays until it is answered or put away.
    if (where === "bubble") {
      p.bar.addEventListener("pointerenter", function (e) { if (e.pointerType === "mouse" && !byHerFace && mode === "up" && !p.bar.contains(document.activeElement)) putAway(); });
      p.bar.addEventListener("click", function (e) { if (!byHerFace && mode === "up" && !e.target.closest("button, .bzask-more")) putAway(); });
    }
    p.bar.addEventListener("focusin", function (e) { if (e.relatedTarget && !p.bar.contains(e.relatedTarget)) cameFrom = e.relatedTarget; });
    return p;
  }
  // The detail: what she would do, a way to look at it, and then the yes or the no.
  function fillMore() {
    var m = parts.more, talk = q.kind === "talk";
    m.textContent = "";
    m.appendChild(el("p", "", {}, q.detail || q.line));
    var acts = el("div", "bzask-acts");
    if (!talk) {
      acts.appendChild(fold("Say yes or no", [
        button(q.yes || "Yes", "bzask-btn is-yes", function () { answer("ok"); }),
        button("No", "bzask-btn", function () { answer("no"); }),
      ]));
    }
    if (q.offerId && window.BeeZillaHive) acts.appendChild(button("See it in the Hive", "bzask-btn is-quiet", seeOffer));
    acts.appendChild(talk ? button("Close", "bzask-btn is-quiet", putAway) : button("Not today", "bzask-btn is-quiet", function () { answer("later"); }));
    m.appendChild(acts);
  }
  // While it is open the detail holds the No, so there is never a second one in the line above it.
  function expand(open) {
    if (!parts) return;
    if (open) fillMore();
    parts.more.hidden = !open;
    parts.ok.setAttribute("aria-expanded", open ? "true" : "false");
    // Open, it only closes the detail again, and the one bright button is the Yes in there.
    parts.ok.textContent = open ? "Less" : "OK";
    parts.ok.setAttribute("aria-label", open ? "Less: close the detail" : "OK, tell me more");
    parts.ok.classList.toggle("is-yes", !open);
    if (open) parts.more.focus({ preventScroll: true });
    if (mode === "told") parts.fold.remove();
    else if (open) parts.no.remove();
    else parts.fold.appendChild(parts.no);
    fit();
  }
  // OK never says yes to anything: it opens the detail, and closes it again. Only a talk is also told to
  // the server, where "ok" means it was heard; there is nothing in a talk to agree to.
  function onOk() {
    if (mode !== "up") return;
    if (q.kind === "talk") { answer("ok"); return; }
    tell("");
    expand(parts.more.hidden);
  }
  function seeOffer() {
    var id = q.offerId;
    expand(false);                                          // folded to its line, so there is room to look
    window.BeeZillaHive.open({ view: "offers", offerId: id });
  }
  function tell(t, bad) {
    parts.said.textContent = t;
    parts.said.hidden = !t;
    parts.said.classList.toggle("is-bad", !!bad);
    fit();
    if (t) announce(t);
  }
  function answer(what) {
    if (mode !== "up") return;
    var mine = q;
    mode = "busy";
    parts.bar.setAttribute("aria-busy", "true");
    Data().answerQuestion(mine.id, what).then(function (r) {
      if (q !== mine || mode !== "busy") return;            // Lockdown came on while it was on its way
      parts.bar.removeAttribute("aria-busy");
      if (!r.ok) { mode = "up"; tell(r.error, true); return; }
      tell("");
      setAway(null);
      if (what === "ok" && mine.kind === "talk") { toChat(mine); return; }
      if (r.back) { q = r.back; parts.line.textContent = q.line; mode = "told"; expand(true); announce(q.line); return; }
      if (r.open && window.BeeZillaHive) { done(); window.BeeZillaHive.open({ view: "offers", offer: r.open }); return; }
      mode = "thanks";
      var had = parts.bar.contains(document.activeElement);
      parts.fold.remove();
      parts.more.hidden = true;
      parts.line.textContent = what === "ok" ? "Thank you. BeeZilla will take it from here." : what === "no" ? "Thank you. BeeZilla won\u2019t ask this again." : "Okay. BeeZilla will ask another day.";
      announce(parts.line.textContent);
      if (had) giveBack();
      fit();
      thanksTimer = setTimeout(done, THANKS);
    });
  }
  function done() { leave(); q = null; unmark(); }

  // ── something to talk about: into the chat with her ──────────────────────
  function whenTalk() {
    return new Promise(function (resolve) {
      var tries = 0;
      (function look() {
        var t = window.BeeZillaTalk, sh = window.BeeZillaShell, at = String((sh && sh.currentKey) || location.pathname).replace(/[?#].*$/, "").replace(/\.html$/, "").replace(/\/+$/, "");
        if (t && t.raise && /^\/buzzy(\/talk)?$/.test(at)) return resolve(t);
        if (++tries > 80) return resolve(null);
        setTimeout(look, 100);
      })();
    });
  }
  function toChat(t) {
    var raised = { text: t.detail && t.detail !== t.line ? t.line + "\n\n" + t.detail : t.line, offerId: t.offerId || null };
    var sh = window.BeeZillaShell;
    cameFrom = null;
    leave(true);                                            // the chat takes the focus, not where they were before
    q = null;
    unmark();
    if (window.BeeZillaPanels) window.BeeZillaPanels.open("the chat");   // every side panel makes room
    Promise.resolve(sh && sh.go ? sh.go("/buzzy/talk") : null).then(sh && sh.go ? whenTalk : function () { return null; }).then(function (talk) {
      if (talk) return talk.raise(raised);
      try { sessionStorage.setItem(SS_RAISED, JSON.stringify(raised)); } catch { /* private mode: Talk opens without it */ }
      location.href = "/buzzy/talk";
    });
  }
  /** Talk had to be loaded for real: her question was kept in this tab until now. */
  function bringRaised() {
    var kept = null;
    try { kept = JSON.parse(sessionStorage.getItem(SS_RAISED) || "null"); sessionStorage.removeItem(SS_RAISED); } catch { return; }
    if (kept && kept.text && !locked()) whenTalk().then(function (talk) { if (talk) talk.raise(kept); });
  }

  function show(byHand) {
    if (mode || !q) return;
    clearTimeout(lookTimer);
    if (leaving) leaving();                                 // the one before is still on its way out
    mode = "up";
    byHerFace = !!byHand;
    parts = build();
    cameFrom = null;
    setAway(null);
    document.body.insertBefore(parts.bar, document.body.firstChild);       // first to read, first by Tab
    if (where === "bar") {
      cancelAnimationFrame(raf);
      root.classList.add("bz-asking");
      if (window.ResizeObserver) { ro = new ResizeObserver(fit); ro.observe(parts.inner); }
      fit();
    }
    if (byHand) parts.ok.focus({ preventScroll: true }); else announce("BeeZilla asks: " + q.line);
    unmark();
  }
  // Off the screen. The page glides back up; the bar can't be pressed or reached meanwhile.
  function leave(atOnce) {
    if (!parts) { if (atOnce && leaving) leaving(); return; }
    var bar = parts.bar;
    clearTimeout(thanksTimer);
    if (bar.contains(document.activeElement)) giveBack();
    if (ro) { ro.disconnect(); ro = null; }
    mode = "";
    parts = null;
    bar.inert = true;
    leaving = function () {
      leaving = null;
      cancelAnimationFrame(raf);
      raf = now = aim = 0;
      bar.remove();
      root.classList.remove("bz-asking");
      root.style.removeProperty("--bzask-h");
      measure();
    };
    glide(0, atOnce, leaving);
  }
  function putAway() {
    if (!parts || mode === "busy") return;
    if (mode !== "up") { done(); return; }                  // heard or answered already: nothing is left of it
    var had = parts.bar.contains(document.activeElement), from = parts.bar.getBoundingClientRect();
    setAway(q.id);
    mark();
    drift(from);
    if (had) { var b = shows(headBtn) ? headBtn : stripBtn; if (b && b.isConnected) b.focus({ preventScroll: true }); }
    leave();
  }
  // Put away, it goes into her face as a little cloud: where to find it, shown once. Only a picture; nothing
  // waits for it, and with reduced motion there is none.
  function drift(from) {
    var b = shows(headBtn) ? headBtn : stripBtn, face = document.querySelector('#bzAgents [data-agent="bzilla"]');
    var to = shows(face) && shows(stripBtn) && b === stripBtn ? face : b;
    if (calm() || !shows(to) || !to.animate) return;
    var end = to.getBoundingClientRect(), cloud = el("span", "bzask-cloud", { "aria-hidden": "true" });
    for (var i = 0; i < 4; i++) cloud.appendChild(el("i"));
    var x = where === "bar" ? from.left + 36 : from.left + from.width / 2, y = from.top + Math.min(from.height, 90) / 2;
    cloud.style.left = x - 28 + "px"; cloud.style.top = y - 20 + "px";
    document.body.appendChild(cloud);
    var dx = end.left + end.width / 2 - x, dy = end.top + end.height / 2 - y;
    cloud.animate([{ transform: "scale(.6)", opacity: 0 }, { transform: "scale(1.15)", opacity: .95, offset: .3 }, { transform: "translate(" + dx + "px," + dy + "px) scale(.25)", opacity: .2 }],
      { duration: 420, easing: "ease-in" }).onfinish = function () { cloud.remove(); };
    setTimeout(function () { cloud.remove(); }, 900);         // a tab in the background never says finished
  }
  // Back to where the person was before they came into the bar, or to BeeZilla.
  function giveBack() {
    var to = shows(cameFrom) && cameFrom !== document.body ? cameFrom : null;
    cameFrom = null;
    if (!to) to = [document.querySelector("header .bz-brand"), document.querySelector('#bzAgents [data-agent="bzilla"]')].filter(shows)[0];
    if (to) to.focus({ preventScroll: true });
    else if (document.activeElement) document.activeElement.blur();
  }

  // ── its height, which is how far the page moves down ─────────────────────
  // The header takes the room (its top edge grows by --bzask-h, ask-bar.css), so --bz-chrome-h, which nav.js
  // measures from it, already counts the bar for everything that hangs under the header.
  function measure() { if (window.bzMeasureChromeHead) window.bzMeasureChromeHead(); }
  function setHeight(px) { now = px; root.style.setProperty("--bzask-h", px + "px"); measure(); }
  function fit() {
    if (!parts || where !== "bar") return;
    var h = Math.ceil(parts.inner.getBoundingClientRect().height);
    if (h !== aim || !raf && now !== h) glide(h);
  }
  function glide(to, atOnce, then) {
    var from = now, t0 = 0;
    cancelAnimationFrame(raf);
    raf = 0;
    aim = to;
    if (atOnce || where !== "bar" || calm() || document.hidden || from === to) { setHeight(to); if (then) then(); return; }
    (function step(t) {
      if (t && !t0) t0 = t;
      var part = t ? Math.min(1, (t - t0) / GLIDE) : 0;
      setHeight(Math.round(from + (to - from) * part * (2 - part)));
      if (part < 1) { raf = requestAnimationFrame(step); return; }
      raf = 0;
      if (then) then();
    })(0);
  }

  // ── "1 question", with BeeZilla ──────────────────────────────────────────
  // Beside her row's own button and beside the name's link, never inside them.
  function reopen() { if (!q || locked()) return; if (mode) { parts.ok.focus(); return; } show(true); }
  function small(id) { return button("1 question", "bzask-one", reopen, { id: id, "aria-label": "1 question from BeeZilla" }); }
  function mark() {
    if (!q || locked() || !allowed()) { unmark(); return; }
    if (!stripBtn) {
      stripBtn = small("bzAskStrip");
      stripBtn.addEventListener("focus", function () { stripHad = true; });
      // Taken out by a redraw it blurs too, so whether the person left it is only known a moment later.
      stripBtn.addEventListener("blur", function () { setTimeout(function () { if (document.activeElement && document.activeElement !== document.body) stripHad = document.activeElement === stripBtn; }, 0); });
      headBtn = small("bzAskHead");
    }
    var her = document.querySelector('#bzAgents [data-agent="bzilla"]'), li = her && her.closest("li");
    if (li && stripBtn.parentNode !== li) {
      li.classList.add("has-bzask");
      li.appendChild(stripBtn);
      if (stripHad && (!document.activeElement || document.activeElement === document.body)) stripBtn.focus({ preventScroll: true });
    }
    var name = document.querySelector("header .bz-brandrow > .bz-brand");
    if (name && name.nextSibling !== headBtn) name.parentNode.insertBefore(headBtn, name.nextSibling);
  }
  function unmark() {
    if (!stripBtn) return;
    if (stripBtn.parentNode) stripBtn.parentNode.classList.remove("has-bzask");
    stripBtn.remove(); headBtn.remove();
    stripHad = false;
  }
  function isAway() { return !!q && !mode && awayId() === q.id; }
  // agents.js draws the strip afresh whenever an agent changes: the button goes back in its place.
  function watchStrip() {
    var strip = document.getElementById("bzAgents");
    if (strip && window.MutationObserver) new MutationObserver(function () { if (isAway() && !(stripBtn && stripBtn.isConnected)) mark(); }).observe(strip, { childList: true, subtree: true });
    if (isAway()) mark();
  }

  // ── what the person is doing ─────────────────────────────────────────────
  function act() { lastAct = Date.now(); }
  document.addEventListener("pointerdown", function () { pressed = true; act(); }, true);
  ["pointerup", "pointercancel"].forEach(function (n) { document.addEventListener(n, function () { pressed = false; act(); }, true); });
  document.addEventListener("dragstart", function () { dragging = true; }, true);
  ["dragend", "drop"].forEach(function (n) { document.addEventListener(n, function () { dragging = pressed = false; act(); }, true); });
  window.addEventListener("blur", function () { pressed = false; });
  document.addEventListener("wheel", act, { capture: true, passive: true });
  document.addEventListener("keydown", function (e) {
    act();
    if (e.key !== "Escape" || !parts || mode === "busy" || e.defaultPrevented) return;
    var t = document.activeElement, inBar = parts.bar.contains(t);
    // Typing keeps its own Esc, and so does whatever else is open.
    if (!inBar && (isField(t) || (t && t !== document.body && t !== root) || somethingOpen())) return;
    e.preventDefault();
    e.stopImmediatePropagation();                           // one press, one thing closed
    putAway();
  }, true);

  // While a question waits with her, a press on her own face brings it up at once. The next press opens her
  // panel (or, on a phone, goes home) as always.
  document.addEventListener("click", function (e) {
    if (!isAway() || locked() || !e.target.closest || e.target.closest(".bzask-one")) return;
    if (!e.target.closest('#bzAgents [data-agent="bzilla"], header .bz-brandrow > .bz-brand')) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    reopen();
  }, true);

  window.addEventListener("bz:talked", function () { soon(); });
  window.addEventListener("bz:answered", function () { soon(); });
  window.addEventListener("bz:hive", function () { if (mode !== "busy") soon(); });
  window.addEventListener("bz:privacy", function () { if (locked()) clear(); else soon(); });
  // Another page came in under the header. The bar isn't part of a page, so it stays as it is.
  window.addEventListener("bz:page", function () {
    if (!allowed() || locked()) { clear(); return; }
    if (isAway()) mark();
    else if (!q) soon(ARRIVE);
  });

  function start() {
    bringRaised();
    soon(ARRIVE);
    setInterval(function () { if (!document.hidden) check(); }, EVERY);
    if (window.BeeZillaAgents && window.BeeZillaAgents.ready) window.BeeZillaAgents.ready.then(watchStrip);
  }
  if (document.readyState === "complete") start();
  else window.addEventListener("load", start);

  window.BeeZillaAsk = { where: where, check: check };
})();
