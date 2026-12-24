// node insp2.mjs <outdir> : Inspiration's other states, and what its buttons do
import { openBrowser, closeBrowser, shots, openTalk, openInspiration, errors, person, conversation, putBoard, card, upload } from "./harness.mjs";
import { rich, papers } from "./richworld.mjs";
const [OUT] = process.argv.slice(2);
const b = await openBrowser(); const shot = shots(OUT); const T0 = Date.now(); const say = (...a) => console.log(((Date.now() - T0) / 1000).toFixed(1) + "s", ...a);
const settle = (page) => page.waitForFunction(() => document.querySelector(".insp-panel") && !document.querySelector(".insp-panel[aria-busy=true]"), null, { timeout: 15000 }).then(() => page.waitForTimeout(500));
const full = (page, n) => page.screenshot({ path: `${OUT}/${n}.png`, fullPage: true, animations: "disabled" });
const step = async (name, f) => { try { await f(); say(name, "ok"); } catch (e) { say(name, "FAILED", String(e).slice(0, 300)); } };
try {
  const fresh = await person(b, "Nora New");
  const w = await rich(b, { lite: true }); await papers(w.sam, w.made); const page = w.sam.page; say("ready");
  await step("new person", async () => { await openTalk(fresh.page); await openInspiration(fresh.page); await settle(fresh.page); await shot(fresh.page, "new"); });
  await step("viewers", async () => {
    await openTalk(page); await openInspiration(page); await settle(page);
    const all = page.locator('.insp-panel[data-panel="history"] .insp-fold'); await all.click(); await page.waitForTimeout(500);
    await full(page, "history-open");
    for (const [name, title] of [["v-doc", "Letter to the landlord"], ["v-pic", "Night market"], ["v-song", "Lo-fi / piano / instrumental"], ["v-video", "Squirrel up a tree"], ["v-sheet", "Price list"]]) {
      const c = page.locator(".insp-card", { hasText: title }).first(); await c.scrollIntoViewIfNeeded(); await c.hover(); await c.locator(".insp-expand").click(); await page.waitForTimeout(700); await shot(page, name);
      if (name === "v-pic") { await page.locator(".insp-dlg-min").click(); await page.waitForTimeout(300); await shot(page, "v-mini"); await page.locator(".insp-mini").click(); await page.waitForTimeout(200); }
      await page.keyboard.press("Escape"); await page.waitForTimeout(150);
    }
    const v = page.locator(".insp-card", { hasText: "Squirrel up a tree" }).first(); await v.scrollIntoViewIfNeeded(); await v.locator(".insp-play").click(); await page.waitForTimeout(600); await v.hover(); await shot(page, "playing");
  });
  await step("build", async () => {
    await openTalk(page); await openInspiration(page); await settle(page);
    const c = page.locator('.insp-panel[data-panel="community"] .insp-card').first(); await c.locator("button", { hasText: "Look" }).click(); await page.waitForTimeout(900); await shot(page, "look"); await page.keyboard.press("Escape");
    await c.locator("button", { hasText: "Build on it" }).click(); await page.waitForTimeout(2500); await shot(page, "built");
    await openTalk(page); await openInspiration(page); await settle(page); await full(page, "after-build");
    const list = (await w.sam.api("GET", "/api/buzzy/open-boards/builds")).json.builds; say("builds", JSON.stringify(list).slice(0, 700));
    // change the copy, then send back
    const st = (await w.sam.api("GET", "/api/buzzy/whiteboards/" + list[0].board)).json; const s = st.state || st.board?.state; s.cards.push(card("mine1", "My idea", "A second battery", { x: 60, y: 420 }));
    say("save", (await w.sam.api("PUT", "/api/buzzy/whiteboards/" + list[0].board, { state: s, baseRev: st.rev ?? st.board?.rev ?? null })).status);
    await openTalk(page); await openInspiration(page); await settle(page);
    const mine = page.locator('.insp-panel[data-panel="history"] .insp-card--board').first(); await shot(page, "can-send"); await mine.locator("button", { hasText: "Send back" }).click(); await page.waitForTimeout(800); await shot(page, "send"); await page.locator(".obd-dlg-foot button.primary, .obd-dlg-foot button").first().click(); await page.waitForTimeout(1200); await shot(page, "sent");
    for (const m of w.makers) { const ch = (await m.api("GET", "/api/buzzy/open-boards/changes")).json; if (ch.waiting) { await openTalk(m.page); await openInspiration(m.page); await settle(m.page); await shot(m.page, "changes-open"); await m.page.locator(".obd-card button", { hasText: "See what changes" }).click(); await m.page.waitForTimeout(700); await shot(m.page, "changes-look"); } }
  });
  await step("lockdown", async () => { say((await w.sam.api("PUT", "/api/buzzy/privacy", { mode: "lockdown", confirm: true })).status); await openTalk(page); await page.locator('[data-tab="inspiration"]').first().click(); await page.waitForTimeout(1200); await shot(page, "lockdown"); });
} catch (e) { say("STOP", String(e).slice(0, 600)); }
console.log("errors", errors.slice(0, 6)); closeBrowser(); process.exit(0);
