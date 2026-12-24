/**
 * What the Hive's screens know, and the one place that talks to the server about it.
 *
 * The window (hive.js, hive-offers.js, hive-trades.js), the approvals page and the question bar all go
 * through here, so a route or a field that gets another name on the server changes in this file only.
 *
 *   market()                              needs, skills, offers, ideas, asks, trades, notes and honey
 *   catalogue()                           the kinds of work that can be traded
 *   need(fields) / skill(fields)          post what you need / what you're good at
 *   stop("needs" | "skills", id)          take it back
 *   answerOffer(id, answer, limitHoney)   "yes", "no" or "always" (yes, and this kind from now on)
 *   askForLess(id, value)                 once for each offer: less honey, or fewer pieces in a swap
 *   answerAsk(id, answer, limitHoney)     the same, for anything waiting for a yes
 *   trade(id, "deliver" | "accept" | "return" | "stop", body)
 *   honeyLines()                          where the honey came from and went
 *   question() / answerQuestion(id, "ok" | "no" | "later")   the answer may hold open (an offer form to
 *                                         fill in: { skill, honey, days }) or back (what BeeZilla tells next)
 *   flows()                               the person's own flows, which an offer can be made with
 *   preview(fields)                       the words an offer would go out with. Sends nothing, asks nothing
 *   approvals() / setApproval(id, { answer, limitHoney, limitCount })
 *
 * Every call resolves, never throws: { ok: true, … } or { ok: false, code, error } with a sentence a person
 * can read. code "off" means this server has no such route yet. In Lockdown nothing about the Hive is asked
 * of the server at all: nothing goes to the Hive and nothing comes from it.
 *
 * window event "bz:hive" says something changed ({ detail: { what: "market" | "approval" | "question" } }).
 */
(function () {
  "use strict";
  if (window.BeeZillaHiveData) return;

  var HIVE = "/api/buzzy/hive/";
  var APPROVALS = "/api/buzzy/approvals";
  // 1 is the safest and 10 the riskiest. Turn this round to show the scale the other way.
  var SAFEST_IS_ONE = true;
  var LOCKED = "Lockdown is on, so nothing goes to the Hive.";
  var FAILED = "Couldn't reach BeeZilla just now. Try again in a moment.";

  function locked() { try { return !!window.bzPrivacy && window.bzPrivacy() === "lockdown"; } catch { return false; } }
  function list(v) { return Array.isArray(v) ? v.filter(Boolean) : []; }
  function text(v, max) { return v == null ? "" : String(v).replace(/\s+/g, " ").trim().slice(0, max || 400); }
  function amount(v) { var n = Number(v); return v == null || !isFinite(n) || n < 0 ? null : Math.round(n); }

  function call(method, path, body) {
    var opts = { method: method, credentials: "same-origin", headers: {} };
    if (body !== undefined) { opts.headers["content-type"] = "application/json"; opts.body = JSON.stringify(body); }
    return fetch(path, opts).then(function (r) {
      return r.json().catch(function () { return null; }).then(function (j) {
        if (r.ok && j && j.ok !== false) return Object.assign({}, j, { ok: true });
        var code = (j && j.code) || (r.status === 401 ? "signed_out" : r.status === 404 || r.status === 405 ? "off" : "failed");
        return { ok: false, status: r.status, code: code, error: text(j && j.error) || FAILED };
      });
    }).catch(function () { return { ok: false, status: 0, code: "failed", error: FAILED }; });
  }
  function changed(what) { try { window.dispatchEvent(new CustomEvent("bz:hive", { detail: { what: what } })); } catch { /* old browsers */ } }

  function id(v) { return encodeURIComponent(String(v)); }
  function off() { return Promise.resolve({ ok: false, code: "lockdown", error: LOCKED }); }

  // ── the server's words → the screens' words ──────────────────────────────
  // Every field is made safe to show here: plain words, whole numbers, a known state.
  function one(v, of, other) { return of.indexOf(v) >= 0 ? v : other; }
  function ref(v) { return v == null || v === "" ? null : text(v, 120); }
  function split(v, honey) { return v && honey ? { maker: amount(v.maker) || 0, platform: amount(v.platform) || 0 } : null; }
  function record(v) { return v && (v.delivered || v.rating) ? { delivered: text(v.delivered, 60), rating: text(v.rating, 60) } : null; }
  function fromNeed(n) {
    return { id: ref(n.id), who: text(n.who, 24), mine: !!n.mine, skill: text(n.skill, 80), skillName: text(n.skillName || n.skill, 80), words: text(n.words, 300),
      amount: amount(n.amount), days: amount(n.days), pay: one(n.pay, ["either", "free", "honey", "swap"], "either"), swap: one(n.swap, ["only", "also"], null),
      give: n.mine && n.give ? { name: text(n.give.skillName || n.give.skill, 80), on: n.give.on !== false } : null, maxHoney: amount(n.maxHoney), until: n.until || null,
      offers: amount(n.offers), state: one(n.state, ["asking", "open", "closed", "stopped", "ended"], "open") };
  }
  function fromSkill(k) {
    return { id: ref(k.id), skill: text(k.skill, 80), skillName: text(k.skillName || k.skill, 80), words: text(k.words, 300), honey: amount(k.honey) || 0, days: amount(k.days),
      record: record(k.record), swaps: k.swaps === true, madeWith: text(k.madeWith, 80), state: one(k.state, ["asking", "open", "stopped"], "open") };
  }
  function choice(c) { return c && amount(c.value) && c.words ? { value: amount(c.value), words: text(c.words, 80) } : null; }
  // A price that can't be read is never shown as free: such an offer is left out (market below). A swap
  // has no honey in it and isn't free either, so one that doesn't say what it asks for is left out too.
  function fromOffer(o) {
    var honey = amount(o.honey), swaps = o.pay === "swap" || !!o.swap, c = o.counter;
    var swap = o.swap && o.swap.title ? { name: text(o.swap.skillName || o.swap.skill, 80), title: text(o.swap.title, 120), days: amount(o.swap.days), worth: amount(o.swap.worth) } : null;
    if (swaps && !swap && !o.mine) honey = null;
    return { id: ref(o.id), needId: ref(o.needId), who: text(o.who, 24), mine: !!o.mine, category: text(o.category, 60), skill: text(o.skill, 80), title: text(o.title, 120), does: text(o.does, 400),
      honey: honey, free: honey === 0 && !swaps, pay: swaps ? "swap" : honey === 0 ? "free" : "honey", swap: swap,
      counter: c && !o.mine ? { choices: list(c.choices).map(choice).filter(Boolean), asked: choice(c.asked), state: one(c.state, ["asked", "yes", "no"], null) } : null, split: split(o.split, honey), record: record(o.record), days: amount(o.days),
      state: one(o.state, ["waiting", "yes", "no", "gone"], "waiting"), tradeId: ref(o.tradeId), auto: !!o.auto };
  }
  function fromIdea(i) {
    return { id: ref(i.id), needId: ref(i.needId), title: text(i.title, 160), why: text(i.why, 400), offerIds: list(i.offerIds).map(String), pick: ref(i.pick), category: text(i.category, 60), askId: ref(i.askId) };
  }
  function fromAsk(a) {
    return { id: ref(a.id), category: text(a.category, 60), name: text(a.name, 120), risk: risk(a.risk), line: text(a.line, 200), words: text(a.words, 600), honey: amount(a.honey) || 0,
      canBeGeneral: !!a.canBeGeneral, counter: !!a.counter, needId: ref(a.needId), skillId: ref(a.skillId), offerId: ref(a.offerId), tradeId: ref(a.tradeId), at: a.at || null };
  }
  function delivery(d) {
    return d ? { title: text(d.title, 160), pieces: Array.isArray(d.pieces) ? list(d.pieces).map(function (p) { return text(p, 160); }) : amount(d.pieces), note: text(d.note, 600) } : null;
  }
  // One part of a swap: the one you make or the one you get. A state that can't be read is the earliest one.
  function part(p) {
    return { title: text(p && p.title, 160), days: amount(p && p.days), state: one(p && p.state, ["making", "in", "good"], "making"), stars: amount(p && p.stars), record: record(p && p.record), delivery: delivery(p && p.delivery) };
  }
  function fromTrade(t) {
    var honey = amount(t.honey) || 0;
    return { id: ref(t.id), selling: t.side === "selling", who: text(t.who, 24), skill: text(t.skill, 80), title: text(t.title, 160), honey: honey, split: split(t.split, honey),
      state: one(t.state, ["agreeing", "making", "delivered", "done", "returned", "called_off"], "agreeing"), paused: !!t.paused, turn: one(t.turn, ["you", "them"], null), days: amount(t.days),
      swap: t.swap ? { make: part(t.swap.make), get: part(t.swap.get) } : null, canStop: !!t.canStop, delivery: delivery(t.delivery),
      why: text(t.why, 300), stars: amount(t.stars) };
  }
  function fromNote(n) { return { id: ref(n.id), at: n.at || null, line: text(n.line, 300) }; }
  // 1 to 10 whatever arrives: a number that can't be read counts as the riskiest.
  function risk(v) { var n = Math.round(Number(v)); if (!(n >= 1 && n <= 10)) n = SAFEST_IS_ONE ? 10 : 1; return n; }
  function fromApproval(a) {
    return { id: ref(a.id), name: text(a.name, 120), does: text(a.does, 300), risk: risk(a.risk), answer: one(a.answer, ["ask", "general", "dont_ask", "never"], "ask"), canBeGeneral: !!a.canBeGeneral, yesOrNo: !!a.yesOrNo,
      limit: a.limit ? { honey: amount(a.limit.honey), count: amount(a.limit.count), usedHoney: amount(a.limit.usedHoney) || 0, usedCount: amount(a.limit.usedCount) || 0 } : null,
      here: a.here !== false, decidedAt: a.decidedAt || null, lastUsedAt: a.lastUsedAt || null, paused: !!a.paused, staysHere: !!a.staysHere };
  }
  function fromQuestion(q) {
    if (!q || !q.id || !q.line) return null;
    return { id: ref(q.id), line: text(q.line, 160), kind: one(q.kind, ["permission", "talk"], "permission"), detail: text(q.detail, 1200), offerId: ref(q.offerId), yes: text(q.yes, 40) };
  }
  function empty(say) { return { ok: true, locked: true, say: say || LOCKED, trial: true, honey: null, held: null, needs: [], skills: [], offers: [], ideas: [], asks: [], trades: [], notes: [] }; }

  function market() {
    if (locked()) return Promise.resolve(empty());
    return call("GET", HIVE + "market").then(function (r) {
      if (!r.ok) return r;
      if (r.locked || locked()) return empty(text(r.say));
      return { ok: true, locked: false, trial: r.realTrading !== true, honey: amount(r.honey), held: amount(r.held) || 0, needs: list(r.needs).map(fromNeed), skills: list(r.skills).map(fromSkill),
        offers: list(r.offers).map(fromOffer).filter(function (o) { return o.honey !== null; }), ideas: list(r.ideas).map(fromIdea), asks: list(r.asks).map(fromAsk), trades: list(r.trades).map(fromTrade), notes: list(r.notes).map(fromNote) };
    });
  }
  function catalogue() {
    if (locked()) return off();
    return call("GET", HIVE + "catalogue").then(function (r) {
      return r.ok ? { ok: true, skills: list(r.skills).map(function (k) { return { id: ref(k.id), name: text(k.name, 80), field: text(k.field, 80), about: text(k.about, 200) }; }) } : r;
    });
  }
  function flows() {
    if (locked()) return off();
    return call("GET", HIVE + "flows").then(function (r) {
      return r.ok ? { ok: true, flows: list(r.flows).map(function (f) { return { id: ref(f.id), title: text(f.title, 80), steps: list(f.steps).map(function (s) { return text(s, 160); }), skill: text(f.skill, 80) }; }) } : r;
    });
  }
  function preview(fields) {
    if (locked()) return off();
    return call("POST", HIVE + "preview", fields).then(function (r) { return r.ok ? { ok: true, words: text(r.words, 300) } : r; });
  }
  function honeyLines() {
    if (locked()) return off();
    return call("GET", HIVE + "honey").then(function (r) {
      return r.ok ? { ok: true, honey: amount(r.honey), held: amount(r.held) || 0, lines: list(r.lines).map(function (l) { return { at: l.at || null, delta: Math.round(Number(l.delta)) || 0, why: text(l.why, 200), after: amount(l.after) }; }) } : r;
    });
  }
  // Anything that changes something in the Hive: refused here in Lockdown before a request is made.
  function write(path, body, alsoApproval) {
    if (locked()) return off();
    return call("POST", HIVE + path, body || {}).then(function (r) {
      if (!r.ok) return r;
      changed("market");
      if (alsoApproval || r.approval) changed("approval");
      return { ok: true, honey: amount(r.honey), ask: r.ask ? fromAsk(r.ask) : null, need: r.need ? fromNeed(r.need) : null, skill: r.skill ? fromSkill(r.skill) : null,
        offer: r.offer ? fromOffer(r.offer) : null, trade: r.trade ? fromTrade(r.trade) : null,
        open: r.open ? { skill: text(r.open.skill, 80), honey: amount(r.open.honey) || 0, days: amount(r.open.days) || 7 } : null, back: fromQuestion(r.back) };
    });
  }
  function answerBody(what, limitHoney) { var b = { answer: what }; if (limitHoney != null) b.limitHoney = limitHoney; return b; }

  function approvals() {
    return call("GET", APPROVALS).then(function (r) {
      if (!r.ok) return r;
      return { ok: true, paused: !!r.paused || !!r.locked || locked(), unread: !!r.unread && !locked(), items: list(r.items).map(fromApproval).sort(function (a, b) {
        return (SAFEST_IS_ONE ? a.risk - b.risk : b.risk - a.risk) || a.name.localeCompare(b.name);
      }) };
    });
  }
  function setApproval(which, body) {
    return call("PUT", APPROVALS + "/" + id(which), body).then(function (r) {
      if (!r.ok) return r;
      changed("approval");
      return { ok: true, item: r.item ? fromApproval(r.item) : null };
    });
  }
  function question() {
    if (locked()) return Promise.resolve({ ok: true, question: null });
    return call("GET", HIVE + "question").then(function (r) { return r.ok ? { ok: true, question: locked() || r.locked ? null : fromQuestion(r.question) } : r; });
  }
  function answerQuestion(which, what) {
    return write("question/" + id(which), { answer: what }).then(function (r) { if (r.ok) changed("question"); return r; });
  }

  window.BeeZillaHiveData = {
    market: market, catalogue: catalogue, flows: flows, preview: preview, honeyLines: honeyLines,
    need: function (f) { return write("needs", f); },
    skill: function (f) { return write("skills", f); },
    stop: function (kind, which) { return write((kind === "skills" ? "skills/" : "needs/") + id(which) + "/stop"); },
    answerOffer: function (which, what, limitHoney) { return write("offers/" + id(which) + "/answer", answerBody(what, limitHoney), what === "always"); },
    askForLess: function (which, value) { return write("offers/" + id(which) + "/answer", { answer: "less", to: value }); },
    answerAsk: function (which, what, limitHoney) { return write("asks/" + id(which), answerBody(what, limitHoney), what === "always"); },
    trade: function (which, step, body) { return write("trades/" + id(which) + "/" + one(step, ["deliver", "accept", "return", "stop"], "accept"), body); },
    approvals: approvals, setApproval: setApproval, question: question, answerQuestion: answerQuestion,
    locked: locked, LOCKED: LOCKED, safestIsOne: SAFEST_IS_ONE,
  };
})();
