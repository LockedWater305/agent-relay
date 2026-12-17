/* share.js — the BeeZilla Share window.
 *
 *   BeeZillaShare.open({ docId, title, returnFocus })   opens the dialog for a document
 *   BeeZillaShare.close()                               closes it; does nothing when closed
 *   BeeZillaShare.isOpen()                              true while the window or its pill is up
 *
 * Plain IIFE, no dependencies. Load share.css with it, and qr.js before it (window.BeeZillaQR
 * draws the QR code of a public link). Every request uses the signed-in session
 * (credentials "same-origin"). Text from the server only ever goes in through textContent; the
 * QR code is the one piece of markup, parsed with DOMParser from our own encoder's output.
 *
 * Sharing is always an explicit choice. Neither "Selected team" nor "Public" is preselected,
 * and a public link is created only after its warning is on screen and its button is pressed.
 */
(function () {
  "use strict";

  var FOCUSABLE = [
    "a[href]",
    "button:not([disabled])",
    "input:not([disabled]):not([type='hidden'])",
    "select:not([disabled])",
    "textarea:not([disabled])",
    "[tabindex]:not([tabindex='-1'])"
  ].join(", ");

  var ROLE_OPTIONS = [["member", "Member"], ["reviewer", "Reviewer"], ["admin", "Admin"]];
  var ROLE_NAMES = { owner: "Owner", admin: "Admin", member: "Member", reviewer: "Reviewer" };
  var STATUS_NAMES = { invited: "Invited", active: "Active", revoked: "Revoked" };

  var session = null;   // the open window: { token, close, minimise, restore }
  var tokens = 0;
  var teamGuideOffered = false;

  // ---- DOM helpers: elements and text only ------------------------------------------------

  function make(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = text;
    return node;
  }

  function clear(node) {
    while (node.firstChild) node.removeChild(node.firstChild);
  }

  function say(node, text) {
    node.textContent = text || "";
  }

  function nameOf(map, key) {
    return typeof key === "string" && Object.prototype.hasOwnProperty.call(map, key)
      ? map[key]
      : String(key || "");
  }

  // Visible focusable controls inside a container, in tab order.
  function focusables(container) {
    var found = container.querySelectorAll(FOCUSABLE);
    var out = [];
    for (var i = 0; i < found.length; i++) {
      if (found[i].getClientRects().length > 0) out.push(found[i]);
    }
    return out;
  }

  function absolute(path) {
    if (/^https?:\/\//i.test(path)) return path;
    return location.origin + (path.charAt(0) === "/" ? "" : "/") + path;
  }

  function makeCard(name, value, heading, text) {
    var label = make("label", "sh-card");
    var input = make("input", "sh-radio");
    input.type = "radio";
    input.name = name;
    input.value = value;
    var words = make("span", "sh-card-text");
    words.appendChild(make("span", "sh-card-title", heading));
    var desc = make("span", "sh-card-desc", text);
    words.appendChild(desc);
    label.appendChild(input);
    label.appendChild(words);
    return { label: label, input: input, desc: desc };
  }

  // ---- requests ---------------------------------------------------------------------------

  // One API call. Always resolves to { ok, status, data }; a network failure has status 0.
  function api(method, path, body) {
    var init = { method: method, credentials: "same-origin", headers: { Accept: "application/json" } };
    if (body !== undefined) {
      init.headers["Content-Type"] = "application/json";
      init.body = JSON.stringify(body);
    }
    return fetch(path, init)
      .then(function (res) {
        return res.text().then(function (text) {
          var data = null;
          if (text) {
            try { data = JSON.parse(text); } catch (e) { data = null; }
          }
          return { ok: res.ok, status: res.status, data: data };
        });
      })
      .catch(function () {
        return { ok: false, status: 0, data: null };
      });
  }

  // A sentence for a failed call, carrying the server's own error text. Its errors look like
  // { error: "text", code: "code" }.
  function failure(prefix, res) {
    if (res.status === 0) return prefix + "BeeZilla could not be reached. Check your connection.";
    var data = res.data || {};
    var text = typeof data.error === "string" && data.error ? data.error : "";
    if (!text) text = "Something went wrong on BeeZilla's side. Try again in a moment.";
    return prefix + text;
  }

  // The QR code of a link as an inline svg. Only our encoder's markup is parsed here.
  function qrNode(text) {
    try {
      var QR = window.BeeZillaQR;
      if (!QR || typeof QR.svg !== "function") throw new Error("qr.js is not loaded");
      // Whole pixels per module, so the modules stay crisp: about 200px including the quiet zone.
      var modules = QR.encode(text).size + 8;   // symbol plus the default 4-module quiet zone
      var px = modules * Math.max(2, Math.floor(200 / modules));
      var markup = QR.svg(text, { label: "QR code for the public link", size: px });
      var doc = new DOMParser().parseFromString(markup, "image/svg+xml");
      if (!doc.documentElement || doc.getElementsByTagName("parsererror").length) throw new Error("bad svg");
      return document.importNode(doc.documentElement, true);
    } catch (e) {
      return make("p", "sh-note", "The QR code could not be drawn. Copy the link instead.");
    }
  }

  function expiryText(value) {
    var when = value ? new Date(value) : null;
    if (when && !isNaN(when.getTime())) {
      return "Turns off on " + when.toLocaleString(undefined, {
        day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit"
      }) + ".";
    }
    // The server has not given a date for this link, but every link has a limit.
    return "Turns off automatically after a time limit.";
  }

  // Copies the field's text. "Link copied." is shown only when the copy really happened.
  function copyField(field, feedback) {
    if (!field.value) return;
    field.focus();
    field.select();
    function byCommand() {
      var copied = false;
      try {
        copied = typeof document.execCommand === "function" && document.execCommand("copy");
      } catch (e) {
        copied = false;
      }
      say(feedback, copied ? "Link copied." : "Couldn't copy — select the link and copy it.");
    }
    if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
      navigator.clipboard.writeText(field.value).then(function () {
        say(feedback, "Link copied.");
      }, byCommand);
    } else {
      byCommand();
    }
  }

  // ---- the window -------------------------------------------------------------------------

  // The desktop app serves its pages from this computer (127.0.0.1). A public or
  // team link made there would point at a machine nobody else can reach, so the
  // window says how sharing works instead of making a link that cannot work.
  function openOnDesktop(options) {
    var teamOnly = options.teamOnly === true;
    var title = typeof options.title === "string" && options.title.trim() ? options.title.trim() : "this document";
    var returnTo = options.returnFocus || document.activeElement || null;
    var root = make("div", "sh-root");
    var scrim = make("div", "sh-scrim");
    var dialog = make("div", "sh-dialog");
    dialog.setAttribute("role", "dialog");
    dialog.setAttribute("aria-modal", "true");
    dialog.setAttribute("aria-label", teamOnly ? "My team" : "Share");
    dialog.tabIndex = -1;
    var head = make("header", "sh-head");
    head.appendChild(make("h2", "sh-title", teamOnly ? "My team" : "Share “" + title + "”"));
    var closeBtn = make("button", "sh-icon", "✕");
    closeBtn.type = "button";
    closeBtn.title = "Close";
    closeBtn.setAttribute("aria-label", "Close");
    var actions = make("div", "sh-head-actions");
    actions.appendChild(closeBtn);
    head.appendChild(actions);
    var body = make("div", "sh-body");
    body.appendChild(make("p", "sh-hint", teamOnly
      ? "Team invitations are available on the BeeZilla website. Nothing from this app is uploaded."
      : "Sharing works on the BeeZilla website. In the desktop app your documents stay on this computer and nothing is uploaded."));
    if (!teamOnly) body.appendChild(make("p", "sh-hint",
      "To share this one, download it and send the file yourself."));
    dialog.appendChild(head);
    dialog.appendChild(body);
    root.appendChild(scrim);
    root.appendChild(dialog);
    document.body.appendChild(root);
    function done() {
      document.removeEventListener("keydown", onKey, true);
      if (root.parentNode) root.parentNode.removeChild(root);
      if (returnTo && document.documentElement.contains(returnTo) && typeof returnTo.focus === "function") returnTo.focus();
    }
    function onKey(e) { if (e.key === "Escape") { e.preventDefault(); done(); } }
    closeBtn.addEventListener("click", done);
    // Its X or Esc closes it, never a click on the scrim ("no click-outside-to-close").
    document.addEventListener("keydown", onKey, true);
    closeBtn.focus();
  }

  // Read-only private Team feed. An explicit roster-derived selection scopes every request.
  // Keep it out of both document Share and the public/personal inspiration surfaces.
  function makeTeamInspiration(uid, isCurrent) {
    var ownerId = /^[A-Za-z0-9_-]{1,120}$/;
    var itemId = /^ti_[a-f0-9]{32}$/;
    var privateApi = "/api/buzzy/team/inspiration";
    var choices = [];
    var active = null;
    var request = null;
    var version = 0;
    var locked = typeof window.bzPrivacy === "function" && window.bzPrivacy() === "lockdown";

    var root = make("section", "sh-team-feed");
    root.setAttribute("aria-label", "Team inspiration");
    root.hidden = true;

    var opener = make("button", "sh-btn", "Team inspiration");
    opener.type = "button";
    opener.setAttribute("aria-controls", uid + "-team-inspiration");
    opener.setAttribute("aria-expanded", "false");
    var panel = make("div", "sh-team-feed-panel");
    panel.id = uid + "-team-inspiration";
    panel.hidden = true;

    var label = make("label", "sh-field");
    label.appendChild(make("span", "sh-field-label", "Choose one team"));
    var chooser = make("select", "sh-input");
    label.appendChild(chooser);
    var openTeam = make("button", "sh-btn sh-btn-primary", "Open team inspiration");
    openTeam.type = "button";
    openTeam.disabled = true;

    var heading = make("h4", "sh-team-feed-title");
    heading.hidden = true;
    heading.tabIndex = -1;
    var status = make("p", "sh-status");
    status.setAttribute("role", "status");
    status.setAttribute("aria-live", "polite");

    var list = make("ol", "sh-team-feed-list");
    list.hidden = true;
    var detail = make("section", "sh-team-feed-detail");
    detail.setAttribute("aria-label", "Selected shared text");
    detail.hidden = true;
    var parts = make("div", "sh-team-feed-parts");
    var back = make("button", "sh-btn", "Back to team list");
    back.type = "button";
    detail.append(parts, back);
    var target = null;

    panel.append(
      make("p", "sh-note", "Read saved text shared with one team. No public or personal suggestions are mixed into this list."),
      label, openTeam, heading, status, list, detail
    );
    root.append(opener, panel);

    function stop() {
      version++;
      if (request) request.abort();
      request = null;
    }

    function reset() {
      stop();
      active = null;
      target = null;
      clear(list);
      clear(parts);
      list.hidden = true;
      detail.hidden = true;
      heading.hidden = true;
      say(heading, "");
      say(status, "");
    }

    function collapse() {
      reset();
      panel.hidden = true;
      chooser.selectedIndex = 0;
      openTeam.disabled = true;
      opener.setAttribute("aria-expanded", "false");
    }

    function dateLabel(value) {
      if (typeof value !== "string" || value.length > 45) return "";
      var date = new Date(value);
      if (Number.isNaN(date.getTime())) return "";
      return date.toLocaleDateString(undefined, { dateStyle: "medium", timeZone: "UTC" });
    }

    function setRoster(data) {
      collapse();
      choices = [];
      var seen = new Set();
      var acting = data.acting;
      if (acting && acting.isOwner === true && acting.role === "owner" &&
          typeof acting.accountId === "string" && ownerId.test(acting.accountId)) {
        choices.push({ id: acting.accountId, label: "My team (you own it)" });
        seen.add(acting.accountId);
      }
      var otherTeams = (Array.isArray(data.memberOf) ? data.memberOf : []).filter(function (m) {
        return m && m.status === "active" && typeof m.owner_user_id === "string" && ownerId.test(m.owner_user_id) &&
          (m.role === "admin" || m.role === "member" || m.role === "reviewer");
      }).slice().sort(function (a, b) { return a.owner_user_id.localeCompare(b.owner_user_id); });
      var joined = 0;
      otherTeams.forEach(function (m) {
        if (seen.has(m.owner_user_id)) return;
        seen.add(m.owner_user_id);
        var when = dateLabel(m.accepted_at);
        choices.push({ id: m.owner_user_id,
          label: "Joined team " + (++joined) + " (" + ROLE_NAMES[m.role] + (when ? ", joined " + when : "") + ")" });
      });

      clear(chooser);
      var blank = make("option", null, "Select a team");
      blank.value = "";
      chooser.appendChild(blank);
      choices.forEach(function (c, i) {
        var opt = make("option", null, c.label);
        opt.value = String(i + 1); // this dialog's index, never the account ID
        chooser.appendChild(opt);
      });
      root.hidden = locked || !choices.length;
    }

    async function read(team, item) {
      stop();
      var mine = version;
      var abort = new AbortController();
      request = abort;
      var url = privateApi + (item ? "/" + encodeURIComponent(item) : "") + "?owner=" + encodeURIComponent(team.id);
      var result = { status: 0, data: null };
      try {
        var res = await fetch(url, { method: "GET", credentials: "same-origin", cache: "no-store",
          headers: { Accept: "application/json" }, signal: abort.signal });
        result = { status: res.status, data: res.ok ? await res.json() : null };
      } catch (_) { /* cancelled or unavailable */ }
      finally { if (request === abort) request = null; }
      return isCurrent() && mine === version && active === team && !panel.hidden ? result : null;
    }

    function unavailable(result, isDetail) {
      return result.status === 401 || result.status === 403 || result.status === 404
        ? (isDetail ? "That text is no longer available to you in this team."
          : "Team inspiration isn’t available for this team right now.")
        : "Couldn’t load team inspiration. Try again.";
    }

    function showDetail(item, returnTo) {
      var team = active;
      if (!team || !isCurrent() || panel.hidden) return;
      target = returnTo;
      list.hidden = true;
      detail.hidden = false;
      clear(parts);
      say(status, "Loading shared text…");
      back.focus();
      read(team, item.id).then(function (result) {
        if (!result) return;
        var data = result.data;
        var messages = data && data.ok === true && data.item && data.item.id === item.id && data.item.messages;
        if (result.status !== 200 || !Array.isArray(messages) || messages.length !== item.messages ||
            !messages.every(function (m) {
              return m && (m.role === "user" || m.role === "assistant") && typeof m.text === "string" &&
                m.text.trim() && new TextEncoder().encode(m.text).length <= 4096 &&
                !/(?:https?:\/\/|\/api\/|\b(?:data|blob):)/i.test(m.text);
            })) {
          say(status, unavailable(result, true));
          return;
        }
        say(status, "");
        messages.forEach(function (m) {
          var line = make("article", "sh-team-feed-part");
          line.append(make("strong", null, m.role === "user" ? "Author" : "Assistant"), make("pre", null, m.text));
          parts.appendChild(line);
        });
      });
    }

    chooser.addEventListener("change", function () {
      reset();
      openTeam.disabled = !choices[chooser.selectedIndex - 1];
    });
    opener.addEventListener("click", function () {
      if (!isCurrent() || root.hidden) return;
      if (!panel.hidden) { collapse(); return; }
      panel.hidden = false;
      opener.setAttribute("aria-expanded", "true");
      chooser.focus();
    });
    back.addEventListener("click", function () {
      if (!active) return;
      stop();
      clear(parts);
      detail.hidden = true;
      list.hidden = false;
      say(status, "");
      if (target && target.isConnected) target.focus();
      target = null;
    });
    openTeam.addEventListener("click", function () {
      var selected = choices[chooser.selectedIndex - 1];
      if (!selected || !isCurrent() || panel.hidden) return;
      reset();
      active = selected;
      say(heading, "Shared text in " + selected.label);
      heading.hidden = false;
      heading.focus();
      say(status, "Loading team inspiration…");
      read(selected, "").then(function (result) {
        if (!result) return;
        var data = result.data;
        var items = data && data.ok === true && data.items;
        var ids = new Set();
        if (result.status !== 200 || !Array.isArray(items) || items.length > 40 || !items.every(function (item) {
          if (!item || typeof item.id !== "string" || !itemId.test(item.id) || ids.has(item.id) ||
              !Number.isInteger(item.messages) || item.messages < 1 || item.messages > 8) return false;
          ids.add(item.id);
          return true;
        })) {
          say(status, unavailable(result, false));
          return;
        }
        if (!items.length) { say(status, "No saved text has been shared with this team yet."); return; }
        say(status, "");
        list.hidden = false;
        items.forEach(function (item, index) {
          var row = make("li");
          var button = make("button", "sh-btn", "View shared text " + (index + 1));
          button.type = "button";
          button.addEventListener("click", function () {
            if (active === selected && list.contains(button)) showDetail(item, button);
          });
          var when = dateLabel(item.createdAt);
          row.append(button, make("span", "sh-team-feed-meta", item.messages +
            (item.messages === 1 ? " message" : " messages") + (when ? " · " + when : "")));
          list.appendChild(row);
        });
      });
    });

    function privacyChanged(event) {
      locked = !!event.detail && event.detail.mode === "lockdown";
      var focused = root.contains(document.activeElement);
      if (locked) collapse();
      root.hidden = locked || !choices.length;
      if (locked && focused && !root.parentElement.hidden) {
        var dialog = root.closest('[role="dialog"]');
        if (dialog) dialog.focus();
      }
    }
    window.addEventListener("bz:privacy", privacyChanged);
    return { root: root, setRoster: setRoster, collapse: collapse, dispose: function () {
      collapse();
      window.removeEventListener("bz:privacy", privacyChanged);
    } };
  }

  // This optional walkthrough is help text, not a simulated share. Its first showing
  // is local to this page; it never writes storage, requests a resource, or changes Team state.
  function makeTeamGuide(uid) {
    var steps = [
      ["Open your saved History",
        "Open a saved conversation from History. If private Team sharing is available and you own the workspace, look for Review for My team."],
      ["Choose the team and messages",
        "Click Review for My team, or drag that control onto the My team icon at the lower left. Choose My team (the workspace you own) and select only the saved messages you want to share."],
      ["Preview first, then decide",
        "Choose Preview selected text and check the exact excerpt. Only Yes, share with My team in the real review shares it with that team. Leave out anything you don’t want them to read."]
    ];
    var at = -1;
    var root = make("section", "sh-team-guide");
    root.setAttribute("aria-label", "My team walkthrough");
    var replay = make("button", "sh-btn", "Show My team walkthrough");
    replay.type = "button";
    replay.setAttribute("aria-controls", uid + "-team-guide");
    replay.setAttribute("aria-expanded", "false");

    var panel = make("div", "sh-team-guide-panel");
    panel.id = uid + "-team-guide";
    panel.hidden = true;
    var count = make("p", "sh-team-guide-step");
    var heading = make("h3", "sh-team-guide-title");
    heading.tabIndex = -1;
    heading.setAttribute("aria-describedby", uid + "-team-guide-step");
    count.id = uid + "-team-guide-step";
    var words = make("p", "sh-note");
    var note = make("p", "sh-team-guide-note", "This guide doesn’t share anything.");
    var controls = make("div", "sh-team-guide-controls");
    var skip = make("button", "sh-btn", "Skip walkthrough");
    var back = make("button", "sh-btn", "Back");
    var next = make("button", "sh-btn sh-btn-primary", "Next");
    skip.type = back.type = next.type = "button";
    controls.append(skip, back, next);
    panel.append(count, heading, words, note, controls);
    root.append(replay, panel);

    function paint(moveFocus) {
      if (at === -1) {
        say(count, "My team");
        say(heading, "Want a quick walkthrough?");
        say(words, "See how to review something from your saved History and share it with your team.");
        back.hidden = true;
        say(next, "Walk me through it");
        return;
      }
      say(count, "Step " + (at + 1) + " of " + steps.length);
      say(heading, steps[at][0]);
      say(words, steps[at][1]);
      back.hidden = at === 0;
      say(next, at < steps.length - 1 ? "Next" : "Done");
      if (moveFocus) heading.focus();
    }

    function start(moveFocus) {
      at = moveFocus ? 0 : -1;
      replay.hidden = true;
      replay.setAttribute("aria-expanded", "true");
      panel.hidden = false;
      paint(moveFocus);
    }

    function end() {
      panel.hidden = true;
      replay.hidden = false;
      replay.setAttribute("aria-expanded", "false");
      replay.focus();
    }

    replay.addEventListener("click", function () { start(true); });
    skip.addEventListener("click", end);
    back.addEventListener("click", function () { if (at > 0) { at--; paint(true); } });
    next.addEventListener("click", function () {
      if (at >= steps.length - 1) end();
      else { at++; paint(true); }
    });
    if (!teamGuideOffered) {
      teamGuideOffered = true;
      start(false);
    }
    return root;
  }

  function open(options) {
    options = options || {};
    if (window.beezilla) { openOnDesktop(options); return; }
    if (session) session.close();

    // The rail opens team management, not a document share. Do not create or even list public links here.
    var teamOnly = options.teamOnly === true;
    var docId = teamOnly || options.docId === undefined || options.docId === null ? "" : String(options.docId);
    var title = typeof options.title === "string" && options.title.trim() ? options.title.trim() : "Untitled";
    var returnTo = options.returnFocus || document.activeElement || null;
    var token = ++tokens;
    var uid = "sh-" + token;

    var minimised = false;
    var lastFocus = null;
    var link = null;            // { id, absolute, expiresAt } while a public link is on
    var teamLoading = false;
    var inviting = false;
    var creating = false;
    var turningOff = false;

    function current() {
      return session !== null && session.token === token;
    }

    // Header: title, minimise, close.
    var root = make("div", "sh-root");
    var scrim = make("div", "sh-scrim");
    var dialog = make("div", "sh-dialog");
    dialog.setAttribute("role", "dialog");
    dialog.setAttribute("aria-modal", "true");
    dialog.setAttribute("aria-labelledby", uid + "-title");
    dialog.tabIndex = -1;

    var head = make("header", "sh-head");
    var heading = make("h2", "sh-title", teamOnly ? "My team" : "Share “" + title + "”");
    heading.id = uid + "-title";
    var actions = make("div", "sh-head-actions");
    var minimiseBtn = make("button", "sh-icon", "–");
    minimiseBtn.type = "button";
    minimiseBtn.title = "Minimise";
    minimiseBtn.setAttribute("aria-label", "Minimise");
    var closeBtn = make("button", "sh-icon", "✕");
    closeBtn.type = "button";
    closeBtn.title = "Close";
    closeBtn.setAttribute("aria-label", "Close");
    actions.appendChild(minimiseBtn);
    actions.appendChild(closeBtn);
    head.appendChild(heading);
    head.appendChild(actions);

    // Who can see it: two cards, neither checked.
    var body = make("div", "sh-body");
    var choices = make("fieldset", "sh-choices");
    choices.appendChild(make("legend", "sh-legend", "Who can see this?"));
    var hint = make("p", "sh-hint", "Nothing is shared until you choose one.");
    choices.appendChild(hint);
    var cards = make("div", "sh-cards");
    var group = uid + "-who";
    var teamCard = makeCard(group, "team", "Selected team", "Only people on your team.");
    var publicCard = makeCard(group, "public", "Public", "Anyone with the link can read it.");
    if (!docId) {
      publicCard.input.disabled = true;
      publicCard.label.classList.add("sh-card-disabled");
      say(publicCard.desc, "Make or open a document first.");
    }
    cards.appendChild(teamCard.label);
    cards.appendChild(publicCard.label);
    choices.appendChild(cards);

    // Selected team: the team list, and the invite form for the owner.
    var teamPanel = make("section", "sh-panel sh-panel-team");
    teamPanel.setAttribute("aria-label", teamOnly ? "Team members" : "Selected team");
    teamPanel.hidden = true;
    teamPanel.appendChild(make("p", "sh-note", teamOnly
      ? "Invite specific people to your workspace. Teammates sign in with the email you invited and can open your work. This does not make your work public."
      : "Teammates you invite sign in with their own email and can open your work; nothing becomes public."));
    if (teamOnly) teamPanel.appendChild(makeTeamGuide(uid));
    var teamStatus = make("p", "sh-status");
    teamStatus.setAttribute("role", "status");
    var memberList = make("ul", "sh-members");
    var noMembers = make("p", "sh-empty", "No teammates yet.");
    noMembers.hidden = true;
    var ownerNote = make("p", "sh-note", "Only the owner can invite teammates.");
    ownerNote.hidden = true;
    var showInviteBtn = make("button", "sh-btn sh-btn-primary", "Invite a teammate");
    showInviteBtn.type = "button";
    showInviteBtn.hidden = true;
    var showingInviteForm = false;
    var joinedNote = make("p", "sh-note");
    joinedNote.hidden = true;

    var inviteForm = make("form", "sh-invite");
    inviteForm.noValidate = true;
    inviteForm.hidden = true;
    var emailField = make("label", "sh-field");
    emailField.appendChild(make("span", "sh-field-label", "Teammate's email"));
    var emailInput = make("input", "sh-input");
    emailInput.type = "email";
    emailInput.name = "email";
    emailInput.autocomplete = "off";
    emailInput.setAttribute("placeholder", "name@example.com");
    emailField.appendChild(emailInput);
    var roleField = make("label", "sh-field");
    roleField.appendChild(make("span", "sh-field-label", "Role"));
    var roleSelect = make("select", "sh-input");
    roleSelect.name = "role";
    for (var r = 0; r < ROLE_OPTIONS.length; r++) {
      var option = make("option", null, ROLE_OPTIONS[r][1]);
      option.value = ROLE_OPTIONS[r][0];
      roleSelect.appendChild(option);
    }
    roleField.appendChild(roleSelect);
    var inviteRow = make("div", "sh-invite-row");
    inviteRow.appendChild(emailField);
    inviteRow.appendChild(roleField);
    var inviteBtn = make("button", "sh-btn sh-btn-primary", "Create invitation");
    inviteBtn.type = "submit";
    var inviteStatus = make("p", "sh-status");
    inviteStatus.setAttribute("role", "status");
    var inviteResult = make("div", "sh-invite-result");
    inviteResult.hidden = true;
    var inviteLink = make("input", "sh-input sh-link-field");
    inviteLink.type = "text";
    inviteLink.readOnly = true;
    inviteLink.setAttribute("aria-label", "Invitation link");
    var inviteCopy = make("button", "sh-btn", "Copy");
    inviteCopy.type = "button";
    var inviteCopyRow = make("div", "sh-copy-row");
    inviteCopyRow.appendChild(inviteLink);
    inviteCopyRow.appendChild(inviteCopy);
    var inviteCopyMsg = make("p", "sh-status");
    inviteCopyMsg.setAttribute("role", "status");
    inviteResult.appendChild(inviteCopyRow);
    inviteResult.appendChild(inviteCopyMsg);
    inviteForm.appendChild(inviteRow);
    inviteForm.appendChild(inviteBtn);
    inviteForm.appendChild(inviteStatus);
    inviteForm.appendChild(inviteResult);

    teamPanel.appendChild(teamStatus);
    teamPanel.appendChild(memberList);
    teamPanel.appendChild(noMembers);
    teamPanel.appendChild(ownerNote);
    if (teamOnly) {
      teamPanel.appendChild(joinedNote);
      teamPanel.appendChild(showInviteBtn);
      showInviteBtn.addEventListener("click", function () {
        showingInviteForm = true;
        showInviteBtn.hidden = true;
        inviteForm.hidden = false;
        emailInput.focus();
      });
    }
    teamPanel.appendChild(inviteForm);
    var teamInspiration = teamOnly ? makeTeamInspiration(uid, current) : null;
    if (teamInspiration) teamPanel.appendChild(teamInspiration.root);

    // Public: the warning first, then the link once it exists.
    var publicPanel = make("section", "sh-panel sh-panel-public");
    publicPanel.setAttribute("aria-label", "Public");
    publicPanel.hidden = true;
    publicPanel.appendChild(make("div", "sh-warning",
      "This makes the accepted version of “" + title +
      "” readable by anyone who has the link. You can turn the link off at any time."));
    var createBtn = make("button", "sh-btn sh-btn-primary", "Create public link");
    createBtn.type = "button";
    createBtn.disabled = !docId;
    var pubStatus = make("p", "sh-status");
    pubStatus.setAttribute("role", "status");
    var linkBox = make("div", "sh-link");
    linkBox.hidden = true;
    var linkField = make("input", "sh-input sh-link-field");
    linkField.type = "text";
    linkField.readOnly = true;
    linkField.id = uid + "-link";
    var linkLabel = make("label", "sh-field-label", "Public link");
    linkLabel.htmlFor = linkField.id;
    var copyBtn = make("button", "sh-btn", "Copy");
    copyBtn.type = "button";
    var copyRow = make("div", "sh-copy-row");
    copyRow.appendChild(linkField);
    copyRow.appendChild(copyBtn);
    var copyMsg = make("p", "sh-status");
    copyMsg.setAttribute("role", "status");
    var qr = make("figure", "sh-qr");
    var qrSlot = make("div", "sh-qr-slot");
    qr.appendChild(qrSlot);
    qr.appendChild(make("figcaption", "sh-qr-caption", "QR code for the public link"));
    var expiry = make("p", "sh-expiry");
    var offBtn = make("button", "sh-btn sh-btn-danger", "Turn link off");
    offBtn.type = "button";
    linkBox.appendChild(linkLabel);
    linkBox.appendChild(copyRow);
    linkBox.appendChild(copyMsg);
    linkBox.appendChild(qr);
    linkBox.appendChild(expiry);
    linkBox.appendChild(offBtn);
    var activeLinks = make("div", "sh-active-links");
    publicPanel.appendChild(activeLinks);
    publicPanel.appendChild(createBtn);
    publicPanel.appendChild(pubStatus);
    publicPanel.appendChild(linkBox);

    if (!teamOnly) body.appendChild(choices);
    body.appendChild(teamPanel);
    if (!teamOnly) body.appendChild(publicPanel);
    dialog.appendChild(head);
    dialog.appendChild(body);
    root.appendChild(scrim);
    root.appendChild(dialog);

    // The pill that stands in for the window while it is minimised (bottom-left).
    var pill = make("button", "sh-pill", teamOnly ? "My team" : "Share “" + title + "”");
    pill.type = "button";
    pill.title = "Show the share window";
    pill.hidden = true;

    document.body.appendChild(root);
    document.body.appendChild(pill);

    // ---- choosing who can see it ----------------------------------------------------------

    function chooseMode(mode) {
      teamCard.label.classList.toggle("sh-card-on", mode === "team");
      publicCard.label.classList.toggle("sh-card-on", mode === "public");
      teamPanel.hidden = mode !== "team";
      publicPanel.hidden = mode !== "public";
      if (mode === "team") loadTeam();
    }
    teamCard.input.addEventListener("change", function () { chooseMode("team"); });
    publicCard.input.addEventListener("change", function () { chooseMode("public"); });

    // ---- selected team ---------------------------------------------------------------------

    function renderMembers(members) {
      clear(memberList);
      for (var i = 0; i < members.length; i++) {
        var member = members[i] || {};
        var row = make("li", "sh-member");
        row.appendChild(make("span", "sh-member-email", String(member.email || "")));
        row.appendChild(make("span", "sh-member-role", nameOf(ROLE_NAMES, member.role)));
        row.appendChild(make("span", "sh-member-status", nameOf(STATUS_NAMES, member.status)));
        memberList.appendChild(row);
      }
      memberList.hidden = members.length === 0;
      noMembers.hidden = members.length !== 0;
    }

    function loadTeam() {
      if (teamLoading) return;
      teamLoading = true;
      if (teamInspiration) teamInspiration.setRoster({});
      say(teamStatus, "Loading your team…");
      api("GET", "/api/buzzy/team").then(function (res) {
        teamLoading = false;
        if (!current()) return;
        if (!res.ok || !res.data || !Array.isArray(res.data.members)) {
          say(teamStatus, failure("Couldn't load your team: ", res));
          return;
        }
        say(teamStatus, "");
        renderMembers(res.data.members);
        var owner = !!(res.data.acting && res.data.acting.isOwner);
        var joined = Array.isArray(res.data.memberOf) ? res.data.memberOf.length : 0;
        var hasTeam = res.data.members.some(function (m) { return m && (m.status === "active" || m.status === "invited"); });
        if (teamOnly) {
          joinedNote.hidden = !joined;
          say(joinedNote, joined === 1 ? "You’re a member of one team." : "You’re a member of " + joined + " teams.");
          noMembers.hidden = !owner || res.data.members.length !== 0;
          showInviteBtn.hidden = !owner || hasTeam || showingInviteForm;
          teamInspiration.setRoster(res.data);
        }
        inviteForm.hidden = !owner || (teamOnly && !hasTeam && !showingInviteForm);
        ownerNote.hidden = owner;
      });
    }

    inviteForm.addEventListener("submit", function (event) {
      event.preventDefault();
      if (inviting) return;
      var email = emailInput.value.trim();
      inviting = true;
      inviteBtn.disabled = true;
      inviteResult.hidden = true;
      say(inviteStatus, "Creating the invitation…");
      api("POST", "/api/buzzy/team/invite", { email: email, role: roleSelect.value }).then(function (res) {
        inviting = false;
        inviteBtn.disabled = false;
        if (!current()) return;
        if (!res.ok || !res.data || !res.data.ok) {
          say(inviteStatus, failure("Couldn't create the invitation: ", res));
          return;
        }
        // No mail is sent on this deployment, so the owner is handed the link to send.
        var member = res.data.member || {};
        var sentTo = String(member.email || email);
        var days = typeof res.data.expiresInDays === "number" ? res.data.expiresInDays : 7;
        var inviteUrl = typeof res.data.inviteUrl === "string" && res.data.inviteUrl ? absolute(res.data.inviteUrl) : "";
        if (inviteUrl) {
          say(inviteStatus, "Invitation created for " + sentTo +
            ". No email was sent, so send them this link yourself. It expires in " + days + " days.");
          inviteLink.value = inviteUrl;
          say(inviteCopyMsg, "");
          inviteResult.hidden = false;
        } else {
          say(inviteStatus, "Invitation created for " + sentTo + ". No email was sent.");
        }
        emailInput.value = "";
        loadTeam();
      });
    });

    inviteCopy.addEventListener("click", function () { copyField(inviteLink, inviteCopyMsg); });

    // ---- public link -----------------------------------------------------------------------

    function shareFailure(res) {
      var code = res.data && typeof res.data.code === "string" ? res.data.code : "";
      if (code === "privacy_lockdown") return res.data.error;
      if (code === "not_accepted_version") {
        return "Only an accepted version can be shared. Review and accept it first.";
      }
      return failure("Couldn't create the link: ", res);
    }

    function showLink() {
      linkField.value = link.absolute;
      clear(qrSlot);
      qrSlot.appendChild(qrNode(link.absolute));
      say(expiry, expiryText(link.expiresAt));
      say(copyMsg, "");
      createBtn.hidden = true;
      linkBox.hidden = false;
    }

    function hideLink() {
      link = null;
      linkField.value = "";
      clear(qrSlot);
      say(expiry, "");
      say(copyMsg, "");
      linkBox.hidden = true;
      createBtn.hidden = !docId;
    }

    createBtn.addEventListener("click", function () {
      if (!docId || creating || link) return;
      creating = true;
      createBtn.disabled = true;
      say(pubStatus, "Creating the link…");
      api("POST", "/api/buzzy/documents/" + encodeURIComponent(docId) + "/share", {}).then(function (res) {
        creating = false;
        createBtn.disabled = !docId;
        if (!current()) return;
        var share = res.ok && res.data && res.data.ok ? res.data.share : null;
        if (!share || typeof share.url !== "string") {
          say(pubStatus, shareFailure(res));
          return;
        }
        // People who get the link see a reading page, not the raw data behind it.
        var page = typeof share.token === "string" && /^sh_[A-Za-z0-9]+$/.test(share.token) ? "/buzzy/shared#" + share.token : share.url;
        link = { id: String(share.id), absolute: absolute(page), expiresAt: share.expiresAt || null };
        say(pubStatus, "");
        showLink();
        loadPublicLinks();
      });
    });

    copyBtn.addEventListener("click", function () { copyField(linkField, copyMsg); });

    offBtn.addEventListener("click", function () {
      if (!link || turningOff) return;
      turningOff = true;
      offBtn.disabled = true;
      api("DELETE", "/api/buzzy/shares/" + encodeURIComponent(link.id)).then(function (res) {
        turningOff = false;
        offBtn.disabled = false;
        if (!current()) return;
        if (res.ok && res.data && res.data.ok) {
          hideLink();
          loadPublicLinks();
          say(pubStatus, "The link is off.");
        } else {
          say(pubStatus, failure("Couldn't turn the link off: ", res));
        }
      });
    });

    // ---- minimise, restore, close ----------------------------------------------------------

    function minimise() {
      if (minimised || !current()) return;
      lastFocus = dialog.contains(document.activeElement) ? document.activeElement : null;
      if (teamInspiration && teamInspiration.root.contains(lastFocus)) lastFocus = null;
      if (teamInspiration) teamInspiration.collapse();
      minimised = true;
      root.hidden = true;
      pill.hidden = false;
      pill.focus();
    }

    function restore() {
      if (!minimised || !current()) return;
      minimised = false;
      pill.hidden = true;
      root.hidden = false;
      var target = lastFocus && document.documentElement.contains(lastFocus)
        ? lastFocus
        : (focusables(dialog)[0] || dialog);
      target.focus();
    }

    function close() {
      if (!current()) return;
      session = null;
      if (teamInspiration) teamInspiration.dispose();
      document.removeEventListener("keydown", onKeyDown, true);
      document.removeEventListener("focusin", onFocusIn, true);
      if (root.parentNode) root.parentNode.removeChild(root);
      if (pill.parentNode) pill.parentNode.removeChild(pill);
      if (returnTo && document.documentElement.contains(returnTo) && typeof returnTo.focus === "function") {
        returnTo.focus();
      }
    }

    // Escape closes; Tab stays inside the dialog while it is open.
    function onKeyDown(event) {
      if (!current()) return;
      if (event.key === "Escape" || event.key === "Esc") {
        if (!minimised || pill.contains(document.activeElement)) {
          event.preventDefault();
          close();
        }
        return;
      }
      if (event.key === "Tab" && !minimised) {
        var items = focusables(dialog);
        if (items.length === 0) {
          event.preventDefault();
          dialog.focus();
          return;
        }
        var first = items[0];
        var last = items[items.length - 1];
        var active = document.activeElement;
        var inside = dialog.contains(active);
        if (event.shiftKey) {
          if (!inside || active === first || active === dialog) {
            event.preventDefault();
            last.focus();
          }
        } else if (!inside || active === last) {
          event.preventDefault();
          first.focus();
        }
      }
    }

    // Focus that lands outside the dialog (a click on the page, or a Tab from it) comes back in.
    function onFocusIn(event) {
      if (!current() || minimised) return;
      if (!dialog.contains(event.target)) {
        var items = focusables(dialog);
        (items[0] || dialog).focus();
      }
    }

    minimiseBtn.addEventListener("click", minimise);
    closeBtn.addEventListener("click", close);
    pill.addEventListener("click", restore);

    session = { token: token, close: close, minimise: minimise, restore: restore };

    // List every active version without creating a new link.
    function loadPublicLinks() {
      if (!docId) return;
      api("GET", "/api/buzzy/shares").then(function (res) {
        if (!current()) return;
        if (!res.ok || !res.data || !Array.isArray(res.data.shares)) {
          say(pubStatus, failure("Couldn't load existing links: ", res));
          return;
        }
        clear(activeLinks);
        var now = Date.now();
        var on = res.data.shares.filter(function (s) {
          return s && s.doc_id === docId && !s.revoked_at && new Date(s.expires_at).getTime() > now;
        });
        hint.classList.toggle("sh-hint-on", on.length > 0);
        say(hint, on.length ? "Public links to this document are on. Choose Public to turn them off." : "Nothing is shared until you choose one.");
        on.forEach(function (item) {
          var row = make("div", "sh-active-link");
          row.appendChild(make("span", null, "Version " + item.version + " — " + expiryText(item.expires_at)));
          var button = make("button", "sh-btn sh-btn-danger", "Turn link off");
          button.type = "button";
          button.addEventListener("click", function () {
            button.disabled = true;
            api("DELETE", "/api/buzzy/shares/" + encodeURIComponent(item.id)).then(function (result) {
              if (!current()) return;
              if (result.ok && result.data && result.data.ok) {
                if (link && link.id === String(item.id)) hideLink();
                say(pubStatus, "The link is off.");
                loadPublicLinks();
              } else {
                button.disabled = false;
                say(pubStatus, failure("Couldn't turn the link off: ", result));
              }
            });
          });
          row.appendChild(button);
          activeLinks.appendChild(row);
        });
      });
    }
    if (teamOnly) chooseMode("team");
    else loadPublicLinks();

    document.addEventListener("keydown", onKeyDown, true);
    document.addEventListener("focusin", onFocusIn, true);
    dialog.focus();
  }

  window.BeeZillaShare = {
    open: open,
    openTeam: function (returnFocus) { open({ teamOnly: true, returnFocus: returnFocus }); },
    close: function () { if (session) session.close(); },
    isOpen: function () { return session !== null; }
  };
  document.documentElement.classList.add("bz-team-entry");
})();
