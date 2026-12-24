// node tour.mjs <outdir> <desk|phone> <steps,...> : walks to each place as a signed-in person, photographs it, lists each button's look
import { openBrowser, closeBrowser, world, person, shots, openTalk, openBoard, openInspiration, conversation, putBoard, card, upload, ORIGIN, errors, writeFileSync } from "./harness.mjs";
const [OUT, dev, list = ""] = process.argv.slice(2); const steps = list.split(",");
const b = await openBrowser(); const shot = shots(OUT); const T0 = Date.now(); const say = (...a) => console.log(((Date.now() - T0) / 1000).toFixed(1) + "s", ...a);
const LOOK = () => { const vis = (el) => { const r = el.getBoundingClientRect(), s = getComputedStyle(el); return r.width > 2 && r.height > 2 && s.visibility !== "hidden" && s.display !== "none" && +s.opacity > 0.05; };
  return [...document.querySelectorAll('button, a[class*="btn"], a[class*="button"], a[class*="chip"], a.primary, a.secondary, a.ob-go, [data-bz-shaped-button]')].filter(vis).map((el) => { const s = getComputedStyle(el), af = getComputedStyle(el, "::after"), r = el.getBoundingClientRect();
    return { t: (el.innerText || "").trim().replace(/\s+/g, " ").slice(0, 30) || "[" + (el.getAttribute("aria-label") || el.title || el.id || "").slice(0, 26) + "]", ico: el.getAttribute("data-bz-ico"), only: el.hasAttribute("data-bz-only"), ours: s.translate !== "none", disp: s.display, bg: (s.backgroundColor + (s.backgroundImage !== "none" ? "+g" : "")), line: af.content === '""' && /evenodd/.test(af.clipPath) ? af.backgroundColor : "", col: s.color, h: Math.round(r.height), w: Math.round(r.width), fs: s.fontSize, fw: s.fontWeight, id: el.id, cls: String(el.className).slice(0, 50), over: el.scrollWidth > el.clientWidth + 2 }; }); };
const all = {};
try {
  const w = await world(b); let me = w.sam;
  if (dev === "phone") me = await person(b, "Sam Phone", { cookie: w.sam.cookie, viewport: { width: 390, height: 844 }, touch: true, dpr: 2 });
  const page = me.page, api = me.api; say("ready");
  const tab = async (name) => { await openTalk(page); await page.locator(`[data-tab="${name}"]`).first().click(); await page.waitForTimeout(1200); };
  let boardId = null;
  const board = async () => { if (!boardId) { const pic = await upload(me, w.pics ? w.pics.bread : Buffer.from(await (await page.request.get(ORIGIN + "/buzzy/bz-icon-192.png")).body()), "bread.png"); boardId = await conversation(me, "My poster"); await putBoard(me, boardId, [card("n1", "A note", "Some words on a card", { x: 40, y: 40 }), card("p1", "bread.png", "", { kind: "photo", url: `/api/buzzy/assets/${pic}`, contentType: "image/png", x: 360, y: 40 }), card("g1", "Make a picture", "", { kind: "image", x: 700, y: 40 })], [{ id: "l", from: "n1", to: "p1" }]); }
    await openBoard(page, "My poster"); };
  const go = {
    talk: () => openTalk(page), inspiration: async () => { await openTalk(page); await openInspiration(page); }, board,
    history: async () => { for (const [t, c] of [["Letter to the landlord", 0], ["Poster for the bakery", 1], ["Code for a website", 2]]) await conversation(me, t); await tab("history"); },
    scheduled: () => tab("scheduled"), librarytab: () => tab("library"), memorytab: () => tab("memory"), expertstab: () => tab("experts"), recipestab: () => tab("recipes"),
    feedback: async () => { await openTalk(page); await page.locator("#bzChrome button.bz-ask, .bz-ask").first().click(); await page.waitForTimeout(700); },
    privacy: async () => { await openTalk(page); await page.locator("#privacyBtn").click(); await page.waitForTimeout(500); },
    gear: async () => { await openTalk(page); await page.locator("#bzGear").click(); await page.waitForTimeout(700); },
    qr: async () => { await openTalk(page); await page.locator("#bzQr").click(); await page.waitForTimeout(700); },
    addagent: async () => { await openTalk(page); await page.locator(".bzag-add").first().click(); await page.waitForTimeout(900); },
    look: async () => { await openTalk(page); await openInspiration(page); await page.locator('.insp-panel[data-panel="community"] .insp-card button, .obd-card button', { hasText: "Look" }).first().click(); await page.waitForTimeout(900); },
  };
  for (const st of steps) {
    try { if (go[st]) await go[st](); else { await page.goto(`${ORIGIN}/buzzy/${st}`, { waitUntil: "domcontentloaded", timeout: 40000 }); await page.waitForTimeout(1400); }
      all[st] = await page.evaluate(LOOK); await shot(page, st); say(st, all[st].length); } catch (e) { say(st, "FAILED", String(e).slice(0, 200)); try { await shot(page, st + "-failed"); } catch { /* no picture */ } }
  }
} catch (e) { say("STOP", String(e).slice(0, 300)); }
writeFileSync(`${OUT}/looks-${dev}.json`, JSON.stringify(all, null, 1));
for (const [p, l] of Object.entries(all)) { const odd = l.filter((x) => x.over || (x.ours && !x.ico)); if (odd.length) console.log(p, "odd:", odd.slice(0, 6).map((x) => x.t + "|" + x.cls + "|" + x.w).join("  ;  ")); }
console.log("errors", errors.slice(0, 5)); closeBrowser(); process.exit(0);
