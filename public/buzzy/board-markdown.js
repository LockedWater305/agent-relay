/* Board conversation replies. Marked (pinned alongside this file) only lexes;
 * the renderer builds an allowlist of DOM nodes and never interprets model HTML.
 * Raw Markdown stays in chat state for history, exports and subsequent turns. */
(function (win) {
  "use strict";
  var pending = new WeakMap();
  function entities(text) {
    var names = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: "\u00a0" };
    return String(text || "").replace(/&(amp|lt|gt|quot|apos|nbsp|#\d{1,7}|#x[0-9a-f]{1,6});/gi, function (whole, name) {
      if (name[0] !== "#") return names[name.toLowerCase()] || whole;
      var hex = name[1].toLowerCase() === "x";
      var point = parseInt(name.slice(hex ? 2 : 1), hex ? 16 : 10);
      return point > 0 && point <= 0x10ffff && !(point >= 0xd800 && point <= 0xdfff) ? String.fromCodePoint(point) : whole;
    });
  }
  function hrefFor(raw) {
    var href = entities(raw);
    // No implicit loads, local/file/data schemes or protocol-relative links.
    if (!/^(?:https?:\/\/|\/(?!\/)|#)/i.test(href) || /[\s\\]/.test(href)) return null;
    for (var i = 0; i < href.length; i++) {
      var cp = href.charCodeAt(i);
      if (cp < 32 || cp === 127) return null;
    }
    try {
      var link = new URL(href, win.location.href);
      return /^(https?:)$/.test(link.protocol) && link.hostname && !link.username && !link.password ? link : null;
    } catch (_) { return null; }
  }

  // DOM for a growing answer is rebuilt as its Markdown closes. Return the
  // reader to the same link, never to a newly completed but different URL.
  function keepLinkFocus(scope) {
    var doc = scope.ownerDocument, active = doc.activeElement;
    if (!active || active.tagName !== "A" || !scope.contains(active) || !active.closest(".bz-md")) return null;
    var href = active.href, label = active.textContent;
    function matching(root) {
      return Array.from(root.querySelectorAll(".bz-md a[href]")).filter(function (a) {
        return a.href === href && a.textContent === label;
      });
    }
    var index = matching(scope).indexOf(active);
    if (index < 0) return null;
    return function (replacement) {
      var root = replacement || scope;
      // Never take focus back from a different control, or a closed card.
      if (!root.isConnected || (doc.activeElement && doc.activeElement !== doc.body)) return;
      var link = matching(root)[index];
      if (link) link.focus({ preventScroll: true });
    };
  }

  function renderBody(target, source, allowLinks) {
    var doc = target.ownerDocument, text = String(source == null ? "" : source);
    // Do not spend a frame reparsing an exceptionally large/pasted answer.
    // Plain text preserves the *whole* answer if parsing isn't available.
    function plain() { target.classList.remove("bz-md"); target.textContent = text; }
    if (!win.marked || typeof win.marked.lexer !== "function" || text.length > 150000) { plain(); return; }
    function word(to, value) { to.appendChild(doc.createTextNode(String(value || ""))); }
    function element(to, tag) { var node = doc.createElement(tag); to.appendChild(node); return node; }
    function contents(to, token) {
      if (Array.isArray(token.tokens)) paint(to, token.tokens);
      else word(to, entities(token.text));
    }
    function row(to, cells, tag) {
      var tr = element(to, "tr");
      cells.forEach(function (cell) { contents(element(tr, tag), cell); });
    }
    function paint(to, tokens) {
      tokens.forEach(function (t) {
        var node, href;
        switch (t.type) {
          case "space": case "def": return;
          case "paragraph": contents(element(to, "p"), t); return;
          case "heading": contents(element(to, "h" + Math.min(6, Math.max(1, t.depth || 1))), t); return;
          case "strong": case "em": case "del": case "blockquote": contents(element(to, t.type), t); return;
          case "hr": case "br": element(to, t.type); return;
          case "codespan": word(element(to, "code"), t.text); return;
          case "code": word(element(element(to, "pre"), "code"), t.text); return;
          case "list":
            node = element(to, t.ordered ? "ol" : "ul");
            if (t.ordered && t.start !== 1) node.start = t.start;
            t.items.forEach(function (item) { contents(element(node, "li"), item); });
            return;
          case "checkbox": word(to, t.checked ? "☑ " : "☐ "); return;
          case "table":
            node = element(to, "div"); node.className = "bz-md-table";
            node = element(node, "table"); row(element(node, "thead"), t.header, "th");
            var body = element(node, "tbody");
            t.rows.forEach(function (cells) { row(body, cells, "td"); }); return;
          case "link":
            href = allowLinks === false ? null : hrefFor(t.href);
            if (!href) { contents(to, t); return; }
            node = element(to, "a"); node.href = href.href;
            if (href.origin !== win.location.origin) { node.target = "_blank"; node.rel = "noopener noreferrer"; }
            contents(node, t); return;
          // Inline media is descriptive text only. Actual delivered board
          // artifacts stay in their existing, separately validated file cards.
          case "image": word(to, t.text || "Image"); return;
          case "html": case "escape": word(to, t.text); return;
          case "text": contents(to, t); return;
          default: word(to, t.raw); return;
        }
      });
    }
    try {
      var fragment = doc.createDocumentFragment();
      paint(fragment, win.marked.lexer(text, { gfm: true, breaks: true }));
      var restoreFocus = keepLinkFocus(target);
      target.replaceChildren(fragment);
      target.classList.add("bz-md");
    } catch (_) { plain(); return; }
    if (restoreFocus) restoreFocus();
  }

  function render(target, text, allowLinks) {
    var old = pending.get(target);
    if (old && old.timer) win.clearTimeout(old.timer);
    pending.delete(target);
    renderBody(target, text, allowLinks);
  }

  // Normal replies can grow each frame. Reparse/lay out a long prefix less
  // often so a busy stream doesn't spend most of its time blocking input.
  // Final/reopened replies use render(), which never waits on this cadence.
  function interval(length) {
    return length >= 100000 ? 500 : length >= 48000 ? 320 : length >= 16000 ? 140 : 0;
  }
  function paintLive(target, text, around) {
    function paint() { renderBody(target, text); }
    if (typeof around === "function") around(target, paint);
    else paint();
  }
  function queue(target, text, paintReply) {
    if (!win.requestAnimationFrame) { paintLive(target, text, paintReply); return; }
    var state = pending.get(target);
    if (!state) {
      state = { last: -Infinity, scheduled: false, timer: 0 };
      pending.set(target, state);
    }
    if (state.text === text) return;
    state.text = text;
    state.around = paintReply;
    if (state.scheduled) return;
    state.scheduled = true;
    function tick() {
      if (pending.get(target) !== state) return;
      if (!target.isConnected) { pending.delete(target); return; }
      var wait = interval(state.text.length) - (win.performance.now() - state.last);
      if (wait > 0) {
        state.timer = win.setTimeout(function () {
          state.timer = 0;
          win.requestAnimationFrame(tick);
        }, Math.ceil(wait));
        return;
      }
      state.scheduled = false;
      var around = state.around;
      state.around = null;
      paintLive(target, state.text, around);
      state.last = win.performance.now();
    }
    win.requestAnimationFrame(tick);
  }
  win.BeeZillaBoardMarkdown = { render: render, queue: queue, keepLinkFocus: keepLinkFocus };
})(window);
