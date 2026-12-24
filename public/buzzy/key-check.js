/**
 * What can be told about an AI key by looking at it, in this page and nowhere else: is it Google's,
 * and is it a key at all. Nothing here is sent, kept or logged.
 *
 *   BeeZillaKeyCheck.googleLine(address, key)   the line beside a key box when the address or the
 *                                               key's shape is Google's, else "" (voice-stage.js, setup.js)
 *   BeeZillaKeyCheck.isGoogleAddress(address)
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

  window.BeeZillaKeyCheck = {
    GOOGLE: GOOGLE,
    isGoogleAddress: isGoogleAddress,
    googleLine: function (address, key) { return isGoogleAddress(address) || isGoogleKey(key) ? GOOGLE : ""; },
  };
})();
