/**
 * What the main window may do by itself, as plain functions: no Electron here, so
 * scripts/test-sweep-desktop-window.mjs can hold them to it without a display.
 */

const pathOf = (url) => {
  try { return new URL(url).pathname.replace(/\.html$/, "").replace(/\/+$/, ""); } catch { return ""; }
};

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

/** Is this address one of the app's own pages? Those stay in the window. */
export function isOwnPage(url, base) {
  try { return Boolean(base) && new URL(url).origin === new URL(base).origin; } catch { return false; }
}

/** May this address be handed to the computer to open? Web pages and mail only, never a file or a program. */
export function opensOutside(url) {
  try { return ["https:", "http:", "mailto:"].includes(new URL(url).protocol); } catch { return false; }
}
