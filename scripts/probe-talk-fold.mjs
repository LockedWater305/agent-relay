// The Talk button and the box beside it fold into each other (docs/BEEZILLA-SCREEN-RULES.md, "things that
// belong together"), and what the box says about the talk can be read. In a real browser, on the real Talk
// page from this checkout with a stubbed account: no build, server, sign-in or microphone.
//
// At 1366, 390 and 320 wide, alone at the top and on the Idea Board:
//   - the button's point sits in the box's dent: on every row the same narrow gap, never an overlap;
//   - the two ends of the pair point outward (a phone's button is a regular hexagon on its point);
//   - the box's outline follows the dent, also when it has grown to many lines; the words don't move;
//   - paused, the hint fits whole, is light enough to read, and names a button that is really there.
// And the mode in Settings: its three words are whole with large text, and in high contrast the one that is
// on can be read (it was white on white).
//
//   node scripts/probe-talk-fold.mjs      CHROME_BIN=<a browser>  SHOTS=<folder>
//   PAGES=<folder>  another public/buzzy (the one before this change fails)
import { createRequire } from "node:module";
import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const { chromium } = createRequire(import.meta.url)("playwright");
const root = process.env.PAGES || new URL("../public/buzzy/", import.meta.url).pathname;
const file = (name) => readFileSync(join(root, name));
const SHOTS = process.env.SHOTS || "";
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const origin = "http://127.0.0.1";
const TYPES = { css: "text/css", js: "text/javascript", mjs: "text/javascript", svg: "image/svg+xml", png: "image/png", webp: "image/webp", gif: "image/gif", jpg: "image/jpeg", woff2: "font/woff2" };
// nav.js goes before the last </body>, as pages.nitro.ts puts it (talk.html has one in a string too).
const talk = file("talk.html").toString("utf8"), end = talk.lastIndexOf("</body>");
const servedTalk = talk.slice(0, end) + '<script src="/buzzy/nav.js" defer></script>\n' + talk.slice(end);

let failures = 0, passes = 0;
function check(name, cond, detail) {
  if (cond) passes++; else failures++;
  console.log(`${cond ? "PASS" : "FAIL"}  ${name}${cond ? "" : "  (" + JSON.stringify(detail ?? null).slice(0, 500) + ")"}`);
}

async function open(browser, width, height, more = {}) {
  const page = await browser.newPage({ viewport: { width, height }, reducedMotion: "reduce", serviceWorkers: "block", ...more });
  page.setDefaultTimeout(15000);
  page.bzErrors = [];
  page.on("pageerror", (e) => page.bzErrors.push(String((e && e.message) || e)));
  await page.route("**/*", (route) => {
    const url = route.request().url();
    if (!url.startsWith(origin + "/")) return route.abort();
    const path = url.slice(origin.length).split("?")[0];
    const json = (body, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
    if (path === "/api/auth/get-session") return json({ user: { id: "tf-user", email: "tf@buzzy.test", name: "TF" } });
    if (path === "/api/buzzy/privacy") return json({ ok: true, mode: "advocate", saved: true, openAvailable: true });
    if (path.startsWith("/api/")) return json({ error: "no backend in this test" }, 404);
    if (path === "/buzzy/talk") return route.fulfill({ contentType: "text/html; charset=utf-8", body: servedTalk });
    const m = /^\/buzzy\/([\w./-]+\.(\w+))$/.exec(path);
    if (m && !m[1].includes("..") && TYPES[m[2]]) { try { return route.fulfill({ contentType: TYPES[m[2]], body: file(m[1]) }); } catch { /* not there */ } }
    return route.fulfill({ status: 404, body: "" });
  });
  await page.goto(origin + "/buzzy/talk", { waitUntil: "load" });
  await page.waitForFunction(() => typeof window.bzOpenBoard === "function" && !!document.querySelector("#privacyBtn[data-mode]") &&
    !document.getElementById("chatInput").disabled && !!window.bzVoice);
  return page;
}
/** Puts the talk in a state, the way paintVoice (talk.html) leaves the button. */
const put = (page, state) => page.evaluate((s) => {
  const mic = document.getElementById("micBtn"), box = document.getElementById("chatInput"), v = window.bzVoice;
  v.mic = s === "listening"; v.paused = s === "paused";
  mic.querySelector(".tb-label").textContent = s === "listening" ? "Pause" : s === "paused" ? "Continue" : "Talk to BeeZilla";
  mic.setAttribute("aria-pressed", String(v.mic));
  mic.classList.toggle("on", v.mic); mic.classList.toggle("paused", v.paused);
  box.value = s === "grown" ? "One\nTwo\nThree\nFour\nFive" : "";
  box.dispatchEvent(new Event("input", { bubbles: true }));
}, state).then(() => page.waitForTimeout(350));

const look = (page) => page.evaluate(() => {
  const mic = document.getElementById("micBtn"), field = document.querySelector(".talk-field"), input = document.getElementById("chatInput");
  const b = mic.getBoundingClientRect(), f = field.getBoundingClientRect(), i = input.getBoundingClientRect(), s = getComputedStyle(field);
  // Which of the two is under a point: a clip cuts presses off too, so this is the shape itself.
  const of = (x, y) => { const e = document.elementFromPoint(x, y); return e && mic.contains(e) ? "b" : e && field.contains(e) ? "f" : ""; };
  const rows = [];
  for (const part of [.12, .25, .4, .5, .6, .75, .88]) {
    const y = b.top + b.height * part;
    let last = NaN, first = NaN;
    for (let x = b.left + b.width / 2; x < b.right + 40; x += .5) { const o = of(x, y); if (o === "b") last = x; if (o === "f" && isNaN(first)) first = x; }
    rows.push([part, last - b.left, first - last]);
  }
  const reach = (y, from, step) => { for (let x = from; Math.abs(x - from) < 60; x += step) if (of(x, y)) return x; return NaN; };
  const svg = decodeURIComponent((/url\("data:image\/svg\+xml,([^"]*)"\)/.exec(s.backgroundImage) || ["", ""])[1]);
  const c = document.createElement("canvas").getContext("2d"), p = getComputedStyle(input, "::placeholder"), rgb = (t) => (t.match(/[\d.]+/g) || []).slice(0, 3).map(Number);
  const lum = (t) => { const v = rgb(t).map((n) => (n /= 255) <= .03928 ? n / 12.92 : ((n + .055) / 1.055) ** 2.4); return .2126 * v[0] + .7152 * v[1] + .0722 * v[2]; };
  c.font = `${p.fontStyle} ${p.fontWeight} ${p.fontSize} ${p.fontFamily}`;
  const word = mic.querySelector(".tb-label");
  return {
    rows, button: [b.width, b.height], fieldLeft: f.left - b.right, words: i.left - b.right, tall: f.height,
    rightEnd: reach(f.top + f.height / 2, f.right + 2, -.5) - reach(f.top + 3, f.right + 2, -.5),
    leftEnd: reach(b.top + 3, b.left - 2, .5) - reach(b.top + b.height / 2, b.left - 2, .5),
    corners: ((/points="([^"]*)"/.exec(svg) || ["", ""])[1].match(/,/g) || []).length,
    line: (/height="([\d.]+)"/.exec(svg) || [])[1], fieldH: f.height,
    hint: input.placeholder, hintW: c.measureText(input.placeholder).width, room: input.clientWidth, contrast: (lum(p.color) + .05) / (lum(s.backgroundColor) + .05),
    signOnly: !word.getClientRects().length, name: mic.getAttribute("aria-label"), pan: document.documentElement.scrollWidth - innerWidth,
  };
});

const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN || undefined, args: ["--no-sandbox"] });
try {
  for (const [w, h] of [[1366, 768], [390, 844], [320, 640]]) {
    const page = await open(browser, w, h), phone = w <= 640;
    for (const where of ["at the top", "on the board"]) {
      if (where === "on the board") { await page.evaluate(() => window.bzOpenBoard(true)); await page.waitForTimeout(500); }
      for (const state of ["idle", "listening", "paused", "grown"]) {
        await put(page, state);
        const m = await look(page), on = `[${w}] ${where}, ${state}:`;
        if (SHOTS) await page.locator("#talkBar").screenshot({ path: `${SHOTS}/fold-${w}-${where === "at the top" ? "top" : "board"}-${state}.png` });
        // A pill's point goes 14px into the box; a hexagon's facing half is as deep as a quarter of it is tall.
        check(`${on} the box reaches back to where the point starts`, m.fieldLeft < -8, m.fieldLeft);
        check(`${on} one narrow gap all the way along the point, no overlap`, m.rows.every((r) => r[2] >= 2 && r[2] <= (phone ? 7.5 : 5.5)), m.rows);
        check(`${on} the box ends in a point`, m.rightEnd > 1.5, m.rightEnd);
        if (!phone) check(`${on} and the button starts with one`, m.leftEnd > 8, m.leftEnd);
        check(`${on} the outline goes round the dent, over the whole box`, m.corners === 8 && Math.abs(Number(m.line) - m.fieldH) < .1, [m.corners, m.line, m.fieldH]);
        check(`${on} the words start clear of the button`, m.words >= 8, m.words);
        check(`${on} the page doesn't scroll sideways`, m.pan <= 0, m.pan);
        if (state === "grown") check(`${on} the box is more than twice the button, which keeps its height`, m.tall > m.button[1] * 2 && m.button[1] < 60, [m.tall, m.button]);
        else if (state !== "idle") {
          check(`${on} "${m.hint}" fits whole`, m.hintW <= m.room, [m.hint, m.hintW, m.room]);
          check(`${on} and can be read (4.5:1 or more)`, m.contrast >= 4.5, m.contrast);
          if (state === "paused") check(`${on} it says paused, and names what is there to press`, /^Paused\. /.test(m.hint) && (m.signOnly ? /mic/.test(m.hint) && !/Continue/.test(m.hint) : /Continue/.test(m.hint)), [m.hint, m.signOnly]);
        }
      }
    }
    check(`[${w}] no script error`, page.bzErrors.length === 0, page.bzErrors);
    await page.close();
  }

  // The mode in Settings, with very large text and in high contrast.
  for (const [what, more] of [["text at 200%", {}], ["high contrast", { forcedColors: "active" }]]) {
    const page = await open(browser, 1366, 768, more);
    if (what === "text at 200%") await page.addStyleTag({ content: "html{font-size:200% !important}" });
    await page.click("#privacyBtn");
    await page.waitForSelector("#bzSettings .bzm-row", { state: "visible" });
    await page.waitForTimeout(300);
    const m = await page.evaluate(() => {
      const row = [...document.querySelectorAll("#bzSettings .bzm-row > .fold-item")], sign = document.getElementById("privacyBtn"), on = row.find((n) => n.getAttribute("aria-checked") === "true");
      const probe = document.createElement("i"); probe.style.cssText = "forced-color-adjust:none;color:HighlightText;background:Highlight"; document.body.appendChild(probe);
      const want = getComputedStyle(probe), mid = getComputedStyle(on, "::before"), own = getComputedStyle(on);
      const out = { cut: [...row, sign].filter((n) => n.scrollWidth > n.clientWidth + 1).map((n) => `${n.textContent.trim()} ${n.scrollWidth}>${n.clientWidth}`),
        word: own.color, under: mid.content === "none" ? own.backgroundColor : mid.backgroundColor, wantWord: want.color, wantUnder: want.backgroundColor };
      probe.remove();
      return out;
    });
    if (what === "high contrast") check("high contrast: the mode that is on has the system's chosen colours, word and middle", m.word === m.wantWord && m.under === m.wantUnder, m);
    else check(`${what}: the three modes and the sign by the gear are whole words`, m.cut.length === 0, m.cut);
    await page.close();
  }
} finally { await browser.close(); }
console.log(failures ? `\n${failures} failed, ${passes} passed` : `\nall ${passes} passed`);
process.exit(failures ? 1 : 0);
