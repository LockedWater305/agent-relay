// Shared helpers for looking at BeeZilla locally with test accounts (stand-in pictures only).
import { createRequire } from "node:module";
import { existsSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import path from "node:path";
const require = createRequire(process.env.SITE + "/package.json");
export const { chromium } = require("playwright");
export const WT = process.env.SITE;
export const ORIGIN = process.env.BZ_ORIGIN || "http://127.0.0.1:3141";
const MAIL_LOG = WT + "/.data/outbound-mail.jsonl";
export const LIVE_FILES = false;

export async function openBrowser() { return chromium.launch({ args: ["--mute-audio"] }); }
export function closeBrowser() {}

export const mails = {};
export async function signIn(who) {
  const email = `probe-${who.toLowerCase().replace(/\W+/g, "-")}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}@test.local`;
  const res = await fetch(`${ORIGIN}/api/auth/sign-in/magic-link`, {
    method: "POST", headers: { "content-type": "application/json", origin: ORIGIN },
    body: JSON.stringify({ email, name: who, callbackURL: "/" }),
  });
  if (!res.ok) throw new Error(`magic-link request failed ${res.status} ${await res.text()}`);
  mails[who] = email;
  for (let i = 0; i < 40; i++) {
    if (existsSync(MAIL_LOG)) {
      for (const line of readFileSync(MAIL_LOG, "utf8").trim().split("\n").reverse()) {
        let mail; try { mail = JSON.parse(line); } catch { continue; }
        if (mail.to !== email) continue;
        const link = mail.actionUrl || (mail.text || "").match(/https?:\/\/\S*magic-link\/verify\S*/)?.[0];
        if (!link) continue;
        const v = await fetch(link.replace(/&amp;/g, "&").replace(/^https?:\/\/[^/]+/, ORIGIN), { redirect: "manual" });
        const cookie = (v.headers.getSetCookie?.() ?? []).map((c) => c.split(";")[0]).find((c) => c.includes("session_token"));
        if (cookie) return cookie;
      }
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error("no sign-in mail for " + who);
}

export const errors = [];
export async function person(browser, who, opts = {}) {
  const cookie = opts.cookie || await signIn(who);
  const eq = cookie.indexOf("=");
  const context = await browser.newContext({ viewport: opts.viewport || { width: 1440, height: 900 }, deviceScaleFactor: opts.dpr || 1, colorScheme: "dark", hasTouch: !!opts.touch, isMobile: !!opts.touch });
  await context.addCookies([{ name: cookie.slice(0, eq), value: cookie.slice(eq + 1), domain: new URL(ORIGIN).hostname, path: "/", httpOnly: true, secure: false, sameSite: "Lax" }]);
  await context.route(/openpanel\.dev|googletagmanager|fonts\.googleapis/, (r) => r.abort());
  if (LIVE_FILES) {
    await context.route(/\/buzzy\/[^?#]+\.(js|css)(\?.*)?$/, async (route) => {
      const file = WT + "/public" + new URL(route.request().url()).pathname;
      if (!existsSync(file)) return route.continue();
      return route.fulfill({ status: 200, contentType: file.endsWith(".css") ? "text/css; charset=utf-8" : "text/javascript; charset=utf-8", headers: { "cache-control": "no-store" }, body: readFileSync(file) });
    });
  }
  const page = await context.newPage(); page.setDefaultTimeout(9000);
  page.on("pageerror", (e) => errors.push(`${who}: ${String(e).slice(0, 240)}`));
  const api = async (method, p, data, headers) => {
    const res = await context.request.fetch(ORIGIN + p, { method, data, headers: { origin: ORIGIN, ...(data && !headers ? { "content-type": "application/json" } : {}), ...(headers || {}) } });
    return { status: res.status(), json: await res.json().catch(() => null) };
  };
  return { page, context, api, cookie };
}

// Stand-in pictures drawn on this Mac: an SVG rendered to PNG in the test browser.
const DRONE = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="760" viewBox="0 0 1200 760"><defs><linearGradient id="s" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#1b2a41"/><stop offset="1" stop-color="#0b1220"/></linearGradient></defs><rect width="1200" height="760" fill="url(#s)"/><g stroke="#2c4a73" stroke-width="1">${Array.from({ length: 24 }, (_, i) => `<path d="M${i * 50} 0V760M0 ${i * 50}H1200"/>`).join("")}</g><g stroke="#9fd0ff" stroke-width="7" fill="none"><path d="M600 380L330 210M600 380L870 210M600 380L330 560M600 380L870 560"/></g><g fill="#142238" stroke="#9fd0ff" stroke-width="6"><circle cx="330" cy="210" r="104"/><circle cx="870" cy="210" r="104"/><circle cx="330" cy="560" r="104"/><circle cx="870" cy="560" r="104"/><rect x="490" y="290" width="220" height="180"/></g><g fill="#e8b04a"><circle cx="600" cy="380" r="46"/><circle cx="330" cy="210" r="16"/><circle cx="870" cy="210" r="16"/><circle cx="330" cy="560" r="16"/><circle cx="870" cy="560" r="16"/></g></svg>`;
const VALLEY = `<svg xmlns="http://www.w3.org/2000/svg" width="1000" height="1000" viewBox="0 0 1000 1000"><defs><linearGradient id="k" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fbbf77"/><stop offset=".55" stop-color="#e0735a"/><stop offset="1" stop-color="#5b3a63"/></linearGradient></defs><rect width="1000" height="1000" fill="url(#k)"/><circle cx="690" cy="330" r="110" fill="#fff0c9"/><path d="M0 640L230 380L430 620L640 400L1000 700V1000H0Z" fill="#3b2a52"/><path d="M0 780L300 600L560 780L800 640L1000 800V1000H0Z" fill="#22183a"/><path d="M430 1000C470 880 560 860 520 760" stroke="#8fd3ff" stroke-width="26" fill="none"/></svg>`;
const BREAD = `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="1100" viewBox="0 0 800 1100"><rect width="800" height="1100" fill="#efe1c8"/><circle cx="400" cy="470" r="250" fill="#c98a3f"/><circle cx="400" cy="470" r="200" fill="#e2ab5d"/><path d="M280 470h240M400 350v240" stroke="#8a5620" stroke-width="22"/><rect x="180" y="840" width="440" height="60" fill="#5d3b17"/><rect x="250" y="930" width="300" height="34" fill="#a5763d"/></svg>`;
export async function pictures(browser) {
  const ctx = await browser.newContext({ viewport: { width: 1200, height: 1100 } });
  const p = await ctx.newPage();
  const out = {};
  for (const [name, svg] of Object.entries({ drone: DRONE, valley: VALLEY, bread: BREAD })) {
    await p.setContent(`<body style="margin:0;background:#000">${svg}</body>`);
    out[name] = await p.locator("svg").first().screenshot({ type: "png" });
  }
  await ctx.close();
  return out;
}
export async function upload(p, buf, name, type = "image/png") {
  const r = await p.api("POST", "/api/buzzy/assets", buf, { "content-type": type, "x-bz-path": name });
  const id = r.json && (r.json.id || (r.json.asset && r.json.asset.id));
  if (!id) throw new Error("upload failed: " + JSON.stringify(r));
  return Number(id);
}
export async function conversation(p, title) {
  const r = await p.api("POST", "/api/buzzy/sessions", { title, fresh: true });
  const id = (r.json && (r.json.id || (r.json.session && r.json.session.id))) || "";
  if (!id) throw new Error("no conversation: " + JSON.stringify(r));
  return id;
}
export const card = (id, title, body = "", extra = {}) => ({ id, kind: "note", title, body, url: "", x: 0, y: 0, ...extra });
export const board = (cards, links = []) => ({ v: 2, cards, links, view: { x: 0, y: 0, z: 1 } });
export async function putBoard(p, id, cards, links) {
  const r = await p.api("PUT", `/api/buzzy/whiteboards/${id}`, { state: board(cards, links), baseRev: null });
  if (r.status !== 200) throw new Error("board not saved: " + JSON.stringify(r).slice(0, 300));
}
export function shots(dir) {
  mkdirSync(dir, { recursive: true });
  return (page, name, opts = {}) => page.screenshot({ path: path.join(dir, name + ".png"), timeout: 40000, animations: "disabled", ...opts });
}
export async function openTalk(page, q = "") {
  await page.goto(`${ORIGIN}/buzzy/talk${q}`, { waitUntil: "domcontentloaded", timeout: 60000 });
  await page.waitForFunction(() => window.bzPrivacy && document.getElementById("privacyBtn") && window.BeeZillaOpenBoards, null, { timeout: 60000 });
  await page.waitForTimeout(900);
}
export async function openInspiration(page) {
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.locator('[data-tab="inspiration"]').first().click();
  await page.waitForSelector(".insp-panel, .insp-grid, .obd-sec", { timeout: 20000 }).catch(() => {});
  await page.waitForTimeout(1300);
}

// One person in Open with three boards, and one on Advocate.
export async function world(browser) {
  const pics = await pictures(browser);
  const hil = await person(browser, "Harper Maker");
  const sam = await person(browser, "Sam Owner");
  const yes = await hil.api("PUT", "/api/buzzy/privacy", { mode: "open", confirm: true });
  if (yes.status !== 200) throw new Error("open failed " + JSON.stringify(yes));
  const drone = await upload(hil, pics.drone, "kyber-1-drone.png");
  const valley = await upload(hil, pics.valley, "valley.png");
  const b1 = await conversation(hil, "tell me what you see based on this image");
  await putBoard(hil, b1, [
    { id: "chat", kind: "chat", title: "Chat", body: "", url: "", x: 40, y: 40 },
    card("s1", "Looked at your pictures", "Skill: looked at a picture. BeeZilla read the picture and wrote down what is in it: a drone from above with four rotors, a square body and a yellow light in the middle, on a blue technical drawing sheet with a grid behind it.", { kind: "skill", x: 360, y: 40 }),
    card("p1", "river-valley-at-sunset.png", "", { kind: "photo", url: `/api/buzzy/assets/${valley}`, contentType: "image/png", x: 700, y: 40 }),
    card("o1", "What the picture shows", "A valley at sunset with a river, mountains in two layers and a warm sky. A technical design of a drone would fit in the sky.", { x: 1040, y: 40 }),
  ], [{ id: "l1", from: "chat", to: "s1" }, { id: "l2", from: "s1", to: "o1" }]);
  const b2 = await conversation(hil, "Kyber 1 drone technical design");
  await putBoard(hil, b2, [
    card("k1", "Kyber 1 drone", "Technical design of a four rotor drone: frame, motors, battery and camera.", { x: 40, y: 40 }),
    card("k2", "kyber-1-drone.png", "", { kind: "photo", url: `/api/buzzy/assets/${drone}`, contentType: "image/png", x: 360, y: 40 }),
    card("k3", "Battery notes", "Six cells, twenty minutes of flight", { x: 700, y: 40 }),
  ]);
  const b3 = await conversation(hil, "Notes for the drone club");
  await putBoard(hil, b3, [card("z1", "Club evening", "Bring the drone and the spare motors", { x: 40, y: 40 })]);
  // Sam: private work that matches, plus finished pictures of Sam's own.
  const s1 = await conversation(sam, "Drone picture ideas");
  await putBoard(sam, s1, [card("c1", "My drone", "A technical design for a drone with a camera and a battery. Tell what the image shows.", { x: 40, y: 40 })]);
  const own = await upload(sam, pics.bread, "bakery-poster.png");
  return { pics, hil, sam, boards: { b1, b2, b3, s1 }, files: { drone, valley, own } };
}
export { writeFileSync, readFileSync, path };

// Opens the Idea Board of one conversation, the way a person does: History, then its row.
export async function openBoard(page, title) {
  await openTalk(page); await page.locator('[data-tab="history"]').first().click();
  await page.waitForTimeout(1000); await page.locator(".ob-item", { hasText: title }).first().getByRole("button", { name: /Open/ }).click({ timeout: 6000 }); await page.waitForTimeout(900);
  await page.evaluate(() => window.bzOpenBoard && window.bzOpenBoard(true)); await page.waitForTimeout(1200);
}
