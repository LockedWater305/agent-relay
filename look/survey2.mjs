// Every kind of button on every page: what it looks like at rest. Also a picture of each page.
import { openBrowser, closeBrowser, world, person, shots, openTalk, openInspiration, ORIGIN, upload, errors, writeFileSync } from "./harness.mjs";
const OUT = process.argv[2] || "/tmp/survey"; const dev = process.argv[3] || "desk"; const only = (process.argv[4] || "").split(",").filter(Boolean);
const b = await openBrowser(); const shot = shots(OUT);
const T0 = Date.now(); const say = (...a) => console.log(((Date.now() - T0) / 1000).toFixed(1) + "s", ...a);
const LOOK = () => {
  const vis = (el) => { const r = el.getBoundingClientRect(), s = getComputedStyle(el); return r.width > 2 && r.height > 2 && s.visibility !== "hidden" && s.display !== "none" && +s.opacity > 0.05; };
  const list = [...document.querySelectorAll('button, a[class*="btn"], a[class*="button"], a[class*="chip"], [data-bz-shaped-button], .bz-places a, input[type=submit], input[type=button], [role=button], [role=tab]')].filter(vis);
  return list.map((el) => {
    const s = getComputedStyle(el), r = el.getBoundingClientRect();
    const fill = s.getPropertyValue("--bz-outline-fill").trim(), img = s.getPropertyValue("--bz-outline-image").trim();
    const outlined = el.hasAttribute("data-bz-outline");
    const bg = outlined ? fill + (img && img !== "none" ? " " + img : "") : s.backgroundColor + (s.backgroundImage !== "none" ? " " + s.backgroundImage : "");
    const af = getComputedStyle(el, "::after"); const drawn = af.content === '""' && /evenodd/.test(af.clipPath);
    const line = drawn ? af.backgroundColor : outlined ? s.getPropertyValue("--bz-outline-stroke").trim() : (parseFloat(s.borderTopWidth) > 0 && s.borderTopStyle !== "none" ? s.borderTopColor : "none");
    const shape = s.clipPath === "none" ? "square" : /calc|^polygon\([\d.]+(px|em)/.test(s.clipPath) && !/50%? 0/.test(s.clipPath) ? "long" : "hex";
    const text = el.hasAttribute("data-bz-only") ? "" : (el.innerText || "").trim().replace(/\s+/g, " ").slice(0, 28);
    return { t: text || "[" + (el.getAttribute("aria-label") || el.title || el.id || "").slice(0, 26) + "]", icon: el.getAttribute("data-bz-ico") || (el.querySelector("svg,img,canvas") ? "own" : ""), sig: el.className, only: !text, bg: bg.slice(0, 120), line, col: s.color, h: Math.round(r.height), w: Math.round(r.width), fs: s.fontSize, fw: s.fontWeight, shape, id: el.id, cls: String(el.className).slice(0, 60) };
  });
};
const all = {};
try {
  const w = await world(b); const page = dev === "phone" ? (await person(b, "Sam Phone", { cookie: w.sam.cookie, viewport: { width: 390, height: 844 }, touch: true, dpr: 2 })).page : w.sam.page;
  say("world ready");
  const visit = async (name, go) => {
    if (only.length && !only.includes(name)) return;
    try { await go(); await page.waitForTimeout(900); all[name] = await page.evaluate(LOOK); await shot(page, name); say(name, all[name].length); } catch (e) { say(name, "FAILED", String(e).slice(0, 160)); }
  };
  await visit("talk", () => openTalk(page));
  await visit("inspiration", async () => { await openTalk(page); await openInspiration(page); });
  for (const p of ["library", "orchestrate", "video-book", "studio", "sketch", "options", "capabilities", "download", "wallet", "upload", "profile", "settings", "recipes", "experts", "memory", "planner", "infographic", "cloud", "graph", "project", "remember", "device", "testers", "landing"]) {
    await visit(p, async () => { await page.goto(`${ORIGIN}/buzzy/${p}`, { waitUntil: "domcontentloaded", timeout: 40000 }); await page.waitForTimeout(1500); });
  }
} catch (e) { say("STOP", String(e).slice(0, 300)); }
writeFileSync(OUT + "/looks.json", JSON.stringify(all, null, 1));
const key = (x) => [x.only ? "icon" : "text", x.shape, x.bg, x.line, x.col, x.h, x.fs, x.fw].join(" | ");
const count = {}; for (const [p, l] of Object.entries(all)) { const kinds = new Set(l.map(key)); console.log(p.padEnd(14), String(l.length).padStart(4), "buttons", String(kinds.size).padStart(3), "looks"); l.forEach((x) => { const k = key(x); (count[k] = count[k] || { n: 0, pages: new Set(), ex: [] }); count[k].n++; count[k].pages.add(p); if (count[k].ex.length < 4) count[k].ex.push(x.t); }); }
console.log("different looks in all:", Object.keys(count).length); console.log("errors", errors.slice(0, 5));
closeBrowser(); process.exit(0);
