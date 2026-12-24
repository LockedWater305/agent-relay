/**
 * The Hive window's Trades: what waits for the person, what is under way, what is finished, what BeeZilla
 * did by herself, and their honey. hive.js draws the window and hands this view the picture from
 * hive-data.js; a trade is a step row (Agreed, Being made, Handed over, Done) with somebody who is only a number.
 *
 * What takes an answer is drawn whole. The rest is folded away behind a button that says how many there
 * are, so the first view keeps to six things (docs/BEEZILLA-SCREEN-RULES.md).
 */
(function () {
  "use strict";
  if (!window.BeeZillaHive) return;

  var STEPS = ["Agreed", "Being made", "Handed over", "Done"];
  var AT = { agreeing: 0, making: 1, delivered: 2, done: 3 };
  var STARS = ["poor", "not great", "fine", "good", "great"];
  var REASONS = [["not_what_was_asked", "It\u2019s not what I asked for"], ["not_good_enough", "It\u2019s not good enough"], ["too_late", "It came too late"]];
  var FIRST_VIEW = 6, LIST = 5;
  var unfolded = {};            // what the person unfolded, so a repaint keeps it
  var lines = null;             // where the honey came from and went, as last read
  var panel = null;             // the one open question ("Looks good" or "Send it back"): { node, card, shut }
  var T = null, M = null;

  function trial() { return !M || M.trial !== false; }
  function amt(n) { return Number(n).toLocaleString() + (trial() ? " trial honey" : " honey"); }
  function maker(t) { return t.split ? t.split.maker : t.honey; }
  function cut(t) { return t.split ? t.split.platform : 0; }
  function para(cls) {
    var p = T.el("p", cls);
    Array.prototype.slice.call(arguments, 1).forEach(function (k) { if (k !== null && k !== "") p.appendChild(typeof k === "string" ? document.createTextNode(k) : k); });
    return p;
  }

  // ── parts ────────────────────────────────────────────────────────────────
  function section(id, title) {
    var s = T.el("section", "bzt-part", { "aria-labelledby": "bzt-" + id }), h = T.words("h3", "bzt-h", title);
    h.id = "bzt-" + id;
    s.appendChild(h);
    return s;
  }
  // The first few of a list, and the rest behind "Show N more".
  function some(all, first, key, what, draw) {
    var box = T.el("div", "bzt-some"), ul = T.el("ul", "bzt-list", { role: "list" }), more = null;
    box.appendChild(ul);
    function fill() {
      ul.textContent = "";
      all.slice(0, unfolded[key] ? all.length : first).forEach(function (x) { ul.appendChild(draw(x)); });
      if (!more) return;
      var on = !!unfolded[key];
      more.textContent = on ? "Show fewer" : "Show " + (all.length - first) + " more";
      more.setAttribute("aria-label", more.textContent + " " + what);
      more.setAttribute("aria-expanded", on ? "true" : "false");
    }
    if (all.length > first) {
      more = T.button("", "is-quiet", function () { shutPanel(); unfolded[key] = !unfolded[key]; fill(); }, { "data-key": "more:" + key });
      box.appendChild(more);
    }
    fill();
    return box;
  }
  function arrow() {
    var ns = "http://www.w3.org/2000/svg", s = document.createElementNS(ns, "svg"), p = document.createElementNS(ns, "path");
    s.setAttribute("viewBox", "0 0 12 12"); s.setAttribute("aria-hidden", "true"); s.setAttribute("class", "bzt-arrow");
    p.setAttribute("d", "M3.5 1.5 8.5 6l-5 4.5"); p.setAttribute("fill", "none"); p.setAttribute("stroke", "currentColor"); p.setAttribute("stroke-width", "2");
    s.appendChild(p);
    return s;
  }
  // A button that shows and hides what is under it. fill(body, again) draws it when it opens.
  function folded(key, label, fill) {
    var b = T.button("", "is-quiet bzt-toggle", function () { set(!unfolded[key]); }, { "data-key": "fold:" + key, "aria-controls": "bzt-body-" + key });
    var body = T.el("div", "bzt-body", { id: "bzt-body-" + key });
    b.appendChild(T.words("span", "", label));
    b.appendChild(arrow());
    function set(on) {
      unfolded[key] = on;
      b.setAttribute("aria-expanded", on ? "true" : "false");
      body.hidden = !on;
      body.textContent = "";
      if (on) fill(body, function () { set(false); });
    }
    set(!!unfolded[key]);
    return { button: b, body: body };
  }
  function foldedPart(key, label, fill) {
    var s = T.el("section", "bzt-part", { "aria-label": label }), h = T.el("h3", "bzt-h"), f = folded(key, label, fill);
    h.appendChild(f.button);
    s.appendChild(h);
    s.appendChild(f.body);
    return s;
  }

  // ── the question under a trade ───────────────────────────────────────────
  function shutPanel(back) {
    if (!panel) return;
    var p = panel;
    panel = null;
    p.node.remove();
    p.button.setAttribute("aria-expanded", "false");
    if (back) p.button.focus({ preventScroll: true });
  }
  // The window's own Esc listens on the document and closes the whole window; an open question closes first.
  window.addEventListener("keydown", function (e) {
    if (e.key !== "Escape" || e.defaultPrevented || !panel || !panel.card.isConnected || !panel.card.contains(e.target)) return;
    e.preventDefault();
    shutPanel(true);
  }, true);
  function openPanel(card, button, fill) {
    var again = panel && panel.button === button;
    shutPanel(again);
    if (again) return;
    var node = T.el("div", "bzx-sure bzt-panel", { "data-open": "1", id: button.getAttribute("aria-controls") });
    panel = { node: node, card: card, button: button };
    fill(node);
    card.appendChild(node);
    button.setAttribute("aria-expanded", "true");
    var first = node.querySelector("input, button");
    if (first) first.focus({ preventScroll: true });
    if (node.scrollIntoView) node.scrollIntoView({ block: "nearest" });
  }
  // Pick one: real radio buttons, so the arrow keys work and a screen reader says how many there are.
  function pickOne(cls, title, name, options) {
    var group = T.el("div", cls, { role: "radiogroup", "aria-label": title });
    options.forEach(function (o) {
      var l = T.el("label", "bzt-pick");
      l.appendChild(T.el("input", "", { type: "radio", name: name, value: o[0], "data-key": name + ":" + o[0] }));
      l.appendChild(T.words("span", "", o[1]));
      if (o[2]) l.appendChild(T.words("span", "bzx-sr", o[2]));
      group.appendChild(l);
    });
    return group;
  }
  function picked(group) { var i = group.querySelector("input:checked"); return i ? i.value : null; }

  function send(card, t, step, body, said) {
    if (card.getAttribute("aria-busy") === "true") return;
    card.setAttribute("aria-busy", "true");
    T.data().trade(t.id, step, body).then(function (r) {
      card.removeAttribute("aria-busy");
      if (r.ok) { panel = null; T.say(said); return T.reload(); }
      T.say(r.error, true);
      if (r.status === 404 || r.status === 409) T.reload();      // it changed meanwhile: show how it is now
    });
  }
  function goodPanel(card, t) {
    return function (node) {
      node.appendChild(T.words("p", "", !t.honey ? "It was free, so no honey moves. This finishes the trade."
        : "The honey then goes to the maker: " + amt(maker(t)) + " to them" + (cut(t) ? ", " + cut(t) + " to BeeZilla." : ".")));
      node.appendChild(T.words("p", "bzt-ask", "How good is it? You can skip this."));
      var stars = pickOne("bz-fold bzt-stars", "How good is it, from 1 to 5", "stars:" + t.id, STARS.map(function (w, i) { return [String(i + 1), String(i + 1), ", " + w]; }));
      node.appendChild(stars);
      node.appendChild(T.words("p", "bzx-hint", "1 is poor, 5 is great."));
      var said = t.honey ? "Done. " + amt(maker(t)) + " went to the maker" + (cut(t) ? " and " + cut(t) + " to BeeZilla." : ".") : "Done. This trade is finished.";
      node.appendChild(T.fold("Finish: " + t.title, [
        T.button("Finish", "is-yes", function () {
          var n = picked(stars);
          if (!n) { T.say("Pick a number from 1 to 5, or press Skip rating.", true); stars.querySelector("input").focus({ preventScroll: true }); return; }
          send(card, t, "accept", { stars: Number(n) }, said);
        }, { "data-key": t.id + ":finish" }),
        T.button("Skip rating", "", function () { send(card, t, "accept", {}, said); }, { "data-key": t.id + ":skip" }),
        T.button("Not now", "", function () { shutPanel(true); }, { "data-key": t.id + ":good-notnow" }),
      ]));
    };
  }
  function backPanel(card, t) {
    return function (node) {
      node.appendChild(T.words("p", "", "What\u2019s wrong with it?" + (t.honey ? " Your " + amt(t.honey) + " comes back to you." : "")));
      var why = pickOne("bzt-why", "What\u2019s wrong with it", "why:" + t.id, REASONS);
      node.appendChild(why);
      node.appendChild(T.fold("Send it back: " + t.title, [
        T.button("Send it back", "is-yes", function () {
          var r = picked(why);
          if (!r) { T.say("Pick what\u2019s wrong with it first.", true); why.querySelector("input").focus({ preventScroll: true }); return; }
          send(card, t, "return", { reason: r }, "Sent back." + (t.honey ? " Your " + amt(t.honey) + " came back to you." : ""));
        }, { "data-key": t.id + ":sendback" }),
        T.button("Not now", "", function () { shutPanel(true); }, { "data-key": t.id + ":back-notnow" }),
      ]));
    };
  }

  // ── one trade ────────────────────────────────────────────────────────────
  // What the person gets for it, or what it costs them, split out.
  function price(t) {
    if (!t.honey) return para("bzt-meta", T.honey(0));
    if (t.selling) return para("bzt-meta", T.honey(t.honey), ": " + maker(t) + " to you" + (cut(t) ? ", " + cut(t) + " to BeeZilla" : ""));
    return para("bzt-meta", T.honey(t.honey), ": " + maker(t) + " to the maker" + (cut(t) ? ", " + cut(t) + " to BeeZilla" : ""));
  }
  function delivery(d, id) {
    var box = T.el("div", "bzt-came"), n = Array.isArray(d.pieces) ? d.pieces.length : d.pieces;
    box.appendChild(T.words("p", "bzt-came-h", "What came" + (n ? ": " + n + (n === 1 ? " piece" : " pieces") : "")));
    if (Array.isArray(d.pieces) && n) box.appendChild(some(d.pieces, 3, "pieces:" + id, "pieces", function (p) { return T.words("li", "", p); }));
    else if (d.title) box.appendChild(T.words("p", "", d.title));
    if (d.note) box.appendChild(T.words("p", "bzx-hint", d.note));
    return box;
  }
  function yours(x) {
    var li = T.el("li", "bzt-card"), t = x.trade, a = x.ask;
    li.appendChild(T.words("h4", "", a ? a.line : t.title));
    if (a) {
      var risk = para("bzt-meta", "Risk " + a.risk + " of 10");
      risk.appendChild(T.words("span", "bzx-sr", T.data().safestIsOne ? ". 10 is the riskiest." : ". 1 is the riskiest."));
      li.appendChild(risk);
      li.appendChild(T.words("p", "", a.words));
      if (t && t.split) li.appendChild(price(t));
      li.appendChild(T.answers({ key: "ask:" + a.id, canBeGeneral: a.canBeGeneral, limit: a.category === "hive_buy", byNumber: a.category === "hive_work", about: a.line,
        answer: function (what, limitHoney) { return T.data().answerAsk(a.id, what, limitHoney); } }));
      return li;
    }
    li.appendChild(T.words("p", "bzt-meta", (t.selling ? "You\u2019re making this for " : "Made for you by ") + T.who(t.who)));
    li.appendChild(price(t));
    if (t.selling && t.state === "making") {
      if (t.days) li.appendChild(T.words("p", "", "They expect it within " + t.days + (t.days === 1 ? " day." : " days.")));
      li.appendChild(T.button("Hand it over", "is-yes", function () { send(li, t, "deliver", {}, "Handed over. Now it\u2019s their turn to look at it."); }, { "data-key": t.id + ":deliver", "aria-label": "Hand it over: " + t.title }));
    } else if (!t.selling && t.state === "delivered") {
      if (t.delivery) li.appendChild(delivery(t.delivery, t.id));
      var open = function (what, label, cls, fill) {
        return T.button(label, cls, function (b) { openPanel(li, b, fill(li, t)); }, { "data-key": t.id + ":" + what, "aria-expanded": "false", "aria-controls": "bzt-q-" + what + "-" + t.id, "aria-label": label + ": " + t.title });
      };
      li.appendChild(T.fold("Your answer: " + t.title, [open("good", "Looks good", "is-yes", goodPanel), open("back", "Send it back", "", backPanel)]));
    } else li.appendChild(T.words("p", "", "BeeZilla will ask you about this one in a moment."));
    return li;
  }
  function steps(t) {
    var ol = T.el("ol", "bz-fold bzt-steps", { role: "list", "aria-label": "Where this trade is" }), at = AT[t.state];
    STEPS.forEach(function (label, i) {
      var li = T.el("li", i < at ? "is-past" : i === at ? "is-now" : "", { "aria-current": i === at ? "step" : null });
      li.appendChild(T.words("span", "", label));
      ol.appendChild(li);
    });
    return ol;
  }
  function turnWords(t) {
    if (t.paused) return "Paused while Lockdown is on.";
    return "Waiting for them" + (t.state === "agreeing" ? " to say yes" : t.state === "making" ? " to finish it" : t.state === "delivered" ? " to look at it" : "") + ".";
  }
  function underWay(t) {
    var li = T.el("li", "bzt-way"), aside = t.state === "making" || t.state === "delivered";
    li.appendChild(T.words("h4", "", t.title));
    li.appendChild(para("bzt-meta", (t.selling ? "For " : "From ") + T.who(t.who) + ". ", T.honey(t.honey), !t.honey ? "" : aside ? " is set aside." : " once you both agree."));
    li.appendChild(steps(t));
    li.appendChild(T.words("p", "bzt-turn", turnWords(t)));
    return li;
  }
  function finished(t) {
    var li = T.el("li", "bzt-line"), what, honey = null;
    if (t.state === "done") {
      what = "Done" + (t.stars ? (t.selling ? ", they gave it " : ", you gave it ") + t.stars + " of 5" : "");
      honey = para("bzt-end", T.honey(t.selling ? maker(t) : t.honey), t.selling && t.honey ? " to you" : "");
    } else {
      var back = t.state === "returned";
      what = !t.why ? (back ? "Sent back" : "Called off") : (back ? /back/i : /called off/i).test(t.why) ? t.why : (back ? "Sent back. " : "Called off. ") + t.why;
      honey = back && t.honey && !t.selling ? para("bzt-end", T.honey(t.honey), " came back") : para("bzt-end", "No honey moved");
    }
    li.appendChild(T.words("b", "", t.title));
    li.appendChild(T.words("span", "bzt-what", what));
    li.appendChild(honey);
    return li;
  }

  // ── what BeeZilla did, and the honey ─────────────────────────────────────
  function note(n) {
    var li = T.el("li", "bzt-line");
    li.appendChild(T.words("span", "", n.line));
    if (n.at) li.appendChild(T.words("time", "bzt-end", T.day(n.at)));
    return li;
  }
  function honeyLine(l) {
    var li = T.el("li", "bzt-line"), end = para("bzt-end", (l.delta < 0 ? "\u2212" : "+") + Math.abs(l.delta).toLocaleString());
    end.appendChild(T.words("span", "bzx-sr", trial() ? " trial honey" : " honey"));
    li.appendChild(T.words("span", "", l.why));
    li.appendChild(T.words("span", "bzt-what", T.day(l.at)));
    li.appendChild(end);
    return li;
  }
  function honeyPart() {
    var s = section("honey", "Your honey");
    if (M.honey !== null) s.appendChild(para("bzt-sum", T.honey(M.honey), " to use", M.held ? ", " : "", M.held ? T.honey(M.held) : null, M.held ? " set aside for trades" : ""));
    if (trial()) s.appendChild(T.words("p", "bzx-hint", "This is practice: the people and the honey are made up, and no real money is in it."));
    var f = folded("honey", "Where it came from and went", function (body, shut) {
      function draw() {
        body.textContent = "";
        body.appendChild(lines.length ? some(lines, LIST, "lines", "lines", honeyLine) : T.words("p", "bzx-hint", "Nothing has moved yet."));
      }
      if (lines) draw(); else body.appendChild(T.words("p", "bzx-hint", "Loading\u2026"));
      T.data().honeyLines().then(function (r) {
        if (!body.isConnected || body.hidden) return;
        if (r.ok) { if (JSON.stringify(r.lines) !== JSON.stringify(lines) || !body.querySelector("ul")) { lines = r.lines; T.keep(body, draw); } return; }
        if (!lines) { shut(); T.say(r.error, true); }
      });
    });
    s.appendChild(f.button);
    s.appendChild(f.body);
    return s;
  }

  // ── the view ─────────────────────────────────────────────────────────────
  function build() { lines = null; panel = null; }
  function paint(box, market, tools) {
    T = tools; M = market; panel = null;
    var over = { done: 1, returned: 1, called_off: 1 }, asked = {}, turn = [], way = [], ended = [];
    market.asks.forEach(function (a) { if (a.tradeId) asked[a.tradeId] = a; });
    market.trades.forEach(function (t) {
      var a = asked[t.id];
      delete asked[t.id];
      if (over[t.state]) ended.push(t);
      else if (!t.paused && (a || t.turn === "you")) turn.push({ trade: t, ask: a });
      else way.push(t);
    });
    market.asks.forEach(function (a) { if (asked[a.tradeId] === a) turn.push({ trade: null, ask: a }); });
    // Six things at first: the folded parts are one each, and the open trades share what is left.
    var room = FIRST_VIEW - 1 - (ended.length ? 1 : 0) - (market.notes.length ? 1 : 0);
    var wayFirst = way.length ? Math.max(1, room - turn.length) : 0;

    box.textContent = "";
    if (!turn.length && !way.length && !ended.length && !market.notes.length) box.appendChild(T.words("p", "bzx-none", "Nothing here yet. When you say yes to an offer, you can follow it here until it\u2019s done."));
    if (turn.length) {
      var s = section("turn", "Your turn");
      s.appendChild(some(turn, Math.max(1, room - Math.min(way.length, wayFirst)), "turn", "waiting for you", yours));
      box.appendChild(s);
    }
    if (way.length) {
      var w = section("way", "Under way");
      w.appendChild(some(way, wayFirst, "way", "under way", underWay));
      box.appendChild(w);
    }
    if (ended.length) box.appendChild(foldedPart("ended", "Finished (" + ended.length + ")", function (body) { body.appendChild(some(ended, LIST, "endedAll", "finished trades", finished)); }));
    if (market.notes.length) box.appendChild(foldedPart("notes", "What BeeZilla did for you (" + market.notes.length + ")", function (body) {
      body.appendChild(some(market.notes, LIST, "notesAll", "things she did", note));
      var a = T.words("a", "bzx-btn bzt-link", "Change what she may do");
      a.href = "/buzzy/approvals";
      a.setAttribute("data-key", "approvals");
      body.appendChild(a);
    }));
    box.appendChild(honeyPart());
  }

  window.BeeZillaHive.addView("trades", { label: "Trades", order: 2, build: build, paint: paint });
})();
