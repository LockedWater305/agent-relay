/* An informational question from this turn, with a local answer draft.
 * This widget has no submit handler, network access, or approval action. */
(function (win) {
  "use strict";
  function create(payload, turn) {
    if (!payload || !turn.attemptId || !turn.sessionId ||
      payload.attemptId !== turn.attemptId || payload.sessionId !== turn.sessionId ||
      !turn.current() || typeof payload.question !== "string" ||
      payload.question.length < 8 || payload.question.length > 220 || !/^[^?\r\n]+\?$/.test(payload.question)) return null;
    var doc = turn.host.ownerDocument;
    var box = doc.createElement("section");
    box.className = "bz-live-clarification";
    box.setAttribute("aria-label", "Optional follow-up");
    function add(tag, text, className) {
      var el = doc.createElement(tag);
      if (text) el.textContent = text;
      if (className) el.className = className;
      box.appendChild(el);
      return el;
    }
    // Add an existing live region first so the question gets announced without
    // stealing focus from another control or starting an automatic voice reply.
    var question = add("p", "", "bz-lq-question");
    question.setAttribute("role", "status");
    var input = add("textarea", "", "bz-lq-draft");
    input.rows = 2;
    input.setAttribute("data-bz-dictate", "Optional answer draft");
    input.maxLength = 1000;
    input.placeholder = "Draft an answer (not sent)";
    input.setAttribute("aria-label", "Draft answer to: " + payload.question);
    var detail = add("p", "Work continues. You can draft an answer now and send it after this reply.", "bz-lq-detail");
    var copy = add("button", "Move answer to chat", "bz-lq-copy");
    var dismiss = add("button", "Dismiss question", "bz-lq-dismiss");
    copy.type = dismiss.type = "button";
    copy.disabled = true;
    var finished = false;
    function updateCopy() { copy.disabled = !finished || !input.value.trim(); }
    input.addEventListener("input", updateCopy);
    dismiss.addEventListener("click", function () { box.remove(); });
    copy.addEventListener("click", function () {
      if (!finished || !input.value.trim() || !turn.current() || !box.isConnected) return;
      var editor = turn.editor();
      if (!editor || editor.disabled || editor.readOnly || !turn.canCopy()) return;
      if (editor.value.trim()) {
        detail.textContent = "Your chat already has a draft. Send or clear it before moving this answer.";
        return;
      }
      // Preserve question context for the next turn. A bare “yes” cannot
      // accidentally be read as the go-ahead to a different pending step.
      editor.value = "Answer to your optional question, “" + payload.question + "”\n" + input.value.trim();
      editor.dispatchEvent(new Event("input", { bubbles: true }));
      editor.focus({ preventScroll: true });
      box.remove();
    });
    turn.host.insertBefore(box, turn.before || null);
    if (win.BeeZillaFieldDictation) win.BeeZillaFieldDictation.scan(box);
    // The element belongs to this turn's own view even after a layout redraw.
    if (win.requestAnimationFrame) win.requestAnimationFrame(function () { if (box.isConnected) question.textContent = payload.question; });
    else question.textContent = payload.question;
    return {
      complete: function (ok) {
        if (!box.isConnected || !turn.current()) return;
        finished = true;
        detail.textContent = ok
          ? "The reply is in. Move your answer to chat, then press Send when ready."
          : "The turn ended. Your draft was not sent. You can still move it to chat.";
        updateCopy();
      },
    };
  }
  win.BeeZillaLiveClarification = { create: create };
})(window);
