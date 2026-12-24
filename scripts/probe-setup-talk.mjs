// Setting up BeeZilla by talking, in a real browser (docs/beezilla/SETUP-TALK.md): the real
// setup page and its scripts from this checkout, a stubbed account, and a microphone that plays a
// file this script writes (a tone, then quiet, over and over). What the "transcriber" answers is a
// list here, so no AI and no key are used. The voice that reads is a stand-in, since a windowless
// browser has none.
//
// At 1280, 390 and 320 wide it checks that the talk button shows, that the step's own buttons stay
// in reach in every state, that nothing overlaps or scrolls sideways, and that a mode said aloud is
// suggested first and saved after a yes.
//
// usage: CHROME_BIN=<chrome> node scripts/probe-setup-talk.mjs
//   SETUP_FROM=<folder>  take setup.html, setup.js and setup.css from another public/buzzy
//   SHOTS=<folder>       keep a picture of each state
import { createRequire } from "node:module";
import * as nodeModule from "node:module";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");

const here = new URL("../public/buzzy/", import.meta.url).pathname;
const from = process.env.SETUP_FROM || here;
const file = (name) => readFileSync(join(/^setup\.\w+$/.test(name) ? from : here, name));
if (!existsSync(join(from, "setup.html"))) {
  console.log("FAIL  there is no setup.html in " + from + " yet (SETUP_FROM names another folder)");
  process.exit(1);
}
const SHOTS = process.env.SHOTS || "";
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const origin = "http://127.0.0.1";
const TYPES = { css: "text/css", js: "text/javascript", svg: "image/svg+xml", png: "image/png", gif: "image/gif", webp: "image/webp", woff2: "font/woff2" };

// The page as pages.nitro.ts serves it: nav.js before the last </body>.
const raw = file("setup.html").toString("utf8");
const end = raw.lastIndexOf("</body>");
const html = raw.includes("/buzzy/nav.js") ? raw : raw.slice(0, end) + '<script src="/buzzy/nav.js" defer></script>\n' + raw.slice(end);

// The steps' own words. setupSteps.ts is pure data (Node 22 reads it with its types taken off).
const words = await import("data:text/javascript," + encodeURIComponent(
  nodeModule.stripTypeScriptTypes(readFileSync(new URL("../src/lib/buzzy/setupSteps.ts", import.meta.url), "utf8"), { mode: "strip" })));
const facts = { local: false, ownKey: false };

// 0.7 s of tone, 3 s of nothing, over and over: something to hear, and a pause that ends it.
const dir = mkdtempSync(join(tmpdir(), "setup-talk-"));
const tone = join(dir, "voice.wav");
{
  const rate = 48000, n = Math.round(rate * 3.7), wav = Buffer.alloc(44 + n * 2);
  wav.write("RIFF", 0); wav.writeUInt32LE(36 + n * 2, 4); wav.write("WAVEfmt ", 8); wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22); wav.writeUInt32LE(rate, 24); wav.writeUInt32LE(rate * 2, 28);
  wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write("data", 36); wav.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < rate * 0.7; i++) wav.writeInt16LE(Math.round(Math.sin(i / rate * 2 * Math.PI * 300) * 14000), 44 + i * 2);
  writeFileSync(tone, wav);
}

let failures = 0;
function check(name, cond, detail) {
  console.log(`${cond ? "PASS" : "FAIL"}  ${name}${cond ? "" : "  (" + (typeof detail === "string" ? detail : JSON.stringify(detail)) + ")"}`);
  if (!cond) failures++;
}

async function open(browser, width, height, step) {
  const context = await browser.newContext({ viewport: { width, height }, reducedMotion: "reduce", serviceWorkers: "block" });
  await context.grantPermissions(["microphone"], { origin });
  const page = await context.newPage();
  page.setDefaultTimeout(20000);
  page.bz = { errors: [], heard: [], saved: [], clips: 0, step, mode: { mode: "advocate", saved: false } };
  page.on("pageerror", (e) => page.bz.errors.push(String((e && e.message) || e)));
  await page.addInitScript(() => {
    // A voice "on this device" that takes a third of a second for each sentence.
    class Said { constructor(text) { this.text = text; } }
    let now = 0;
    window.__said = [];
    const voice = { name: "Stand-in", lang: "en-US", localService: true, default: true };
    const speech = {
      getVoices: () => [voice],
      speak(u) { if (!u.text) return; window.__said.push(u.text); now = setTimeout(() => u.onend && u.onend(), 300); },
      cancel() { clearTimeout(now); },
    };
    Object.defineProperty(window, "speechSynthesis", { value: speech, configurable: true });
    Object.defineProperty(window, "SpeechSynthesisUtterance", { value: Said, configurable: true });
    // Every microphone track the page is given, so the end can check they were let go.
    window.__tracks = [];
    const md = navigator.mediaDevices, ask = md.getUserMedia.bind(md);
    md.getUserMedia = (c) => ask(c).then((s) => { window.__tracks.push(...s.getTracks()); return s; });
  });
  await page.route("**/*", async (route) => {
    const req = route.request(), url = req.url(), method = req.method();
    if (!url.startsWith(origin + "/")) return route.abort();
    const path = url.slice(origin.length).split(/[?#]/)[0];
    const json = (body, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
    if (path === "/api/auth/get-session") return json({ user: { id: "st-user", email: "st@buzzy.test", name: "ST" } });
    if (path === "/api/buzzy/setup") {
      if (method === "PUT") { page.bz.saved.push(req.postDataJSON()); return json({ ok: true }); }
      return json({ ok: true, facts, steps: words.setupSteps(facts), modes: words.modeChoices(facts), levels: words.LEVEL_CHOICES, building: words.BEING_BUILT, at: page.bz.step, level: null, finished: false, mode: page.bz.mode, openAvailable: true });
    }
    if (path === "/api/buzzy/privacy") {
      if (method === "PUT") { page.bz.saved.push(req.postDataJSON()); return json({ ok: true, mode: req.postDataJSON().mode, saved: true }); }
      return json({ ok: true, ...page.bz.mode, openAvailable: true, sharing: false });
    }
    if (path === "/api/buzzy/ai-key") return json({ ok: true, key: { saved: false }, providers: [] });
    if (path === "/api/buzzy/transcribe") { page.bz.clips++; return json({ ok: true, text: page.bz.heard.shift() ?? "" }); }
    if (path.startsWith("/api/")) return json({ error: "no backend in this test" }, 404);
    if (path === "/buzzy/setup") return route.fulfill({ contentType: "text/html; charset=utf-8", body: html });
    const m = /^\/buzzy\/([\w./-]+\.(\w+))$/.exec(path);
    if (m && !m[1].includes("..") && TYPES[m[2]]) {
      try { return await route.fulfill({ contentType: TYPES[m[2]], body: file(m[1]) }); } catch { /* not there */ }
    }
    return route.fulfill({ status: 404, body: "" });
  });
  await page.goto(origin + "/buzzy/setup", { waitUntil: "load" });
  await page.waitForSelector("#setupTalkSlot .st-open");
  // The styles arrive by themselves: wait for the talk button to have its own.
  await page.waitForFunction(() => getComputedStyle(document.querySelector("#setupTalkSlot .st-open")).minHeight === "44px");
  return page;
}
const state = (page, want) => page.waitForSelector(`#setupTalkSlot .st[data-state="${want}"]`, { state: "attached" });

// Everything that can be pressed for this step, and whether any two of them, or the talk part, meet.
const look = (page) => page.evaluate(() => {
  const seen = (n) => { const r = n.getBoundingClientRect(), c = getComputedStyle(n); return r.width > 0 && r.height > 0 && c.visibility !== "hidden"; };
  const box = (n) => { const r = n.getBoundingClientRect(); return { l: r.left, r: r.right, t: r.top, b: r.bottom }; };
  const meets = (a, b) => a.l < b.r - 1 && b.l < a.r - 1 && a.t < b.b - 1 && b.t < a.b - 1;
  const talk = document.querySelector("#setupTalkSlot .st");
  const own = ["setupBack", "setupNext", "setupLater"].map((id) => document.getElementById(id));
  const mine = [...talk.querySelectorAll("button")].filter(seen);
  const all = [...document.querySelectorAll("#setupPage button, #setupPage [role=radio]")].filter((n) => seen(n) && !talk.contains(n));
  return {
    own: own.map((n) => !!n && seen(n)),
    covers: all.filter((n) => meets(box(n), box(talk))).map((n) => n.textContent.trim().slice(0, 30)),
    small: mine.filter((n) => n.offsetHeight < 36 || n.offsetWidth < 36).map((n) => n.textContent.trim()),
    cut: mine.filter((n) => n.scrollWidth > n.clientWidth + 1).map((n) => n.textContent.trim()),
    out: mine.filter((n) => box(n).l < 0 || box(n).r > innerWidth + 1).map((n) => n.textContent.trim()),
    wide: document.documentElement.scrollWidth - innerWidth,
    round: mine.filter((n) => getComputedStyle(n).borderTopLeftRadius !== "0px").length,
    says: talk.querySelector(".st-state").textContent, reply: talk.querySelector(".st-reply").textContent,
  };
});
async function sound(page, at, name) {
  const m = await look(page);
  check(`[${at}] ${name}: Back, Next and Later are there`, m.own.every(Boolean), m.own);
  check(`[${at}] ${name}: the talk part covers none of the step's buttons`, !m.covers.length, m.covers);
  check(`[${at}] ${name}: its buttons are 36px or more, whole and on screen`, !m.small.length && !m.cut.length && !m.out.length, m);
  check(`[${at}] ${name}: square, and no sideways scroll`, m.round === 0 && m.wide <= 0, m);
  if (SHOTS) {
    await page.locator("#setupTalkSlot").scrollIntoViewIfNeeded();
    await page.screenshot({ path: `${SHOTS}/${at}-${name.replace(/\W+/g, "-")}.png` });
  }
  return m;
}

const browser = await chromium.launch({
  executablePath: process.env.CHROME_BIN || undefined,
  args: ["--no-sandbox", "--autoplay-policy=no-user-gesture-required", "--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", `--use-file-for-fake-audio-capture=${tone}`],
});
try {
  for (const [w, h] of [[1280, 800], [390, 844], [320, 640]]) {
    const page = await open(browser, w, h, "mode");
    await sound(page, w, "before");
    check(`[${w}] nothing asked for the microphone by itself`, await page.evaluate(() => window.__tracks.length === 0));

    await page.click("#setupTalkSlot .st-open");
    await state(page, "notice");
    check(`[${w}] the notice comes first, with focus on Start talking`, await page.evaluate(() => document.activeElement.classList.contains("st-go") && window.__tracks.length === 0));
    await sound(page, w, "notice");

    // The mode step, said aloud: suggested, doubted, then saved.
    page.bz.heard.push("Lockdown, please");
    await page.click("#setupTalkSlot .st-go");
    await state(page, "reading");
    await sound(page, w, "reading");
    await page.click("#setupTalkSlot .st-toggle");           // Skip reading
    await state(page, "listening");
    const on = await sound(page, w, "listening");
    check(`[${w}] it says Listening in words`, on.says === "Listening", on.says);
    await page.waitForFunction(() => /Shall I save Lockdown/.test(document.querySelector(".st-reply").textContent));
    check(`[${w}] the page offers "Use this" for it`, await page.locator('#setupPage .su-choice[data-mode="lockdown"] .su-slot button').isVisible());
    check(`[${w}] and nothing is saved yet`, !page.bz.saved.some((s) => s.mode), page.bz.saved);
    await sound(page, w, "suggested");
    page.bz.heard.push("Yes.");
    await page.waitForFunction(() => /^Saved: Lockdown/.test(document.querySelector(".st-reply").textContent));
    check(`[${w}] a yes saves it, once`, page.bz.saved.filter((s) => s.mode === "lockdown").length === 1, page.bz.saved);

    // Open, said and said yes to: still not saved.
    page.bz.heard.push("Open.", "Yes.");
    const clips = page.bz.clips;
    await page.waitForFunction(() => /a spoken yes isn't enough/.test(document.querySelector(".st-reply").textContent));
    for (let i = 0; i < 100 && page.bz.clips < clips + 2; i++) await page.waitForTimeout(200);
    await state(page, "listening");
    check(`[${w}] a spoken yes doesn't save Open`, page.bz.clips >= clips + 2 && !page.bz.saved.some((s) => s.mode === "open"), page.bz.saved);

    await page.click("#setupTalkSlot .st-toggle");           // Pause
    await state(page, "paused");
    check(`[${w}] Pause lets the microphone go`, await page.evaluate(() => window.__tracks.every((t) => t.readyState === "ended")));
    await sound(page, w, "paused");
    await page.click("#setupTalkSlot .st-toggle");           // Continue
    await state(page, "listening");
    await page.keyboard.press("Escape");
    await state(page, "off");
    check(`[${w}] Esc stops it and lets the microphone go`, await page.evaluate(() => window.__tracks.length === 2 && window.__tracks.every((t) => t.readyState === "ended")));
    await sound(page, w, "stopped");
    await page.click("#setupNext");
    check(`[${w}] the page's own Next still works`, await page.evaluate(() => window.BeeZillaSetup.at() === "background"));
    check(`[${w}] no script error`, !page.bz.errors.length, page.bz.errors);
    await page.context().close();

    // The key's box: typing in it turns the microphone off.
    const ai = await open(browser, w, h, "ai");
    await ai.click("#setupTalkSlot .st-open");
    await ai.click("#setupTalkSlot .st-go");
    await state(ai, "listening");
    await ai.locator('#setupPage input[type="password"]').pressSequentially("x");
    await state(ai, "paused");
    check(`[${w}] typing a key turns the microphone off`, await ai.evaluate(() => window.__tracks.every((t) => t.readyState === "ended")));
    await sound(ai, w, "typing a key");
    await ai.context().close();
  }

  // A microphone that is refused: one sentence, and the buttons go on.
  const no = await open(browser, 390, 844, "what");
  await no.evaluate(() => { navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException("no", "NotAllowedError")); });
  await no.click("#setupTalkSlot .st-open");
  await no.click("#setupTalkSlot .st-go");
  await no.waitForFunction(() => /didn't let BeeZilla use the microphone/.test(document.querySelector(".st-reply").textContent));
  await sound(no, 390, "refused");
  await no.click("#setupNext");
  check("[390] after a refusal, Next still works", await no.evaluate(() => window.BeeZillaSetup.at() === "privacy"));
  await no.context().close();
} finally {
  await browser.close();
  rmSync(dir, { recursive: true, force: true });
}
console.log(failures ? `\n${failures} failed` : "\nall passed");
process.exit(failures ? 1 : 0);
