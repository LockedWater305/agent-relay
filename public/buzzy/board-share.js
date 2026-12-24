/* board-share.js: the Share button on an Idea Board, and the strip it opens.
 *
 *   BeeZillaBoardShare.attach(tools, board)   the board's tools get the button (voice-stage.js)
 *   BeeZillaBoardShare.open() / close() / isOpen()
 *
 * Three choices that fold into each other: By link, My business, The world. For each: whether it is
 * on, why it can't be when it can't, who will be able to read it, what they will see, and only then
 * the Yes. All of it comes from the server (GET /api/buzzy/board-shares), which refuses what isn't
 * allowed whatever this page sends (src/lib/buzzy/boardShareRules.ts). Nothing is sent before a Yes.
 * By link opens the window the header's Copy page link uses (page-share.js); its own Yes is there.
 *
 * The strip sits between the tools and the board, so it covers nothing. It closes with its X or
 * Esc, never by a press outside it, and its bottom edge pulls it taller (resize.js). If the board is
 * folded away, or replaced by a new conversation's, while it is open, it is open on the next one.
 *
 * Plain IIFE, no dependencies. Text only goes in through textContent.
 */
(function () {
  "use strict";
  if (window.BeeZillaBoardShare) return;

  var SVGNS = "http://www.w3.org/2000/svg";
  var KEYS = ["link", "business", "world"];
  var ICON_SHARE = "M7 12.5l10-5M7 11.5l10 5M6.5 9.5h-4v5h4zM21.5 4h-4v5h4zM21.5 15h-4v5h4z";
  var ICON_X = "M4 4l16 16M20 4L4 20";
  var LEAVE_OUT = "";       // the server's list of what is never in a copy, once it has told us
  var now = { board: "", button: null, tools: null };
  var panel = null;         // the open strip: { root, tabs, view, status, mine, data, picked, working }
  var wantOpen = false;

  function make(tag, className, text) {
    var n = document.createElement(tag);
    if (className) n.className = className;
    if (text !== undefined && text !== null) n.textContent = text;
    return n;
  }
  function svg(d, className) {
    var s = document.createElementNS(SVGNS, "svg");
    s.setAttribute("viewBox", "0 0 24 24");
    s.setAttribute("aria-hidden", "true");
    if (className) s.setAttribute("class", className);
    var p = document.createElementNS(SVGNS, "path");
    p.setAttribute("d", d);
    s.appendChild(p);
    return s;
  }
  function clear(n) { while (n.firstChild) n.removeChild(n.firstChild); }
  function dateOf(v) {
    var d = v ? new Date(v) : null;
    if (!d || isNaN(d.getTime())) return "";
    var o = { day: "numeric", month: "short" };
    if (d.getFullYear() !== new Date().getFullYear()) o.year = "numeric";
    try { return d.toLocaleDateString(undefined, o); } catch (_) { return ""; }
  }

  // One request. Always resolves to { ok, status, data }; a network failure has status 0.
  function api(method, path, body) {
    var init = { method: method, credentials: "same-origin", headers: { Accept: "application/json" } };
    if (body !== undefined) { init.headers["Content-Type"] = "application/json"; init.body = JSON.stringify(body); }
    return fetch(path, init).then(function (res) {
      return res.json().catch(function () { return null; }).then(function (d) { return { ok: res.ok, status: res.status, data: d }; });
    }).catch(function () { return { ok: false, status: 0, data: null }; });
  }
  function failure(res) {
    if (res.status === 0) return "BeeZilla could not be reached. Check your connection and try again.";
    if (res.status === 401) return "Sign in first, then share this board.";
    return res.data && typeof res.data.error === "string" && res.data.error ? res.data.error : "Something went wrong on BeeZilla's side. Try again in a moment.";
  }

  // ── What is said about one choice ────────────────────────────────────
  function shortState(c) {
    if (c.on) return "On";
    return c.code === "not_open_yet" ? "Not open yet" : "Off";
  }
  function state(c) {
    if (!c.on) return shortState(c);
    var since = dateOf(c.since);
    return since ? "On since " + since : "On";
  }
  function choice(key) {
    return ((panel && panel.data && panel.data.choices) || []).filter(function (c) { return c.key === key; })[0] || null;
  }
  function act(name, label, className, onClick) {
    var b = make("button", "bzbs-btn" + (className ? " " + className : ""), label);
    b.type = "button";
    b.setAttribute("data-act", name);
    b.addEventListener("click", onClick);
    return b;
  }
  function look(name, label, href) {
    var a = make("a", "bzbs-btn", label);
    a.href = href;
    a.target = "_blank";
    a.rel = "noopener";
    a.setAttribute("data-act", name);
    a.setAttribute("aria-label", label + " (opens in a new tab)");
    return a;
  }
  var YES = { business: "Yes, share with my business", world: "Yes, share with everyone on BeeZilla" };

  function paintView() {
    var v = panel.view, c = choice(panel.picked);
    var held = v.contains(document.activeElement) ? document.activeElement.getAttribute("data-act") || "" : null;
    clear(v);
    if (!c) return;
    v.setAttribute("aria-labelledby", "bzbsTab-" + c.key);
    v.appendChild(make("p", "bzbs-now", c.name + ": " + state(c)));
    if (c.share && c.share.stopped) v.appendChild(make("p", "bzbs-stopped", c.share.stopped));
    if (c.reason) v.appendChild(make("p", "bzbs-why", c.reason));
    if (c.available || c.on) v.appendChild(make("p", "bzbs-who", c.who));
    if (c.available || (c.on && c.share)) {
      v.appendChild(make("p", "bzbs-sub", c.on ? "What they see" : "What they will see"));
      var ul = make("ul", "bzbs-list");
      (c.includes || []).forEach(function (l) { ul.appendChild(make("li", "", l.label + ": " + l.detail)); });
      v.appendChild(ul);
      if (LEAVE_OUT) v.appendChild(make("p", "bzbs-small", LEAVE_OUT));
      v.appendChild(make("p", "bzbs-small", c.on
        ? "It is a copy from " + (dateOf(c.share.updatedAt) || "earlier") + ". What you change later stays private until you update it."
        : "It is a copy, made when you say yes. What you change later stays private until you update it."));
    }
    var row = make("div", "bzbs-acts");
    var preview = "/api/buzzy/board-shares/preview?board=" + encodeURIComponent(panel.board) + "&audience=" + c.key;
    if (c.on && c.share) {
      if (c.key === "link") row.appendChild(act("link", "Copy, update or stop the link", "bzbs-yes", openLink));
      else row.appendChild(act("copy", "Copy link", "bzbs-yes", function () { copyLink(c); }));
      row.appendChild(look("see", "See what they see", c.share.url));
      if (c.key !== "link") {
        if (c.available) row.appendChild(act("update", "Update the copy", "", function () { share(c.key, true); }));
        row.appendChild(act("stop", "Stop sharing", "bzbs-stop", function () { stop(c, "Stopped. Nobody else can read it now, and the copy is deleted."); }));
      }
    } else {
      if (c.available) {
        row.appendChild(look("see", "See it first", preview));
        if (c.key === "link") row.appendChild(act("link", "Share by link", "bzbs-yes", openLink));
        else row.appendChild(act("yes", YES[c.key], "bzbs-yes", function () { share(c.key, false); }));
      }
      if (c.share) row.appendChild(act("drop", "Delete the old copy", "bzbs-stop", function () { stop(c, "Deleted. Its old address doesn't work any more."); }));
    }
    if (row.firstChild) v.appendChild(row);
    // Whatever was pressed is often gone after an answer: keep the keyboard in this choice.
    if (held !== null) {
      var to = (held && v.querySelector('[data-act="' + held + '"]')) || v.querySelector("[data-act]") || panel.tabs[panel.picked];
      to.focus({ preventScroll: true });
    }
  }
  function paintTabs() {
    KEYS.forEach(function (k) {
      var t = panel.tabs[k], c = choice(k), on = k === panel.picked;
      t.setAttribute("aria-selected", on ? "true" : "false");
      t.tabIndex = on ? 0 : -1;
      t.querySelector(".bzbs-state").textContent = c ? shortState(c) : "…";
    });
  }
  function paint() { paintTabs(); paintView(); }
  function pick(key, focus) {
    panel.picked = key;
    say("");
    paint();
    if (focus) panel.tabs[key].focus({ preventScroll: true });
  }
  function say(text) { if (panel) panel.status.textContent = text || ""; }

  // ── Asking the server ────────────────────────────────────────────────
  function load(after) {
    var p = panel, asked = ++p.asked;
    return api("GET", "/api/buzzy/board-shares?board=" + encodeURIComponent(p.board)).then(function (res) {
      if (panel !== p || asked !== p.asked) return;
      if (!res.ok || !res.data || !res.data.choices) {
        p.data = null;
        paintTabs();
        clear(p.view);
        p.view.appendChild(make("p", "bzbs-why", failure(res)));
        var again = act("again", "Try again", "bzbs-yes", function () { load(); });
        p.view.appendChild(again);
        return;
      }
      p.data = res.data;
      var out = res.data.notIncluded || [];
      LEAVE_OUT = out.length ? "Left out: " + out.join("; ") + "." : "";
      paint();
      if (after) say(after);
    });
  }
  function loadMine() {
    var p = panel;
    api("GET", "/api/buzzy/board-shares/with-me").then(function (res) {
      if (panel !== p || !res.ok || !res.data) return;
      clear(p.mine);
      [["Shared with me", res.data.boards], ["Shared with everyone", res.data.world]].forEach(function (part) {
        var list = part[1] || [];
        if (!list.length) return;
        p.mine.appendChild(make("h4", "", part[0]));
        var ul = make("ul", "");
        list.forEach(function (b) {
          if (!/^\/buzzy\/b\/bsh_[a-f0-9]{16}$/.test(b.url)) return;
          var li = make("li", "");
          var a = make("a", "", b.title + ", from " + b.by + (dateOf(b.updatedAt) ? ", " + dateOf(b.updatedAt) : ""));
          a.href = b.url;
          a.target = "_blank";
          a.rel = "noopener";
          li.appendChild(a);
          ul.appendChild(li);
        });
        p.mine.appendChild(ul);
      });
      p.mine.hidden = !p.mine.firstChild;
    });
  }
  // While an answer is awaited nothing can be pressed twice, and the strip stays until it is there.
  function work(text) {
    panel.working = true;
    panel.held = document.activeElement;
    Array.prototype.forEach.call(panel.root.querySelectorAll("button"), function (b) { b.disabled = true; });
    say(text);
  }
  function worked(p) {
    p.working = false;
    Array.prototype.forEach.call(p.root.querySelectorAll("button"), function (b) { b.disabled = false; });
    if (p.held && p.root.contains(p.held)) p.held.focus({ preventScroll: true });
  }
  function share(key, update) {
    var p = panel;
    work(update ? "Updating…" : "Sharing…");
    api("POST", "/api/buzzy/board-shares", { board: p.board, audience: key, confirm: true }).then(function (res) {
      if (panel !== p) return;
      worked(p);
      if (!res.ok) { say(failure(res)); return; }
      load(update ? "Updated. They now see the board as it is." : "Shared.");
    });
  }
  function stop(c, done) {
    var p = panel;
    work("Stopping…");
    api("DELETE", (c.key === "link" ? "/api/buzzy/page-shares/" : "/api/buzzy/board-shares/") + encodeURIComponent(c.share.id)).then(function (res) {
      if (panel !== p) return;
      worked(p);
      if (!res.ok) { say(failure(res)); return; }
      load(done);
    });
  }
  function copyLink(c) {
    var url = location.origin + c.share.url;
    var who = c.key === "business" ? "It opens for the people on your team, once they are signed in." : "It opens for anyone signed in to BeeZilla.";
    var no = function () { say("Couldn't copy here. The address is " + url); };
    if (!navigator.clipboard || !navigator.clipboard.writeText) { no(); return; }
    navigator.clipboard.writeText(url).then(function () { say("Link copied. " + who); }, no);
  }
  function openLink() {
    if (window.BeeZillaPageShare) window.BeeZillaPageShare.open("copy", panel.board);
    else say("Sharing by link isn't ready on this page. Reload it and try again.");
  }

  // ── The strip ────────────────────────────────────────────────────────
  function build(host, body) {
    var root = make("div", "bzbs");
    root.id = "bzBoardShare";
    root.setAttribute("role", "dialog");
    root.setAttribute("aria-labelledby", "bzbsTitle");
    root.tabIndex = -1;
    root.setAttribute("data-bz-resize", "s");
    root.setAttribute("data-bz-resize-anchor", "start");
    root.setAttribute("data-bz-resize-key", "board-share");
    root.setAttribute("data-bz-resize-min", "0 200");
    root.setAttribute("data-bz-resize-max", "0 1200");
    root.setAttribute("data-bz-resize-bound", "none");
    root.setAttribute("data-bz-resize-name", "Share");
    var head = make("div", "bzbs-head");
    var title = make("h3", "bzbs-title", "Share this board");
    title.id = "bzbsTitle";
    var x = make("button", "bzbs-x");
    x.type = "button";
    x.setAttribute("aria-label", "Close Share");
    x.appendChild(svg(ICON_X));
    x.addEventListener("click", close);
    head.appendChild(title);
    head.appendChild(x);
    root.appendChild(head);

    var scroll = make("div", "bzbs-scroll");
    var list = make("div", "fold bzbs-tabs");
    list.setAttribute("role", "tablist");
    list.setAttribute("aria-label", "Who can see this board");
    var tabs = {};
    [["link", "By link"], ["business", "My business"], ["world", "The world"]].forEach(function (t) {
      var b = make("button", "fold-item");
      b.type = "button";
      b.id = "bzbsTab-" + t[0];
      b.setAttribute("role", "tab");
      b.setAttribute("aria-controls", "bzbsView");
      b.setAttribute("data-key", t[0]);
      b.appendChild(make("span", "bzbs-name", t[1]));
      b.appendChild(make("span", "bzbs-state", "…"));
      b.addEventListener("click", function () { pick(t[0], false); });
      list.appendChild(b);
      tabs[t[0]] = b;
    });
    list.addEventListener("keydown", function (e) {
      var at = KEYS.indexOf(panel.picked);
      var to = e.key === "ArrowRight" ? (at + 1) % 3 : e.key === "ArrowLeft" ? (at + 2) % 3 : e.key === "Home" ? 0 : e.key === "End" ? 2 : -1;
      if (to < 0) return;
      e.preventDefault();
      pick(KEYS[to], true);
    });
    var view = make("div", "bzbs-view");
    view.id = "bzbsView";
    view.setAttribute("role", "tabpanel");
    var status = make("p", "bzbs-status");
    status.setAttribute("role", "status");
    status.setAttribute("aria-live", "polite");
    var mine = make("section", "bzbs-mine");
    mine.setAttribute("aria-label", "Boards others share");
    mine.hidden = true;
    scroll.appendChild(list);
    scroll.appendChild(view);
    scroll.appendChild(status);
    scroll.appendChild(mine);
    root.appendChild(scroll);

    // Its keys are its own: Delete or a letter here must not reach the board's shortcuts.
    root.addEventListener("keydown", function (e) {
      e.stopPropagation();
      if (e.key === "Escape") { e.preventDefault(); close(); }
    });
    // The board keeps its height and moves down (board-share.css).
    host.style.setProperty("--bzbs-body", Math.max(240, body.offsetHeight) + "px");
    host.insertBefore(root, body);
    host.classList.add("bzbs-on");
    return { root: root, host: host, tabs: tabs, view: view, status: status, mine: mine, data: null, picked: "link", working: false, asked: 0, board: now.board };
  }
  function moved() { try { window.dispatchEvent(new Event("resize")); } catch (_) { /* old browsers */ } }

  function show(focus) {
    var host = now.tools && now.tools.closest(".wb-panel");
    var body = host && host.querySelector(".wb-body");
    if (!host || !body || panel) return;
    wantOpen = true;
    panel = build(host, body);
    now.button.setAttribute("aria-expanded", "true");
    paintTabs();
    panel.view.appendChild(make("p", "", "Looking at this board…"));
    moved();
    if (focus) panel.tabs.link.focus({ preventScroll: true });
    var p = panel;
    load().then(function () {
      if (panel === p && focus && p.root.scrollIntoView) p.root.scrollIntoView({ block: "nearest" });
    });
    loadMine();
  }
  function close() {
    if (!panel || panel.working) return;
    var p = panel;
    panel = null;
    wantOpen = false;
    p.host.classList.remove("bzbs-on");
    p.host.style.removeProperty("--bzbs-body");
    p.root.remove();
    moved();
    if (now.button) {
      now.button.setAttribute("aria-expanded", "false");
      now.button.focus({ preventScroll: true });
    }
  }

  function attach(tools, board) {
    if (!tools) return;
    if (panel && !document.contains(panel.root)) panel = null;   // it went with the board before this one
    now.board = String(board || "talk");
    now.tools = tools;
    var b = now.button = make("button", "wb-btn wb-share-btn");
    b.type = "button";
    b.setAttribute("aria-label", "Share this board");
    b.setAttribute("aria-haspopup", "dialog");
    b.setAttribute("aria-expanded", "false");
    b.title = "Share this board: by link, with your business, or with the world. It asks first.";
    b.appendChild(svg(ICON_SHARE, "wb-ico"));
    b.appendChild(make("span", "wb-btn-label", "Share"));
    b.addEventListener("click", function () { if (panel) close(); else show(true); });
    tools.insertBefore(b, tools.querySelector(".wb-sell-btn") || tools.querySelector(".wb-fold"));
    // It was open and nobody closed it: open on this board, once the board has its size.
    if (wantOpen) requestAnimationFrame(function () { requestAnimationFrame(function () { if (wantOpen && !panel && now.button === b) show(false); }); });
  }

  // Esc works wherever focus is. The link window answers its own; whoever took the key keeps it.
  document.addEventListener("keydown", function (e) {
    if (e.key !== "Escape" || e.defaultPrevented || !panel || !document.contains(panel.root)) return;
    if (window.BeeZillaPageShare && window.BeeZillaPageShare.isOpen()) return;
    // Settings lies over the page, so its Esc comes first. Keys pressed in the strip never get here.
    var settings = document.getElementById("bzSettings");
    if (settings && !settings.hidden) return;
    e.preventDefault();
    close();
  });
  // The link window closed, or the mode changed: what is on may be different now.
  window.addEventListener("bz:page-share-closed", function () { if (panel && !panel.working) load(); });
  // A page may announce the mode just before the account has it, so ask again until they agree.
  function follow(mode, left) {
    var p = panel;
    if (!p || p.working) return;
    load().then(function () {
      if (panel === p && p.data && p.data.mode !== mode && left > 0) setTimeout(function () { follow(mode, left - 1); }, 700);
    });
  }
  window.addEventListener("bz:privacy", function (e) { follow(e.detail && e.detail.mode, 4); });

  window.BeeZillaBoardShare = {
    attach: attach,
    open: function () { if (now.button) show(true); },
    close: close,
    isOpen: function () { return !!panel && document.contains(panel.root); },
  };
})();
