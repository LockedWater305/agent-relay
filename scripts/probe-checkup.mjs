// The Checkup page (/buzzy/checkup) in a real browser, with a made-up account behind it: it serves the
// real pages from this checkout, so no build, server or sign-in is needed. At 1280, 390 and 320 wide:
//   - the ways in: Settings and Approvals;
//   - the first view: three parts, six buttons at most, nothing checked before a press;
//   - Check now, what it found, each way to where it can be changed, a thing that was fixed is gone;
//   - Check every day saves a standing yes; the number at the gear comes and goes;
//   - the kinds, the hints, what BeeZilla may spend and did;
//   - the keyboard alone, Lockdown, signed out, an error, a part that couldn't be read;
//   - nothing on it can be dragged to the Idea Board.
// What the server finds and keeps is in test-sweep-checkup.ts.
//
//   node scripts/probe-checkup.mjs        CHROME_BIN=<a browser> SHOTS=<folder> (keeps pictures)
import { createRequire } from "node:module";
import { audit, checker, openPage, shot } from "./fixtures/hive-page.mjs";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const state = checker(), check = state.check;
const API = "/api/buzzy/checkup";
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(test, ms = 15000) {
  for (const end = Date.now() + ms; Date.now() < end; await wait(50)) if (await test()) return true;
  return !!(await test());
}

const FOUND = [
  { kind: "key_printed", weight: "fix", title: "Your AI key is behind an old lock", why: "It was locked with a secret that is printed in BeeZilla's public code.", things: [{ name: "The key that ends in pX4z", note: "" }], more: 0, label: "Open your AI key", go: { to: "key" } },
  { kind: "key_in_notes", weight: "fix", title: "Something that looks like a key is written down in 2 places", why: "What is written there can reach the AI.", things: [{ name: "Invoice flow", note: "a flow", go: { to: "page", href: "/buzzy/orchestrate?graph=g-1" } }, { name: "<img src=x onerror=window.bad=1>", note: "a repeating job", go: { to: "page", href: "/buzzy/planner" } }], more: 0, label: "Open", go: { to: "page", href: "/buzzy/orchestrate?graph=g-1" } },
  { kind: "open_mode", weight: "look", title: "You're in Open", why: "Everyone signed in to BeeZilla can see your boards.", things: [], more: 0, label: "Open the mode setting", go: { to: "mode" } },
  { kind: "links", weight: "look", title: "7 boards are open to anyone with the link", why: "The oldest has been open since Nov 2, 2026.", things: ["Summer party", "Budget", "A very long name for a board that somebody wrote without a single thought for narrow screens", "Four", "Five"].map((name, i) => ({ name, note: "open since Nov 2, 2026", go: { to: "link", id: "s-" + i } })), more: 2, label: "See this link", go: { to: "link", id: "s-0" } },
  { kind: "team", weight: "look", title: "3 other people are on your team or invited to it", why: "Each of them can do as much with your account as their role allows.", things: [{ name: "kim@team.test", note: "admin, since Dec 1, 2026" }], more: 0, label: "Open your team", go: { to: "team" } },
];
/** A made-up account. `log` is every request the page made to the checkup. */
function account(more = {}) {
  const a = {
    log: [], answers: { security_check: "ask", cheaper_way: "ask" }, check: null, found: FOUND, lockdown: false, tell: 0, fail: null, signedOut: false,
    hints: [{ id: "job_failed", text: "The last run failed for 1 of your 3 repeating jobs: \"Weekly news\". You could change or pause it.", label: "Open the Planner", go: { to: "page", href: "/buzzy/planner" } }],
    use: { line: "412 AI calls so far this month. The ones with a known price come to $3.20, and 4 have none.", compare: "By this day you had 300 calls in an ordinary month (the average of 3).",
      leftOut: "Not counted here yet: runs of a saved flow.",
      kinds: [{ name: "a-rather-long-model-name-from-somewhere", count: "400 calls", cents: 312.4, unpriced: 0 }, { name: "Pictures", count: "12 pictures", cents: null, unpriced: 12 }, { name: "Music", count: "1 minute", cents: 0.4, unpriced: 0 }] },
    background: { line: "You chose at most 7 percent of the AI use you pay for each month.", used: "Background work used $0.00 this month. Nothing spends it yet.", plan: "You're on BeeZilla's Free plan, with a daily limit and nothing to renew.", now: "Right now it could use nothing: under about $20 a month it isn't worth it." },
    lately: [{ at: new Date().toISOString(), line: "Tidied your memory: put 3 things in a folder." }], ...more,
  };
  const view = () => ({ ok: true, lockdown: a.lockdown, answers: a.answers, check: a.check, looksAt: ["How your AI key is locked away", "Links that are still open"], notLookedAt: "It can miss things.", use: a.use, background: a.background, lately: a.lately });
  a.api = (method, path, body) => {
    if (path.startsWith("/api/buzzy/approvals/security_check") && method === "PUT") { a.log.push(["PUT approval", body]); a.answers.security_check = body.answer; return { status: 200, json: { ok: true, item: { id: "security_check", name: "x", answer: body.answer, risk: 4, canBeGeneral: true, here: true } } }; }
    if (!path.startsWith(API)) return null;
    a.log.push([method + " " + path.slice(API.length), body]);
    if (a.signedOut) return { status: 401, json: { ok: false, code: "signed_out", error: "Sign in to see your checkup." } };
    if (a.fail && !path.endsWith("/daily")) return { status: 503, json: { ok: false, code: "unavailable", error: a.fail } };
    if (path === API + "/daily") return { status: 200, json: { ok: true, ran: false, tell: a.tell } };
    if (path === API + "/seen") { a.tell = 0; return { status: 200, json: { ok: true } }; }
    if (path === API + "/cheaper") return { status: 200, json: { ok: true, looked: !body?.standing || a.answers.cheaper_way === "general", hints: a.hints } };
    if (method === "POST") a.check = { at: new Date().toISOString(), byItself: false, findings: a.found, unread: 0 };
    return { status: 200, json: view() };
  };
  return a;
}
const did = (a, what) => a.log.filter(([w]) => w === what).length;
const text = (page, sel) => page.evaluate((s) => { const n = document.querySelector(s); return n && n.getClientRects().length ? n.textContent.replace(/\s+/g, " ").trim() : ""; }, sel);
const ready = (page) => until(() => page.evaluate(() => { const n = document.querySelector("#ckAll"); return !!n && !n.hidden; }));
const clean = (a) => !a.missing && a.sideways <= 0 && !a.past.length && a.round === 0 && !a.unnamed.length && !a.small.length;
const tidy = async (page, what) => { const a = await audit(page, "#ckMain"); check(what, clean(a), a); };
const shown = (page) => page.evaluate(() => [...document.querySelectorAll("#ckMain button, #ckMain a[href]")].filter((n) => n.getClientRects().length).map((n) => n.textContent.trim()));

const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN || undefined, args: ["--no-sandbox"] });
try {
  for (const width of [1280, 390, 320]) {
    const at = (s) => `@${width}: ${s}`;
    const a = account(), { page } = await openPage(browser, { width, height: width > 700 ? 900 : 800, path: "/buzzy/checkup", api: a.api });
    check(at("the page is there"), await ready(page));
    check(at("three parts"), JSON.stringify(await page.evaluate(() => [...document.querySelectorAll("#ckMain h2")].map((h) => h.textContent))) === JSON.stringify(["Weak spots", "Where your AI use goes", "What BeeZilla may spend by herself"]));
    const first = await shown(page);
    check(at("seven things to press at most in the first view, two or three to a part"), first.length <= 7, first);
    check(at("nothing was checked before a press"), did(a, "POST ") === 0 && did(a, "POST /cheaper") === 0 && /^Not checked yet\./.test(await text(page, "#ckWeakLine")), a.log);
    check(at("it says that nothing is sent"), /No AI reads any of this, and nothing is sent anywhere/.test(await text(page, ".ck-lede")));
    await tidy(page, at("nothing past the edge, round, unnamed or too small"));
    await shot(page, `checkup-${width}-first`);

    // Check now, by keyboard.
    await page.focus("#ckCheck");
    await page.keyboard.press("Enter");
    check(at("Check now checks once and opens what it found"), (await until(async () => (await page.locator("#ckList > li").count()) === 3)) && did(a, "POST ") === 1, a.log);
    check(at("the count is said, in words a screen reader hears"), /^Checked\. 5 things below\.$/.test(await text(page, "#ckWeakSays")) && /2 things to fix and 3 to look at/.test(await text(page, "#ckWeakLine")), await text(page, "#ckWeakLine"));
    check(at("the focus stayed on the button"), await page.evaluate(() => document.activeElement.id === "ckCheck"));
    check(at("what to fix comes first, and says so in words"), JSON.stringify(await page.evaluate(() => [...document.querySelectorAll("#ckList .ck-tag")].map((t) => t.textContent))) === JSON.stringify(["To fix", "To fix", "To look at"]));
    check(at("a name that looks like markup is only a name"), await page.evaluate(() => !window.bad && document.querySelector("#ckList").textContent.includes("<img src=x")));
    check(at("nothing in it can be dragged to the Idea Board"), await page.evaluate(() => !document.querySelector('#ckMain [draggable="true"], #ckMain [data-bz-card]')));
    await page.click("#ckMore");
    check(at("the rest is one press away"), (await page.locator("#ckList > li").count()) === 5 && (await text(page, "#ckMore")) === "Show fewer");
    await tidy(page, at("everything it found still fits"));
    await shot(page, `checkup-${width}-found`);

    // Each way out leads to the screen that exists.
    await page.click('[data-kind="key_printed"] button');
    check(at("the key: its own box"), await until(() => page.evaluate(() => (document.querySelector("#obKeyTitle") || {}).textContent === "Your AI key")), page.url());
    await page.close();

    const b = account({ check: { at: new Date().toISOString(), byItself: true, findings: FOUND, unread: 0 } });
    const two = (await openPage(browser, { width, path: "/buzzy/checkup#weak", api: b.api })).page;
    await ready(two);
    check(at("a link to the weak spots opens them, and the result counts as seen"), (await two.locator("#ckList > li").count()) === 3 && (await until(() => did(b, "POST /seen") === 1)));
    await two.click('[data-kind="open_mode"] button');
    check(at("the mode: Settings, at the mode"), await until(() => two.evaluate(() => { const p = document.querySelector("#bzSettings"); return !p.hidden && p.contains(document.activeElement); })));
    await two.keyboard.press("Escape");
    await two.click("#ckMore");
    await two.click('[data-kind="team"] button');
    check(at("the team: its own window"), await until(() => two.evaluate(() => !!window.BeeZillaShare && window.BeeZillaShare.isOpen())));
    await two.evaluate(() => window.BeeZillaShare.close());
    await two.click('[data-kind="links"] .ck-things button');
    check(at("a link: the window with its way to turn it off"), await until(() => two.evaluate(() => !!window.BeeZillaPageShare && window.BeeZillaPageShare.isOpen())));
    b.check = { ...b.check, findings: FOUND.filter((f) => f.kind !== "links") };
    await two.keyboard.press("Escape");
    check(at("back from it, what was fixed is gone"), await until(async () => !(await two.locator('[data-kind="links"]').count()) && (await two.locator('[data-kind="team"]').count()) === 1), b.log);
    await two.click('[data-kind="key_in_notes"] .ck-things li:nth-child(2) button');
    check(at("a repeating job: the Planner"), await until(() => /\/buzzy\/planner$/.test(new URL(two.url()).pathname)), two.url());
    check(at("no error on the way"), !two.errors.length, two.errors);
    await two.close();

    // Every day, with one press; then the other two parts.
    const c = account(), three = (await openPage(browser, { width, path: "/buzzy/checkup", api: c.api })).page;
    await ready(three);
    await three.click("#ckDaily");
    check(at("Check every day saves a standing yes, checks now, and says how to take it back"),
      (await until(() => did(c, "POST ") === 1)) && c.log.some(([w, body]) => w === "PUT approval" && body.answer === "general") && (await until(async () => /once a day, when you open BeeZilla\. You can change that in Approvals/.test(await text(three, "#ckWeakHow")))), c.log);
    check(at("and the button for it is gone"), !(await shown(three)).includes("Check every day"));
    await three.click("#ckKindsBtn");
    const rows = await three.evaluate(() => [...document.querySelectorAll("#ckKinds tbody tr")].map((r) => [...r.children].map((n) => n.textContent)));
    check(at("the kinds: a missing price is not known, never nothing"), JSON.stringify(rows.map((r) => r[2])) === JSON.stringify(["$3.12", "not known", "under 1 cent"]), rows);
    check(at("what isn't counted is said"), /Not counted here yet: runs of a saved flow\./.test(await text(three, "#ckKinds")));
    check(at("and an amount is never broken in two"), await three.evaluate(() => { const r = document.createRange(); r.selectNodeContents(document.querySelector("#ckKinds tbody td:last-child")); return r.getClientRects().length === 1; }));
    await three.click("#ckCheaper");
    check(at("a cheaper way: one hint, with where to change it"), await until(async () => /could cost less/.test(await text(three, "#ckUseSays")) && (await three.locator("#ckHints > li").count()) === 1));
    await three.click("#ckLatelyBtn");
    check(at("what she did lately"), /Tidied your memory: put 3 things in a folder\. \(today at /.test(await text(three, "#ckLately")), await text(three, "#ckLately"));
    check(at("the level, what was used, and that nothing spends it yet"), /at most 7 percent.*\$0\.00 this month\. Nothing spends it yet\./.test(await text(three, "#ckMayLine")));
    await tidy(three, at("all of it open still fits"));
    await shot(three, `checkup-${width}-open`);
    check(at("no error"), !three.errors.length, three.errors);
    await three.close();
  }

  // "Your AI key" pressed before the header's own scripts are in: it goes to Talk, and the box still opens.
  {
    const { page } = await openPage(browser, { width: 390, path: "/buzzy/checkup", api: account().api });
    await page.evaluate(() => {
      const real = window.bzOpenKeyDialog;
      delete window.bzOpenKeyDialog;
      Object.defineProperty(window, "bzOpenKeyDialog", { configurable: true, get: () => undefined, set: () => {} });
      window.BeeZillaSettings.panel.querySelector('[data-bzs="aikey"]').click();
      setTimeout(() => { delete window.bzOpenKeyDialog; window.bzOpenKeyDialog = window.bzOpenKeyDialog || real || (() => { const h = document.createElement("h2"); h.id = "obKeyTitle"; h.textContent = "Your AI key"; document.body.appendChild(h); }); }, 2500);
    });
    check("the key's box opens also when its script comes in late", await until(() => page.evaluate(() => (document.querySelector("#obKeyTitle") || {}).textContent === "Your AI key"), 9000), page.url());
    await page.close();
  }

  // The number at the gear, and the ways in.
  for (const width of [1280, 390]) {
    const at = (s) => `@${width}: ${s}`;
    const a = account({ tell: 2, answers: { security_check: "general", cheaper_way: "general" }, check: { at: new Date().toISOString(), byItself: true, findings: FOUND.slice(0, 2), unread: 0 } });
    const { page } = await openPage(browser, { width, path: "/buzzy/approvals", api: a.api });
    const gear = () => page.evaluate(() => { const n = document.querySelector("#bzGearNew"), g = document.querySelector("#bzGear"); return { shows: !n.hidden && n.getClientRects().length > 0, says: n.textContent, name: g.getAttribute("aria-label") }; });
    // The page remembers who is signed in only after the first load, so the question comes with the next one.
    await page.evaluate(() => window.BeeZillaChrome && localStorage.getItem("bz_identity"));
    if (!(await until(async () => (await gear()).shows, 7000))) { await page.reload({ waitUntil: "load" }); await until(async () => (await gear()).shows, 9000); }
    const g = await gear();
    check(at("with a standing yes, a small number at the gear, in words too"), g.shows && g.says === "2" && g.name === "Settings, 2 things to look at in your checkup", g);
    check(at("asked once"), did(a, "POST /daily") <= 2 && did(a, "POST ") === 0, a.log);
    await shot(page, `checkup-${width}-gear`);
    check(at("a way in from Approvals"), (await page.locator('#apMain a[href="/buzzy/checkup"]').count()) === 1);
    await page.click("#bzGear");
    await page.waitForSelector("#bzSettings:not([hidden])");
    check(at("Settings says it as well"), (await text(page, "#bzCheckupLine")) === "2 things to look at in your checkup");
    await page.locator('#bzSettings a[href^="/buzzy/checkup"]').click();
    check(at("and leads to them, opened"), (await ready(page)) && (await until(async () => (await page.locator("#ckList > li").count()) === 2)), page.url());
    check(at("the number is gone once they were looked at"), await until(async () => !(await gear()).shows && (await gear()).name === "Settings"));
    check(at("with a standing yes she looked for a cheaper way by herself"), await until(async () => a.log.some(([w, b]) => w === "POST /cheaper" && b.standing === true) && (await page.locator("#ckHints > li").count()) === 1));
    // Away and back: the page starts afresh and keeps nothing of itself behind.
    await page.evaluate(() => window.BeeZillaShell.go("/buzzy/approvals"));
    await until(() => page.evaluate(() => !!document.querySelector("#apMain")));
    const before = a.log.length;
    await page.evaluate(() => window.dispatchEvent(new CustomEvent("bz:privacy", { detail: { mode: "advocate" } })));
    await wait(400);
    check(at("left, it asks nothing more"), a.log.length === before, a.log.slice(before));
    await page.evaluate(() => window.BeeZillaShell.go("/buzzy/checkup"));
    check(at("and it works again when they come back"), (await ready(page)) && /Last check today/.test(await text(page, "#ckWeakLine")));
    check(at("no error here"), !page.errors.length, page.errors);
    await page.close();
  }

  // The rest of what can be the matter.
  {
    const a = account({ lockdown: true }), { page } = await openPage(browser, { width: 390, path: "/buzzy/checkup", mode: "lockdown", api: a.api });
    await ready(page);
    check("Lockdown: it says that this goes on, and why", /This also works in Lockdown, because nothing is sent\./.test(await text(page, "#ckWeakHow")));
    await page.click("#ckCheck");
    check("Lockdown: Check now works", await until(() => did(a, "POST ") === 1));
    await page.close();
  }
  {
    // The app on a computer: a newer version it already knows of is one of the things to fix.
    const a = account({ found: [] });
    const { page } = await openPage({ newPage: async (o) => { const p = await browser.newPage(o); await p.addInitScript(() => { window.beezilla = { updates: { status: async () => { window.asked = (window.asked || 0) + 1; return { ok: true, data: { version: "0.3.7", available: "0.3.8", downloaded: null } }; }, check: () => { window.wentOut = true; } } }; }); return p; } },
      { width: 390, path: "/buzzy/checkup", api: a.api });
    await ready(page);
    check("in the app: nothing about its version before a check", /^Not checked yet/.test(await text(page, "#ckWeakLine")));
    await page.click("#ckCheck");
    check("in the app: a newer version is one of the things to fix, from what the app already knew", await until(async () => /You have 0\.3\.7, and 0\.3\.8 is out\./.test(await text(page, '[data-kind="app_version"]'))) && (await page.evaluate(() => window.asked >= 1 && !window.wentOut)), await text(page, "#ckList"));
    await page.close();
  }
  {
    const a = account({ signedOut: true }), { page } = await openPage(browser, { width: 390, path: "/buzzy/checkup", api: a.api });
    check("signed out: a way to sign in and nothing else", await until(async () => /^Sign in to see your checkup\./.test(await text(page, "#ckOut")) && !(await text(page, "#ckAll"))));
    await page.close();
  }
  {
    const a = account({ fail: "BeeZilla couldn't finish the checkup just now." }), { page } = await openPage(browser, { width: 390, path: "/buzzy/checkup", api: a.api });
    check("an error: said, with Try again", await until(async () => /couldn't finish/.test(await text(page, "#ckNote")) && (await shown(page)).includes("Try again")));
    a.fail = null;
    await page.click("#ckAgain");
    check("Try again tries again", await ready(page));
    a.fail = "BeeZilla couldn't finish the checkup just now.";
    await page.click("#ckCheck");
    check("a check that failed says so and keeps the page", await until(async () => /couldn't finish/.test(await text(page, "#ckWeakSays"))) && !!(await text(page, "#ckAll")));
    await page.close();
  }
  {
    const a = account({ use: null, background: null, lately: null, check: { at: new Date().toISOString(), byItself: false, findings: [], unread: 2 } }), { page } = await openPage(browser, { width: 390, path: "/buzzy/checkup", api: a.api });
    await ready(page);
    check("parts that couldn't be read are said, and never as nothing found alone", /Nothing found\. It can miss things\. 2 parts couldn’t be read/.test(await text(page, "#ckWeakLine")), await text(page, "#ckWeakLine"));
    check("the same for AI use and the level", /couldn’t be read/.test(await text(page, "#ckUseLine")) && /couldn’t be read/.test(await text(page, "#ckMayLine")));
    await page.click("#ckFoundBtn");
    check("with nothing found, the button shows what it looks at", /Links that are still open/.test(await text(page, "#ckWhatList")));
    await page.close();
  }
} finally { await browser.close(); }
console.log(state.failures ? `\ncheckup page: ${state.failures} failed` : "\ncheckup page: all passed");
process.exit(state.failures ? 1 : 0);
