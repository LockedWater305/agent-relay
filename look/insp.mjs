// node insp.mjs <outdir> <desk|phone|tablet> : Inspiration with plenty of work, a team, and a busy community
import { openBrowser, closeBrowser, shots, openTalk, openInspiration, errors, writeFileSync } from "./harness.mjs";
import { rich, join, papers } from "./richworld.mjs";
const [OUT, dev = "desk"] = process.argv.slice(2);
const b = await openBrowser(); const shot = shots(OUT); const T0 = Date.now(); const say = (...a) => console.log(((Date.now() - T0) / 1000).toFixed(1) + "s", ...a);
const size = dev === "phone" ? { viewport: { width: 390, height: 844 }, touch: true, dpr: 2 } : dev === "tablet" ? { viewport: { width: 820, height: 1180 }, touch: true, dpr: 1 } : {};
const state = (page) => page.evaluate(() => [...document.querySelectorAll(".insp-panel")].map((p) => ({ panel: p.dataset.panel, hidden: p.hidden, title: p.querySelector("h2").textContent,
  fold: p.querySelector(".insp-fold").hidden ? "" : p.querySelector(".insp-fold").textContent, note: p.querySelector(".insp-panel-note").hidden ? "" : p.querySelector(".insp-panel-note").textContent,
  none: p.querySelector(".insp-none").hidden ? "" : p.querySelector(".insp-none").innerText.replace(/\n/g, " | "), n: p.querySelectorAll(".insp-card").length,
  cols: getComputedStyle(p.querySelector(".insp-grid")).gridTemplateColumns.split(" ").length, h: Math.round(p.getBoundingClientRect().height), first: [...p.querySelectorAll(".insp-name")].slice(0, 3).map((x) => x.textContent) })));
try {
  const w = await rich(b, size); await papers(w.sam, w.made); say("world ready");
  const page = w.sam.page;
  await openTalk(page); await openInspiration(page);
  await page.waitForFunction(() => !document.querySelector(".insp-panel[aria-busy=true]"), null, { timeout: 15000 });
  await page.waitForTimeout(900);
  say("no team", JSON.stringify(await state(page), null, 0));
  await shot(page, dev + "-1-top");
  await page.screenshot({ path: `${OUT}/${dev}-2-full.png`, fullPage: true, animations: "disabled" });
  await join(w.sam, w.makers[1], "Priya Singh");
  await openTalk(page); await openInspiration(page); await page.waitForTimeout(1200);
  say("team", JSON.stringify(await state(page), null, 0));
  await page.screenshot({ path: `${OUT}/${dev}-3-team-full.png`, fullPage: true, animations: "disabled" });
  for (const k of ["audio", "photo", "document", "book", "video"]) {
    await page.locator(`.bz-insp-kinds [data-kind="${k}"]`).click(); await page.waitForTimeout(500);
    say(k, JSON.stringify((await state(page)).map((p) => [p.panel, p.n, p.cols, p.fold, p.none])));
    await page.screenshot({ path: `${OUT}/${dev}-4-${k}.png`, fullPage: true, animations: "disabled" });
  }
  await page.locator('.bz-insp-kinds [data-kind="all"]').click(); await page.waitForTimeout(400);
  // endless: scroll on and on
  for (let i = 0; i < 9; i++) { await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight)); await page.waitForTimeout(450); }
  say("scrolled", JSON.stringify((await state(page)).map((p) => [p.panel, p.n])));
  await shot(page, dev + "-5-scrolled");
} catch (e) { say("STOP", String(e).slice(0, 600)); }
console.log("errors", errors.slice(0, 6)); closeBrowser(); process.exit(0);
