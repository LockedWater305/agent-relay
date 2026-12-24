// node books.mjs <outdir> : the page of all books and one book, desktop and phone (stand-in answers)
import { openBrowser, closeBrowser, shots, errors, person, ORIGIN, upload } from "./harness.mjs";
import { drawn, wav, BOOKS } from "./richworld.mjs";
const [OUT] = process.argv.slice(2);
const b = await openBrowser(); const shot = shots(OUT);
const sam = await person(b, "Sam Owner"); const pics = await drawn(b);
const pic = await upload(sam, pics["Night market"], "night-market.png"); const snd = await upload(sam, wav(6, 220), "voice.wav", "audio/wav");
const extra = [{ id: "vb_MAKINGit1234", title: "How bees talk", format: "videobook", status: "running", madeSeconds: 0, line: "Making the pictures: 2 of 5 scenes", scenes: 5, scenesDone: 2, minutes: 3, cover: null, updatedAt: new Date().toISOString() },
  { id: "vb_STOPPEDit123", title: "", format: "videobook", status: "failed", madeSeconds: 0, line: "It stopped: no money left", scenes: 5, scenesDone: 0, minutes: 3, cover: null, updatedAt: new Date(Date.now() - 1e8).toISOString() }];
const books = [...BOOKS.map((x, i) => ({ ...x, cover: i ? null : `/api/buzzy/assets/${pic}` })), ...extra];
for (const [dev, o] of [["desk", {}], ["phone", { viewport: { width: 390, height: 844 }, touch: true, dpr: 2 }]]) {
  const p = await person(b, "Sam Owner", { ...o, cookie: sam.cookie });
  await p.context.route(/\/api\/buzzy\/video-books(\?|$)/, (r) => r.fulfill({ json: { ok: true, books } }));
  await p.context.route(/\/api\/buzzy\/video-books\/vb_ABCdef123456$/, (r) => r.fulfill({ json: { ok: true, book: { ...books[0], spent: 4.2, ceiling: 10 } } }));
  await p.page.goto(ORIGIN + "/buzzy/video-book"); await p.page.waitForSelector(".insp-card", { timeout: 9000 }).catch(() => console.log("no cards")); await p.page.waitForTimeout(900); await shot(p.page, dev + "-list", { fullPage: true });
  console.log(dev, JSON.stringify(await p.page.evaluate(() => [...document.querySelectorAll(".bz-toolbar a")].map((a) => { const r = a.getBoundingClientRect(), s = getComputedStyle(a); return [a.textContent, a.dataset.bzIco, Math.round(r.width), Math.round(r.height), s.color, s.clipPath.slice(0, 30), a.getAttribute("aria-current")]; }))));
  await p.page.goto(ORIGIN + "/buzzy/video-book?id=vb_ABCdef123456"); await p.page.waitForTimeout(1600); await shot(p.page, dev + "-one", { fullPage: true });
}
console.log("errors", errors.slice(0, 5)); closeBrowser(); process.exit(0);
