/* Private Talk History excerpt review. This feature stays hidden without the scoped server source capability. */
(function () {
  "use strict";
  var API = "/api/buzzy/team/inspiration";
  var DRAG = "application/x-buzzy-team-saved-source";
  var scope = null, revision = 0, current = null, drag = null, modal = null, request = null;
  var sourceId = /^[A-Za-z0-9_-]{1,120}$/;
  var messageId = /^[1-9][0-9]{0,17}$/;
  var links = /(?:https?:\/\/|\/api\/|\b(?:data|blob):)/i;
  var obviousSecrets = /(?:-----BEGIN [A-Z ]*PRIVATE KEY-----|\b(?:sk-|gh[pousr]_|github_pat_|xox[baprs]-)[A-Za-z0-9_-]{16,}|\bBearer[ \t]+[A-Za-z0-9._~-]{16,}|\b(?:api[ _-]?key|password|secret|access[ _-]?token)[ \t]*[:=][ \t]*["']?\S{8,})/i;

  function el(tag, text, attrs) {
    var node = document.createElement(tag);
    if (text) node.textContent = text;
    if (attrs) Object.keys(attrs).forEach(function (key) { node.setAttribute(key, attrs[key]); });
    return node;
  }
  function matches(form) { return form && !form.closed && modal === form && current === form.source; }
  function wireUrl(owner, suffix) { return API + suffix + "?owner=" + encodeURIComponent(owner); }
  function get(url, abort) {
    return fetch(url, { credentials: "same-origin", cache: "no-store", signal: abort.signal }).then(async function (res) {
      return { status: res.status, data: res.ok ? await res.json() : null };
    });
  }
  function post(url, fields) {
    return fetch(url, { method: "POST", credentials: "same-origin", cache: "no-store",
      headers: { "Content-Type": "application/json" }, body: JSON.stringify(fields) }).then(async function (res) {
      return { status: res.status, data: res.ok ? await res.json() : null };
    });
  }
  function isSafe(p) {
    return p && (p.role === "user" || p.role === "assistant") && typeof p.text === "string" &&
      p.text.trim() && new TextEncoder().encode(p.text).length <= 4096 && !links.test(p.text) && !obviousSecrets.test(p.text);
  }
  function hide() {
    revision++;
    if (request) { request.abort(); request = null; }
    drag = null;
    current = null;
    if (scope) { scope.remove(); scope = null; }
    if (modal) close(modal, false);
  }
  function close(form, restore) {
    if (form.closed) return;
    form.closed = true;
    if (modal === form) modal = null;
    if (form.dialog.open) form.dialog.close();
    form.dialog.remove();
    if (restore && form.origin.isConnected) form.origin.focus();
  }
  function requestStatus(res) {
    if (res.status === 401 || res.status === 403 || res.status === 404) return "This saved text or team is no longer available for sharing.";
    if (res.status === 409) return "The preview changed or expired. Close this and review the saved text again.";
    return "Couldn’t review the saved text. Close this and try again.";
  }
  function addWords(container, message) {
    var item = el("div", null, { class: "bz-team-text-part" });
    item.appendChild(el("strong", message.role === "user" ? "You" : "Assistant"));
    item.appendChild(el("pre", message.text));
    container.appendChild(item);
  }
  function open(origin) {
    if (!current || modal) return;
    var source = current;
    var dialog = el("dialog", null, { class: "bz-team-text-dialog", "aria-labelledby": "bzTeamTextTitle" });
    if (typeof dialog.showModal !== "function") return;
    var title = el("h2", "Review saved text for My team", { id: "bzTeamTextTitle" });
    var body = el("div");
    var status = el("p", "", { role: "status", "aria-live": "polite" });
    var cancel = el("button", "Cancel", { type: "button" });
    var foot = el("div", null, { class: "bz-team-text-actions" });
    var form = { origin: origin, dialog: dialog, source: source, closed: false };
    cancel.addEventListener("click", function () { close(form, true); });
    dialog.addEventListener("cancel", function (ev) { ev.preventDefault(); close(form, true); });
    dialog.addEventListener("close", function () { close(form, true); });
    foot.appendChild(cancel);
    dialog.append(title, body, status, foot);
    document.body.appendChild(dialog);
    modal = form;

    var destination = el("fieldset");
    destination.appendChild(el("legend", "Choose a team"));
    var destLabel = el("label");
    var into = el("input", null, { type: "radio", name: "bz-team-text-destination" });
    destLabel.append(into, document.createTextNode("My team (the workspace you own)"));
    destination.appendChild(destLabel);
    body.append(destination, el("p", "Choose 1 to 8 saved messages. This pilot lets the workspace owner share only the selected text, not pictures, tools, or the rest of the conversation. Leave out passwords, keys, and private details."));
    var list = el("fieldset");
    list.appendChild(el("legend", "Saved messages"));
    var rows = source.messages.map(function (m, index) {
      var label = el("label", null, { class: "bz-team-text-choice" });
      var box = el("input", null, { type: "checkbox", "aria-label": "Select saved message " + (index + 1) });
      label.appendChild(box);
      addWords(label, m);
      list.appendChild(label);
      return { box: box, message: m };
    });
    var previewBtn = el("button", "Preview selected text", { type: "button" });
    body.append(list, previewBtn);
    function selected() { return rows.filter(function (r) { return r.box.checked; }); }
    function validate() {
      var count = selected().length;
      rows.forEach(function (r) { r.box.disabled = !r.box.checked && count >= 8; });
      previewBtn.disabled = !into.checked || count < 1 || count > 8;
    }
    into.addEventListener("change", validate);
    list.addEventListener("change", validate);
    validate();
    previewBtn.addEventListener("click", async function () {
      var picks = selected().map(function (r) { return r.message; });
      if (!matches(form) || previewBtn.disabled || !into.checked || !picks.length || picks.length > 8) return;
      var fields = { session: source.session, messages: picks.map(function (m) { return m.id; }) };
      into.disabled = true;
      rows.forEach(function (r) { r.box.disabled = true; });
      previewBtn.disabled = true;
      status.textContent = "Loading the preview…";
      try {
        var res = await post(wireUrl(source.owner, "/preview"), fields);
        if (!matches(form)) return;
        var preview = res.data && res.data.ok === true && res.data.preview;
        if (res.status !== 200 || !preview) { status.textContent = requestStatus(res); return; }
        if (!/^ti_[a-f0-9]{32}$/.test(preview.item) || !/^[a-f0-9]{64}$/.test(preview.token) ||
            !Number.isSafeInteger(preview.expires) || preview.expires <= Date.now() ||
            !Array.isArray(preview.messages) || preview.messages.length !== picks.length ||
            !preview.messages.every(function (m, i) { return isSafe(m) && m.role === picks[i].role && m.text === picks[i].text; })) {
          status.textContent = "The saved text changed or couldn’t be verified. Close this and review it again.";
          return;
        }
        var reviewed = el("section", null, { "aria-label": "Exact text to share" });
        preview.messages.forEach(function (m) { addWords(reviewed, m); });
        title.textContent = "Share this text with My team?";
        body.replaceChildren(el("p", "People with access to your team can read exactly this text, including teammates who join later. Nothing becomes public."), reviewed);
        status.textContent = "";
        var yes = el("button", "Yes, share with My team", { type: "button" });
        foot.appendChild(yes);
        cancel.focus();
        yes.addEventListener("click", async function () {
          if (!matches(form) || yes.disabled) return;
          yes.disabled = true;
          if (Date.now() >= preview.expires) { status.textContent = "The preview expired. Close this and review it again."; return; }
          status.textContent = "Sharing with My team…";
          try {
            var result = await post(wireUrl(source.owner, ""), { session: fields.session, messages: fields.messages,
              item: preview.item, token: preview.token, expires: preview.expires, confirm: true });
            if (!matches(form)) return;
            if (result.status === 201 && result.data && result.data.ok === true && result.data.id === preview.item) {
              title.textContent = "Shared with My team";
              body.replaceChildren(el("p", "Only the reviewed text was shared."));
              status.textContent = "";
              cancel.textContent = "Done";
              yes.remove();
              cancel.focus();
            } else {
              status.textContent = result.status >= 500 || result.status === 201
                ? "Couldn’t verify whether sharing finished. Don’t retry without checking My team."
                : requestStatus(result);
            }
          } catch (_) {
            if (matches(form)) status.textContent = "Couldn’t verify whether sharing finished. Don’t retry without checking My team.";
          }
        });
      } catch (_) { if (matches(form)) status.textContent = "Couldn’t load a preview. Nothing was shared."; }
    });
    dialog.showModal();
    into.focus();
  }

  function dragTarget(e) { return e.target instanceof Element ? e.target.closest("#bzTeamRail, #bzTeamPhone") : null; }
  function dragHere(e) {
    return drag && current === drag.source && e.dataTransfer &&
      Array.from(e.dataTransfer.types).includes(DRAG) ? dragTarget(e) : null;
  }
  document.addEventListener("dragover", function (e) {
    if (!dragHere(e)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "copy";
  });
  document.addEventListener("drop", function (e) {
    var target = dragHere(e);
    if (!target || e.dataTransfer.getData(DRAG) !== drag.marker) return;
    e.preventDefault();
    drag = null;
    open(target);
  });

  async function showSaved(session) {
    hide();
    if (window.beezilla || typeof session !== "string" || !sourceId.test(session) ||
        typeof HTMLDialogElement === "undefined" || typeof HTMLDialogElement.prototype.showModal !== "function") return;
    var host = document.getElementById("bzTeamTextActions");
    if (!host) return;
    var mine = revision, abort = new AbortController();
    request = abort;
    try {
      var r = await get("/api/buzzy/team", abort);
      if (mine !== revision || r.status !== 200 || !r.data || r.data.ok !== true) return;
      var actor = r.data.acting, owner = actor && actor.accountId;
      if (!actor || actor.isOwner !== true || actor.role !== "owner" || typeof owner !== "string" || !sourceId.test(owner) ||
          !Array.isArray(r.data.members) || !r.data.members.some(function (m) { return m && m.status === "active"; })) return;
      var r2 = await get(wireUrl(owner, "/source") + "&session=" + encodeURIComponent(session), abort);
      var data = r2.data;
      if (mine !== revision || r2.status !== 200 || !data || data.ok !== true || data.sessionId !== session ||
          data.owner !== owner || !Array.isArray(data.messages) || data.messages.length > 50) return;
      var ids = new Set();
      var messages = [];
      for (var i = 0; i < data.messages.length; i++) {
        var m = data.messages[i];
        if (!m || typeof m.id !== "string" || !messageId.test(m.id) || ids.has(m.id)) return;
        ids.add(m.id);
        if (isSafe(m)) messages.push({ id: m.id, role: m.role, text: m.text });
      }
      if (!messages.length) return;
      current = { owner: owner, session: session, messages: messages };
      var button = el("button", "Review for My team", { type: "button", draggable: "true", "aria-haspopup": "dialog" });
      button.addEventListener("click", function () { if (scope === button && button.isConnected) open(button); });
      button.addEventListener("dragstart", function (e) {
        if (scope !== button || !button.isConnected || !current || !e.dataTransfer) { e.preventDefault(); return; }
        var marker = Array.from(crypto.getRandomValues(new Uint32Array(4))).join("-");
        drag = { marker: marker, source: current };
        e.dataTransfer.effectAllowed = "copy";
        e.dataTransfer.setData(DRAG, marker); // not a session ID, message ID, text, or credential
      });
      button.addEventListener("dragend", function () { drag = null; });
      scope = button;
      host.appendChild(button);
    } catch (_) { /* feature disabled, source unavailable, or navigation cancelled */ }
    finally { if (request === abort) request = null; }
  }

  window.BeeZillaTeamText = { showSaved: showSaved, clear: hide };
})();
