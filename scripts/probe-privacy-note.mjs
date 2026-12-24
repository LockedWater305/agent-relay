// A privacy note on the real Idea Board, in a real browser (docs/decisions/a-privacy-note-beside-the-work.md).
// Serves the real Talk page and its scripts from this checkout with a stubbed account, the way
// probe-bounding-box.mjs does: no build, server or sign-in. At 1440, 768, 390 and 320 wide:
//   - nothing before a finished answer; after it, one question to the account, and the note is there:
//     outside the bounding box, joined to the Chat card by a red line with the word "Privacy";
//   - it moves neither the view, the Chat card nor the focus, and the word covers nothing;
//     (on the shortest phone the word may need a little scrolling, and never covers anything);
//   - the word leads to it, whole on screen, and back; Esc puts it away; it comes up once;
//   - it is in nothing the board saves or tells BeeZilla; Settings has the same words again;
//   - a key typed into the chat is held, with its three answers in reach.
// The arithmetic and the server's part are in test-sweep-privacy-note.ts.
//
//   node scripts/probe-privacy-note.mjs        CHROME_BIN=<a browser> SHOTS=<folder> (keeps pictures)
import { createRequire } from "node:module";
import { mkdirSync, readFileSync } from "node:fs";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");

const file = (name) => readFileSync(new URL("../public/buzzy/" + name, import.meta.url));
const SHOTS = process.env.SHOTS || "";
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const origin = "http://127.0.0.1";
const TYPES = { css: "text/css", js: "text/javascript", mjs: "text/javascript", svg: "image/svg+xml", png: "image/png", webp: "image/webp", gif: "image/gif", jpg: "image/jpeg", woff2: "font/woff2" };

// nav.js goes before the last </body>, as pages.nitro.ts puts it (talk.html has one in a string too).
const talk = file("talk.html").toString("utf8");
const at = talk.lastIndexOf("</body>");
const servedTalk = talk.slice(0, at) + '<script src="/buzzy/nav.js" defer></script>\n' + talk.slice(at);

let failures = 0;
function check(name, cond, detail) {
  console.log(`${cond ? "PASS" : "FAIL"}  ${name}${cond ? "" : "  (" + (typeof detail === "string" ? detail : JSON.stringify(detail)) + ")"}`);
  if (!cond) failures++;
}
const shot = async (page, name) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }); };

async function open(browser, width, height) {
  const page = await browser.newPage({ viewport: { width, height }, reducedMotion: "reduce", serviceWorkers: "block" });
  page.setDefaultTimeout(15000);
  page.bzErrors = [];
  page.bzAsked = [];
  page.on("pageerror", (e) => page.bzErrors.push(String((e && e.message) || e)));
  const json = (route, body, status = 200) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
  await page.route("**/*", (route) => {
    const req = route.request(), url = req.url();
    if (!url.startsWith(origin + "/")) return route.abort();
    const path = url.slice(origin.length).split("?")[0];
    if (path === "/api/auth/get-session") return json(route, { user: { id: "pn-user", email: "pn@buzzy.test", name: "PN" } });
    if (path === "/api/buzzy/privacy-notes") {
      page.bzAsked.push(req.method() + (req.postData() || ""));
      if (req.method() === "GET") return json(route, { ok: true, kinds: ["google-key"] });
      return json(route, { ok: true, kind: page.bzAsked.filter((m) => m.startsWith("POST")).length === 1 ? "google-key" : null });
    }
    if (path.startsWith("/api/")) return json(route, { error: "no backend in this test" }, 404);
    if (path === "/buzzy/talk") return route.fulfill({ contentType: "text/html; charset=utf-8", body: servedTalk });
    const m = /^\/buzzy\/([\w./-]+\.(\w+))$/.exec(path);
    if (m && !m[1].includes("..") && TYPES[m[2]]) {
      try { return route.fulfill({ contentType: TYPES[m[2]], body: file(m[1]) }); } catch { /* not there */ }
    }
    return route.fulfill({ status: 404, body: "" });
  });
  await page.goto(origin + "/buzzy/talk", { waitUntil: "load" });
  await page.waitForFunction(() => typeof window.bzOpenBoard === "function" && !!window.BeeZillaWhiteboard && !!window.BeeZillaTrace && !!window.BeeZillaPrivacyNote);
  return page;
}

// One command the way a turn arrives (probe-bounding-box.mjs), without its end.
const command = (page, turn) => page.evaluate((t) => {
  const thread = document.getElementById("talkWsThread");
  const say = (cls, text) => { const d = document.createElement("div"); d.className = "bubble" + cls; d.textContent = text; thread.appendChild(d); };
  say(" me", "What's the weather like?");
  window.bzOpenBoard(true);
  const ev = (o) => window.__bzTrace(Object.assign({ turn: t, state: "done", at: 0 }, o));
  ev({ id: "s1", kind: "chat", label: "Chat", detail: "What's the weather like?" });
  ev({ id: "s2", kind: "step", label: "Write the reply", after: "s1", at: 1100, ms: 900 });
  ev({ id: "s3", kind: "output", label: "Sent to chat", after: "s2", at: 2000 });
  say("", "Sunny, 4°C this afternoon.");
  window.BeeZillaWhiteboard.current().conversation();
}, turn);
const done = (page) => page.evaluate(() => window.__bzTurnDone({ ok: true, reply: "Sunny, 4°C this afternoon." }));

const look = (page) => page.evaluate(() => {
  const shows = (n) => !!n && !n.hidden && n.getClientRects().length > 0;
  const box = (n) => { if (!shows(n)) return null; const r = n.getBoundingClientRect(); return { l: r.left, r: r.right, t: r.top, b: r.bottom }; };
  const meets = (a, b) => !!(a && b && a.l < b.r - 0.5 && b.l < a.r - 0.5 && a.t < b.b - 0.5 && b.t < a.b - 0.5);
  const q = (s) => document.querySelector(s);
  const canvas = q(".wb-canvas"), note = q(".bzpn"), tag = q(".bzpn-tag"), chat = q(".wb-world > .wb-k-chat"), path = q(".bzpn-line path");
  const others = [...document.querySelectorAll(".wb-world > .wb-card, .wb-toolbar, .wb-zoom, .wb-how-tag, .wb-lost, .wb-plug, #bzGear, #privacyBtn")].filter(shows);
  const hits = (n) => n ? others.filter((o) => meets(box(n), box(o))).map((o) => String(o.id || o.className.baseVal || o.className)) : [];
  const stored = Object.keys(localStorage).map((k) => localStorage.getItem(k) || "").join("\n");
  const end = path && path.getPointAtLength(path.getTotalLength()), m = path && path.getScreenCTM();
  const at = document.activeElement;
  return {
    vw: innerWidth, vh: innerHeight, canvas: box(canvas), chat: box(chat), note: box(note), tag: tag && shows(tag) ? { ...box(tag), says: tag.textContent } : null,
    onTop: tag && shows(tag) ? (() => { const r = tag.getBoundingClientRect(), e = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return e === tag; })() : false,
    noteHits: hits(note), tagHits: hits(tag && shows(tag) ? tag : null),
    line: path ? { colour: getComputedStyle(path).stroke, x: end.x * m.a + m.e, y: end.y * m.d + m.f, word: q(".bzpn-line text").textContent } : null,
    red: (() => { const d = document.createElement("i"); d.style.color = "var(--ob-red)"; canvas.appendChild(d); const c = getComputedStyle(d).color; d.remove(); return c; })(),
    title: note && note.querySelector(".bzpn-title").textContent, radius: note && getComputedStyle(note).borderTopLeftRadius, inert: note && note.inert,
    wide: note ? note.getBoundingClientRect().width : 0,
    cut: note ? note.scrollWidth - note.clientWidth : 0,
    x: note && box(note.querySelector(".bzpn-x")),
    view: q(".wb-world").style.transform, chatAt: [chat.style.left, chat.style.top].join(), focus: at && (at.id || at.className || at.tagName),
    saved: /Privacy considerations|Gemini|bzpn/.test(stored), told: /Privacy considerations|Gemini|bzpn/.test(JSON.stringify(window.BeeZillaWhiteboard.seeing())),
    boards: Object.keys(localStorage).filter((k) => /^bz\.board\./.test(k)).length,
  };
});
const settle = (page) => page.waitForTimeout(600);
const off = (b, c) => !b || b.r <= c.l || b.l >= c.r || b.b <= c.t || b.t >= c.b;

const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN || undefined, args: ["--no-sandbox"] });
try {
  for (const [w, h] of [[1440, 900], [768, 900], [390, 844], [320, 640]]) {
    const on = `[${w}]`, page = await open(browser, w, h);
    await command(page, "t1");
    await settle(page);
    const before = await look(page);
    check(`${on} no note, and nothing asked, before the answer is finished`, !before.note && page.bzAsked.length === 0, page.bzAsked);
    await done(page);
    await page.waitForSelector(".bzpn", { state: "attached" });
    await settle(page);
    await shot(page, `${w}-privacy`);
    let m = await look(page);
    const came = m;
    // The shortest phone can have no free place for the word until the page is scrolled a little: then it
    // stays away rather than cover something, and comes with the board.
    if (!m.tag && w === 320) {
      await page.evaluate(() => window.scrollBy(0, 160));
      await settle(page);
      m = await look(page);
    }
    console.log(`      [${w}x${h}] ${JSON.stringify(m)}`);
    check(`${on} the note is there, square, titled, outside the bounding box`, m.title === "Privacy considerations" && m.radius === "0px" && off(m.note, m.canvas), m.note);
    check(`${on} one question, with nothing of the answer in it`, page.bzAsked.join() === "POST", page.bzAsked);
    check(`${on} its line is red, ends at the chat's side and carries the word`, m.line && m.line.colour === m.red && m.line.word === "Privacy" && Math.abs(m.line.x - m.chat.l) <= 3 && m.line.y > m.chat.t && m.line.y < m.chat.b, m.line);
    check(`${on} the word is on screen, on top, and covers nothing`, m.tag && m.tag.says === "Privacy" && m.onTop && m.tagHits.length === 0 && m.tag.l >= m.canvas.l && m.tag.r <= m.vw && m.tag.b <= m.vh, [m.tag, m.tagHits]);
    check(`${on} the note covers nothing, and is out of the Tab order while out of sight`, m.noteHits.length === 0 && m.inert === true, m.noteHits);
    check(`${on} neither the view, the chat nor the focus moved`, came.view === before.view && came.chatAt === before.chatAt && came.focus === before.focus, [before, came]);
    check(`${on} it is in nothing the board saved or tells BeeZilla`, m.boards > 0 && !m.saved && !m.told, m);
    if (!m.tag) { await page.close(); continue; }

    await page.focus(".bzpn-tag");
    await page.keyboard.press("Enter");
    await settle(page);
    await shot(page, `${w}-note`);
    const there = await look(page);
    check(`${on} the word leads to it: whole on screen, nothing cut off, focus on it`, there.note && there.note.l >= there.canvas.l && there.note.r <= there.vw + 1 && there.note.t >= there.canvas.t - 1 && there.note.b <= Math.min(there.canvas.b, there.vh) + 1 && there.cut <= 0 && there.wide >= 270 && there.focus === "bzpn", there.note);
    check(`${on} its X can be pressed`, there.x && there.x.r - there.x.l >= 34, there.x);
    check(`${on} nothing covers it, and it covers nothing`, there.noteHits.length === 0 && there.tagHits.length === 0, [there.noteHits, there.tagHits]);
    await page.keyboard.press("Escape");
    await settle(page);
    const gone = await look(page);
    check(`${on} Esc puts it away and gives the chat back`, !gone.note && !gone.tag && !gone.line && !off(gone.chat, gone.canvas), gone);
    await done(page);
    await settle(page);
    check(`${on} it comes up once`, !(await look(page)).note && page.bzAsked.join() === "POST,POST", page.bzAsked);

    if (w === 1440 || w === 390) {
      await page.click("#bzGear");
      await page.click("#bzNotesBtn");
      await page.waitForFunction(() => /March 23, 2026/.test(document.getElementById("bzNotes").textContent));
      const s = await page.evaluate(() => { const p = document.getElementById("bzSettings"); document.getElementById("bzNotes").scrollIntoView({ block: "nearest" }); return { sideways: p.scrollWidth - p.clientWidth, open: document.getElementById("bzNotesBtn").getAttribute("aria-expanded") }; });
      await shot(page, `${w}-settings`);
      check(`${on} Settings has the same words, inside its own width`, s.sideways <= 0 && s.open === "true", s);
    }
    if (w === 1440 || w === 320) {
      await page.keyboard.press("Escape");
      await page.waitForFunction(() => !document.getElementById("chatInput").disabled);
      const key = "my key is sk-" + "a1B2c3D4".repeat(5);
      await page.fill("#chatInput", key);
      await page.press("#chatInput", "Enter");
      await page.waitForSelector("#keyHold", { state: "visible" });
      await shot(page, `${w}-key`);
      const k = await page.evaluate(() => {
        const hit = (id) => { const n = document.getElementById(id), r = n.getBoundingClientRect(), e = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return !!e && n.contains(e) && r.left >= 0 && r.right <= innerWidth && r.height >= 36; };
        return { reach: ["keyHoldOpen", "keyHoldSend", "keyHoldX"].filter((id) => !hit(id)), focus: document.activeElement.id, value: document.getElementById("chatInput").value, chat: document.getElementById("chatMessages").textContent };
      });
      check(`${on} a key typed into the chat is held: every answer in reach, the words and the focus still in the box`, k.reach.length === 0 && k.focus === "chatInput" && k.value === key && !k.chat.includes("sk-"), k);
      await page.keyboard.press("Escape");
      check(`${on} Esc goes back to writing`, await page.evaluate(() => document.getElementById("keyHold").hidden && document.activeElement.id === "chatInput"), "");
      await page.click("#chatInput");
      await page.press("#chatInput", "Enter");
      await page.click("#keyHoldOpen");
      check(`${on} Open the key box opens it`, await page.locator("#obKeyTitle").isVisible(), "");
    }
    check(`${on} no page errors`, page.bzErrors.length === 0, page.bzErrors);
    await page.close();
  }
} finally {
  await browser.close();
}
console.log(failures ? `\nprivacy note probe: ${failures} FAILED` : "\nprivacy note probe: all passed");
process.exit(failures ? 1 : 0);
