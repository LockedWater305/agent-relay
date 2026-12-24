// node changes.mjs <outdir> : one person builds on a shared board and sends it back; what its maker sees, and Open mode
import { openBrowser, closeBrowser, shots, openTalk, openInspiration, errors, person, conversation, putBoard, card, upload } from "./harness.mjs";
import { drawn } from "./richworld.mjs";
const [OUT] = process.argv.slice(2); const b = await openBrowser(); const shot = shots(OUT); const say = (...a) => console.log(...a);
const settle = (page) => page.waitForFunction(() => document.querySelector(".insp-panel") && !document.querySelector(".insp-panel[aria-busy=true]"), null, { timeout: 15000 }).then(() => page.waitForTimeout(500));
const maker = await person(b, "Marlowe Maker"), sam = await person(b, "Sam Owner"); const pics = await drawn(b);
say("open", (await maker.api("PUT", "/api/buzzy/privacy", { mode: "open", confirm: true })).status);
const pic = await upload(maker, pics["Night market"], "night-market.png"); const id = await conversation(maker, "Night market poster");
await putBoard(maker, id, [card("p1", "night-market.png", "", { kind: "image", url: `/api/buzzy/assets/${pic}`, x: 40, y: 40 }), card("n1", "Night market poster", "A poster for the Friday night market", { x: 320, y: 40 })]);
let mine = null; for (let i = 0, before = ""; i < 12 && !mine; i++) { const j = (await sam.api("GET", "/api/buzzy/open-boards" + before)).json; mine = (j.boards || []).find((x) => x.board === id || /Night market poster/.test(x.title || "") && /Marlowe/.test(JSON.stringify(x))); if (!j.next) break; before = "?before=" + encodeURIComponent(j.next); }
say("found", mine && { title: mine.title, by: mine.by || mine.maker || mine.name, handle: mine.handle });
const built = await sam.api("POST", `/api/buzzy/open-boards/${mine.handle}/${mine.board}/build`, {}); say("built", built.status, JSON.stringify(built.json).slice(0, 200));
const bd = built.json.board?.id || built.json.board || built.json.build?.board; const st = (await sam.api("GET", "/api/buzzy/whiteboards/" + bd)).json; const s = st.state || st.board?.state;
s.cards.push(card("mine1", "Food stalls", "Add a map of the stalls", { x: 40, y: 420 }), card("mine2", "Music", "A band at eight", { x: 340, y: 420 }));
say("saved", (await sam.api("PUT", "/api/buzzy/whiteboards/" + bd, { state: s, baseRev: st.rev ?? st.board?.rev ?? null })).status);
const l = (await sam.api("GET", "/api/buzzy/open-boards/builds")).json.builds; say("sent", (await sam.api("POST", `/api/buzzy/open-boards/builds/${l[0].id || l[0].buildId}/send`, { note: "I added the stalls and the band." })).status);
for (const [dev, o] of [["desk", {}], ["phone", { viewport: { width: 390, height: 844 }, touch: true, dpr: 2 }]]) {
  const p = (await person(b, "Marlowe Maker", { ...o, cookie: maker.cookie })).page; p.setDefaultTimeout(4000);
  await openTalk(p); await openInspiration(p); await settle(p); await shot(p, dev + "-changes", { fullPage: true });
  await p.locator("button", { hasText: "See what changes" }).first().click().catch((e) => say(String(e).slice(0, 120))); await p.waitForTimeout(700); await shot(p, dev + "-changes-look");
  if (dev === "phone") { await p.locator('[role="dialog"] button').filter({ hasText: /^Accept/ }).first().click().catch((e) => say(String(e).slice(0, 200))); await p.waitForTimeout(900); await shot(p, "phone-accepted", { fullPage: true }); }
}
const q = (await person(b, "Sam Owner", { cookie: sam.cookie })).page; await openTalk(q); await openInspiration(q); await settle(q); await shot(q, "sam-after", { fullPage: true });
console.log("errors", errors.slice(0, 5)); closeBrowser(); process.exit(0);
