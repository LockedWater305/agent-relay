// The mode in a real browser: its sign beside the gear, and the setting it opens
// (docs/decisions/the-mode-is-a-main-setting.md). Serves the real pages and scripts from this checkout
// with a stubbed account, the way probe-bounding-box.mjs does: no build, server or sign-in.
//
// On Talk, Library and Memory at 1440, 390 and 320 wide:
//   - the sign is on screen, 36px or more, in the mode's colour, and keeps no control under it, at the
//     top of the page and at its end; on Talk also with the Idea Board open;
//   - pressing it opens Settings with the mode first, whole on screen, focus on the mode that is on;
//   - Lockdown, Advocate, Open, in that order; the arrow keys choose; Open asks; Not now, and Esc,
//     change nothing; the next Esc closes Settings and gives the focus back to the sign;
//   - a saved Lockdown shows on load; a save that fails says so; privacy.js runs once.
//
//   node scripts/probe-mode-in-settings.mjs        CHROME_BIN=<a browser> SHOTS=<folder> (keeps pictures)
import { createRequire } from "node:module";
import { mkdirSync, readFileSync } from "node:fs";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");

const file = (name) => readFileSync(new URL("../public/buzzy/" + name, import.meta.url));
const SHOTS = process.env.SHOTS || "";
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const origin = "http://127.0.0.1";
const TYPES = { css: "text/css", js: "text/javascript", mjs: "text/javascript", svg: "image/svg+xml", png: "image/png", webp: "image/webp", gif: "image/gif", jpg: "image/jpeg", woff2: "font/woff2" };

// pages.nitro.ts, in short: nav.css last in <head>, nav.js before the LAST </body> (Talk has one in a string too).
function served(name) {
  let html = file(name + ".html").toString("utf8");
  if (!html.includes("/buzzy/nav.js")) { const at = html.lastIndexOf("</body>"); html = html.slice(0, at) + '<script src="/buzzy/nav.js" defer></script>\n' + html.slice(at); }
  if (!html.includes("/buzzy/nav.css")) { const at = html.lastIndexOf("</head>"); html = html.slice(0, at) + '<link rel="stylesheet" href="/buzzy/nav.css" />' + html.slice(at); }
  return html;
}

let failures = 0;
function check(name, cond, detail) {
  console.log(`${cond ? "PASS" : "FAIL"}  ${name}${cond ? "" : "  (" + (typeof detail === "string" ? detail : JSON.stringify(detail)) + ")"}`);
  if (!cond) failures++;
}
const shot = async (page, name) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }); };

// `account` is what /api/buzzy/privacy holds; `account.down` makes every save fail.
async function open(browser, name, width, height, account) {
  const page = await browser.newPage({ viewport: { width, height }, reducedMotion: "reduce", serviceWorkers: "block" });
  page.setDefaultTimeout(20000);
  page.bzErrors = [];
  page.bzSaves = [];
  page.bzAsked = 0;
  page.on("pageerror", (e) => page.bzErrors.push(String((e && e.message) || e)));
  const json = (route, body, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
  await page.route("**/*", (route) => {
    const req = route.request(), url = req.url();
    if (!url.startsWith(origin + "/")) return route.abort();
    const path = url.slice(origin.length).split("?")[0];
    if (path === "/api/auth/get-session") return json(route, { user: { id: "mode-user", email: "mode@buzzy.test", name: "Mode" } });
    if (path === "/api/buzzy/privacy" && req.method() === "GET") { page.bzAsked++; return json(route, { ok: true, mode: account.mode, saved: account.saved, sharing: account.mode === "open", openAvailable: true }); }
    if (path === "/api/buzzy/privacy" && req.method() === "PUT") {
      const body = req.postDataJSON();
      page.bzSaves.push(body);
      if (account.down) return json(route, { ok: false }, 500);
      if (body.mode === "open" && body.confirm !== true) return json(route, { ok: false, code: "confirm_needed" }, 409);
      account.mode = body.mode; account.saved = true;
      return json(route, { ok: true, mode: body.mode, saved: true });
    }
    if (path.startsWith("/api/")) return json(route, { error: "no backend in this test" }, 404);
    const p = /^\/buzzy\/([a-z-]+)$/.exec(path);
    if (p) { try { return route.fulfill({ contentType: "text/html; charset=utf-8", body: served(p[1]) }); } catch { return route.fulfill({ status: 404, body: "" }); } }
    const m = /^\/buzzy\/([\w./-]+\.(\w+))$/.exec(path);
    if (m && !m[1].includes("..") && TYPES[m[2]]) {
      try { return route.fulfill({ contentType: TYPES[m[2]], body: file(m[1]) }); } catch { /* not there */ }
    }
    return route.fulfill({ status: 404, body: "" });
  });
  await page.goto(`${origin}/buzzy/${name}`, { waitUntil: "load" });
  // The header is on (Talk's scripts have run), the sign is drawn with its sheet, and the account has answered.
  await page.waitForFunction(() => typeof window.bzOpenBoard === "function" && !!document.querySelector("#privacyBtn[data-mode]") &&
    getComputedStyle(document.documentElement).getPropertyValue("--bz-dock-h").trim() !== "");
  await page.evaluate(() => window.BeeZillaMode.ready);
  await page.waitForTimeout(500);
  return page;
}

const look = (page) => page.evaluate(() => {
  const seen = (n) => { const r = n.getBoundingClientRect(), s = getComputedStyle(n); return r.width > 0 && r.height > 0 && s.visibility !== "hidden" && s.display !== "none"; };
  const box = (n) => { const r = n.getBoundingClientRect(); return { l: Math.round(r.left), t: Math.round(r.top), r: Math.round(r.right), b: Math.round(r.bottom), w: Math.round(r.width), h: Math.round(r.height) }; };
  const meets = (a, b) => a.l < b.r && b.l < a.r && a.t < b.b && b.t < a.b;
  const sign = document.getElementById("privacyBtn"), gear = document.getElementById("bzGear"), dock = document.getElementById("bzDock");
  const s = box(sign), hit = document.elementFromPoint((s.l + s.r) / 2, (s.t + s.b) / 2);
  const name = (n) => n.id || n.getAttribute("aria-label") || String(n.className).slice(0, 40) || n.tagName;
  const controls = [...document.querySelectorAll("a, button, input:not([type=hidden]), select, textarea, [role=button], [role=tab]")].filter((n) => !dock.contains(n) && seen(n));
  // A control is covered when its own centre belongs to the dock. What the page scrolls passes under
  // it on the way, as it always did under the gear; what counts is that it can be scrolled clear.
  const under = (n) => { const r = n.getBoundingClientRect(), e = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return !!e && dock.contains(e); };
  const y = scrollY;
  const covered = controls.filter(under).filter((n) => { n.scrollIntoView({ block: "center", behavior: "instant" }); return under(n); }).map(name);
  window.scrollTo({ top: y, behavior: "instant" });
  // The board's own controls and its Chat card may not even touch it.
  const board = [...document.querySelectorAll("#obBoard .wb-tools button, #obBoard .wb-toolbar button, #obBoard .wb-zoom button, #obBoard .wb-k-chat")].filter(seen);
  const touching = board.filter((n) => { const b = box(n); return meets(b, s) || meets(b, box(gear)); }).map(name);
  return { sign: s, gear: box(gear), mode: sign.getAttribute("data-mode"), label: sign.getAttribute("aria-label"), word: seen(sign.querySelector(".pv-label")), colour: getComputedStyle(sign).color,
    onTop: !!hit && sign.contains(hit), covered, touching, board: board.length, vw: innerWidth, vh: innerHeight, pan: document.documentElement.scrollWidth - innerWidth };
});
const setting = (page) => page.evaluate(() => {
  const panel = document.getElementById("bzSettings"), r = panel.getBoundingClientRect(), row = [...panel.querySelectorAll('[role="radio"]')];
  const at = document.activeElement, sec = [...panel.querySelectorAll(".bzs-sec")].find((n) => n.getBoundingClientRect().height > 0);
  return { open: !panel.hidden, first: sec && sec.getAttribute("data-bzs"), on: row.filter((n) => n.getAttribute("aria-checked") === "true").map((n) => n.getAttribute("data-mode")).join(),
    order: row.map((n) => n.getAttribute("data-mode")).join(), focus: at && (at.id || at.getAttribute("data-mode")), asks: !document.getElementById("privacyConfirm").hidden,
    desc: document.getElementById("privacyDesc").textContent, said: document.getElementById("privacySaid").textContent, err: document.getElementById("privacyConfirmErr").textContent,
    box: { l: Math.round(r.left), t: Math.round(r.top), r: Math.round(r.right), b: Math.round(r.bottom) }, sideways: panel.scrollWidth - panel.clientWidth,
    cut: row.filter((n) => n.scrollWidth > n.clientWidth + 1).map((n) => n.textContent), heights: row.map((n) => Math.round(n.getBoundingClientRect().height)), mode: window.bzPrivacy() };
});
const COLOURS = { lockdown: "rgb(255, 138, 128)", advocate: "rgb(255, 193, 7)", open: "rgb(95, 211, 141)" };

const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN || undefined, args: ["--no-sandbox"] });
try {
  for (const [w, h] of [[1440, 900], [390, 844], [320, 640]]) {
    for (const name of ["talk", "library", "memory"]) {
      const on = `[${name} ${w}]`, account = { mode: "advocate", saved: false };
      const page = await open(browser, name, w, h, account);
      const m = await look(page);
      check(`${on} the sign is on screen, on top, and 36px or more`, m.onTop && m.sign.l >= 0 && m.sign.r <= m.vw && m.sign.b <= m.vh && m.sign.w >= 36 && m.sign.h >= 36, m.sign);
      check(`${on} it says Advocate, in yellow, ${w > 640 ? "with its word" : "the word in its label"}`, m.mode === "advocate" && m.colour === COLOURS.advocate && /Advocate/.test(m.label) && m.word === (w > 640), m);
      check(`${on} it stands clear of the gear`, w > 640 ? m.sign.r <= m.gear.l : m.sign.b <= m.gear.t, m);
      check(`${on} it keeps no control under it at the top of the page`, m.covered.length === 0, m.covered);
      check(`${on} the page does not scroll sideways`, m.pan <= 0, m.pan);
      check(`${on} the account was asked for its mode once`, page.bzAsked === 1, page.bzAsked);
      await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
      await page.waitForTimeout(250);
      const end = await look(page);
      check(`${on} …nor at its end`, end.covered.length === 0, end.covered);
      await page.evaluate(() => window.scrollTo(0, 0));

      await page.click("#privacyBtn");
      await page.waitForSelector("#privacyDesc", { state: "visible" });
      let s = await setting(page);
      await shot(page, `${name}-${w}-settings`);
      check(`${on} it opens Settings at the mode, focus on the one that is on`, s.open && s.first === "mode" && s.on === "advocate" && s.focus === "advocate", s);
      check(`${on} Settings is whole on screen, with nothing cut off`, s.box.l >= 0 && s.box.r <= w && s.box.t >= 0 && s.box.b <= h && s.sideways <= 0 && s.cut.length === 0, s);
      check(`${on} Lockdown, Advocate, Open, each 36px or more tall`, s.order === "lockdown,advocate,open" && s.heights.every((x) => x >= 36), s);

      await page.keyboard.press("ArrowRight");
      await page.waitForSelector("#privacyConfirm", { state: "visible" });
      s = await setting(page);
      await shot(page, `${name}-${w}-open-asks`);
      check(`${on} Open asks first, and nothing is sent`, s.asks && s.on === "advocate" && s.mode === "advocate" && s.focus === "privacyYes" && page.bzSaves.length === 0, s);
      const yes = await page.evaluate(() => { const r = document.getElementById("privacyYes").getBoundingClientRect(), e = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return { h: Math.round(r.height), hit: !!e && e.id === "privacyYes" }; });
      check(`${on} its Yes is in reach, 44px tall`, yes.hit && yes.h >= 44, yes);
      await page.click("#privacyNo");
      s = await setting(page);
      check(`${on} Not now changes nothing`, !s.asks && s.open && s.on === "advocate" && s.focus === "advocate" && page.bzSaves.length === 0, s);
      await page.keyboard.press("ArrowRight");
      await page.waitForSelector("#privacyConfirm", { state: "visible" });
      await page.keyboard.press("Escape");
      s = await setting(page);
      check(`${on} Esc is Not now, and Settings stays`, !s.asks && s.open && page.bzSaves.length === 0, s);

      await page.keyboard.press("ArrowLeft");
      await page.waitForFunction(() => document.getElementById("privacyBtn").getAttribute("data-mode") === "lockdown");
      s = await setting(page);
      check(`${on} the arrow chooses Lockdown, says what it does, and saves it`, s.on === "lockdown" && s.focus === "lockdown" && /goes the extra mile/.test(s.desc) && JSON.stringify(page.bzSaves) === '[{"mode":"lockdown"}]', { s, saves: page.bzSaves });
      await page.keyboard.press("Escape");
      s = await setting(page);
      const after = await look(page);
      check(`${on} the next Esc closes Settings, focus back on the sign, now red`, !s.open && s.focus === "privacyBtn" && after.mode === "lockdown" && after.colour === COLOURS.lockdown, { s, after });

      if (name === "talk") {
        // The Idea Board, with a conversation on it, and its foot near the window's.
        await page.evaluate(() => {
          const d = document.createElement("div");
          d.className = "bubble me";
          d.textContent = "What's next?";
          document.getElementById("talkWsThread").appendChild(d);
          window.bzOpenBoard(true);
          window.BeeZillaWhiteboard.current().conversation();
        });
        await page.waitForTimeout(700);
        const b = await look(page);
        await shot(page, `board-${w}`);
        // At 320x640 the Chat card is already at its smallest and reaches under the corner until the
        // page is scrolled (its foot, below), as it did under the gear alone.
        const met = w === 320 ? b.touching.filter((n) => n !== "Chat with BeeZilla") : b.touching;
        check(`${on} with the board open, the dock touches none of its controls nor the chat`, b.board > 5 && met.length === 0, b);
        await page.evaluate(() => { const f = document.querySelector("#obBoard .wb-zoom").getBoundingClientRect(); window.scrollBy(0, f.bottom - innerHeight + 24); });
        await page.waitForTimeout(500);
        const foot = await look(page);
        await shot(page, `board-foot-${w}`);
        check(`${on} the zoom bar at the window's foot steps aside for it`, foot.touching.filter((n) => !/wb-k-chat/.test(n)).length === 0, foot.touching);
        check(`${on} neither the Talk bar nor the board has a mode control`, (await page.locator("#bzHead [data-mode], #obBoard [data-mode]").count()) === 0);
      }
      check(`${on} no page errors`, page.bzErrors.length === 0, page.bzErrors);
      await page.close();

      const locked = await open(browser, name, w, h, { mode: "lockdown", saved: true, down: true });
      const l = await look(locked);
      check(`${on} a saved Lockdown shows on load, in red`, l.mode === "lockdown" && l.colour === COLOURS.lockdown && locked.bzSaves.length === 0, l);
      await locked.click("#privacyBtn");
      await locked.click('#bzSettings [role="radio"][data-mode="advocate"]');
      await locked.waitForFunction(() => document.getElementById("privacySaid").textContent !== "");
      s = await setting(locked);
      await shot(locked, `${name}-${w}-did-not-save`);
      check(`${on} a save that fails says it holds in this browser only`, s.on === "advocate" && /this browser only/.test(s.said), s);
      await locked.close();
    }

    const sharing = await open(browser, "talk", w, h, { mode: "open", saved: true, down: true });
    await sharing.click("#privacyBtn");
    await sharing.click('#bzSettings [role="radio"][data-mode="lockdown"]');
    await sharing.waitForFunction(() => document.getElementById("privacySaid").textContent !== "");
    const s = await setting(sharing);
    check(`[${w}] leaving Open that did not save shows Open, and says the boards are still shared`, s.on === "open" && s.mode === "open" && /still shared/.test(s.said), s);
    await sharing.close();
  }
} finally {
  await browser.close();
}
console.log(failures ? `\nmode in Settings: ${failures} FAILED` : "\nmode in Settings: all passed");
process.exit(failures ? 1 : 0);
