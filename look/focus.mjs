import { openBrowser, closeBrowser, world, shots, openTalk, openBoard, ORIGIN, errors } from "./harness.mjs";
const OUT = process.argv[2]; const b = await openBrowser(), w = await world(b), page = w.sam.page, shot = shots(OUT); page.setDefaultTimeout(4000);
const strip = async (name, sels) => { for (const s of sels) { const el = page.locator(s).first(); try { await page.keyboard.press("Shift"); await el.evaluate((e) => { e.focus({ focusVisible: true }); }); await page.waitForTimeout(120); const box = await el.boundingBox(); await page.screenshot({ path: `${OUT}/${name}-${sels.indexOf(s)}.png`, clip: { x: Math.max(0, box.x - 10), y: Math.max(0, box.y - 10), width: Math.min(260, box.width + 20), height: box.height + 20 } }); } catch (e) { console.log("no", s, String(e).slice(0, 80)); } } };
await openTalk(page); await strip("talk", ["#bzFeedback button, .bz-feedback, #bzFeedbackBtn", "#paperToggle", "#privacyBtn", "#micBtn", ".bz-chip"]);
await page.locator(".ob-see-board").first().click(); await page.waitForTimeout(1200);
await strip("board", [".wb-new", ".wb-fold", ".wb-sell-btn", ".wb-tool", ".wb-zbtn", ".wb-zlabel"]);
console.log("errors", errors.slice(0, 3)); closeBrowser(); process.exit(0);
