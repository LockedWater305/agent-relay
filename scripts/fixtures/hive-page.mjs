// Opens a real BeeZilla page from this checkout in a browser with a stubbed account and the made-up Hive
// (hive-stand-in.mjs), so no build, server or sign-in is needed: the way probe-bounding-box.mjs does.
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { hiveStandIn } from "./hive-stand-in.mjs";

export const ORIGIN = "http://127.0.0.1";
const TYPES = { css: "text/css", js: "text/javascript", mjs: "text/javascript", svg: "image/svg+xml", png: "image/png", webp: "image/webp", gif: "image/gif", jpg: "image/jpeg", woff2: "font/woff2" };
const file = (name) => new URL("../../public/buzzy/" + name, import.meta.url);
const AGENTS = {
  ok: true, bzilla: { id: "bzilla", name: "BeeZilla", role: "your executive assistant", color: "#ffd40d", image: "/buzzy/zillas/bee.webp", size: "m", ready: true },
  agents: [{ id: "monkey", name: "Code Monkey", role: "coding", face: "\u{1F4BB}", color: "#B8591F", image: "/buzzy/zillas/monkey.webp", size: "m", ready: true }, { id: "bunny", name: "Bunnyzilla", role: "calendars", face: "\u{1F5D3}\uFE0F", color: "#4DA3FF", image: "/buzzy/zillas/bunny.webp", size: "m", ready: true }],
  colonies: [], layout: [{ type: "agent", id: "monkey" }, { type: "agent", id: "bunny" }], colors: [], creatures: [],
};

// nav.js goes before the last </body>, as pages.nitro.ts puts it.
export function served(name) {
  const html = readFileSync(file(name + ".html"), "utf8");
  if (html.includes("/buzzy/nav.js")) return html;
  const at = html.lastIndexOf("</body>");
  return html.slice(0, at) + '<script src="/buzzy/nav.js" defer></script>\n' + html.slice(at);
}

/**
 * opts: { width, height, path: "/buzzy/talk", mode: "advocate"|"lockdown"|"open", hive: a stand-in to share,
 *         api: (method, path, body) => { status, json } or null, asked before anything else }
 */
export async function openPage(browser, opts = {}) {
  const hive = opts.hive || hiveStandIn();
  let mode = opts.mode || "advocate";
  hive.locked = mode === "lockdown";
  const page = await browser.newPage({ viewport: { width: opts.width || 1280, height: opts.height || 860 }, reducedMotion: "reduce", serviceWorkers: "block", hasTouch: (opts.width || 1280) < 500 });
  page.setDefaultTimeout(15000);
  page.errors = [];
  page.on("pageerror", (e) => page.errors.push(String((e && e.message) || e)));
  await page.addInitScript((m) => { try { localStorage.setItem("bz.privacy", m); } catch { /* none */ } }, mode);
  await page.route("**/*", async (route) => {
    const req = route.request(), url = req.url();
    if (!url.startsWith(ORIGIN + "/")) return route.abort();
    const path = url.slice(ORIGIN.length).split("?")[0], method = req.method();
    const json = (status, body) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
    let body = null;
    try { body = req.postData() ? JSON.parse(req.postData()) : null; } catch { body = null; }
    const own = opts.api && path.startsWith("/api/") ? opts.api(method, path, body) : null;
    if (own) return json(own.status, own.json);
    if (path === "/api/auth/get-session") return json(200, { user: { id: "hive-user", email: "hive@buzzy.test", name: "Hive" } });
    if (path === "/api/buzzy/privacy") {
      if (method === "PUT" && body && body.mode) { mode = body.mode; hive.locked = mode === "lockdown"; }
      return json(200, { ok: true, mode, openAvailable: true });
    }
    if (path === "/api/buzzy/agents") return json(200, AGENTS);
    if (path === "/api/buzzy/hive") return json(200, { ok: true, locked: hive.locked, messages: hive.locked ? [] : [{ id: 1, kind: "ask", fromId: "bunny", fromName: "Bunnyzilla", toName: "BeeZilla", body: "Which day this week is free?", at: "2026-12-24T00:00:00Z" }] });
    if (path.startsWith("/api/buzzy/hive/") || path.startsWith("/api/buzzy/approvals")) { const r = hive.handle(method, path, body); return json(r.status, r.json); }
    if (path.startsWith("/api/")) return json(404, { error: "no backend in this test" });
    const m = /^\/buzzy\/([\w./-]+)$/.exec(path);
    if (m && !m[1].includes("..")) {
      const ext = /\.(\w+)$/.exec(m[1]);
      if (ext && TYPES[ext[1]] && existsSync(file(m[1]))) return route.fulfill({ contentType: TYPES[ext[1]], body: readFileSync(file(m[1])) });
      if (!ext && existsSync(file(m[1] + ".html"))) return route.fulfill({ contentType: "text/html; charset=utf-8", body: served(m[1]) });
    }
    return route.fulfill({ status: 404, body: "" });
  });
  await page.goto(ORIGIN + (opts.path || "/buzzy/talk"), { waitUntil: "load" });
  await page.waitForFunction(() => !!window.BeeZillaAgents && !!window.BeeZillaHiveData);
  await page.evaluate(() => window.BeeZillaAgents.ready);
  return { page, hive };
}

export function checker() {
  const c = { failures: 0 };
  c.check = (name, cond, detail) => { console.log(`${cond ? "PASS" : "FAIL"}  ${name}${cond ? "" : "  (" + JSON.stringify(detail ?? null).slice(0, 600) + ")"}`); if (!cond) c.failures++; };
  return c;
}
const SHOTS = process.env.SHOTS || "";
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
export const shot = async (page, name) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }); };

/** What every screen here has to keep: nothing round, nothing past the edge, presses big enough, names on controls. */
export const audit = (page, sel) => page.evaluate((s) => {
  const root = document.querySelector(s);
  if (!root) return { missing: true };
  const seen = (n) => { const r = n.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(n).visibility !== "hidden"; };
  const name = (n) => (n.getAttribute("aria-label") || n.innerText || (n.labels && n.labels[0] && n.labels[0].innerText) || n.title || "").trim();
  const all = [...root.querySelectorAll("*")].filter(seen), press = all.filter((n) => n.matches("button, a[href], input, select, summary, [role=button]"));
  const phone = innerWidth <= 700;
  return {
    sideways: document.documentElement.scrollWidth - innerWidth,
    past: all.filter((n) => { const r = n.getBoundingClientRect(); return !n.closest(".bzx-sr") && (r.right > innerWidth + 1 || r.left < -1); }).slice(0, 5).map((n) => n.className || n.tagName),
    round: all.filter((n) => parseFloat(getComputedStyle(n).borderTopLeftRadius) > 0).length,
    // A folded row's two outer ends point outward, like a button on its own.
    flat: all.filter((n) => n.matches(".bz-fold")).filter((n) => {
      const ends = [n.firstElementChild, n.lastElementChild].map((c) => (c && getComputedStyle(c).clipPath) || "");
      return ends[0] === "none" || /^polygon\(0(px|%)? 0/.test(ends[0]) || ends[1] === "none" || /100% 0(px|%)?[,)]/.test(ends[1]);
    }).map((n) => n.className + " " + (n.getAttribute("aria-label") || n.innerText || "").slice(0, 40)),
    unnamed: press.filter((n) => !name(n)).map((n) => n.outerHTML.slice(0, 90)),
    small: press.filter((n) => { const r = n.getBoundingClientRect(); return r.height < (phone ? 43.5 : 23.5) && !(n.matches("input[type=checkbox], input[type=radio]") && n.closest("label") && n.closest("label").getBoundingClientRect().height >= (phone ? 43.5 : 23.5)); }).map((n) => name(n).slice(0, 40) + " " + Math.round(n.getBoundingClientRect().height)),
  };
}, sel);
