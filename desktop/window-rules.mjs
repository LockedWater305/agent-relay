/**
 * What the main window may do by itself, as plain functions: no Electron here, so
 * scripts/test-sweep-desktop-window.mjs can hold them to it without a display.
 */

const pathOf = (url) => {
  try { return new URL(url).pathname.replace(/\.html$/, "").replace(/\/+$/, ""); } catch { return ""; }
};

/**
 * May the spelling checker be on? Chromium fetches its dictionary from Google once, so it is off in
 * Lockdown, and off while someone new is still in setup and has chosen no mode. A mode that can't
 * be read counts as Lockdown. What the start of the app does with it: main.mjs, spellingNote.
 */
export function spellingAllowed({ url, privacy }) {
  if (!privacy?.mode || privacy.mode === "lockdown") return false;
  return Boolean(privacy.saved) || pathOf(url) !== "/buzzy/setup";
}

/**
 * Should the Settings window open by itself now?
 *
 * Without an AI the app can only refuse, so a start with none opens Settings, once. Someone new
 * is in setup first (the server sends their first visit there), and setup's AI step opens
 * Settings itself: two windows would ask for the same thing at once. So it waits until they are
 * out of setup, and opens then only if there is still nothing to answer with.
 */
export function offersSettings({ url, inference, offered }) {
  if (offered || pathOf(url) === "/buzzy/setup") return false;
  return !inference || (inference.provider === "beezilla" && Boolean(inference.expired));
}
