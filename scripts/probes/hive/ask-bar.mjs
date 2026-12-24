// The bar in which BeeZilla raises one thing first (public/buzzy/ask-bar.js), on the real Talk page in a
// real browser: it moves the page down and covers nothing, nothing has moved without a question, OK alone
// agrees to nothing, X and Esc only put it away, and in Lockdown there is no bar and no request.
import { audit, openPage, shot } from "../../fixtures/hive-page.mjs";
import { hiveStandIn } from "../../fixtures/hive-stand-in.mjs";

const SIZES = [[1280, 860], [390, 844], [320, 640]];
const BAR = "#bzAsk";
const posts = (hive) => hive.log.filter((l) => l.method === "POST" && l.path.includes("/question/")).map((l) => l.path.split("/").pop() + " " + l.body.answer);
const asked = (hive) => hive.log.filter((l) => l.path.startsWith("/api/buzzy/hive/")).length;
const up = (page) => page.waitForSelector(BAR, { state: "visible", timeout: 8000 });
const gone = (page) => page.waitForSelector(BAR, { state: "detached", timeout: 6000 });
const press = (page, name, within = BAR) => page.locator(within).getByRole("button", { name, exact: true }).click();
const focusIn = (page, sel) => page.evaluate((s) => !!document.activeElement && !!document.activeElement.closest(s), sel);
const frames = (page) => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));

// Everything that starts at the top of the window: where it is, and whether the bar covers any of it.
const TOPS = ["header .bz-brandrow", "#bzAgents", "#bzAgentsTab", "#bzAgentPanel", "#bzHive", "#bzCodeMonkey", "#sessionsDrawer", "#bzFeedback", "#bzSettings"];
const look = (page) => page.evaluate((tops) => {
  const bar = document.querySelector("#bzAsk"), foot = bar ? bar.getBoundingClientRect().bottom : 0, at = {}, under = [];
  for (const sel of tops) {
    const n = document.querySelector(sel);
    if (!n) continue;
    const r = n.getBoundingClientRect();
    if (!r.width || !r.height || r.right <= 0 || r.left >= innerWidth || getComputedStyle(n).visibility === "hidden") continue;
    at[sel] = Math.round(r.top);
    if (r.top < foot - 0.5) under.push(sel + " " + Math.round(r.top) + " < " + Math.round(foot));
  }
  const head = document.querySelector("#bzHead"), header = document.querySelector("header.bz-chrome-head");
  if (head) at.head = Math.round(head.getBoundingClientRect().top);
  const inner = bar && bar.querySelector(".bzask-in");
  return { foot: Math.round(foot), at, under, whole: !inner || Math.abs(inner.getBoundingClientRect().height - bar.getBoundingClientRect().height) < 1.5,
    onTop: !bar || bar.contains(document.elementFromPoint(innerWidth / 2, foot / 2)),
    stack: !head || getComputedStyle(head).position !== "sticky" || Math.abs(head.getBoundingClientRect().top - header.getBoundingClientRect().bottom) < 1.5 || scrollY === 0,
    headSticky: !!head && getComputedStyle(head).position === "sticky", y: scrollY };
}, TOPS);
const clean = (check, name, a) => check(`${name}: nothing round, unnamed, too small or past the edge`, !a.missing && a.sideways <= 0 && !a.past.length && a.round === 0 && !a.flat.length && !a.unnamed.length && !a.small.length, a);

async function atSize(browser, check, width, height) {
  const phone = width <= 700, say = (t) => `${width}: ${t}`;
  const none = hiveStandIn();
  none.question = null;
  const quiet = await openPage(browser, { width, height, hive: none });
  await quiet.page.waitForTimeout(2200);
  const before = await look(quiet.page);
  check(say("without a question there is no bar and nothing has moved"), await quiet.page.evaluate(() => !document.querySelector("#bzAsk, .bzask-one") && !document.documentElement.classList.contains("bz-asking") && !document.documentElement.style.getPropertyValue("--bzask-h"))
    && before.at["header .bz-brandrow"] < 20 && asked(none) >= 1, { before, asked: asked(none) });
  await quiet.page.close();

  const { page, hive } = await openPage(browser, { width, height });
  await up(page);
  await frames(page);
  const first = await look(page), h = first.foot;
  check(say("it shows above the header, whole, over nothing"), h > 30 && first.whole && first.onTop && !first.under.length, first);
  check(say("everything at the top moved down by exactly its height"), Object.keys(before.at).every((k) => Math.abs(first.at[k] - before.at[k] - h) <= 1), { before: before.at, now: first.at, h });
  check(say("it didn't take the focus, and it is a named region"), !(await focusIn(page, BAR)) && await page.getByRole("region", { name: "BeeZilla asks" }).count() === 1);
  check(say("it says itself once to a screen reader"), await page.locator("#bzAskLive").textContent().then((t) => t.includes("Take the free infographic starter?")));
  clean(check, say("the line"), await audit(page, BAR));
  const x = await page.locator(BAR).getByRole("button", { name: "Put it away for now" }).evaluate((n) => ({ w: n.offsetWidth, h: n.offsetHeight, clip: getComputedStyle(n).clipPath }));
  check(say("the X is a regular hexagon"), x.w === x.h && /^polygon\(50% 0(%|px), 93\.3/.test(x.clip), x);
  await shot(page, `ask-bar-${width}-line`);

  // Scrolled: the header is pinned under the bar, never behind it.
  await page.evaluate(() => { const d = document.createElement("div"); d.id = "tall"; d.style.height = "2400px"; document.querySelector("main").appendChild(d); scrollTo(0, 700); });
  await frames(page);
  const down = await look(page);
  check(say("scrolled, the header still starts under the bar"), down.y > 300 && !down.under.length && down.onTop && down.stack, down);
  await page.evaluate(() => { document.querySelector("#tall").remove(); scrollTo(0, 0); });

  // Each thing that is fixed to the top, opened in turn.
  const opens = [
    ["the Hive", "#bzHive", () => window.BeeZillaAgents.hive()],
    ["an agent's panel", "#bzAgentPanel", () => window.BeeZillaAgents.panel("monkey")],
    ["the workshop", "#bzCodeMonkey", () => window.BeeZillaCodeMonkey.open()],
    ["the conversations", "#sessionsDrawer", () => document.getElementById("sessionsToggle").click()],
  ];
  for (const [name, sel, open] of opens) {
    await page.evaluate(open);
    await page.waitForSelector(sel, { state: "visible" });
    await page.waitForTimeout(300);
    const l = await look(page), foot = await page.evaluate((s) => { const n = document.querySelector(s), r = n.getBoundingClientRect(), last = s === "#bzAgentPanel" ? n.querySelector(".bzap-body").getBoundingClientRect().bottom : r.bottom; return Math.round(last - innerHeight); }, sel);
    check(say(`${name} opens under the bar and ends at the foot of the window`), sel in l.at && !l.under.length && l.onTop && Math.abs(foot) <= 1, { l, foot });
    if (sel === "#bzHive") await shot(page, `ask-bar-${width}-hive`);
  }
  await page.evaluate(() => window.BeeZillaPanels.open("none"));
  await page.waitForTimeout(300);
  if (phone) {
    await page.locator("#bzAgentsTab").click();
    await page.waitForTimeout(300);
    const l = await look(page);
    check(say("the agents drawer opens under the bar"), "#bzAgents" in l.at && !l.under.length, l);
    await page.locator("#bzAgents .bzag-close").click();
    await page.waitForTimeout(300);
  }
  await page.evaluate(() => document.documentElement.classList.add("bz-focus"));
  check(say("not in full screen for a workspace"), !(await page.locator(BAR).isVisible()));
  await page.evaluate(() => document.documentElement.classList.remove("bz-focus"));
  await frames(page);
  check(say("and back after it"), (await look(page)).foot === h);

  // OK shows more and says yes to nothing. By keyboard.
  await page.locator(BAR).getByRole("button", { name: "OK, tell me more" }).focus();
  await page.keyboard.press("Enter");
  await frames(page);
  const open = await look(page);
  check(say("OK opens the detail in the bar, moves the focus to it and sends nothing"), await page.locator("#bzAskMore").isVisible() && await focusIn(page, "#bzAskMore") && posts(hive).length === 0
    && await page.locator(`${BAR} [aria-expanded="true"]`).count() === 1 && await page.locator("#bzAskMore").textContent().then((t) => t.includes("It costs nothing")), posts(hive));
  check(say("the page moved down for the detail too, still over nothing"), open.foot > h && open.whole && !open.under.length, open);
  check(say("one No, not two"), await page.locator(BAR).getByRole("button", { name: "No", exact: true }).count() === 1);
  clean(check, say("the detail"), await audit(page, BAR));
  await shot(page, `ask-bar-${width}-detail`);

  await press(page, "See it in the Hive");
  await page.waitForSelector("#bzHive");
  await frames(page);
  const both = await look(page);
  check(say("See it in the Hive opens the window under the bar, folded to its line, and answers nothing"), !both.under.length && both.foot === h && !(await page.locator("#bzAskMore").isVisible()) && posts(hive).length === 0, both);
  await page.evaluate(() => document.activeElement.blur());
  await page.keyboard.press("Escape");
  check(say("Esc closes the Hive first, not the bar"), await page.locator("#bzHive").count() === 0 && await page.locator(BAR).count() === 1);

  // Esc and X put it away: no answer, and "1 question" stays.
  await page.evaluate(() => { const i = document.getElementById("chatInput"); i.focus(); });
  await page.keyboard.press("Escape");
  check(say("Esc in a field is the field's own"), await page.locator(BAR).count() === 1);
  await page.locator(BAR).getByRole("button", { name: "OK, tell me more" }).focus();
  await page.keyboard.press("Escape");
  await gone(page);
  const small = phone ? "#bzAskHead" : "#bzAskStrip", after = await look(page);
  check(say("put away, nothing was sent and the focus is on 1 question"), posts(hive).length === 0 && await page.locator(small).isVisible() && await focusIn(page, small));
  check(say("everything is back where it was"), Object.keys(before.at).every((k) => Math.abs(after.at[k] - before.at[k]) <= 1), { before: before.at, after: after.at });
  const spot = await page.evaluate((s) => {
    const n = document.querySelector(s), r = n.getBoundingClientRect(), hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    const near = [...n.parentElement.children].filter((c) => c !== n && c.getBoundingClientRect().width).map((c) => c.getBoundingClientRect());
    return { hit: hit === n || n.contains(hit), h: Math.round(r.height), inside: !!n.parentElement.closest("a, button, [role=button]"), fits: n.scrollWidth <= n.clientWidth && r.right <= innerWidth, sideways: document.documentElement.scrollWidth - innerWidth,
      over: near.some((b) => r.left < b.right - 1 && r.right > b.left + 1 && r.top < b.bottom - 1 && r.bottom > b.top + 1) };
  }, small);
  check(say("1 question is beside her, inside no other button, over nothing"), spot.hit && !spot.inside && !spot.over && spot.fits && spot.sideways <= 0 && spot.h >= (phone ? 43.5 : 23.5), spot);
  const ring = await page.evaluate((s) => {
    const line = [...document.body.children].filter((n) => n.localName === "svg" && n.querySelector("polygon[stroke='#fff']")).pop(), n = document.querySelector(s), t = document.createRange();
    if (!line) return null;
    t.selectNodeContents(n);
    const p = line.querySelector("polygon[stroke='#fff']").getBoundingClientRect(), w = t.getBoundingClientRect();
    return { corners: line.querySelector("polygon").points.numberOfItems, clear: n.id === "bzAskHead" || (w.left >= p.left + 1 && w.right <= p.right - 1 && w.top >= p.top + 1 && w.bottom <= p.bottom - 1), line: [p.left, p.top, p.right, p.bottom], words: [w.left, w.top, w.right, w.bottom] };
  }, small);
  if (width === 1280 || width <= 320) check(say("its focus line is a box like the button, and covers none of the words"), !!ring && ring.corners === 4 && ring.clear, ring);
  await shot(page, `ask-bar-${width}-away`);
  if (!phone) {
    await page.evaluate(() => window.BeeZillaAgents.refresh());
    check(say("it is still there, and in focus, after the strip is drawn again"), await page.locator('#bzAgents li:has([data-agent="bzilla"]) > #bzAskStrip').isVisible() && await focusIn(page, small));
  }
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("bz:talked")));
  await page.waitForTimeout(3200);
  check(say("put away, it doesn't come up by itself again"), await page.locator(BAR).count() === 0);
  await page.reload({ waitUntil: "load" });
  await page.waitForSelector(small, { state: "visible", timeout: 8000 });
  await page.waitForTimeout(1200);
  check(say("nor on the next page"), await page.locator(BAR).count() === 0);
  await page.locator(small).focus();
  await page.keyboard.press("Enter");
  check(say("1 question brings it back at once with the focus in it"), await page.locator(BAR).isVisible() && await focusIn(page, BAR) && await page.locator(".bzask-one").count() === 0);

  // A refusal keeps the question and says why; then Yes, by keyboard.
  await page.keyboard.press("Enter");
  hive.failNext = { status: 402, code: "not_enough_honey", error: "You don't have enough honey for this one." };
  await press(page, "Yes");
  await page.locator(".bzask-said").waitFor({ state: "visible" });
  await frames(page);
  check(say("a refusal shows the server's sentence and keeps the question"), await page.locator(".bzask-said").textContent() === "You don't have enough honey for this one." && await page.locator(BAR).getByRole("button", { name: "Yes", exact: true }).isVisible() && (await look(page)).whole);
  await shot(page, `ask-bar-${width}-refused`);
  await page.locator(BAR).getByRole("button", { name: "Yes", exact: true }).focus();
  await page.keyboard.press("Enter");
  await page.locator(".bzask-line", { hasText: "Thank you" }).waitFor();
  check(say("Yes is the yes"), posts(hive).join() === "a-free ok,a-free ok" && hive.offers.find((o) => o.id === "o-free").state === "yes" && !(await focusIn(page, BAR)), posts(hive));
  await gone(page);
  check(say("after the thank-you it is gone"), await page.locator(".bzask-one").count() === 0 && (await look(page)).at["header .bz-brandrow"] === before.at["header .bz-brandrow"]);
  check(say("no script errors"), page.errors.length === 0, page.errors);
  await page.close();
}

export async function run(browser, check) {
  for (const [w, h] of SIZES) await atSize(browser, check, w, h);

  // It waits: while the person types, and while the microphone is on.
  {
    const { page, hive } = await openPage(browser, { width: 1280 });
    await page.locator("#chatInput").fill("half a sentence");
    await page.waitForTimeout(4200);
    const held = await page.locator(BAR).count() === 0, asks = asked(hive);
    await page.evaluate(() => { document.getElementById("chatInput").value = ""; window.realVoice = window.BeeZillaVoice; window.BeeZillaVoice = { state: () => ({ mic: true }) }; });
    await page.waitForTimeout(2600);
    check("it waits while the person types, and while the microphone is on", held && asks >= 1 && await page.locator(BAR).count() === 0, { held, asks });
    await page.evaluate(() => { window.BeeZillaVoice = window.realVoice; });
    await up(page);
    check("then it comes, without asking the server again", asked(hive) === asks, { asks, now: asked(hive) });

    // Another page under the same header: the bar stays, and still covers nothing.
    await page.evaluate(() => { document.querySelector("#bzAsk").kept = true; window.hopped = new Promise((r) => window.addEventListener("bz:page", r, { once: true })); document.querySelector('.bz-places a[href*="wallet"]').click(); });
    await page.evaluate(() => window.hopped.then(() => true));
    await page.waitForTimeout(400);
    const l = await look(page);
    check("it stays through a move to another page", l.foot > 30 && !l.under.length && await page.evaluate(() => /wallet/.test(location.pathname) && document.querySelector("#bzAsk").kept === true && !document.querySelector("#bzPage #bzAsk")), l);

    // Lockdown: gone at once, and not one request more.
    const n = asked(hive);
    const at = await page.evaluate(() => { localStorage.setItem("bz.privacy", "lockdown"); window.dispatchEvent(new CustomEvent("bz:privacy", { detail: { mode: "lockdown" } })); return { mode: window.bzPrivacy && window.bzPrivacy(), left: document.querySelectorAll("#bzAsk, .bzask-one").length, moved: document.documentElement.classList.contains("bz-asking") }; });
    await page.evaluate(() => { window.dispatchEvent(new CustomEvent("bz:talked")); window.dispatchEvent(new CustomEvent("bz:hive")); });
    await page.waitForTimeout(2500);
    check("Lockdown takes it away at once and asks nothing", at.mode === "lockdown" && at.left === 0 && !at.moved && asked(hive) === n, { at, before: n, now: asked(hive) });
    await page.close();
  }
  {
    const { page, hive } = await openPage(browser, { width: 390, height: 844, mode: "lockdown" });
    await page.waitForTimeout(3000);
    check("in Lockdown from the start: no bar, no button, no request", await page.locator("#bzAsk, .bzask-one").count() === 0 && asked(hive) === 0, hive.log);
    await page.close();
  }
  for (const path of ["/buzzy/device", "/buzzy/join"]) {
    const { page, hive } = await openPage(browser, { width: 390, height: 844, path });
    await page.waitForTimeout(3000);
    check(`not on a sign-in page (${path})`, page.url().endsWith(path) && await page.locator(BAR).count() === 0 && asked(hive) === 0, { url: page.url(), log: hive.log });
    await page.close();
  }
  // What was asked for comes first: not while an answer is on its way, and right after it, any answer.
  for (const during of [true, false]) {
    const hive = hiveStandIn(), waits = hive.question;
    hive.question = null;
    const { page } = await openPage(browser, { width: 1280, hive });
    await page.waitForTimeout(2200);
    hive.question = waits;
    await page.evaluate(() => window.__bzTurnStart("Make an infographic"));
    if (during) {
      await page.evaluate(() => window.BeeZillaAsk.check());
      await page.waitForTimeout(3500);
      check("not while BeeZilla is answering", await page.locator(BAR).count() === 0);
    }
    await page.evaluate(() => window.__bzTurnDone({ ok: true, reply: "Here it is." }));
    const came = await page.waitForSelector(BAR, { state: "visible", timeout: 6000 }).then(() => true, () => false);
    check(during ? "then right after the answer" : "an ordinary answer brings it, without waiting for the next minute", came);
    await page.close();
  }
  // Something she only wants to talk about: OK opens the chat with her, her question there in full, ready to
  // answer. (On a 320 by 640 phone the header and the board's own bar leave room for the question or the box, not
  // both: the question comes first, and the box is where it was.) From any page, on a phone too, and no AI is asked before the person has said something.
  for (const [width, height, from] of [[1280, 860, "/buzzy/talk"], [1280, 860, "/buzzy/library"], [390, 844, "/buzzy/talk"], [320, 640, "/buzzy/options"]]) {
    const on = `a talk @${width} from ${from.split("/").pop()}`;
    const hive = hiveStandIn(), sent = [];
    hive.question = { id: "a-talk", line: "May I show you something I learned?", kind: "talk", detail: "Your last three menus used the same words. I can keep them ready.", offerId: "o-other" };
    hive.asks.push({ id: "a-talk", category: "talk", name: "Talk" });
    const api = (method, path, body) => {
      if (path === "/api/buzzy/sessions" && method === "POST") return { status: 200, json: { ok: true, session: { id: "s-new", title: "New session" } } };
      if (path === "/api/buzzy/chat" && method === "POST") { sent.push(body); return { status: 200, json: { ok: true, reply: "Then I keep them.", sessionId: "s-new" } }; }
      return null;
    };
    const { page } = await openPage(browser, { width, height, hive, path: from, api });
    await up(page);
    await press(page, "OK, tell me more");
    const hers = page.locator("#chatMessages .bubble:not(.me)", { hasText: "I can keep them ready." });
    await page.addStyleTag({ content: ".wb-toast { display: none !important; }" });   // it says the board has no server, as is only so in this test
    const came = await hers.first().waitFor({ state: "visible", timeout: 10000 }).then(() => true, () => false);
    await page.waitForTimeout(700);
    const now = await page.evaluate(() => {
      const b = [...document.querySelectorAll("#chatMessages .bubble")], r = b[0] && b[0].getBoundingClientRect(), box = document.getElementById("chatInput"), i = box && box.getBoundingClientRect();
      const mid = r && document.elementFromPoint(r.left + r.width / 2, r.top + 24);
      return { path: location.pathname, bar: !!document.getElementById("bzAsk"), asking: document.documentElement.classList.contains("bz-asking"), n: b.length, first: b[0] && b[0].textContent, seen: !!r && r.top >= 0 && r.bottom <= innerHeight && !!mid && b[0].contains(mid), r: r && [r.top, r.bottom, innerHeight], over: mid && (mid.id || mid.className),
        focus: document.activeElement === box, box: !!i && !!box.closest("form, div").contains(document.elementFromPoint(i.left + i.width / 2, i.top + i.height / 2)), told: (document.getElementById("chatAnnouncement") || {}).textContent || "" };
    });
    check(`${on}: OK lands in the chat with her whole question there, its first words on screen, and the bar is gone`, came && now.path === "/buzzy/talk" && !now.bar && !now.asking && now.seen && /May I show you.*I can keep them ready/s.test(now.first), now);
    check(`${on}: the box is ready for an answer, and a screen reader hears the question`, now.focus && (now.box || height < 700) && /May I show you something/.test(now.told), now);
    check(`${on}: she heard the OK once, and no AI was asked`, posts(hive).join() === "a-talk ok" && !sent.length, { posts: posts(hive), sent });
    check(`${on}: no question is left waiting`, await page.locator(".bzask-one").count() === 0);
    await shot(page, `ask-bar-${width}-chat`);
    for (const words of ["Yes, keep them", "Thanks"]) {
      const n = sent.length;
      await page.locator("#chatInput").fill(words);
      await page.keyboard.press("Enter");
      for (let i = 0; i < 100 && (sent.length === n || !(await page.locator("#chatInput").isEnabled())); i++) await page.waitForTimeout(50);
    }
    check(`${on}: what she asked goes along with the first answer, and only with that`, sent.length === 2 && sent[0].message === "Yes, keep them" && /^May I show you something I learned\?\n\nYour last three menus/.test(sent[0].raised) && sent[1].raised === undefined, sent.map((x) => [x.message, x.raised]));
    check(`${on}: no page errors`, !page.errors.length, page.errors);
    await page.close();
  }
  // No in the line, and "Not today" in the detail.
  for (const [want, name] of [["no", "No"], ["later", "Not today"]]) {
    const { page, hive } = await openPage(browser, { width: 1280 });
    await up(page);
    if (want === "later") await press(page, "OK, tell me more");
    await press(page, name);
    await page.locator(".bzask-line", { hasText: want === "no" ? "ask this again" : "another day" }).waitFor();
    check(`${name} sends "${want}"`, posts(hive).join() === "a-free " + want, posts(hive));
    await gone(page);
    await page.close();
  }
  // With motion it glides; the page and the bar arrive together.
  {
    const { page } = await openPage(browser, { width: 1280 });
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await up(page);
    await page.waitForTimeout(500);
    const seen = await page.evaluate(async () => {
      document.querySelector("#bzAsk .bzask-x").click();
      const list = [];
      for (let i = 0; i < 40; i++) {
        const bar = document.querySelector("#bzAsk"), row = document.querySelector("header .bz-brandrow");
        list.push([bar ? bar.getBoundingClientRect().bottom : 0, row.getBoundingClientRect().top]);
        await new Promise(requestAnimationFrame);
        if (!bar) break;
      }
      return list;
    });
    const gap = seen.map(([b, r]) => r - b), last = seen[seen.length - 1];
    check("it folds away smoothly, and the page moves with it", last[0] === 0 && seen.some(([b]) => b > 0 && b < seen[0][0]) && Math.max(...gap) - Math.min(...gap) <= 1.5, seen);
    await page.close();
  }
  // The other place: a bubble beside her. Nothing moves, the presses are the same.
  for (const [width, height] of [[1280, 860], [390, 844]]) {
    const bubble = { newPage: async (o) => { const p = await browser.newPage(o); await p.addInitScript(() => { window.bzAskWhere = "bubble"; }); return p; } };
    const { page, hive } = await openPage(bubble, { width, height });
    await up(page);
    const b = await page.evaluate(() => { const n = document.querySelector("#bzAsk"), r = n.getBoundingClientRect(), strip = document.querySelector("#bzAgents").getBoundingClientRect(); return { where: n.dataset.where, left: r.left, right: r.right, h: r.height, strip: strip.right, top: document.querySelector("header .bz-brandrow").getBoundingClientRect().top, asking: document.documentElement.classList.contains("bz-asking") }; });
    check(`${width}: the bubble hovers beside her and moves nothing`, b.where === "bubble" && b.h > 40 && b.left >= Math.max(0, b.strip) && b.right <= width && b.top < 20 && !b.asking, b);
    clean(check, `${width}: the bubble`, await audit(page, BAR));
    await shot(page, `ask-bar-${width}-bubble`);
    // It never stands in the way: the mouse, or a tap beside its buttons, sends it to her. Her face brings it back,
    // and then it stays under the mouse until the X.
    if (width < 700) await page.touchscreen.tap(b.left + b.h / 2 + 60, 66 + 24); else await page.mouse.move(b.left + 90, 34 + 20, { steps: 3 });
    await gone(page);
    check(`${width}: the bubble is out of the way at once, with nothing sent`, posts(hive).length === 0 && await page.locator(width < 700 ? "#bzAskHead" : "#bzAskStrip").isVisible());
    await page.mouse.move(width - 5, height - 5);
    await page.click(width < 700 ? "header .bz-brandrow > .bz-brand" : '#bzAgents [data-agent="bzilla"]');
    await up(page);
    await page.mouse.move(b.left + 90, 34 + 60, { steps: 3 });
    check(`${width}: a press on her own face brings it back, and it stays`, !!(await page.$("#bzAsk:not([inert])")) && !(await page.evaluate(() => document.documentElement.classList.contains("bz-agent-panel"))));
    await press(page, "Put it away for now");
    await gone(page);
    check(`${width}: the bubble's X puts it away too`, posts(hive).length === 0 && await page.locator(width < 700 ? "#bzAskHead" : "#bzAskStrip").isVisible());
    await page.close();
  }
}
