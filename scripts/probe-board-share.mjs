// Share on an Idea Board, in a real browser: docs/decisions/one-board-is-shared-on-its-own-yes.md.
//
// Serves the real Talk page and its scripts from this checkout with a stubbed account (the way
// probe-bounding-box.mjs does), so no build, server or sign-in is needed. At 1280, 390 and 320 wide,
// in each privacy mode, it opens the board, presses Share and looks at the three choices.
//
// usage: node scripts/probe-board-share.mjs     (CHROME_BIN=<browser>; SHOTS=<folder> keeps pictures)
import { createRequire } from "node:module";
import { mkdirSync, readFileSync } from "node:fs";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");

const file = (name) => readFileSync(new URL("../public/buzzy/" + name, import.meta.url));
const SHOTS = process.env.SHOTS || "";
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const origin = "http://127.0.0.1";
const TYPES = { css: "text/css", js: "text/javascript", mjs: "text/javascript", svg: "image/svg+xml", png: "image/png", webp: "image/webp", gif: "image/gif", jpg: "image/jpeg", woff2: "font/woff2" };
const talk = file("talk.html").toString("utf8");
const at = talk.lastIndexOf("</body>");
const servedTalk = talk.slice(0, at) + '<script src="/buzzy/nav.js" defer></script>\n' + talk.slice(at);

let failures = 0;
function check(name, cond, detail) {
  console.log(`${cond ? "PASS" : "FAIL"}  ${name}${cond ? "" : "  (" + (typeof detail === "string" ? detail : JSON.stringify(detail)) + ")"}`);
  if (!cond) failures++;
}

// ── The account's answers, as boardShareRules.ts gives them ──────────────────────────────────────
const LOCKED = "Lockdown is on, so boards can't be shared. You can change the mode in Settings.";
const includes = [{ key: "board", label: "Your Idea Board", detail: "2 cards and 1 line between them" }, { key: "conversation", label: "This conversation", detail: "4 messages" }];
const ID = "bsh_0123456789abcdef";
function choicesOf(mode, shared) {
  const one = (key, name, who, over = {}) => ({ key, name, who, on: false, available: true, code: "", reason: "", since: "", includes, share: null, ...over });
  const no = (code, reason) => ({ available: false, code, reason });
  const lock = mode === "lockdown" ? no("privacy_lockdown", LOCKED) : {};
  return [
    one("link", "By link", "Anyone who has the link can read it, without signing in.", lock),
    one("business", "My business", "The people on your team can read it, signed in: 3 people today. Whoever joins later can too, and whoever leaves can't.",
      shared ? { on: true, since: "2026-12-23T10:00:00.000Z", share: { id: ID, url: "/buzzy/b/" + ID, updatedAt: "2026-12-23T10:00:00.000Z", stopped: "" } } : lock),
    one("world", "The world", "Everyone signed in to BeeZilla can find it and read it.",
      mode === "lockdown" ? lock
        : mode === "open" ? { ...no("open_shows_all", "You're in Open, so everyone signed in to BeeZilla can already see your boards. One board isn't separate."), on: true, since: "2026-12-20T10:00:00.000Z" }
          : no("not_open_yet", "Not open yet. Sharing one board with everyone on BeeZilla is switched off for now.")),
  ];
}
const NEVER = ["pictures, music, 3D models, files and drawings (only their names show)", "your Memory and your Library", "your account details"];

async function open(browser, width, height, mode) {
  const page = await browser.newPage({ viewport: { width, height }, reducedMotion: "reduce", serviceWorkers: "block" });
  page.setDefaultTimeout(15000);
  const seen = { errors: [], writes: [], shared: false };
  page.on("pageerror", (e) => seen.errors.push(String((e && e.message) || e)));
  await page.route("**/*", (route) => {
    const req = route.request(), url = req.url();
    if (!url.startsWith(origin + "/")) return route.abort();
    const path = url.slice(origin.length).split("?")[0];
    const json = (status, body) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
    if (path === "/api/auth/get-session") return json(200, { user: { id: "bs-user", email: "bs@buzzy.test", name: "BS" } });
    if (path === "/api/buzzy/privacy" && req.method() === "GET") return json(200, { ok: true, mode, saved: true, sharing: mode === "open", openAvailable: true });
    if (/^\/api\/buzzy\/(board|page)-shares/.test(path)) {
      if (req.method() !== "GET") {
        seen.writes.push({ method: req.method(), path, body: req.postDataJSON() });
        seen.shared = req.method() === "POST";
        return json(200, { ok: true, revoked: true });
      }
      if (path.endsWith("/with-me")) return json(200, { ok: true, boards: [{ id: ID, title: "Spring budget", by: "Ana", url: "/buzzy/b/" + ID, updatedAt: "2026-12-22T10:00:00.000Z" }], world: [] });
      if (path.endsWith("/page-shares/preview")) return json(200, { ok: true, canShare: true, includes, notIncluded: NEVER, stops: "Only this page is shared.", active: null });
      return json(200, { ok: true, board: "talk", mode, choices: choicesOf(mode, seen.shared), notIncluded: NEVER });
    }
    // The board saves as it does with an account, so its "You're offline" note covers nothing here.
    if (path.startsWith("/api/buzzy/whiteboards/")) return json(200, req.method() === "PUT" ? { ok: true, rev: 1 } : { ok: true, board: null });
    if (path.startsWith("/api/")) return json(404, { error: "no backend in this test" });
    if (path === "/buzzy/talk") return route.fulfill({ contentType: "text/html; charset=utf-8", body: servedTalk });
    const m = /^\/buzzy\/([\w./-]+\.(\w+))$/.exec(path);
    if (m && !m[1].includes("..") && TYPES[m[2]]) {
      try { return route.fulfill({ contentType: TYPES[m[2]], body: file(m[1]) }); } catch { /* not there */ }
    }
    return route.fulfill({ status: 404, body: "" });
  });
  await page.goto(origin + "/buzzy/talk", { waitUntil: "load" });
  await page.waitForFunction(() => typeof window.bzOpenBoard === "function" && !!window.BeeZillaWhiteboard && !!window.BeeZillaBoardShare && !!window.BeeZillaPageShare);
  await page.evaluate(() => window.bzOpenBoard(true));
  await page.locator("#obBoard .wb-share-btn").waitFor({ state: "visible" });
  await page.waitForFunction(() => document.querySelector("#obBoard .wb-body").offsetHeight > 100);
  return { page, seen };
}

/** The board's own buttons that are not the thing under their own centre, by name. */
const covered = (page) => page.evaluate(() => {
  const out = [], y0 = scrollY;
  for (const b of document.querySelectorAll("#obBoard .wb-tools button, #obBoard .wb-toolbar button, #obBoard .wb-zoom button, #bzBoardShare button, #bzBoardShare a")) {
    if (b.disabled || !b.getClientRects().length || b.closest(".privacy-pop")) continue;
    b.scrollIntoView({ block: "center" });
    const r = b.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) continue;
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    if (!hit || !b.contains(hit)) out.push(b.getAttribute("aria-label") || b.textContent.trim());
  }
  scrollTo(0, y0);
  return out;
});
const look = (page) => page.evaluate(() => {
  const box = (n) => { const r = n.getBoundingClientRect(); return { l: r.left, r: r.right, t: Math.round(r.top + scrollY), b: Math.round(r.bottom + scrollY), w: r.width, h: Math.round(r.height) }; };
  const strip = document.getElementById("bzBoardShare"), s = strip && box(strip);
  const parts = strip ? [...strip.querySelectorAll("*")].filter((n) => n.getClientRects().length && !n.closest("svg")) : [];
  return {
    strip: s, head: box(document.querySelector("#obBoard .wb-head")), body: box(document.querySelector("#obBoard .wb-body")),
    pan: document.documentElement.scrollWidth - innerWidth,
    out: parts.filter((n) => { const r = n.getBoundingClientRect(); return r.left < s.l - 1 || r.right > s.r + 1; }).map((n) => n.className || n.tagName),
    round: parts.filter((n) => getComputedStyle(n).borderTopLeftRadius !== "0px").length,
    small: strip ? [...strip.querySelectorAll("button, a")].filter((n) => n.getClientRects().length).map((n) => ({ n: n.textContent.trim() || n.getAttribute("aria-label"), h: Math.round(n.getBoundingClientRect().height), w: Math.round(n.getBoundingClientRect().width) })).filter((x) => x.h < 36 || x.w < 36) : [],
    cut: strip ? [...strip.querySelectorAll(".fold-item, .bzbs-btn")].filter((n) => n.scrollWidth > n.clientWidth + 1 || n.scrollHeight > n.clientHeight + 1).map((n) => n.textContent.trim()) : [],
    tabs: strip ? [...strip.querySelectorAll('[role="tab"]')].map((n) => [...n.children].map((c) => c.textContent).join(": ")) : [],
  };
});
const choose = async (page, key, name) => {
  await page.locator(`#bzbsTab-${key}`).click();
  await page.waitForFunction(([k, n]) => document.getElementById("bzbsTab-" + k).getAttribute("aria-selected") === "true" && document.querySelector(".bzbs-now")?.textContent.startsWith(n), [key, name]);
  return page.locator(".bzbs-view").innerText();
};
const focused = (page) => page.evaluate(() => { const a = document.activeElement; return a ? a.getAttribute("data-act") || a.id || a.className : ""; });
const shot = async (page, name) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true }); };
const share = async (page) => {
  await page.locator("#obBoard .wb-share-btn").click();
  await page.locator(".bzbs-now").waitFor({ state: "visible" });
};
const gone = (page) => page.locator("#bzBoardShare").waitFor({ state: "detached" });

const WANT = {
  lockdown: { tabs: ["By link: Off", "My business: Off", "The world: Off"], says: [LOCKED, LOCKED, LOCKED] },
  advocate: { tabs: ["By link: Off", "My business: Off", "The world: Not open yet"], says: ["Anyone who has the link", "The people on your team", "Not open yet."] },
  open: { tabs: ["By link: Off", "My business: Off", "The world: On"], says: ["Anyone who has the link", "The people on your team", "You're in Open"] },
};
const NAMES = [["link", "By link"], ["business", "My business"], ["world", "The world"]];

const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN || undefined, args: ["--no-sandbox"] });
try {
  for (const [w, h] of [[1280, 800], [390, 844], [320, 640]]) {
    for (const mode of ["lockdown", "advocate", "open"]) {
      const { page, seen } = await open(browser, w, h, mode);
      const on = `[${w} ${mode}]`;
      const before = await look(page), hiddenBefore = await covered(page);
      check(`${on} Share is one of the board's tools and can be pressed`, !hiddenBefore.includes("Share this board"), hiddenBefore);
      await share(page);
      let m = await look(page);
      check(`${on} three choices with their state in words`, JSON.stringify(m.tabs) === JSON.stringify(WANT[mode].tabs), m.tabs);
      check(`${on} the keyboard is on the first choice`, (await focused(page)) === "bzbsTab-link", await focused(page));
      check(`${on} it sits between the tools and the board, over neither`, m.strip.t >= m.head.b - 1 && m.strip.b <= m.body.t + 1, m);
      check(`${on} the board keeps its height`, Math.abs(m.body.h - before.body.h) <= 1, { before: before.body.h, after: m.body.h });
      for (let i = 0; i < 3; i++) {
        const [key, name] = NAMES[i];
        const text = await choose(page, key, name);
        check(`${on} ${name} says what it must`, text.includes(WANT[mode].says[i]), text);
        const buttons = await page.locator(".bzbs-view button").count();
        check(`${on} ${name} offers a yes only where there is one`, (buttons > 0) === (mode !== "lockdown" && key !== "world"), buttons);
        m = await look(page);
        check(`${on} ${name} fits: nothing sideways, cut off, round or too small to touch`, m.pan <= 0 && !m.out.length && !m.cut.length && !m.round && !m.small.length, { pan: m.pan, out: m.out, cut: m.cut, round: m.round, small: m.small });
        const hidden = (await covered(page)).filter((n) => !hiddenBefore.includes(n));
        check(`${on} ${name} covers no control of the board or its own`, !hidden.length, hidden);
        await shot(page, `${w}-${mode}-${key}`);
      }
      check(`${on} nothing was sent by looking`, seen.writes.length === 0, seen.writes);

      // A press on the board leaves it open; Esc from there closes it and Share has the focus again.
      await page.locator("#obBoard .wb-canvas").scrollIntoViewIfNeeded();
      const c = await page.locator("#obBoard .wb-canvas").boundingBox();
      await page.mouse.click(c.x + c.width / 2, Math.max(c.y + 20, Math.min(c.y + c.height, h) - 90));
      check(`${on} a press outside leaves it open`, (await page.locator("#bzBoardShare").count()) === 1);
      await page.locator("#obBoard .wb-canvas").focus();
      await page.keyboard.press("Escape");
      await gone(page);
      check(`${on} Esc closes it and Share has the focus`, /wb-share-btn/.test(await focused(page)), await focused(page));
      const after = await look(page);
      check(`${on} the board is as it was`, Math.abs((after.body.t - after.head.b) - (before.body.t - before.head.b)) <= 1 && Math.abs(after.body.h - before.body.h) <= 1, { before, after });

      if (mode === "advocate") {
        await share(page);
        await page.locator("#bzbsTab-link").focus();
        await page.keyboard.press("ArrowRight");
        check(`${on} the arrow keys go from one choice to the next`, (await focused(page)) === "bzbsTab-business", await focused(page));
        await page.locator('[data-act="yes"]').click();
        await page.locator('[data-act="stop"]').waitFor({ state: "visible" });
        check(`${on} the Yes sends one request, with the yes in it`, seen.writes.length === 1 && seen.writes[0].body.confirm === true && seen.writes[0].body.audience === "business", seen.writes);
        m = await look(page);
        check(`${on} shared: it says so, and everything still fits`, m.tabs[1] === "My business: On" && m.pan <= 0 && !m.out.length && !m.cut.length && !m.small.length, m);
        check(`${on} shared: since when, in words`, /My business: On since /.test(await page.locator(".bzbs-now").innerText()), await page.locator(".bzbs-now").innerText());
        await shot(page, `${w}-${mode}-business-on`);
        await page.locator('[data-act="stop"]').click();
        await page.locator('[data-act="yes"]').waitFor({ state: "visible" });
        check(`${on} Stop sharing stops it`, seen.writes[1].method === "DELETE" && seen.writes[1].path.endsWith(ID), seen.writes);

        // By link opens the one link window, on top; its Esc is its own.
        await choose(page, "link", "By link");
        await page.locator('[data-act="link"]').click();
        await page.locator(".pshare-list").waitFor({ state: "visible" });
        await shot(page, `${w}-${mode}-link-window`);
        await page.keyboard.press("Escape");
        await page.locator(".pshare-box").waitFor({ state: "detached" });
        check(`${on} Esc in the link window closes that window only`, (await page.locator("#bzBoardShare").count()) === 1);
        await page.waitForFunction(() => document.activeElement?.getAttribute("data-act") === "link");
        check(`${on} and nothing more was sent`, seen.writes.length === 2, seen.writes);

        if (w === 1280) {
          const tall = (await look(page)).strip.h;
          await page.locator("#bzBoardShare > .bz-rs-s").scrollIntoViewIfNeeded();
          const g = await page.locator("#bzBoardShare > .bz-rs-s").boundingBox();
          await page.mouse.move(g.x + 60, g.y + g.height / 2);
          await page.mouse.down();
          await page.mouse.move(g.x + 60, g.y + g.height / 2 - 70, { steps: 6 });
          await page.mouse.up();
          const less = (await look(page)).strip.h;
          check(`${on} its bottom edge resizes it`, less <= tall - 40, { tall, less });
        }
        await page.locator(".bzbs-x").scrollIntoViewIfNeeded();
        await page.locator(".bzbs-x").click();
        await gone(page);
        check(`${on} the X closes it and Share has the focus`, /wb-share-btn/.test(await focused(page)), await focused(page));

        // Folded away while open: it is open again on the board that comes back.
        await share(page);
        await page.evaluate(() => window.bzFoldBoard());
        await gone(page);
        await page.evaluate(() => window.bzOpenBoard(true));
        await page.locator(".bzbs-now").waitFor({ state: "visible" });
        check(`${on} nobody closed it, so it is there on the board that opens next`, true);
      }
      check(`${on} no page errors`, seen.errors.length === 0, seen.errors);
      await page.close();
    }
  }
} finally {
  await browser.close();
}
console.log(failures ? `\nboard share probe: ${failures} FAILED` : "\nboard share probe: all passed");
process.exit(failures ? 1 : 0);
