/**
 * The Checkup page (checkup.html): weak spots, where AI use goes, and what BeeZilla may spend by herself.
 *
 * Everything it shows comes from GET /api/buzzy/checkup, words included, and goes in as text. Nothing is
 * checked before a press or a standing yes, and nothing here fixes anything: each finding has a button
 * that leads to the screen where the person can. A finding is not a thing for the Idea Board.
 *
 * window event "bz:checkup" ({ detail: { tell: 0 } }) says the result was looked at (the number at the gear).
 */
(function () {
  "use strict";
  var root = document.getElementById("ckMain");
  if (!root || root.hasAttribute("data-on")) return;
  root.setAttribute("data-on", "");

  var API = "/api/buzzy/checkup";
  var FIRST = 3;                     // findings before "Show more"
  var FAILED = "Couldn\u2019t reach BeeZilla just now. Try again in a moment.";
  var $ = function (id) { return document.getElementById(id); };
  var data = null, hints = null, showAll = false, busy = "", left = false, seen = false, seq = 0;

  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined && text !== null) n.textContent = text;
    return n;
  }
  function button(label, cls, onPress, about) {
    var b = el("button", "ck-btn" + (cls ? " " + cls : ""), label);
    b.type = "button";
    if (about) b.setAttribute("aria-label", label + ": " + about);
    b.addEventListener("click", onPress);
    return b;
  }
  function call(method, path, body) {
    var opts = { method: method, credentials: "same-origin", headers: {} };
    if (body !== undefined) { opts.headers["content-type"] = "application/json"; opts.body = JSON.stringify(body); }
    return fetch(API + path, opts).then(function (r) {
      return r.json().catch(function () { return null; }).then(function (j) {
        if (r.ok && j && j.ok) return j;
        return { ok: false, code: (j && j.code) || (r.status === 401 ? "signed_out" : "failed"), error: (j && typeof j.error === "string" && j.error) || FAILED };
      });
    }).catch(function () { return { ok: false, code: "failed", error: FAILED }; });
  }
  function when(at) {
    var d = new Date(at), now = new Date();
    if (isNaN(d)) return "";
    var time = d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
    return d.toDateString() === now.toDateString() ? "today at " + time : "on " + d.toLocaleDateString([], { month: "short", day: "numeric" });
  }
  function dollars(cents) { return cents == null ? "not known" : cents > 0 && cents < 1 ? "under 1 cent" : "$" + (cents / 100).toFixed(2); }
  function text(id, t) { var n = $(id); if (n.textContent !== (t || "")) n.textContent = t || ""; n.hidden = !t && !n.hasAttribute("role"); }

  // ── the way to where something can be changed ───────────────────────────
  function script(src, ready) {
    if (ready()) return Promise.resolve();
    return new Promise(function (yes, no) {
      var s = document.createElement("script");
      s.src = src;
      s.onload = function () { yes(); };
      s.onerror = function () { s.remove(); no(new Error(src)); };
      document.head.appendChild(s);
    });
  }
  function sheet(href) {
    if (document.querySelector('link[href="' + href + '"]')) return;
    var l = document.createElement("link");
    l.rel = "stylesheet"; l.href = href;
    document.head.appendChild(l);
  }
  function leave(href) {
    var shell = window.BeeZillaShell;
    return shell && shell.go ? Promise.resolve(shell.go(href)) : new Promise(function () { location.href = href; });
  }
  function shareWindow(options) {
    return script("/buzzy/share.js", function () { return !!window.BeeZillaShare; }).then(function () { window.BeeZillaShare.open(options); });
  }
  function go(to, name, from) {
    if (!to) return;
    left = true;                     // something may be different when the person is back on this page
    var gone;
    if (to.to === "page") gone = leave(to.href);
    else if (to.to === "app") location.href = "/buzzy/settings.html";
    else if (to.to === "key") gone = Promise.resolve().then(function () { window.BeeZillaSettings.panel.querySelector('[data-bzs="aikey"]').click(); });
    else if (to.to === "mode") gone = Promise.resolve().then(function () { if (window.BeeZillaModeSetting) window.BeeZillaModeSetting.open(); else window.BeeZillaSettings.open(from); });
    else if (to.to === "team") gone = shareWindow({ title: "Team account", mode: "team", returnFocus: from });
    else if (to.to === "document") gone = shareWindow({ docId: to.id, title: name, returnFocus: from });
    else if (to.to === "link") {
      sheet("/buzzy/page-share.css");
      gone = script("/buzzy/qr.js", function () { return !!document.querySelector('script[src="/buzzy/qr.js"]'); })
        .then(function () { return script("/buzzy/page-share.js", function () { return !!window.BeeZillaPageShare; }); })
        .then(function () { window.BeeZillaPageShare.open("copy", to.id); });
    } else if (to.to === "board") gone = leave("/buzzy/talk").then(function () { if (window.bzOpenSession) window.bzOpenSession({ id: to.id }); });
    if (gone) gone.catch(function () { left = false; text("ckWeakSays", "That screen couldn\u2019t be opened just now. Try again in a moment."); });
  }

  // Only the app on a computer has a version of its own. This asks the app what it already knows from its
  // last look (update:status in desktop/main.mjs), so nothing goes out for it.
  var newer = null;
  function askApp() {
    var updates = window.beezilla && window.beezilla.updates;
    if (!updates || !updates.status) return;
    updates.status().then(function (r) {
      var s = (r && r.data) || {}, v = s.downloaded || s.available;
      if (!v || !root.isConnected) return;
      newer = { kind: "app_version", weight: "fix", title: "There is a newer BeeZilla for this computer", things: [], more: 0, label: "Open the app\u2019s settings", go: { to: "app" },
        why: "You have " + (s.version || "an older one") + ", and " + v + (s.downloaded ? " is ready to install." : " is out.") + " A newer version can close weak spots that an older one still has." };
      if (data) paint();
    }).catch(function () { /* the app can't say */ });
  }

  // ── weak spots ──────────────────────────────────────────────────────────
  function count(n, one, many) { return n + " " + (n === 1 ? one : many); }
  function found() { return data.check ? (newer ? [newer] : []).concat(data.check.findings) : []; }
  function standing(a) { return a === "general" || a === "dont_ask"; }
  function finding(f) {
    var li = el("li");
    li.setAttribute("data-kind", f.kind);
    li.appendChild(el("span", "ck-tag" + (f.weight === "fix" ? " is-fix" : ""), f.weight === "fix" ? "To fix" : "To look at"));
    li.appendChild(el("h3", "", f.title));
    li.appendChild(el("p", "", f.why));
    var each = f.things.some(function (t) { return t.go; });
    if (f.things.length) {
      var ul = el("ul", "ck-things");
      f.things.forEach(function (t) {
        var one = el("li");
        one.appendChild(el("span", "", t.name + (t.note ? ", " + t.note : "")));
        if (t.go) one.appendChild(button("Open", "", function (e) { go(t.go, t.name, e.currentTarget); }, t.name));
        ul.appendChild(one);
      });
      if (f.more) ul.appendChild(el("li", "", "and " + f.more + " more"));
      li.appendChild(ul);
    }
    if (!each) li.appendChild(button(f.label, "ck-alone", function (e) { go(f.go, "", e.currentTarget); }));
    return li;
  }
  function paintWeak() {
    var c = data.check, a = data.answers.security_check, list = found();
    var fix = list.filter(function (f) { return f.weight === "fix"; }).length, look = list.length - fix;
    var says = !list.length ? "Nothing found. It can miss things." :
      (fix ? count(fix, "thing", "things") + " to fix" + (look ? " and " + look + " to look at" : "") : count(look, "thing", "things") + " to look at") + ".";
    if (c && c.unread) says += " " + count(c.unread, "part", "parts") + " couldn\u2019t be read, so try again in a moment.";
    text("ckWeakLine", c ? "Last check " + when(c.at) + ". " + says : "Not checked yet. BeeZilla can look at how your account is set up: keys, open links, who can get in.");
    text("ckWeakHow", (standing(a) ? "She checks once a day, when you open BeeZilla. You can change that in Approvals." : a === "never" ? "You told her never to check by herself. A press is still yours to make." : "She checks only when you press.") +
      (data.lockdown ? " This also works in Lockdown, because nothing is sent." : ""));
    $("ckDaily").hidden = standing(a);
    $("ckFoundBtn").hidden = false;
    var open = $("ckFoundBtn").getAttribute("aria-expanded") === "true";
    $("ckFoundBtn").textContent = open ? "Show less" : list.length ? "Show them" : "What it looks at";
    $("ckFound").hidden = !open;
    var ul = $("ckList"), more = $("ckMore"), over = list.length - FIRST;
    ul.textContent = "";
    ul.hidden = !list.length;
    (showAll ? list : list.slice(0, FIRST)).forEach(function (f) { ul.appendChild(finding(f)); });
    more.hidden = over <= 0;
    more.textContent = showAll ? "Show fewer" : "Show " + over + " more";
    more.setAttribute("aria-expanded", showAll ? "true" : "false");
    $("ckWhatBtn").hidden = !list.length;            // with nothing found, that is all there is to show
    if (!list.length) $("ckWhat").hidden = false;
    else $("ckWhat").hidden = $("ckWhatBtn").getAttribute("aria-expanded") !== "true";
    var what = $("ckWhatList");
    what.textContent = "";
    data.looksAt.forEach(function (t) { what.appendChild(el("li", "", t)); });
    text("ckNotWhat", data.notLookedAt);
  }

  // ── where AI use goes ───────────────────────────────────────────────────
  function paintUse() {
    var u = data.use;
    text("ckUseLine", u ? u.line : "Your AI use couldn\u2019t be read just now.");
    text("ckUseThan", u ? u.compare : "");
    var box = $("ckKinds");
    box.textContent = "";
    if (u && u.kinds.length) {
      var t = el("table", "ck-table"), head = el("tr"), top = el("thead"), rows = el("tbody");
      ["This month", "How much", "Known price"].forEach(function (h) { var th = el("th", "", h); th.scope = "col"; head.appendChild(th); });
      top.appendChild(head);
      u.kinds.forEach(function (k) {
        var tr = el("tr"), th = el("th", "", k.name);
        th.scope = "row";
        tr.appendChild(th);
        tr.appendChild(el("td", "", k.count));
        tr.appendChild(el("td", "", dollars(k.cents)));
        rows.appendChild(tr);
      });
      t.appendChild(top); t.appendChild(rows);
      box.appendChild(t);
    } else box.appendChild(el("p", "ck-muted", u ? "Nothing is counted yet this month." : "This couldn\u2019t be read just now."));
    if (u) box.appendChild(el("p", "ck-muted", u.leftOut));
    box.hidden = $("ckKindsBtn").getAttribute("aria-expanded") !== "true";
    var ul = $("ckHints");
    ul.textContent = "";
    ul.hidden = !hints || !hints.length;
    (hints || []).forEach(function (h) {
      var li = el("li");
      li.appendChild(el("p", "", h.text));
      li.appendChild(button(h.label, "ck-alone", function (e) { go(h.go, "", e.currentTarget); }));
      ul.appendChild(li);
    });
  }

  // ── what BeeZilla may spend, and did ────────────────────────────────────
  function paintMay() {
    var b = data.background, l = data.lately;
    text("ckMayLine", b ? b.line + " " + b.used : "What you chose couldn\u2019t be read just now.");
    text("ckMayNow", b ? b.plan + " " + b.now : "");
    var box = $("ckLately");
    box.textContent = "";
    if (!l) box.appendChild(el("p", "ck-muted", "This couldn\u2019t be read just now."));
    else if (!l.length) box.appendChild(el("p", "ck-muted", "Nothing by herself in the last 30 days."));
    else {
      var ul = el("ul", "ck-plain");
      l.forEach(function (x) { ul.appendChild(el("li", "", x.line + " " + (when(x.at) ? "(" + when(x.at).replace(/^on /, "") + ")" : ""))); });
      box.appendChild(ul);
    }
    box.hidden = $("ckLatelyBtn").getAttribute("aria-expanded") !== "true";
  }

  function paint() {
    // Drawn again under the person's hands: the focus goes back to the same place in the list.
    var at = document.activeElement, li = at && root.contains(at) && at.closest && at.closest("[data-kind]"), kind = li && li.getAttribute("data-kind"), nth = li ? Array.prototype.indexOf.call(li.querySelectorAll("button"), at) : -1;
    paintWeak(); paintUse(); paintMay();
    if (kind && !document.contains(at)) {
      var same = Array.prototype.filter.call(root.querySelectorAll("[data-kind]"), function (n) { return n.getAttribute("data-kind") === kind; })[0];
      var to = (same && same.querySelectorAll("button")[Math.max(0, nth)]) || $("ckFoundBtn");
      to.focus({ preventScroll: true });
    }
    ["ckCheck", "ckDaily", "ckCheaper"].forEach(function (id) { $(id).setAttribute("aria-disabled", busy ? "true" : "false"); });
  }

  function take(r) {
    $("ckOut").hidden = r.code !== "signed_out";
    if (!r.ok) {
      if (r.code === "signed_out") { data = null; hints = null; }
      $("ckAll").hidden = !data;
      $("ckWait").hidden = r.code === "signed_out" || !!data;
      $("ckNote").textContent = r.error;
      $("ckAgain").hidden = false;
      return false;
    }
    data = r;
    $("ckWait").hidden = true;
    $("ckAll").hidden = false;
    paint();
    if (data.check && !seen) {
      seen = true;
      if (data.check.byItself) call("POST", "/seen", {});
      try { window.dispatchEvent(new CustomEvent("bz:checkup", { detail: { tell: 0 } })); } catch { /* old browsers */ }
    }
    return true;
  }
  function load() {
    var mine = ++seq;
    left = false;
    return call("GET", "").then(function (r) {
      if (mine !== seq || !root.isConnected) return;
      if (!take(r)) return;
      // With a standing yes she looks for a cheaper way by herself, once for each time the page opens.
      if (hints === null && standing(r.answers.cheaper_way)) cheaper(true);
    });
  }
  function start(what, sayAt, words) { if (busy) return false; busy = what; text(sayAt, words); paint(); return true; }
  function stop(sayAt, words) { busy = ""; text(sayAt, words); if (data) paint(); }

  function check() {
    if (!start("check", "ckWeakSays", "Checking\u2026")) return;
    var mine = ++seq;
    call("POST", "", {}).then(function (r) {
      if (!root.isConnected) return;
      busy = "";
      if (r.ok && mine === seq) {
        showAll = false;
        if (r.check && (r.check.findings.length || newer)) $("ckFoundBtn").setAttribute("aria-expanded", "true");
        take(r);
      } else if (r.code === "signed_out") take(r);
      stop("ckWeakSays", r.ok ? "Checked. " + (found().length ? count(found().length, "thing", "things") + " below." : "Nothing found.") : r.error);
    });
  }
  function daily() {
    var D = window.BeeZillaHiveData;
    if (!D || !start("daily", "ckWeakSays", "Saving\u2026")) return;
    D.setApproval("security_check", { answer: "general" }).then(function (r) {
      if (!root.isConnected) return;
      stop("ckWeakSays", r.ok ? "Saved. She checks once a day from now on. You can take it back in Approvals." : r.error);
      if (!r.ok) return;
      data.answers.security_check = "general";
      paint();
      $("ckCheck").focus({ preventScroll: true });
      if (!data.check) check();
    });
  }
  function cheaper(byHerself) {
    if (!byHerself && !start("cheaper", "ckUseSays", "Looking\u2026")) return;
    call("POST", "/cheaper", byHerself ? { standing: true } : {}).then(function (r) {
      if (!root.isConnected || !data) return;
      if (r.ok && r.looked) hints = r.hints;
      if (byHerself) { if (r.ok) paint(); return; }
      stop("ckUseSays", !r.ok ? r.error : r.hints.length ? count(r.hints.length, "thing", "things") + " that could cost less:" : "Nothing in this month\u2019s numbers stands out.");
    });
  }
  function toggle(id, after) {
    $(id).addEventListener("click", function () {
      var on = this.getAttribute("aria-expanded") !== "true";
      this.setAttribute("aria-expanded", on ? "true" : "false");
      if (after) after(this, on);
      paint();
    });
  }

  $("ckCheck").addEventListener("click", check);
  $("ckDaily").addEventListener("click", daily);
  $("ckCheaper").addEventListener("click", function () { cheaper(false); });
  $("ckMore").addEventListener("click", function () { showAll = !showAll; paint(); });
  toggle("ckFoundBtn");
  toggle("ckWhatBtn");
  toggle("ckKindsBtn", function (b, on) { b.textContent = on ? "Hide the kinds" : "Show by kind"; });
  toggle("ckLatelyBtn", function (b, on) { b.textContent = on ? "Hide what she did" : "What she did lately"; });
  $("ckAgain").addEventListener("click", function () { this.hidden = true; $("ckNote").textContent = "Loading your checkup\u2026"; load(); });

  // Back from a window or another tab in which something may have been fixed.
  function back() { if (left && root.isConnected && !busy) load(); }
  root.addEventListener("focusin", back);
  function changed(e) { if (!root.isConnected) return; if (e.type !== "bz:hive" || (e.detail && e.detail.what === "approval" && !busy)) load(); }
  window.addEventListener("focus", back);
  window.addEventListener("bz:page-share-closed", back);
  window.addEventListener("bz:privacy", changed);
  window.addEventListener("bz:hive", changed);
  // This page is thrown away when you leave it (nav.js), so what it hung on the window goes with it.
  window.addEventListener("bz:page", function gone() {
    if (root.isConnected) return;    // "bz:page" also says this page arrived
    seq++;
    window.removeEventListener("focus", back);
    window.removeEventListener("bz:page-share-closed", back);
    window.removeEventListener("bz:privacy", changed);
    window.removeEventListener("bz:hive", changed);
    window.removeEventListener("bz:page", gone);
  });

  if (location.hash === "#weak") $("ckFoundBtn").setAttribute("aria-expanded", "true");
  askApp();
  load();
})();
