/**
 * A privacy note: where BeeZilla sees a privacy risk, it leaves a small card outside the bounding
 * box, joined to the Chat card by a red line that carries the word "Privacy". It says what the risk
 * is and how to set BeeZilla up more privately. It informs; nothing waits for it.
 * docs/decisions/a-privacy-note-beside-the-work.md; scripts/test-sweep-privacy-note.ts.
 *
 *   - Which note fits, and that each kind comes up once, is the server's answer
 *     (POST /api/buzzy/privacy-notes), asked after a finished reply ("bz:answered", voice-stage.js).
 *     A kind is a way of being set up, never a subject: no message, board or memory is read here.
 *   - It is drawn in the board's coordinates but is no card: whiteboard.js lends its layer
 *     (board.beside) and keeps nothing of it, so it is never saved, shared, exported or told to an AI.
 *   - It covers nothing and moves nothing: it stands clear of every card and steps aside for a new
 *     one, its line runs under the cards, and the view only moves when the person presses "Privacy".
 *   - Its X, or Esc, puts it away. Settings, "Privacy considerations", has it again.
 *
 * nav.js loads this once per document, after key-check.js. The words are here and there, nowhere else.
 */
(function () {
  "use strict";
  if (window.BeeZillaPrivacyNote) return;

  var API = "/api/buzzy/privacy-notes";
  var SVGNS = "http://www.w3.org/2000/svg";
  var TITLE = "Privacy considerations";
  var TERMS = "https://ai.google.dev/gemini-api/terms";
  var GOOGLE = window.BeeZillaKeyCheck ? window.BeeZillaKeyCheck.GOOGLE : "";
  var OWN = "In the BeeZilla app you can connect a model that runs on your own computer. Then no AI company gets your words to answer you.";
  var LESS = "Leave out names, numbers and details the answer doesn't need.";
  var NOTES = {
    "google-key": {
      risk: ["BeeZilla answers you on a Google key, so what you write, and what BeeZilla adds to answer it, goes to Google.", GOOGLE],
      steps: [
        "Turn on billing for the Google project your key belongs to.",
        "Until then, keep sensitive, confidential and personal things out of it. Google's terms ask for that too.",
        OWN,
      ],
      link: { text: "Read Google's terms", href: TERMS },
    },
    "other-ai": {
      risk: ["BeeZilla answers you on your own AI key, so what you write, and what BeeZilla adds to answer it, goes to that company, under its terms. Some companies learn from what they get or keep it for a while. Their terms say which."],
      steps: ["Look in your account there for a setting about training or keeping data, and switch it off.", LESS, OWN],
    },
  };

  var sheet = document.createElement("link");
  sheet.rel = "stylesheet";
  sheet.id = "bzPrivacyNoteCss";
  sheet.href = "/buzzy/privacy-note.css";
  document.head.appendChild(sheet);

  function make(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text) n.textContent = text;
    return n;
  }
  function svgEl(tag, attrs) {
    var n = document.createElementNS(SVGNS, tag);
    Object.keys(attrs || {}).forEach(function (k) { n.setAttribute(k, attrs[k]); });
    return n;
  }
  /** Always resolves: { ok, body }. */
  function ask(method) {
    return fetch(API, { method: method, credentials: "same-origin", headers: { Accept: "application/json" } }).then(function (r) {
      return r.json().then(function (j) { return { ok: r.ok && !!j && j.ok === true, body: j || {} }; });
    }).catch(function () { return { ok: false, body: {} }; });
  }
  /** The words of one note, on the board and in Settings. */
  function fill(into, kind) {
    var w = NOTES[kind];
    w.risk.forEach(function (t) { if (t) into.appendChild(make("p", "", t)); });
    into.appendChild(make("p", "bzpn-sub", "To make it more private"));
    var ul = make("ul");
    w.steps.forEach(function (t) { ul.appendChild(make("li", "", t)); });
    into.appendChild(ul);
    if (w.link) {
      var a = make("a", "bzpn-link", w.link.text);
      a.href = w.link.href;
      a.target = "_blank";
      a.rel = "noopener noreferrer";
      a.setAttribute("aria-label", w.link.text + " (opens in a new tab)");
      into.appendChild(a);
    }
  }

  // ── Where things go: plain numbers in, plain numbers out ───────────────────
  var GAP = 160;        // from the bounding box's edge to the note, as "How it works" has it
  var CLEAR = 24;       // kept free between the note and a card
  function meets(a, b, by) {
    by = by || 0;
    return a.x < b.x + b.w + by && b.x < a.x + a.w + by && a.y < b.y + b.h + by && b.y < a.y + a.h + by;
  }
  /** May it stay where it is? Outside the bounding box, and clear of every card. */
  function free(at, size, box, cards) {
    var me = { x: at.x, y: at.y, w: size.w, h: size.h };
    return !meets(me, box) && !cards.some(function (c) { return meets(me, c, CLEAR); });
  }
  /** Left of the bounding box, in its lower half ("How it works" waits at the top), below any card that is there. */
  function spot(box, size, cards) {
    var at = { x: Math.round(box.x - GAP - size.w), y: Math.round(box.y + box.h * 0.55) };
    for (var i = 0; i < 200; i++) {
      var hit = cards.filter(function (c) { return meets({ x: at.x, y: at.y, w: size.w, h: size.h }, c, CLEAR); })[0];
      if (!hit) break;
      at.y = Math.round(hit.y + hit.h + CLEAR + 16);
    }
    return at;
  }
  /** The line from the note to the chat, between their facing sides: low on the chat, clear of the yellow line's plug. */
  function line(note, chat) {
    var dir = note.x + note.w <= chat.x ? 1 : note.x >= chat.x + chat.w ? -1 : 0, a, b, p, q;
    if (dir) {
      a = { x: dir > 0 ? note.x + note.w : note.x, y: note.y + note.h / 2 };
      b = { x: dir > 0 ? chat.x : chat.x + chat.w, y: chat.y + chat.h * 0.88 };
      var k = Math.max(40, Math.abs(b.x - a.x) / 2);
      p = { x: a.x + dir * k, y: a.y }; q = { x: b.x - dir * k, y: b.y };
    } else {
      var down = note.y < chat.y ? 1 : -1;
      a = { x: note.x + note.w / 2, y: down > 0 ? note.y + note.h : note.y };
      b = { x: chat.x + chat.w / 2, y: down > 0 ? chat.y : chat.y + chat.h };
      var v = Math.max(40, Math.abs(b.y - a.y) / 2);
      p = { x: a.x, y: a.y + down * v }; q = { x: b.x, y: b.y - down * v };
    }
    var pts = [];
    for (var i = 0; i <= 80; i++) {
      var t = i / 80, u = 1 - t;
      pts.push({
        x: u * u * u * a.x + 3 * u * u * t * p.x + 3 * u * t * t * q.x + t * t * t * b.x,
        y: u * u * u * a.y + 3 * u * u * t * p.y + 3 * u * t * t * q.y + t * t * t * b.y,
      });
    }
    return { d: "M" + [a.x, a.y].map(Math.round) + " C" + [p.x, p.y, q.x, q.y, b.x, b.y].map(Math.round), pts: pts, end: b };
  }
  /** Where the word stands on what is seen of the line, covering nothing; null when there is no such place. */
  function tagSpot(pts, sizes, area, blocks, chat) {
    var seen = pts.filter(function (p) { return p.x >= area.l && p.x <= area.r && p.y >= area.t && p.y <= area.b; });
    var found = null;
    function good(x, y, s, edge, up, ends) {
      ends = ends === undefined ? 8 : ends;
      if (s.w + edge * 2 > area.r - area.l || s.h + ends * 2 > area.b - area.t) return false;
      var r = {
        x: Math.round(Math.max(area.l + edge, Math.min(x, area.r - edge - s.w))),
        y: Math.round(Math.max(area.t + ends, Math.min(y, area.b - ends - s.h))), w: s.w, h: s.h, up: up,
      };
      if (blocks.some(function (b) { return meets(r, b, 1); })) return false;
      found = r;
      return true;
    }
    if (seen.some(function (p) { return good(p.x + 8, p.y + 10, sizes.flat, 8, false) || good(p.x + 8, p.y - 10 - sizes.flat.h, sizes.flat, 8, false); })) return found;
    // A phone has only the strip the line comes in by: the word stands upright in it, near the line.
    var last = seen[seen.length - 1];
    for (var far = 8; last && far <= 200; far += 8) {
      if (good(area.l + 3, last.y + far, sizes.up, 3, true) || good(area.l + 3, last.y - far - sizes.up.h, sizes.up, 3, true)) return found;
    }
    // A short phone has no such length left beside the line: just under the chat it comes from.
    for (var along = 3; last && chat && along <= 160; along += 8) {
      if (good(area.l + along, chat.y + chat.h + 1, sizes.flat, 3, false, 0)) return found;
    }
    // No room there either: upright on the line's own end, like a name on a road.
    for (var on = 0; last && chat && on <= sizes.up.h; on += 4) {
      if (good(area.l + 3, last.y - on, sizes.up, 3, true)) return found;
    }
    return null;
  }

  // ── On the board ───────────────────────────────────────────────────────────
  var now = "";          // the kind on the board, until it is put away
  var ui = null;         // what is drawn: { board, svg, path, dot, word, note, tag, at, sizes, noteSeen, chatSeen }
  var asking = false, settled = false;   // settled: the account has nothing new to show for how it is set up

  function takeDown() {
    if (!ui) return;
    ui.svg.remove(); ui.note.remove(); ui.tag.remove();
    ui = null;
  }
  function build(board) {
    takeDown();
    var svg = svgEl("svg", { "class": "bzpn-line", width: "1", height: "1", "aria-hidden": "true" });
    var path = svgEl("path", {}), dot = svgEl("rect", { width: "8", height: "8" }), word = svgEl("g", {});
    word.appendChild(svgEl("rect", { x: "-30", y: "-11", width: "60", height: "22" }));
    var text = svgEl("text", { "text-anchor": "middle", y: "5" });
    text.textContent = "Privacy";
    word.appendChild(text);
    [path, dot, word].forEach(function (n) { svg.appendChild(n); });
    var note = make("div", "bzpn");
    note.setAttribute("role", "note");
    note.setAttribute("aria-labelledby", "bzpnTitle");
    note.tabIndex = -1;
    var top = make("div", "bzpn-top"), title = make("div", "bzpn-title", TITLE), x = make("button", "bzpn-x");
    title.id = "bzpnTitle";
    title.setAttribute("role", "heading");
    title.setAttribute("aria-level", "3");
    x.type = "button";
    x.title = "Close. It stays in Settings";
    x.setAttribute("aria-label", "Close this note. It stays in Settings");
    var cross = svgEl("svg", { viewBox: "0 0 24 24", "aria-hidden": "true" });
    cross.appendChild(svgEl("path", { d: "M4 4l16 16M20 4L4 20" }));
    x.appendChild(cross);
    x.addEventListener("click", putAway);
    top.appendChild(title); top.appendChild(x);
    note.appendChild(top);
    fill(note, now);
    note.appendChild(make("p", "bzpn-foot", "You decide. BeeZilla works either way, and this note stays in Settings."));
    var tag = make("button", "bzpn-tag");
    tag.type = "button";
    tag.hidden = true;
    tag.addEventListener("click", function () {
      if (!ui) return;
      var back = ui.noteSeen;
      board.beside.show(back ? null : { x: ui.at.x, y: ui.at.y, w: note.offsetWidth, h: note.offsetHeight });
      note.inert = false;
      (back ? board.beside.canvas : note).focus({ preventScroll: true });
    });
    // A press, a double press or a right-click here is no press on the board under it.
    [note, tag].forEach(function (n) {
      ["pointerdown", "dblclick", "contextmenu"].forEach(function (k) { n.addEventListener(k, function (e) { e.stopPropagation(); }); });
      n.addEventListener("keydown", function (e) {
        if (e.key !== "Tab") e.stopPropagation();         // its keys are its own: the arrows scroll it, not the board
        if (e.key !== "Escape") return;
        e.preventDefault();
        putAway();
      });
    });
    note.addEventListener("wheel", function (e) { if (!e.ctrlKey && !e.metaKey && note.scrollHeight > note.clientHeight) e.stopPropagation(); }, { passive: true });
    var world = board.beside.world;
    world.insertBefore(svg, world.firstChild);          // under every card
    world.appendChild(note);
    board.beside.canvas.appendChild(tag);
    ui = { board: board, svg: svg, path: path, dot: dot, word: word, note: note, tag: tag, at: null, says: "", sizes: {} };
  }
  /** The board's own controls that stand over it, and the yellow line's plug, in the board's pixels. */
  function controls(board) {
    var c = board.beside.canvas, r = c.getBoundingClientRect(), out = [];
    var list = Array.prototype.slice.call(board.beside.tools.children).concat(Array.prototype.slice.call(c.children), [document.getElementById("bzDock"), document.querySelector(".wb-plug")]);
    list.forEach(function (n) {
      if (!n || n === c || n === board.beside.world || n === ui.tag || n.hidden || !n.getClientRects().length) return;
      var b = n.getBoundingClientRect();
      if (b.width && b.height && b.width * b.height < r.width * r.height * 0.8) out.push({ x: b.left - r.left, y: b.top - r.top, w: b.width, h: b.height });
    });
    return out;
  }
  function sizeOf(says) {
    var t = ui.tag;
    if (t.textContent !== says) t.textContent = says;
    if (ui.sizes[says]) return ui.sizes[says];
    var s = {};
    t.hidden = false;
    ["flat", "up"].forEach(function (k) { t.classList.toggle("bzpn-up", k === "up"); s[k] = { w: t.offsetWidth, h: t.offsetHeight }; });
    if (s.flat.w && sheetIn) ui.sizes[says] = s;
    return s;
  }
  var sheetIn = false;
  sheet.addEventListener("load", function () { sheetIn = true; if (ui) { ui.at = null; ui.board.beside.redraw(); } });

  /** Once per frame the board draws (whiteboard.js checkLost). True while the note is in sight. */
  function draw(board) {
    if (!now) return false;
    var w = board && board.beside && board.beside.where();
    if (!w) { takeDown(); return false; }
    if (!ui || ui.board !== board) build(board);
    // Never taller than what can be seen at once: on a short screen it scrolls inside, at its full size.
    ui.note.style.maxHeight = Math.max(100, Math.floor(w.tall)) + "px";
    var size = { w: ui.note.offsetWidth, h: ui.note.offsetHeight };
    if (!ui.at || !free(ui.at, size, w.box, w.cards)) ui.at = spot(w.box, size, w.cards);
    ui.note.style.left = ui.at.x + "px";
    ui.note.style.top = ui.at.y + "px";
    var rect = { x: ui.at.x, y: ui.at.y, w: size.w, h: size.h }, l = line(rect, w.chat);
    ui.path.setAttribute("d", l.d);
    ui.dot.setAttribute("x", l.end.x - 4);
    ui.dot.setAttribute("y", l.end.y - 4);
    // The word on the line itself, half way across the gap.
    var mid = l.pts.filter(function (p) { return Math.abs(p.x - l.pts[0].x) + Math.abs(p.y - l.pts[0].y) >= GAP / 2; })[0] || l.pts[0];
    ui.word.setAttribute("transform", "translate(" + Math.round(mid.x) + "," + Math.round(mid.y) + ")");
    var screen = function (r) { return { x: r.x * w.view.z + w.view.x, y: r.y * w.view.z + w.view.y, w: (r.w || 0) * w.view.z, h: (r.h || 0) * w.view.z }; };
    var sees = function (r, most) {
      var s = screen(r), across = Math.min(s.x + s.w, w.seen.r) - Math.max(s.x, w.seen.l), down = Math.min(s.y + s.h, w.seen.b) - Math.max(s.y, w.seen.t);
      return across >= (most ? s.w * 0.9 : 40) && down >= 40;
    };
    ui.noteSeen = sees(rect);
    // At the note, a chat that is only half in sight still needs its way back.
    ui.chatSeen = sees(w.chat, ui.noteSeen);
    ui.note.inert = !ui.noteSeen;        // out of sight it is out of the Tab order too: the word on the line leads to it
    var tag = ui.tag;
    if (ui.noteSeen === ui.chatSeen) { tag.hidden = true; return ui.noteSeen; }
    var says = ui.noteSeen ? "Back to chat" : "Privacy", sizes = sizeOf(says);
    tag.setAttribute("aria-label", ui.noteSeen ? "Back to chat" : "Privacy: go to a note about how BeeZilla is set up");
    var pts = l.pts.map(screen);
    if (ui.noteSeen) pts.reverse();
    var at = tagSpot(pts, sizes, w.seen, w.cards.map(screen).concat(ui.noteSeen ? [screen(rect)] : [], controls(board)), ui.noteSeen ? null : screen(w.chat));
    tag.hidden = !at;
    if (at) {
      tag.classList.toggle("bzpn-up", at.up);
      tag.style.left = at.x + "px";
      tag.style.top = at.y + "px";
    }
    return ui.noteSeen;
  }
  function putAway() {
    if (!ui) { now = ""; return; }
    var b = ui.board.beside, mine = ui.note.contains(document.activeElement) || ui.tag === document.activeElement;
    // They came here for the note and nothing else is in sight: back to the chat.
    var lost = ui.noteSeen && !ui.chatSeen;
    now = "";
    takeDown();
    if (lost) b.show(null);
    if (mine) b.canvas.focus({ preventScroll: true });
    b.redraw();
  }

  // ── After a finished answer ────────────────────────────────────────────────
  function board() {
    var B = window.BeeZillaWhiteboard, b = B && B.current && B.current();
    return b && b.beside && b.beside.where() ? b : null;
  }
  function answered() {
    // With the board folded away there is nowhere to put it: the next answer asks again.
    if (now || asking || settled || !board()) return;
    asking = true;
    ask("POST").then(function (r) {
      asking = false;
      if (!r.ok) return;
      if (!NOTES[r.body.kind]) { settled = true; return; }
      now = r.body.kind;
      var b = board();
      if (b) b.beside.redraw();
    });
  }
  window.addEventListener("bz:answered", answered);
  // Another key, or none: what the note said may no longer be so, and another kind may fit.
  window.addEventListener("bz:ai-key", function () { settled = false; now = ""; takeDown(); shut(); });

  // Esc with the focus elsewhere puts it away only while it is in sight and nothing else would use that Esc.
  var busy = false;
  function shows(n) { return n.getClientRects().length > 0; }
  function isField(n) { return !!n && (/^(INPUT|TEXTAREA|SELECT)$/.test(n.tagName) || n.isContentEditable); }
  window.addEventListener("keydown", function (e) {
    if (e.key !== "Escape" || !ui) return;
    busy = isField(document.activeElement) || Array.prototype.some.call(document.querySelectorAll('[role="dialog"], [role="alertdialog"], [role="menu"], [aria-haspopup][aria-expanded="true"], .wb-editor, .wb-fly'), shows);
  }, true);
  window.addEventListener("keydown", function (e) {
    if (e.key !== "Escape" || e.defaultPrevented || busy || !ui || !ui.noteSeen) return;
    e.preventDefault();
    putAway();
  });

  // ── In Settings: the same words again, on every page ───────────────────────
  var btn = document.getElementById("bzNotesBtn"), list = document.getElementById("bzNotes");
  function shut() {
    if (!btn || !list) return;
    list.hidden = true;
    list.textContent = "";
    btn.textContent = "Show";
    btn.setAttribute("aria-expanded", "false");
  }
  if (btn && list) {
    btn.addEventListener("click", function () {
      if (!list.hidden) { shut(); return; }
      list.hidden = false;
      list.textContent = "Looking at how you're set up…";
      btn.textContent = "Hide";
      btn.setAttribute("aria-expanded", "true");
      ask("GET").then(function (r) {
        if (list.hidden) return;
        list.textContent = "";
        var kinds = (r.ok && Array.isArray(r.body.kinds) ? r.body.kinds : []).filter(function (k) { return !!NOTES[k]; });
        kinds.forEach(function (k) { fill(list, k); });
        if (!r.ok) list.appendChild(make("p", "", "BeeZilla couldn't be reached. Please try again in a moment."));
        else if (!kinds.length) list.appendChild(make("p", "", "We have no note about how your AI is set up now. That doesn't mean there is no risk: we don't catch everything."));
      });
    });
    window.addEventListener("bz:settings", function (e) { if (!(e.detail && e.detail.open)) shut(); });
  }

  window.BeeZillaPrivacyNote = {
    draw: draw,
    /** They are at the note, away from the chat. */
    reading: function () { return !!ui && !!ui.noteSeen && !ui.chatSeen; },
    close: putAway,
    /** The arithmetic, for scripts/test-sweep-privacy-note.ts. */
    place: { spot: spot, free: free, line: line, tag: tagSpot, meets: meets, gap: GAP },
    words: { title: TITLE, notes: NOTES },
  };
})();
