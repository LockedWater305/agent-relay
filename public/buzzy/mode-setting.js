/**
 * The mode, as one main setting: the first section of Settings, and the sign beside the gear.
 *
 * nav.js builds the dock (#bzDock: the gear and #bzSettings) once per document and loads this file
 * after privacy.js. This draws into it:
 *   - #privacyBtn, the sign: the mode's icon and word in its own colour, in view on every page.
 *     Pressing it opens Settings at the mode, with focus on the mode that is on.
 *   - [data-bzs="mode"]: Lockdown, Advocate, Open as one row that folds into itself (fold.css), the
 *     chosen mode's sentence under it, and the question Open asks before anything is shared.
 *
 * window.BeeZillaMode (privacy.js) holds the words and does the saving; nothing here writes a mode
 * by itself. Open is only ever chosen from the Yes button.
 *
 * Esc answers "Not now" to an open question first; the next Esc closes Settings. A press outside
 * closes neither (docs/BEEZILLA-SCREEN-RULES.md).
 */
(function () {
  "use strict";
  if (window.BeeZillaModeSetting) return;

  // The sheets belong to the document, like the dock: their own ids, because a page may link
  // fold.css itself, and that copy is switched off when the person leaves the page.
  [["bzFoldCss", "/buzzy/fold.css"], ["bzModeCss", "/buzzy/mode-setting.css"]].forEach(function (sheet) {
    if (document.getElementById(sheet[0])) return;
    var link = document.createElement("link");
    link.id = sheet[0];
    link.rel = "stylesheet";
    link.href = sheet[1];
    document.head.appendChild(link);
  });

  var ICONS = {
    globe: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.5 2.7 3.8 5.7 3.8 9s-1.3 6.3-3.8 9c-2.5-2.7-3.8-5.7-3.8-9S9.5 5.7 12 3z"/></svg>',
    unlock: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="11" width="14" height="10"/><path d="M8 11V7a4 4 0 0 1 7.6-1.7"/></svg>',
    lock: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="11" width="14" height="10"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>',
    shield: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l7 3v5c0 4.5-3 8.3-7 10-4-1.7-7-5.5-7-10V6z"/><path d="M9 12l2 2 4-4"/></svg>',
  };
  function iconsFor(mode) {
    if (mode === "open") return ICONS.globe + ICONS.unlock;
    if (mode === "lockdown") return ICONS.lock;
    return ICONS.shield;
  }

  var HTML = [
    '<div class="bzs-h" id="privacyHead" role="heading" aria-level="3">Mode</div>',
    '<div class="fold bzm-row" role="radiogroup" aria-labelledby="privacyHead">',
    '<button type="button" class="fold-item" role="radio" data-mode="lockdown" aria-checked="false">Lockdown</button>',
    '<button type="button" class="fold-item" role="radio" data-mode="advocate" aria-checked="false">Advocate</button>',
    '<button type="button" class="fold-item" role="radio" data-mode="open" aria-checked="false">Open</button>',
    "</div>",
    '<div class="bzm-desc" id="privacyDesc"></div>',
    // Which of two modes this is (the app's or the website's), and why Open isn't here. Empty when there is one.
    '<div class="bzm-where" id="privacyWhere" hidden></div>',
    // What went wrong with a save, said once when it happens (role=status reads it out).
    '<div class="bzm-said" id="privacySaid" role="status"></div>',
    '<div class="bzm-confirm" id="privacyConfirm" role="group" aria-labelledby="privacyConfirmHead" aria-describedby="privacyConfirmText" hidden>',
    '<div class="bzm-confirm-head" id="privacyConfirmHead">Share your boards with everyone?</div>',
    '<div class="bzm-confirm-text" id="privacyConfirmText"></div>',
    '<div class="bzm-confirm-err" id="privacyConfirmErr" role="alert" hidden></div>',
    '<div class="bzm-confirm-btns">',
    '<button type="button" class="bzm-yes" id="privacyYes">Yes, share my boards</button>',
    '<button type="button" class="bzm-no" id="privacyNo">Not now</button>',
    "</div></div>",
    '<div class="bzm-links">',
    '<a class="bzs-link" href="/buzzy/setup#mode">What each mode does</a>',
    '<a class="bzs-link" href="/buzzy/setup">Set up BeeZilla</a>',
    '<a class="bzs-link" href="/buzzy/setup#background">Background help</a>',
    "</div>",
  ].join("");

  function start() {
    var M = window.BeeZillaMode, S = window.BeeZillaSettings;
    var dock = document.getElementById("bzDock");
    var section = dock && dock.querySelector('[data-bzs="mode"]');
    if (!M || !S || !section || window.BeeZillaModeSetting) return;

    // ── The sign beside the gear ─────────────────────────────────────────
    var sign = document.createElement("button");
    sign.type = "button";
    sign.id = "privacyBtn";
    sign.className = "privacy-btn";
    sign.hidden = S.gear.hidden; // the sign-in pages have neither (nav.js, syncPage)
    sign.setAttribute("aria-haspopup", "dialog");
    sign.setAttribute("aria-controls", "bzSettings");
    dock.insertBefore(sign, S.gear);
    // A phone has one narrow column for the dock: the sign is an icon there, in the hexagon every
    // icon button has, above the gear. Its word stays in its label.
    var phone = window.matchMedia ? window.matchMedia("(max-width: 640px)") : null;
    function shape() { sign.classList.toggle("bz-hex-icon", !!(phone && phone.matches)); }
    if (phone && phone.addEventListener) phone.addEventListener("change", shape);
    else if (phone && phone.addListener) phone.addListener(shape);
    shape();

    // ── The setting ──────────────────────────────────────────────────────
    section.innerHTML = HTML;
    section.hidden = false;
    function el(id) { return document.getElementById(id); }
    var desc = el("privacyDesc"), said = el("privacySaid"), question = el("privacyConfirm");
    var whereBox = el("privacyWhere");
    var text = el("privacyConfirmText"), err = el("privacyConfirmErr"), yesBtn = el("privacyYes"), noBtn = el("privacyNo");
    var radios = Array.prototype.slice.call(section.querySelectorAll('[role="radio"]'));

    function paintWhere() {
      var w = M.where ? M.where() : null, off = M.info().openSays;
      whereBox.textContent = "";
      whereBox.hidden = !w;
      if (!w) return;
      var says = document.createElement("p");
      says.textContent = w.says;
      whereBox.appendChild(says);
      if (w.link && /^https?:\/\//.test(w.link.url)) {
        var a = document.createElement("a");
        a.className = "bzs-link";
        a.textContent = w.link.label;
        a.href = w.link.url;
        a.target = "_blank"; // the app opens it in the browser
        a.rel = "noopener noreferrer";
        whereBox.appendChild(a);
      }
      if (off) {
        var why = document.createElement("p");
        why.id = "privacyOpenOff";
        why.textContent = off;
        whereBox.appendChild(why);
      }
    }
    function paint() {
      var mode = M.get(), m = M.words(mode);
      sign.innerHTML = '<span class="pv-icons">' + iconsFor(mode) + '</span><span class="pv-label">' + m.label + "</span>";
      sign.setAttribute("data-mode", mode);
      sign.setAttribute("aria-label", "Mode: " + m.label + ". Change it in Settings");
      sign.title = "Mode: " + m.label + ". Press to change it in Settings";
      // Said again although it hasn't changed: shapes.js then draws the sign's outline afresh, in the new colour.
      sign.setAttribute("aria-expanded", S.isOpen() ? "true" : "false");
      desc.textContent = m.desc;
      radios.forEach(function (r) {
        var rm = r.getAttribute("data-mode"), on = rm === mode, w = M.words(rm);
        r.setAttribute("aria-checked", on ? "true" : "false");
        r.tabIndex = on ? 0 : -1;
        // Each choice says what it does, under the pointer and to a screen reader.
        r.title = w.desc;
        r.setAttribute("aria-label", w.label + ": " + w.desc);
        // Open where nobody can be shared with: in view, marked as off, and pressing it says why.
        var off = rm === "open" && !!M.info().openSays;
        r.setAttribute("aria-disabled", off ? "true" : "false");
        if (off) r.title = M.info().openSays;
      });
      paintWhere();
    }
    function onRadio() { return section.querySelector('[role="radio"][aria-checked="true"]'); }
    function asking() { return !question.hidden; }

    function ask() {
      var info = M.info();
      text.textContent = info.openSays || info.confirm;
      err.hidden = true;
      err.textContent = "";
      question.hidden = false;
      // The desktop app has no one to share with: it says why, and there is nothing to say yes to.
      yesBtn.hidden = !!info.openSays;
      yesBtn.disabled = false;
      noBtn.textContent = info.openSays ? "OK" : "Not now";
      (info.openSays ? noBtn : yesBtn).focus();
    }
    function notNow() {
      question.hidden = true;
      paint();
      onRadio().focus();
    }
    function yes() {
      yesBtn.disabled = true;
      M.choose("open", true).then(function (res) {
        yesBtn.disabled = false;
        if (res.ok) {
          var here = question.contains(document.activeElement) || document.activeElement === document.body;
          question.hidden = true;
          if (here && S.isOpen()) onRadio().focus();
          return;
        }
        if (res.code === "not_available_here" && res.error) { ask(); return; }
        err.textContent = "Sorry, that did not save, so nothing is shared and you are still on " + M.words(M.get()).label + ". Please try again.";
        err.hidden = false;
        if (S.isOpen() && document.activeElement === document.body) yesBtn.focus(); // it was switched off while it waited
      });
    }
    function choose(mode) {
      said.textContent = "";
      // The mode shown may be only where everybody starts. Pressing it then makes it their choice.
      var same = mode === M.get();
      if (same && (M.saved() || mode === "open")) { question.hidden = true; return; }
      if (mode === "open") { ask(); return; } // Open always asks first
      question.hidden = true;
      M.pick(mode).then(function (res) {
        if (res.ok && same && !res.stale) said.textContent = "Saved. Your mode is " + M.words(mode).label + "."; // nothing else shows it
        if (res.stale || res.ok || res.trying) return; // still trying: privacy.js says so and takes it back
        if (res.confirmNeeded) { ask(); return; }
        said.textContent = res.stillOpen
          ? "That did not save, so your boards are still shared. Please try again."
          : "Saved in this browser only. BeeZilla couldn't reach your account.";
      });
    }

    radios.forEach(function (r) {
      r.addEventListener("click", function () { choose(r.getAttribute("data-mode")); });
      r.addEventListener("keydown", function (e) {
        var step = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? M.order.length - 1 : 0;
        if (!step) return;
        e.preventDefault();
        choose(M.order[(M.order.indexOf(M.get()) + step) % M.order.length]);
        if (!asking()) onRadio().focus(); // otherwise the question has it
      });
    });
    yesBtn.addEventListener("click", yes);
    noBtn.addEventListener("click", notNow);

    // ── In and out ───────────────────────────────────────────────────────
    function show(from) {
      S.open(from || sign);
      onRadio().focus();
      section.scrollIntoView({ block: "nearest" });
    }
    sign.addEventListener("click", function () {
      if (S.isOpen() && S.from() === sign) S.close(false); // pressed again: away it goes, like the gear
      else show(sign);
    });
    window.addEventListener("bz:settings", function (e) {
      var open = !!(e.detail && e.detail.open);
      sign.setAttribute("aria-expanded", open ? "true" : "false");
      if (!open) question.hidden = true; // closing it is "Not now"
    });
    // Settings asks before it closes on Esc: an open question is answered first.
    window.addEventListener("bz:settings-esc", function (e) {
      if (!asking()) return;
      e.preventDefault();
      notNow();
    });
    // What went wrong stays until the mode changes again: Settings may have been closed before it was read.
    window.addEventListener("bz:privacy", function () { said.textContent = M.unsaved(); paint(); });
    // Lockdown that has not reached the account, on this page or one before it; "" once it has.
    window.addEventListener("bz:mode-unsaved", function () { said.textContent = M.unsaved(); });

    window.addEventListener("bz:mode-where", paint);

    window.BeeZillaModeSetting = { open: show };
    said.textContent = M.unsaved();
    paint();
    // The dock is wider now: what steps aside for it (the board's zoom bar) looks again.
    try { window.dispatchEvent(new Event("resize")); } catch (_) { /* old browsers */ }
  }

  if (window.BeeZillaMode) start();
  else window.addEventListener("bz:mode-ready", start, { once: true });
})();
