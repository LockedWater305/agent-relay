/**
 * What can be told about an AI key by looking at it, in this page and nowhere else: is it Google's,
 * and is it a key at all. Nothing here is sent, kept or logged.
 *
 *   BeeZillaKeyCheck.googleLine(address, key)   the line beside a key box when the address or the
 *                                               key's shape is Google's, else "" (voice-stage.js, setup.js)
 *   BeeZillaKeyCheck.isGoogleAddress(address)
 *   BeeZillaKeyCheck.looksLikeKey(text)         does a message hold a key? Talk asks before it sends one.
 *   BeeZillaKeyCheck.GOOGLE                     what Google's terms say (also in the note, privacy-note.js)
 */
(function () {
  "use strict";
  if (window.BeeZillaKeyCheck) return;

  // What Google's terms for its Gemini API say, in our own words. READ THE PAGE AGAIN BEFORE EACH
  // RELEASE and change this line with it: https://ai.google.dev/gemini-api/terms ("How Google Uses
  // Your Data", for unpaid and for paid services). Last read from a stored copy on December 23, 2026,
  // when it said "Effective March 23, 2026". This is the only place the wording stands.
  var GOOGLE = "Google's terms for its Gemini API (effective March 23, 2026) say that without billing turned on, Google uses what you send and the answers to improve its products, and people may read them. With billing turned on it doesn't use them for that, and neither does it if you are in the European Economic Area, Switzerland or the United Kingdom. The terms name no other way out.";

  // The Gemini API's own address. Google's paid cloud services have others, and other terms.
  function isGoogleAddress(address) {
    try { return new URL(String(address || "").trim()).hostname.toLowerCase() === "generativelanguage.googleapis.com"; } catch (_) { return false; }
  }
  var GOOGLE_KEY = /^(?:AIza[\w-]{30,}|AQ\.[\w-]{20,})$/;
  function isGoogleKey(key) { return GOOGLE_KEY.test(String(key || "").trim()); }

  // Keys that say what they are by how they start: AI companies first, then others people paste.
  var KNOWN = new RegExp("(?:^|[^A-Za-z0-9_-])(?:" + [
    "sk-[A-Za-z0-9_-]{20,}", "AIza[A-Za-z0-9_-]{30,}", "AQ\\.[A-Za-z0-9_-]{20,}", "gsk_[A-Za-z0-9]{20,}", "xai-[A-Za-z0-9]{20,}",
    "pplx-[A-Za-z0-9]{20,}", "hf_[A-Za-z0-9]{20,}", "r8_[A-Za-z0-9]{20,}", "nvapi-[A-Za-z0-9_-]{20,}", "tgp_v1_[A-Za-z0-9_-]{20,}", "fw_[A-Za-z0-9]{20,}",
    "gh[pousr]_[A-Za-z0-9]{30,}", "github_pat_[A-Za-z0-9_]{30,}", "glpat-[A-Za-z0-9_-]{20,}", "(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{16,}",
    "xox[abprs]-[A-Za-z0-9-]{20,}", "(?:AKIA|ASIA)[A-Z0-9]{16}(?![A-Za-z0-9])",
  ].join("|") + ")");
  var SAYS_KEY = /\b(?:api|access|secret|auth)[ _-]?(?:key|token)s?\b|\bmy (?:ai |own |new )?key\b|\bkey ?(?:is|:|=)/i;
  function scrambled(w) {
    return /^[A-Za-z0-9_-]{28,}$/.test(w) && /[A-Za-z]/.test(w) && (w.match(/[0-9]/g) || []).length >= 4 &&
      !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(w) && !/[a-z]{12,}/.test(w) &&
      w.split(/[-_]/).filter(function (s) { return /^[A-Za-z]{3,}$/.test(s); }).length < 3;   // a file's name, or a page's
  }
  /** One that names itself, anywhere; or one long scrambled word that is the whole message or comes with the word key. */
  function looksLikeKey(text) {
    var t = String(text || "").trim();
    if (!t) return false;
    if (KNOWN.test(t)) return true;
    var words = t.split(/[\s"'`<>,;:=()]+/).filter(Boolean);
    return (words.length === 1 || SAYS_KEY.test(t)) && words.some(scrambled);
  }

  window.BeeZillaKeyCheck = {
    GOOGLE: GOOGLE,
    looksLikeKey: looksLikeKey,
    isGoogleAddress: isGoogleAddress,
    googleLine: function (address, key) { return isGoogleAddress(address) || isGoogleKey(key) ? GOOGLE : ""; },
  };
})();
