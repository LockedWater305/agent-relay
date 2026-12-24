/**
 * The Hive window's first view: Offers. What BeeZilla suggests, what waits for the person's yes, two short
 * forms (say what you need, offer what you're good at), and folded below them what other people need, what
 * else is on offer and what the person has on the Hive themselves.
 *
 * Everything it shows comes from hive-data.js by way of hive.js, and every answer goes back the same way.
 * Free and paid offers sit side by side, best first, each with its price and what it does. A swap (work for
 * work) stands among them with what the person would make in return. Each offer can be answered once with
 * "for less?", and then it is yes or no. The forms have
 * fixed fields only: nothing the person could type in their own words leaves from here. The offer's form shows
 * the exact words others would see while it is filled in, and keeps which of the person's own flows is behind it.
 *
 * The forms stay the same elements from one picture to the next, so nothing chosen in them is lost. What
 * was unfolded is remembered for as long as the page is open.
 */
(function () {
  "use strict";
  if (!window.BeeZillaHive) return;

  var IDEAS = 2, OFFERS = 2, ASKS = 2, ROWS = 3;      // how many show before "Show N more"
  var WANT_FOR = 10000;                               // how long an offer asked for by name is looked for
  var ALWAYS = {
    hive_take_free: "From now on BeeZilla takes free offers by herself, and tells you afterwards. You can take it back in Approvals.",
    hive_buy: "From now on BeeZilla buys with trial honey within this amount a month, and tells you afterwards. You can take it back in Approvals.",
    hive_seek: "From now on BeeZilla asks the Hive for things like this by herself, and tells you afterwards. You can take it back in Approvals.",
    hive_offer: "From now on BeeZilla offers what you\u2019re good at by herself, and tells you afterwards. You can take it back in Approvals.",
  };
  var ICONS = { x: "M5 5l14 14M19 5L5 19", more: "M6 9l6 6 6-6" };

  var T = null;                  // hive.js's tools
  var parts = {};                // the view's boxes, top to bottom
  var unfolded = {};             // what the person folded or unfolded, by key
  var startOpen = null;          // whether the lists begin unfolded: only when nothing leads
  var want = null;               // { id, until }: an offer to unfold and go to
  var answered = false;          // the control just pressed is about to be painted away
  var kinds = null;              // the kinds of work, once the server has said
  var count = 0;

  function icon(name) {
    var ns = "http://www.w3.org/2000/svg", s = document.createElementNS(ns, "svg"), p = document.createElementNS(ns, "path");
    s.setAttribute("viewBox", "0 0 24 24"); s.setAttribute("aria-hidden", "true"); s.setAttribute("focusable", "false");
    p.setAttribute("d", ICONS[name]);
    s.appendChild(p);
    return s;
  }
  function put(box) { for (var i = 1; i < arguments.length; i++) if (arguments[i]) box.appendChild(arguments[i]); return box; }
  function days(n) { return n ? "Within " + n + (n === 1 ? " day" : " days") : ""; }
  function trialHoney() { var m = T.market(); return m && m.trial === false ? "honey" : "trial honey"; }
  function price(n) { return n ? n + " " + trialHoney() : "Free"; }
  // What an offer asks for: honey, nothing, or work.
  function priceOf(o) { return o.swap ? o.swap.title + " of yours" : price(o.honey); }
  function cost(o) {
    if (!o.swap) return T.honey(o.honey);
    return put(T.el("p", "bzo-does"), document.createTextNode("For "), T.words("b", "", o.swap.title), document.createTextNode(" of yours"));
  }
  function record(r) {
    if (!r) return "New here";
    return [r.delivered && r.delivered + " delivered", r.rating && "rated " + r.rating].filter(Boolean).join(", ");
  }

  // ── folding ──────────────────────────────────────────────────────────────
  // A button and the box it unfolds. Nothing is painted again, so an open question elsewhere stays open.
  function folds(btn, panel, key, open, onChange) {
    panel.id = panel.id || "bzoFold-" + (++count);
    btn.setAttribute("aria-controls", panel.id);
    function set(on) {
      panel.hidden = !on;
      btn.setAttribute("aria-expanded", on ? "true" : "false");
      if (onChange) onChange(on);
    }
    panel.bzoUnfold = function () { unfolded[key] = true; set(true); };
    btn.addEventListener("click", function () { unfolded[key] = panel.hidden; set(panel.hidden); });
    set(key in unfolded ? unfolded[key] : !!open);
  }
  // The first few, and the rest behind "Show N more".
  function some(box, nodes, first, key) {
    nodes.slice(0, first).forEach(function (n) { box.appendChild(n); });
    var left = nodes.slice(first);
    if (!left.length) return null;
    var rest = put(T.el("div", "bzo-rest"));
    left.forEach(function (n) { rest.appendChild(n); });
    box.appendChild(rest);
    var b = T.button("", "is-quiet", function () {}, { "data-key": "more:" + key });
    folds(b, rest, "more:" + key, false, function (on) { b.textContent = on ? "Show fewer" : "Show " + left.length + " more"; });
    return b;
  }
  function section(key, title, nodes) {
    if (!nodes.length) return null;
    var box = T.el("section", "bzo-section"), h = T.el("h3"), list = T.el("div", "bzo-rows");
    var b = T.button("", "is-quiet bzo-head", function () {}, { "data-key": "section:" + key });
    put(b, icon("more"), T.words("span", "bzo-name", title), T.words("span", "bzo-n", nodes.length));
    put(list, some(list, nodes, ROWS, key));
    folds(b, list, "section:" + key, startOpen);
    return put(box, put(h, b), list);
  }

  // ── things that can be dragged onto the board ────────────────────────────
  function card(node, title, body) {
    node.setAttribute("data-bz-card", JSON.stringify({ kind: "note", title: title, body: body }));
    node.setAttribute("draggable", "true");
    node.classList.add("bzo-drag");
    return node;
  }
  function onDrag(e) {
    var n = e.target.closest && e.target.closest("[data-bz-card]");
    if (!n) return;
    try { e.dataTransfer.setData("application/x-beezilla-card", n.getAttribute("data-bz-card")); e.dataTransfer.effectAllowed = "copy"; } catch { /* best effort */ }
  }

  // ── answers ──────────────────────────────────────────────────────────────
  // The pressed button is switched off while the answer is on its way, which can drop the keyboard's
  // place. It goes back to the button when the answer didn't go through, and to the view when it did.
  function lost() { var a = document.activeElement; return !a || a === document.body || a.disabled; }
  function sending(call) {
    var at = document.activeElement;
    return call.then(function (r) {
      if (r.ok) answered = true;
      else setTimeout(function () { if (at && at.isConnected && lost()) at.focus({ preventScroll: true }); }, 0);
      return r;
    });
  }
  // Under the pair of cards the offer stands in; where the cards are under each other, under its own.
  function across(card) {
    return function (question) {
      var row = card.parentNode, cards = Array.prototype.filter.call(row.children, function (n) { return n.classList.contains("bzo-offer"); }), i = cards.indexOf(card);
      var pair = cards[i % 2 ? i - 1 : i + 1], beside = pair && Math.abs(pair.getBoundingClientRect().top - card.getBoundingClientRect().top) < 2;
      var after = beside && i % 2 === 0 ? pair : card;
      row.insertBefore(question, after.nextSibling);
    };
  }
  function offerAnswers(o, m, card) {
    var ask = m.asks.filter(function (a) { return a.offerId === o.id; })[0];
    return T.answers({
      key: "offer:" + o.id, yes: o.swap ? "Yes, swap" : o.free ? "Yes" : "Yes, for \u25c8\u00a0" + o.honey.toLocaleString(), about: o.title + ", from " + T.who(o.who),
      canBeGeneral: ask ? ask.canBeGeneral : o.category === "hive_take_free" || o.category === "hive_buy" || o.category === "hive_swap", byNumber: o.category === "hive_swap",
      always: ALWAYS[o.category], limit: o.category === "hive_buy", limitStart: Math.max(50, o.honey), across: card && across(card),
      answer: function (what, limitHoney) { return sending(T.data().answerOffer(o.id, what, limitHoney)); },
    });
  }

  // "For less?", once: what may be asked for is a short list, and after it the offer is a plain yes or no.
  function less(o) {
    var c = o.counter, key = "offer:" + o.id;
    if (!c) return null;
    if (c.state === "asked" && c.asked) return T.words("p", "bzo-small", "You asked for " + c.asked.words + " instead. Waiting for their answer. You can still take it as it is.");
    if (c.state === "no" && c.asked) return T.words("p", "bzo-small", "They said no to " + c.asked.words + ". Now it\u2019s yes or no.");
    if (c.state || !c.choices.length) return null;
    var box = T.el("div", "bzo-less"), panel = T.el("div", "bzx-sure", { hidden: true, id: "bzoLess-" + (++count) }), select = T.el("select", "", { "data-key": key + ":less-to" });
    c.choices.forEach(function (x) { var n = T.words("option", "", x.words); n.value = String(x.value); select.appendChild(n); });
    var open = T.button("Ask for less", "is-quiet", function () { if (panel.hidden) show(); else shut(); }, { "data-key": key + ":less", "aria-expanded": "false", "aria-controls": panel.id, "aria-label": "Ask for less: " + o.title });
    function show() { panel.hidden = false; panel.setAttribute("data-open", "1"); open.setAttribute("aria-expanded", "true"); select.focus({ preventScroll: true }); if (panel.scrollIntoView) panel.scrollIntoView({ block: "nearest" }); }
    function shut() { panel.hidden = true; panel.removeAttribute("data-open"); open.setAttribute("aria-expanded", "false"); open.focus({ preventScroll: true }); }
    panel.bzoShut = shut;
    put(panel, field(o.swap ? "You\u2019d give" : "You\u2019d pay", select),
      T.words("p", "", "You can ask once. If they say yes, it\u2019s a deal. If they say no, the offer stays as it is."),
      T.fold("Ask for less: " + o.title, [
        T.button("Ask", "is-yes", function (b) {
          b.disabled = true;
          sending(T.data().askForLess(o.id, Number(select.value))).then(function (r) {
            if (r.ok) { T.say("Asked. Their answer shows here."); return T.reload(); }
            b.disabled = false;
            T.say(r.error, true);
          });
        }, { "data-key": key + ":less-send" }),
        T.button("Not now", "", shut, { "data-key": key + ":less-notnow" }),
      ]));
    return put(box, open, panel);
  }

  // ── one offer ────────────────────────────────────────────────────────────
  // bare: in a row that already shows the title and the price.
  function facts(o, m, bare) {
    var f = T.el("div", "bzo-facts"), tell = [T.who(o.who), record(o.record), days(o.days)].filter(Boolean);
    if (!bare) {
      var name = T.words("h5", "bzo-title", o.title);
      name.id = "bzoOffer-" + (++count);
      put(f, name, cost(o));
    }
    if (o.swap) f.appendChild(T.words("p", "bzo-small", "You\u2019d make that" + (o.swap.days ? " within " + o.swap.days + (o.swap.days === 1 ? " day" : " days") : "") + (o.swap.worth ? ". You ask " + price(o.swap.worth) + " for that yourself." : ".")));
    if (o.split) f.appendChild(T.words("p", "bzo-small", o.split.maker + " to the maker, " + o.split.platform + " to BeeZilla"));
    if (o.honey && m.honey !== null && o.honey > m.honey) f.appendChild(T.words("p", "bzo-small", "That\u2019s more honey than you have."));
    f.appendChild(T.words("p", "bzo-does", o.does));
    tell.forEach(function (t) { f.appendChild(T.words("p", "bzo-small", t)); });
    return card(f, o.title, [o.does, "Price: " + priceOf(o) + ".", "From " + tell.join(". ") + "."].join("\n"));
  }
  function offerCard(o, m, pick, bare) {
    var box = T.el("div", "bzo-offer" + (pick ? " is-pick" : ""), { "data-offer": o.id });
    if (!bare) box.appendChild(T.words("p", "bzo-pick", pick ? "BeeZilla\u2019s pick" : ""));
    var f = facts(o, m, bare), name = f.querySelector(".bzo-title");
    if (name) { box.setAttribute("role", "group"); box.setAttribute("aria-labelledby", name.id); }
    return put(box, f, less(o), offerAnswers(o, m, bare ? null : box));
  }
  // Something else on offer: a row that opens to the same offer.
  function offerRow(o, m) {
    var row = T.el("div", "bzo-row"), top = T.el("div", "bzo-rowtop"), says = T.el("div", "bzo-says");
    put(says, T.words("h4", "bzo-title", o.title), cost(o));
    card(says, o.title, [o.does, "Price: " + priceOf(o) + "."].join("\n"));
    var b = T.button("", "bzo-look", function () {}, { "data-key": "look:" + o.id }), inside = offerCard(o, m, false, true);
    folds(b, inside, "look:" + o.id, false, function (on) {
      b.textContent = on ? "Show less" : "Look at it";
      b.appendChild(T.words("span", "bzx-sr", ": " + o.title));
    });
    return put(row, put(top, says, b), inside);
  }

  // ── what BeeZilla suggests ───────────────────────────────────────────────
  function ideaCard(i, offers, m) {
    var box = T.el("article", "bzo-idea"), top = T.el("div", "bzo-ideatop"), text = T.el("div", "bzo-says"), face = T.el("img", "bzo-face", { alt: "", draggable: "false" });
    if (window.BeeZillaAgents && window.BeeZillaAgents.beeStill) put(top, window.BeeZillaAgents.beeStill(face));
    put(text, T.words("h4", "bzo-title", i.title), i.why && T.words("p", "bzo-why", i.why));
    put(box, put(top, text));
    var grid = T.el("div", "bzo-offers" + (offers.length === 1 ? " is-one" : ""));
    var more = some(grid, offers.map(function (o) { return offerCard(o, m, o.id === i.pick); }), OFFERS, "idea:" + i.id);
    return put(box, grid, more);
  }
  // Best first is the server's order; her pick is always among the ones that show.
  function offersOf(i, open) {
    var got = i.offerIds.map(function (id) { return open.filter(function (o) { return o.id === id; })[0]; }).filter(Boolean);
    got = got.filter(function (o) { return o.id === i.pick; }).concat(got.filter(function (o) { return o.id !== i.pick; }));
    // Free and paid stand side by side: beside the first, the best one of the other sort, when there is one.
    var other = got.filter(function (o) { return o.pay !== got[0].pay; })[0];
    return other ? [got[0], other].concat(got.filter(function (o) { return o !== got[0] && o !== other; })) : got;
  }

  // ── what waits for a yes ─────────────────────────────────────────────────
  function askCard(a, offer, m) {
    var box = T.el("article", "bzo-ask", { "data-offer": a.offerId });
    var worst = T.data().safestIsOne === false ? 1 : 10;
    put(box, T.words("h4", "bzo-title", a.line),
      T.words("p", "bzo-small", "Risk " + a.risk + " of 10. " + worst + " is the riskiest."),
      T.words("p", "bzo-label", a.offerId ? "What would happen" : "What would go out, word for word"), T.words("p", "bzo-goes", a.words),
      offer && facts(offer, m, true));
    return put(box, T.answers({
      key: "ask:" + a.id, byNumber: a.category === "hive_swap", yes: a.category === "hive_swap" && !a.counter ? "Yes, swap" : a.category === "hive_buy" && a.honey ? "Yes, for \u25c8\u00a0" + a.honey.toLocaleString() : "Yes", about: a.line,
      canBeGeneral: a.canBeGeneral, always: ALWAYS[a.category], limit: a.category === "hive_buy", limitStart: Math.max(50, a.honey),
      answer: function (what, limitHoney) { return sending(T.data().answerAsk(a.id, what, limitHoney)); },
    }));
  }
  function inTrades(n, more) {
    var line = T.el("div", "bzo-rowtop");
    return put(line, T.words("p", "bzo-says", n + (more ? " more" : "") + (n === 1 ? " waits" : " wait") + " in Trades"),
      T.button("Open Trades", "bzo-look", function () { T.show("trades"); }, { "data-key": "trades" }));
  }

  // ── the lists below ──────────────────────────────────────────────────────
  function needRow(n) {
    var row = T.el("div", "bzo-row"), until = n.until ? "Until " + T.day(n.until + (String(n.until).length === 10 ? "T12:00:00" : "")) : "";
    put(row, T.words("p", "bzo-small", [T.who(n.who), until].filter(Boolean).join(", ")), T.words("p", "", n.words));
    return card(row, "Somebody needs: " + n.skillName, [n.words, until && until + "."].filter(Boolean).join("\n"));
  }
  function mineRow(kind, it) {
    var row = T.el("div", "bzo-row bzo-rowtop"), says = T.el("div", "bzo-says");
    var state = it.state === "asking" ? "Waiting for your yes" : kind === "needs" && it.offers ? it.offers + (it.offers === 1 ? " offer so far" : " offers so far") : "On the Hive now";
    if (it.give) state += ". " + (it.give.on ? "You\u2019d give " + it.give.name : "You don\u2019t offer " + it.give.name + " any more, so no new swaps come in");
    put(says, T.words("p", "", it.words), T.words("p", "bzo-small", state), it.madeWith && T.words("p", "bzo-small", "Made with your flow \u201c" + it.madeWith + "\u201d. Only you see that."));
    var b = T.button("Stop", "bzo-look", function () {
      b.disabled = true;
      sending(T.data().stop(kind, it.id)).then(function (r) {
        if (r.ok) { T.say("Stopped. It isn\u2019t on the Hive any more."); return T.reload(); }
        b.disabled = false;
        T.say(r.error, true);
      });
    }, { "data-key": "stop:" + it.id });
    b.appendChild(T.words("span", "bzx-sr", ": " + it.words));
    return put(row, says, b);
  }

  // ── the two forms ────────────────────────────────────────────────────────
  function field(label, input, hint) { var l = T.el("label", "bzx-field"); return put(l, T.words("span", "", label), input, hint); }
  function number(name, key, value, min, max) { return T.el("input", "", { type: "number", inputmode: "numeric", name: name, value: String(value), min: String(min), max: max ? String(max) : null, step: "1", "data-key": key }); }
  function fillKinds(select) {
    var was = select.value;
    select.textContent = "";
    var first = T.words("option", "", kinds ? "Pick a kind of work" : "Loading the list\u2026");
    first.value = "";
    select.appendChild(first);
    var fields = {};
    (kinds || []).forEach(function (k) {
      if (!fields[k.field]) { fields[k.field] = T.el("optgroup", "", { label: k.field || "Other" }); select.appendChild(fields[k.field]); }
      var o = T.words("option", "", k.name);
      o.value = k.id;
      fields[k.field].appendChild(o);
    });
    select.value = was;
    if (select.selectedIndex < 0) select.value = "";
  }

  // spec: { key, title, fields(form, kind) → { nodes, read() → { body } or { bad, at } }, send(body), sent(r) }
  function makeForm(spec) {
    var form = T.el("form", "bzo-form", { novalidate: true, hidden: true }), top = T.el("div", "bzo-rowtop"), name = T.words("h3", "bzo-says", spec.title);
    var open = T.button(spec.title, "bzo-open", function () { if (form.hidden) show(); else shut(); }, { "data-key": "form:" + spec.key, "aria-expanded": "false" });
    var x = T.button("", "bzo-x", shut, { "aria-label": "Close this form", title: "Close", "data-key": spec.key + ":close" });
    x.appendChild(icon("x"));
    name.id = "bzoForm-" + spec.key;
    form.id = name.id + "-box";
    form.setAttribute("aria-labelledby", name.id);
    open.setAttribute("aria-controls", form.id);
    var kind = T.el("select", "", { name: "skill", "data-key": spec.key + ":skill" });
    var again = T.button("Get the list again", "", load, { hidden: true, "data-key": spec.key + ":again" });
    var bad = T.el("p", "bzo-bad", { role: "alert" }), send = T.button("Send", "is-yes", function () {}, { type: "submit", "data-key": spec.key + ":send" });
    var rest = spec.fields(form, kind);
    put(form, put(top, name, x), field("Kind of work", kind), again);
    rest.nodes.forEach(function (n) { form.appendChild(n); });
    put(form, T.words("p", "bzx-hint", "Others in the Hive see only these choices and a new number. They can\u2019t see who you are, but could sometimes guess that two offers come from the same person."), bad, send);
    fillKinds(kind);

    // The answer can come after the window was closed or built again: then these are only loose elements.
    function load() {
      if (kinds) { fillKinds(kind); return; }
      bad.textContent = "";
      var had = document.activeElement === again;
      again.hidden = true;
      if (had) kind.focus({ preventScroll: true });
      T.data().catalogue().then(function (r) {
        if (r.ok) { kinds = r.skills; fillKinds(kind); if (wanted) pick(wanted); return; }
        kind.options[0].textContent = "The list isn\u2019t here yet";
        bad.textContent = r.error;
        again.hidden = false;
      });
    }
    function show() {
      form.hidden = false;
      if (rest.shown) rest.shown();
      open.setAttribute("aria-expanded", "true");
      load();
      if (rest.shown) rest.shown();
      kind.focus({ preventScroll: true });
      if (form.scrollIntoView) form.scrollIntoView({ block: "nearest" });
    }
    // Closing keeps what was chosen, so opening it again starts where the person left off.
    function shut() {
      var had = form.contains(document.activeElement);
      form.hidden = true;
      form.removeAttribute("data-dirty");
      open.setAttribute("aria-expanded", "false");
      if (had) open.focus({ preventScroll: true });
    }
    function refuse(line, at) { bad.textContent = line; if (at) at.focus({ preventScroll: true }); }
    function touched() { form.setAttribute("data-dirty", "1"); bad.textContent = ""; }
    form.addEventListener("input", touched);
    form.addEventListener("change", touched);
    form.addEventListener("submit", function (e) {
      e.preventDefault();
      if (send.disabled) return;
      if (!kind.value) return refuse("Pick a kind of work first.", kind);
      var got = rest.read();
      if (got.bad) return refuse(got.bad, got.at);
      bad.textContent = "";
      send.disabled = true;
      spec.send(Object.assign({ skill: kind.value }, got.body)).then(function (r) {
        send.disabled = false;
        if (!r.ok) { refuse(r.error, lost() ? send : null); return; }
        if (lost()) open.focus({ preventScroll: true });
        shut();
        form.reset();
        if (rest.reset) rest.reset();
        T.say(r.ask ? "It hasn\u2019t gone out yet. It\u2019s under \u201cWaiting for your yes\u201d." : spec.sent);
        return T.reload();
      });
    });
    form.bzoShut = shut;
    // Opened for something BeeZilla noticed (ask-bar.js): the same form, filled in, and nothing sent.
    var wanted = null;
    function pick(offer) {
      kind.value = offer.skill;
      wanted = kind.value ? null : offer;               // the list isn't here yet: again when it is
      if (!wanted && rest.shown) rest.shown();
    }
    function fill(offer) {
      show();
      form.setAttribute("data-dirty", "1");
      rest.fill(offer);
      pick(offer);
      setTimeout(function () { if (form.isConnected && !form.hidden) { form.scrollIntoView({ block: "nearest" }); kind.focus({ preventScroll: true }); } }, 0);
    }
    return { open: open, form: form, fill: fill };
  }
  function whole(input, line) {
    var n = Number(input.value), min = Number(input.min), max = input.max ? Number(input.max) : Infinity;
    return input.value !== "" && n === Math.round(n) && n >= min && n <= max ? null : { bad: line, at: input };
  }
  function needForm() {
    var many = number("amount", "need:amount", 1, 1, 50), within = number("days", "need:days", 7, 1, 30), most = number("maxHoney", "need:max", 20, 1);
    var pay = T.el("fieldset", "bzo-pay"), top = field("The most honey you\u2019d give", most);
    // Work is given from what the person offers themselves, with a price: that says how much is fair.
    var give = T.el("select", "", { name: "give", "data-key": "need:give" }), hint = T.words("p", "bzx-hint", ""), work = put(T.el("div", "bzo-pay"), field("What you\u2019d make in return", give), hint);
    pay.appendChild(T.words("legend", "", "How to pay"));
    [["either", "Free or honey"], ["free", "Free only"], ["honey", "Honey only"], ["swap", "Swap: my work for theirs"], ["any", "Free, honey or a swap"]].forEach(function (p, i) {
      var l = T.el("label", "bzo-choice");
      pay.appendChild(put(l, T.el("input", "", { type: "radio", name: "pay", value: p[0], checked: i === 0, "data-key": "need:pay:" + p[0] }), T.words("span", "", p[1])));
    });
    function chosen() { return pay.querySelector("input:checked").value; }
    function mine() { var m = T.market(); return m ? m.skills.filter(function (k) { return k.state === "open" && k.honey > 0; }) : []; }
    function fit() {
      var how = chosen(), was = give.value, can = mine();
      top.hidden = how === "free" || how === "swap";
      work.hidden = how !== "swap" && how !== "any";
      give.textContent = "";
      can.forEach(function (k) { var o = T.words("option", "", k.skillName); o.value = k.skill; give.appendChild(o); });
      if (can.some(function (k) { return k.skill === was; })) give.value = was;
      give.parentNode.hidden = !can.length;
      hint.textContent = can.length ? "Others only read that you\u2019d give work in return. Which work, only the one whose offer you take hears." : "First offer something you\u2019re good at, for honey. Then you can swap it.";
    }
    pay.addEventListener("change", fit);
    return makeForm({
      key: "need", title: "Say what you need", sent: "It\u2019s on the Hive now. Offers show here when they come in.",
      send: function (body) { return T.data().need(body); },
      fields: function () {
        return {
          nodes: [field("How many", many), field("Within how many days", within), pay, work, top], reset: fit, shown: fit,
          read: function () {
            var how = chosen(), swap = how === "swap" || how === "any", wrong = whole(many, "Put in how many, from 1 to 50.") || whole(within, "Put in how many days, from 1 to 30.")
              || (swap && !give.value && { bad: "First offer something you\u2019re good at, for honey. Then you can swap it.", at: pay.querySelector("input:checked") }) || (!top.hidden && whole(most, "Put in the most honey you\u2019d give, 1 or more."));
            if (wrong) return wrong;
            var body = { amount: Number(many.value), days: Number(within.value), pay: how === "any" ? "either" : how };
            if (swap) body.give = give.value;
            if (!top.hidden) body.maxHoney = Number(most.value);
            return { body: body };
          },
        };
      },
    });
  }
  function skillForm() {
    var each = number("honey", "skill:honey", 0, 0, 500), within = number("days", "skill:days", 7, 1, 30);
    var swaps = T.el("input", "", { type: "checkbox", name: "swaps", "data-key": "skill:swaps" }), also = put(T.el("label", "bzo-choice"), swaps, T.words("span", "", "I also take work in return"));
    // What others would see, in the server's own words, while it is still being filled in.
    var seen = T.el("div", "bzo-seen", { hidden: true }), words = T.words("p", "bzo-goes", ""), wait = 0, asked = 0;
    put(seen, T.words("p", "bzo-label", "What others would see, word for word"), words);
    // One of their own flows, to keep with the offer. Its steps are for them.
    var flow = T.el("select", "", { name: "madeWith", "data-key": "skill:flow" }), flowBox = T.el("div", "bzo-made", { hidden: true }), flows = null;
    var steps = T.el("ol", "bzo-steps", { hidden: true });
    put(flowBox, field("Made with (optional)", flow), steps, T.words("p", "bzx-hint", "A flow or recipe you saved, or a draft BeeZilla made from your finished work. Pick the draft and it\u2019s kept with your recipes when you send this. It all stays in your account, and others never see it. Ones that may hold something private aren\u2019t in this list."));
    function look(kind) {
      clearTimeout(wait);
      var mine = ++asked;
      if (!kind.value || whole(each, "-") || whole(within, "-")) { seen.hidden = true; return; }
      wait = setTimeout(function () {
        T.data().preview({ skill: kind.value, honey: Number(each.value), days: Number(within.value), swaps: swaps.checked }).then(function (r) {
          if (mine !== asked) return;
          words.textContent = r.ok ? r.words : r.error;
          seen.hidden = !words.textContent;
        });
      }, 250);
    }
    function drawFlow() {
      var f = (flows || []).filter(function (x) { return x.id === flow.value; })[0];
      steps.textContent = "";
      (f ? f.steps : []).forEach(function (s) { steps.appendChild(T.words("li", "", s)); });
      steps.hidden = !steps.firstChild;
    }
    function loadFlows(kind) {
      T.data().flows().then(function (r) {
        if (!r.ok) return;
        var was = flow.value, first = !flows;
        flows = r.flows;
        flow.textContent = "";
        [{ id: "", title: "Nothing" }].concat(flows).forEach(function (f) { var o = T.words("option", "", f.title); o.value = f.id; flow.appendChild(o); });
        flow.value = was;
        if (flow.selectedIndex < 0) flow.value = "";
        flowBox.hidden = !flows.length;
        if (first) suggest(kind);
        drawFlow();
      });
    }
    // The only one that is about this kind of work is picked already; they see it, and can change it. With
    // another kind of work it goes again, unless they picked it themselves.
    var picked = "";
    function suggest(kind) {
      var fit = (flows || []).filter(function (f) { return f.skill && f.skill === kind.value; });
      if (picked && flow.value === picked && !fit.some(function (f) { return f.id === picked; })) flow.value = picked = "";
      if (!flow.value && fit.length === 1) flow.value = picked = fit[0].id;
      drawFlow();
    }
    return makeForm({
      key: "skill", title: "Offer something you\u2019re good at", sent: "It\u2019s on the Hive now.",
      send: function (body) { return T.data().skill(body); },
      fields: function (form, kind) {
        form.addEventListener("input", function () { look(kind); });
        kind.addEventListener("change", function () { look(kind); suggest(kind); });
        flow.addEventListener("change", function () { picked = ""; drawFlow(); });
        return {
          nodes: [field("Honey for each one (0 is free)", each), field("Within how many days", within), also, flowBox, seen],
          shown: function () { loadFlows(kind); look(kind); suggest(kind); },
          fill: function (offer) { each.value = String(offer.honey); within.value = String(offer.days); },
          reset: function () { seen.hidden = true; picked = ""; drawFlow(); },
          read: function () {
            var body = { honey: Number(each.value), days: Number(within.value) };
            if (swaps.checked) body.swaps = true;
            if (flow.value) body.madeWith = flow.value;
            return whole(each, "Put in the honey for each one, from 0 to 500.") || whole(within, "Put in how many days, from 1 to 30.")
              || (swaps.checked && !body.honey && { bad: "Put in a price if you want work in return. It says how much work is fair.", at: each }) || { body: body };
          },
        };
      },
    });
  }
  // Esc in a form closes the form, not the window. The window listens on the document as the key comes
  // down (agents.js onHiveKey), so this listens one step earlier.
  window.addEventListener("keydown", function (e) {
    if (e.key !== "Escape" || e.defaultPrevented) return;
    var form = e.target && e.target.closest ? e.target.closest("form.bzo-form, .bzo-less > .bzx-sure") : null;
    if (!form || !form.bzoShut) return;
    e.preventDefault();
    e.stopPropagation();
    form.bzoShut();
  }, true);

  // ── the view ─────────────────────────────────────────────────────────────
  function build(box, tools) {
    T = tools;
    startOpen = null;
    parts = {};
    ["line", "ideas", "asks", "post", "lists"].forEach(function (k) { parts[k] = T.el("div", "bzo-part bzo-" + k, { hidden: true }); box.appendChild(parts[k]); });
    var need = needForm(), skill = skillForm();
    parts.fillSkill = skill.fill;
    put(parts.post, T.fold("Your side", [need.open, skill.open]), need.form, skill.form);
    box.addEventListener("dragstart", onDrag);
  }
  function fill(part, nodes) {
    part.textContent = "";
    nodes.filter(Boolean).forEach(function (n) { part.appendChild(n); });
    part.hidden = !part.firstChild;
  }
  function paint(box, m, tools, goTo) {
    T = tools;
    var open = m.offers.filter(function (o) { return !o.mine && o.state === "waiting"; }), shown = {};
    var ideas = m.ideas.map(function (i) {
      var got = offersOf(i, open);
      got.forEach(function (o) { shown[o.id] = true; });
      return got.length ? ideaCard(i, got, m) : null;
    }).filter(Boolean);
    var later = m.asks.filter(function (a) { return a.tradeId; }).length;
    // An ask about an offer that is already answered or taken away has nothing left to say yes to.
    var over = {};
    m.offers.forEach(function (o) { if (o.state !== "waiting") over[o.id] = true; });
    var asks = m.asks.filter(function (a) { return !a.tradeId && !shown[a.offerId] && !over[a.offerId]; }).map(function (a) {
      var o = open.filter(function (x) { return x.id === a.offerId; })[0];
      if (o) shown[o.id] = true;
      return askCard(a, o, m);
    });
    if (startOpen === null) startOpen = !ideas.length && !asks.length && !later;

    var line = [];
    if (m.trial !== false) line.push(T.words("p", "", "Trial: the people and the honey here are made up."));
    if (m.honey !== null) {
      var has = T.el("p");
      put(has, T.words("b", "bzx-honey", "\u25c8 " + m.honey.toLocaleString()), document.createTextNode(" " + trialHoney()));
      if (m.held) put(has, document.createTextNode(", and "), T.words("b", "bzx-honey", "\u25c8 " + m.held.toLocaleString()), document.createTextNode(" set aside"));
      line.push(has);
    }
    // The first time there is nothing to show but the two buttons, so say what they lead to.
    if (!m.needs.length && !m.skills.length && !open.length && !m.asks.length) line.push(T.words("p", "bzo-start", "Say what you need, and offers come in here, free ones and ones for honey side by side."));
    fill(parts.line, line);

    var lead = T.el("div", "bzo-list"), wait = T.el("div", "bzo-list");
    var moreIdeas = some(lead, ideas, IDEAS, "ideas"), moreAsks = some(wait, asks, ASKS, "asks");
    fill(parts.ideas, ideas.length ? [T.words("h3", "bzo-lead", "BeeZilla suggests"), lead, moreIdeas] : []);
    fill(parts.asks, asks.length || later ? [T.words("h3", "bzo-lead", "Waiting for your yes"), asks.length ? wait : null, moreAsks, later ? inTrades(later, ideas.length + asks.length > 0) : null] : []);
    parts.post.hidden = false;

    var on = function (it) { return it.state === "open" || it.state === "asking"; };
    fill(parts.lists, [
      section("needs", "What people need", m.needs.filter(function (n) { return !n.mine && n.state === "open"; }).map(needRow)),
      section("offers", "Also on offer", open.filter(function (o) { return !shown[o.id]; }).map(function (o) { return offerRow(o, m); })),
      section("mine", "Yours on the Hive", m.needs.filter(function (n) { return n.mine && on(n); }).map(function (n) { return mineRow("needs", n); })
        .concat(m.skills.filter(on).map(function (k) { return mineRow("skills", k); }))),
    ]);

    if (goTo && goTo.offer) parts.fillSkill(goTo.offer);
    if (goTo && goTo.offerId) want = { id: String(goTo.offerId), until: Date.now() + WANT_FOR };
    if (want) find(box);
    else if (answered && lost()) box.focus({ preventScroll: true });
    answered = false;
  }
  // Unfold whatever holds the offer that was asked for, and go to its Yes. A picture from before the offer
  // came in doesn't have it yet, so the next one is looked through too. hive.js puts the scroll and the
  // focus back after painting, so this waits until it has.
  function find(box) {
    if (Date.now() > want.until) { want = null; return; }
    var id = want.id, at = Array.prototype.filter.call(box.querySelectorAll("[data-offer]"), function (n) { return n.getAttribute("data-offer") === id; })[0];
    if (!at) return;
    want = null;
    for (var n = at; n && n !== box; n = n.parentNode) if (n.bzoUnfold) n.bzoUnfold();
    setTimeout(function () {
      var yes = at.isConnected && at.querySelector(".is-yes");
      if (!yes) return;
      if (at.scrollIntoView) at.scrollIntoView({ block: "nearest" });
      yes.focus();
    }, 0);
  }

  window.BeeZillaHive.addView("offers", { label: "Offers", order: 1, build: build, paint: paint });
})();
