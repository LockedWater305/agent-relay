// The Approvals page (/buzzy/approvals) in a real browser, with the made-up Hive behind it: what shows,
// every answer and the request it makes, the monthly limit, a refusal, the keyboard, Lockdown, and
// leaving the page and coming back. Run by scripts/probe-hive-screens.mjs.
import { hiveStandIn } from "../../fixtures/hive-stand-in.mjs";
import { audit, openPage, shot } from "../../fixtures/hive-page.mjs";

const PATH = "/buzzy/approvals", API = "/api/buzzy/approvals";
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(test, ms = 4000) {
  for (const end = Date.now() + ms; Date.now() < end; await wait(40)) if (await test()) return true;
  return !!(await test());
}
const kind = (hive, id) => hive.approvals.find((a) => a.id === id);
const puts = (hive) => hive.log.filter((l) => l.method === "PUT" && l.path.startsWith(API));
const reads = (hive) => hive.log.filter((l) => l.method === "GET" && l.path === API).length;
/** Answer the next matching request with an error; other parts of the page ask the server things too. */
function failNext(hive, method, error) {
  const real = hive.handle;
  hive.handle = (m, path, body) => {
    if (m === method && path.startsWith(API)) { hive.handle = real; hive.failNext = error; }
    return real(m, path, body);
  };
}
// One row as a person finds it: null when it isn't there.
const row = (page, id) => page.evaluate((k) => {
  const li = document.querySelector(`#apList [data-kind="${k}"]`);
  if (!li) return null;
  const on = li.querySelector('[role="radio"][aria-checked="true"]'), box = li.querySelector("input");
  return { words: li.textContent.replace(/\s+/g, " "), radios: [...li.querySelectorAll('[role="radio"]')].map((r) => r.textContent.trim()), on: on && on.textContent.trim(),
    says: li.querySelector('[role="status"]').textContent, box: box && box.value, wrong: !!box && box.getAttribute("aria-invalid") === "true", ask: !!li.querySelector(".is-ask"), focus: li.contains(document.activeElement) ? document.activeElement.getAttribute("data-key") : null };
}, id);
const press = (page, key) => page.locator(`#apMain [data-key="${key}"]`).click();
const text = (page, sel) => page.evaluate((s) => { const n = document.querySelector(s); return n && !n.closest("[hidden]") ? n.textContent.trim() : ""; }, sel);
const ready = (page) => until(() => page.evaluate(() => !!document.querySelector("#apList li") && !document.querySelector("#apList").hidden));
const clean = (a) => !a.missing && a.sideways <= 0 && !a.past.length && a.round === 0 && !a.flat.length && !a.unnamed.length && !a.small.length;

async function main(browser, check, width) {
  const at = (s) => `approvals @${width}: ${s}`;
  const hive = hiveStandIn();
  kind(hive, "web_search").here = true;          // nine kinds here, one of them asked about each time
  kind(hive, "share_board").here = true;
  const { page } = await openPage(browser, { width, path: PATH, hive });
  check(at("the rows show"), await ready(page));
  check(at("one line says what the numbers mean"), (await text(page, "#apLede")) === "BeeZilla asks first unless you say otherwise. 1 is the safest, 10 the riskiest. The Hive is practice: its people and honey are made up.");
  const first = await page.evaluate(() => [...document.querySelectorAll("#apList > li")].map((li) => ({ risk: Number(li.querySelector(".ap-num").textContent), on: li.querySelectorAll(".ap-pips i.on").length, all: li.querySelectorAll(".ap-pips i").length, words: li.textContent, hidden: li.querySelector(".ap-pips").getAttribute("aria-hidden") })));
  check(at("six rows at most in the first view"), first.length === 6, first.length);
  check(at("safest first"), first.every((r, i) => !i || r.risk >= first[i - 1].risk), first.map((r) => r.risk));
  check(at("ten squares filled up to the number, and the risk in words"), first.every((r) => r.all === 10 && r.on === r.risk && r.hidden === "true" && r.words.includes(`Risk ${r.risk} of 10.`)), first);
  check(at("nothing past the edge, round, unnamed or too small"), clean(await audit(page, "#apMain")), await audit(page, "#apMain"));
  await shot(page, `approvals-${width}-first`);

  check(at("the rest is behind a button that says how many"), (await text(page, "#apMoreRows")) === "Show 4 more", await text(page, "#apMoreRows"));
  await page.locator("#apMoreRows").click();
  const bar = await page.evaluate(() => { const top = scrollY; scrollTo(0, document.body.scrollHeight); const h = document.querySelector(".bz-head"), r = h && h.getBoundingClientRect(), left = innerHeight - Math.max(0, r ? r.bottom : 0); scrollTo(0, top); return { left, high: innerHeight }; });
  check(at("scrolled down, the website's bar is out of the way of the list"), bar.left >= bar.high * 0.6, bar);
  check(at("Show 4 more shows them"), await page.evaluate(() => document.querySelectorAll("#apList > li").length === 10 && document.querySelector("#apMoreRows").getAttribute("aria-expanded") === "true"));
  check(at("the kinds that aren't here yet are folded, with a count"), (await text(page, "#apLaterBtn")) === "Not here yet (8)" && (await page.evaluate(() => document.querySelector("#apLater").hidden)), await text(page, "#apLaterBtn"));
  await page.locator("#apLaterBtn").click();
  const later = await page.evaluate(() => ({ rows: document.querySelectorAll("#apLater > li").length, marked: [...document.querySelectorAll("#apLater > li")].every((l) => l.textContent.includes("Not here yet")), controls: document.querySelectorAll('#apLater button, #apLater input, #apLater [role="radio"]').length }));
  check(at("opened, each is marked and has nothing to press"), later.rows === 8 && later.marked && later.controls === 0, later);
  await page.locator("#apLaterBtn").click();

  // Approve, see it, take it back.
  let r = await row(page, "hive_look");
  check(at("an approved kind says when, and when it was last used"), r.on === "Approve generally" && /Approved Dec 2\d\. Last used Dec 2\d\./.test(r.words), r);
  await press(page, "hive_take_free:general");
  check(at("Approve generally is saved"), (await until(async () => (await row(page, "hive_take_free")).on === "Approve generally")) && JSON.stringify(puts(hive).at(-1)) === JSON.stringify({ method: "PUT", path: API + "/hive_take_free", body: { answer: "general" } }), puts(hive));
  r = await row(page, "hive_take_free");
  check(at("the row says it is saved and what it means"), r.says.startsWith("Saved.") && r.words.includes("does this by herself and tells you afterwards"), r);
  await press(page, "hive_take_free:back");
  check(at("Take it back asks each time again"), (await until(async () => (await row(page, "hive_take_free")).on === "Ask each time")) && puts(hive).at(-1).body.answer === "ask", puts(hive).at(-1));
  check(at("and the keyboard's place stays in that row"), (await row(page, "hive_take_free")).focus === "hive_take_free:ask", await row(page, "hive_take_free"));

  // Buying: never without an amount.
  let n = puts(hive).length;
  await press(page, "hive_buy:general");
  r = await row(page, "hive_buy");
  check(at("buying asks for the most honey first, and nothing is sent yet"), r.ask && r.on === "Ask each time" && r.focus === "hive_buy:most" && puts(hive).length === n, r);
  check(at("the open question is clean too"), clean(await audit(page, "#apMain")), await audit(page, "#apMain"));
  await shot(page, `approvals-${width}-honey`);
  await page.locator('[data-key="hive_buy:most"]').fill("");
  await page.keyboard.press("Enter");
  r = await row(page, "hive_buy");
  check(at("no amount: it says so and sends nothing"), r.wrong && r.says.includes("1 or more") && puts(hive).length === n, r);
  await page.locator("#apMain h1").click();
  check(at("a press outside leaves it open"), (await row(page, "hive_buy")).ask);
  await page.locator('[data-key="hive_buy:most"]').click();
  await page.keyboard.press("Escape");
  r = await row(page, "hive_buy");
  check(at("Esc closes it, and nothing changed"), !r.ask && r.on === "Ask each time" && r.focus === "hive_buy:general" && puts(hive).length === n, r);
  await press(page, "hive_buy:general");
  await page.locator('[data-key="hive_buy:most"]').fill("30");
  await page.keyboard.press("Enter");
  check(at("the approval and the amount go together"), (await until(async () => (await row(page, "hive_buy")).on === "Approve generally")) && puts(hive).length === n + 1 && JSON.stringify(puts(hive).at(-1).body) === JSON.stringify({ answer: "general", limitHoney: 30 }), puts(hive).at(-1));
  kind(hive, "hive_buy").limit.usedHoney = 12;
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("bz:hive", { detail: { what: "approval" } })));
  check(at("what is used so far shows, without a reload"), await until(async () => (await row(page, "hive_buy")).words.includes("12 of 30 used this month")), await row(page, "hive_buy"));
  await page.locator('[data-key="hive_buy:most"]').fill("60");
  await press(page, "hive_buy:save");
  check(at("a new amount is saved"), (await until(async () => (await row(page, "hive_buy")).words.includes("12 of 60 used"))) && JSON.stringify(puts(hive).at(-1).body) === JSON.stringify({ answer: "general", limitHoney: 60 }), puts(hive).at(-1));
  n = puts(hive).length;
  await press(page, "hive_work:general");
  await page.locator('[data-key="hive_work:most"]').fill("4");
  await press(page, "hive_work:yes");
  check(at("work for others takes a number of pieces"), (await until(() => puts(hive).length === n + 1)) && JSON.stringify(puts(hive).at(-1).body) === JSON.stringify({ answer: "general", limitCount: 4 }), puts(hive).at(-1));
  await press(page, "hive_swap:general");
  check(at("swaps take a number of swaps, never an amount of honey"), (await row(page, "hive_swap")).words.includes("The most swaps a month"), await row(page, "hive_swap"));
  await page.locator('[data-key="hive_swap:most"]').fill("2");
  await press(page, "hive_swap:yes");
  check(at("and it is saved"), (await until(() => puts(hive).length === n + 2)) && JSON.stringify(puts(hive).at(-1)) === JSON.stringify({ method: "PUT", path: API + "/hive_swap", body: { answer: "general", limitCount: 2 } }), puts(hive).at(-1));

  // The two further answers.
  check(at("only the two simple answers show at first"), (await row(page, "hive_seek")).radios.join() === "Ask each time,Approve generally", await row(page, "hive_seek"));
  await press(page, "hive_seek:more");
  check(at("More shows the other two"), (await row(page, "hive_seek")).radios.join() === "Ask each time,Approve generally,Don\u2019t ask,Never", await row(page, "hive_seek"));
  check(at("and says it is open"), (await page.evaluate(() => document.querySelector('[data-key="hive_seek:more"]').getAttribute("aria-expanded"))) === "true");
  await shot(page, `approvals-${width}-more`);
  await press(page, "hive_seek:never");
  check(at("Never is saved"), (await until(async () => (await row(page, "hive_seek")).on === "Never")) && puts(hive).at(-1).body.answer === "never", puts(hive).at(-1));
  await press(page, "hive_seek:more");
  check(at("folded again, the answer that counts still shows"), (await row(page, "hive_seek")).radios.join() === "Ask each time,Approve generally,Never", await row(page, "hive_seek"));

  // A kind that is always asked about.
  r = await row(page, "share_board");
  check(at("a kind that is always asked about says why and offers no choice"), r.radios.length === 0 && r.words.includes("BeeZilla asks each time, because the risk is 9 of 10."), r);
  await press(page, "share_board:more");
  check(at("only Never is behind its More"), (await row(page, "share_board")).radios.join() === "Ask each time,Never", await row(page, "share_board"));

  // The server says no.
  failNext(hive, "PUT", { status: 409, code: "always_ask", error: "This one can\u2019t change just now." });
  await press(page, "web_search:general");
  check(at("a refusal shows the server's sentence and the true answer"), (await until(async () => (await row(page, "web_search")).says === "This one can\u2019t change just now.")) && (await row(page, "web_search")).on === "Ask each time", await row(page, "web_search"));
  failNext(hive, "PUT", { status: 500, code: "failed", error: "That didn\u2019t save." });
  await page.locator('[data-key="hive_buy:most"]').fill("999");
  await press(page, "hive_buy:save");
  check(at("a refused amount goes back to the saved one"), await until(async () => { const b = await row(page, "hive_buy"); return b.says === "That didn\u2019t save." && b.box === "60"; }), await row(page, "hive_buy"));
  check(at("still clean with everything open"), clean(await audit(page, "#apMain")), await audit(page, "#apMain"));
  if (width < 700) { const under = await underTheDock(page); check(at("with everything open too, the mode's sign and the gear lie on no word and no button"), under.signs === 2 && !under.bad.length, under); }
  await shot(page, `approvals-${width}-all`);
  check(at("no script errors"), page.errors.length === 0, page.errors);
  await page.close();
}

/** On a phone the mode's sign and the gear stay at the bottom right: at no point of the scroll may they lie on a word or a button. */
async function underTheDock(page) {
  return page.evaluate(async () => {
    const main = document.querySelector("#apMain"), dock = () => [...document.querySelectorAll("#bzDock > *")].map((n) => n.getBoundingClientRect()).filter((r) => r.width);
    const meets = (a, b) => a.left < b.right - 1 && a.right > b.left + 1 && a.top < b.bottom - 1 && a.bottom > b.top + 1, bad = [];
    const text = [];
    for (const w = document.createTreeWalker(main, NodeFilter.SHOW_TEXT); w.nextNode();) if (w.currentNode.textContent.trim() && !w.currentNode.parentElement.closest(".ap-sr")) text.push(w.currentNode);
    const from = scrollY;
    for (let y = 0; ; y += 60) {
      scrollTo(0, y);
      await new Promise((r) => requestAnimationFrame(() => r()));
      const d = dock();
      for (const t of text) { const r = document.createRange(); r.selectNodeContents(t); if ([...r.getClientRects()].some((x) => d.some((k) => meets(x, k)))) bad.push(t.textContent.trim().slice(0, 40)); }
      for (const b of main.querySelectorAll("button, a, input")) if (b.offsetParent && d.some((k) => meets(b.getBoundingClientRect(), k))) bad.push("press: " + b.textContent.trim().slice(0, 40));
      if (y >= document.documentElement.scrollHeight - innerHeight) break;
    }
    scrollTo(0, from);
    return { signs: dock().length, bad: [...new Set(bad)] };
  });
}

async function keyboard(browser, check) {
  const { page, hive } = await openPage(browser, { path: PATH });
  await ready(page);
  const at = () => page.evaluate(() => document.activeElement && document.activeElement.getAttribute("data-key"));
  let i = 0;
  while (i++ < 150 && (await at()) !== "hive_take_free:ask") await page.keyboard.press("Tab");
  check("approvals by keyboard: Tab reaches the chosen answer", (await at()) === "hive_take_free:ask", await at());
  await page.keyboard.press("ArrowRight");
  await wait(150);
  check("approvals by keyboard: an arrow key moves along and approves nothing", (await at()) === "hive_take_free:general" && puts(hive).length === 0, { at: await at(), sent: puts(hive) });
  await page.keyboard.press("Space");
  check("approvals by keyboard: Space picks it", (await until(async () => (await row(page, "hive_take_free")).on === "Approve generally")) && puts(hive).length === 1, puts(hive));
  check("approvals by keyboard: and focus stays on it", (await at()) === "hive_take_free:general", await at());
  await page.close();
}

async function lockdown(browser, check, width) {
  const at = (s) => `approvals in Lockdown @${width}: ${s}`;
  const { page, hive } = await openPage(browser, { width, path: PATH, mode: "lockdown" });
  await ready(page);
  check(at("a line on top says so"), (await text(page, "#apPaused")) === "Lockdown is on, so all of these are paused. Your answers are kept.", await text(page, "#apPaused"));
  check(at("the answers stay"), (await row(page, "hive_look")).on === "Approve generally", await row(page, "hive_look"));
  check(at("the page asks nothing about the Hive"), hive.log.every((l) => !l.path.startsWith("/api/buzzy/hive/")), hive.log);
  await page.locator('#apMain [data-key="hive_take_free:general"]').focus();   // aria-disabled, so it still says why
  await page.keyboard.press("Space");
  await wait(150);
  let r = await row(page, "hive_take_free");
  check(at("a looser answer is refused with a reason, and not sent"), r.on === "Ask each time" && /more careful/.test(r.says) && puts(hive).length === 0, { r, sent: puts(hive) });
  await press(page, "hive_look:ask");
  check(at("a stricter one is sent; when the server refuses, its sentence shows"), (await until(async () => /nothing goes to the Hive/.test((await row(page, "hive_look")).says))) && puts(hive).length === 1 && (await row(page, "hive_look")).on === "Approve generally", await row(page, "hive_look"));
  check(at("clean"), clean(await audit(page, "#apMain")), await audit(page, "#apMain"));
  if (width < 700) { const under = await underTheDock(page); check(at("the mode's sign and the gear lie on no word and no button"), under.signs === 2 && !under.bad.length, under); }
  await shot(page, `approvals-${width}-lockdown`);
  // Out of Lockdown: the line goes without a reload, also when the server hears of it a moment later.
  await page.evaluate(() => { localStorage.setItem("bz.privacy", "advocate"); window.dispatchEvent(new CustomEvent("bz:privacy", { detail: { mode: "advocate" } })); });
  await wait(300);
  hive.locked = false;
  check(at("the line goes when Lockdown ends"), await until(async () => (await text(page, "#apPaused")) === ""), await text(page, "#apPaused"));
  await page.close();
}

async function states(browser, check) {
  let hive = hiveStandIn();
  hive.off = true;
  let { page } = await openPage(browser, { path: PATH, hive });
  check("approvals: a server without them says so", await until(async () => /switched on here yet/.test(await text(page, "#apNote"))), await text(page, "#apNote"));
  check("approvals: and shows no empty list", await page.evaluate(() => document.querySelector("#apList").hidden && document.querySelector("#apLaterHead").hidden));
  await page.close();

  hive = hiveStandIn();
  const real = hive.handle;
  hive.handle = (m, path, body) => (path.startsWith(API) ? { status: 401, json: { ok: false, error: "Sign in first." } } : real(m, path, body));
  ({ page } = await openPage(browser, { path: PATH, hive }));
  check("approvals: signed out, there is a way to sign in and nothing else", await until(() => page.evaluate(() => !document.querySelector("#apOut").hidden && document.querySelector("#apCard").hidden && !!document.querySelector('#apOut a[href="/buzzy/landing"]'))));
  await page.close();

  hive = hiveStandIn();
  failNext(hive, "GET", { status: 500, code: "failed", error: "Try that again in a moment." });
  ({ page } = await openPage(browser, { path: PATH, hive }));
  check("approvals: a failed load says so", await until(async () => (await text(page, "#apNote")) === "Try that again in a moment."), await text(page, "#apNote"));
  await page.locator("#apAgain").click();
  check("approvals: Try again brings the rows", await ready(page));
  await page.close();
}

// In by the settings gear, out again, and back: one page, and nothing of it left listening.
async function comingAndGoing(browser, check, width) {
  const at = (s) => `approvals @${width}: ${s}`;
  const { page, hive } = await openPage(browser, { width, path: "/buzzy/options" });
  const shown = () => page.evaluate(() => { const s = document.querySelector('#bzSettings [data-bzs="approvals"]'); return !!s && !s.hidden && !document.querySelector("#bzSettings").hidden; });
  await until(() => page.evaluate(() => !!document.querySelector("#bzGear") && !!window.BeeZillaShell));
  await page.locator("#bzGear").click();
  check(at("the settings gear has a way in"), await until(shown));
  await page.locator('#bzSettings a[href="/buzzy/approvals"]').click();
  check(at("it opens the page without a full load"), await ready(page));
  await page.evaluate(() => window.BeeZillaShell.go("/buzzy/options"));
  await until(() => page.evaluate(() => !document.querySelector("#apMain")));
  const n = reads(hive);
  await page.evaluate(() => { window.dispatchEvent(new CustomEvent("bz:hive", { detail: { what: "approval" } })); window.dispatchEvent(new CustomEvent("bz:privacy", { detail: { mode: "advocate" } })); });
  await wait(200);
  check(at("once left, it asks the server nothing more"), reads(hive) === n, { before: n, after: reads(hive) });
  await page.evaluate(() => window.BeeZillaShell.go("/buzzy/approvals"));
  check(at("coming back shows it again"), await ready(page));
  await press(page, "hive_take_free:general");
  check(at("and one press sends one request"), (await until(() => puts(hive).length > 0)) && (await wait(150), puts(hive).length === 1), puts(hive));
  check(at("no script errors on the way"), page.errors.length === 0, page.errors);
  await page.close();
}

export async function run(browser, check) {
  for (const width of [1280, 390, 320]) {
    await main(browser, check, width);
    await lockdown(browser, check, width);
  }
  for (const width of [1280, 390]) await comingAndGoing(browser, check, width);
  await keyboard(browser, check);
  await states(browser, check);
}
