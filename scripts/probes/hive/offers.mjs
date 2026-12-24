// The Offers view of the Hive window in a real browser, against the made-up Hive (scripts/fixtures).
// Run by scripts/probe-hive-screens.mjs; every step looks at what the person sees or at the request made.
import { audit, openPage, shot } from "../../fixtures/hive-page.mjs";
import { hiveStandIn } from "../../fixtures/hive-stand-in.mjs";

const PANE = '#bzHive [data-hive-view="offers"]';
const key = (page, k) => page.locator(`${PANE} [data-key="${k}"]`);
// A form asks for a preview of its words as it is filled in, at its own pace: that isn't an answer.
const writes = (hive) => hive.log.filter((l) => l.method !== "GET" && !l.path.endsWith("/preview"));
const last = (hive) => writes(hive).at(-1);
const focused = (page) => page.evaluate(() => (document.activeElement && document.activeElement.getAttribute("data-key")) || (document.activeElement && document.activeElement.id) || "");
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
// Waits for something to become true, and says whether it did.
const comes = async (page, test, ms = 5000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await test()) return true; await page.waitForTimeout(50); } return false; };

async function open(browser, opts, where = { view: "offers" }) {
  const { page, hive } = await openPage(browser, opts);
  await page.waitForFunction(() => !!window.BeeZillaHive);
  await page.evaluate((w) => window.BeeZillaHive.open(w), where);
  await page.waitForSelector("#bzHive");
  if (opts.mode !== "lockdown") await page.waitForSelector(`${PANE} .bzo-post`);
  return { page, hive };
}
// The next write fails, whatever the window happens to be reading meanwhile.
function failNextWrite(hive, how) {
  const real = hive.handle;
  hive.handle = (method, path, body) => { if (method === "POST") { hive.handle = real; hive.failNext = how; } return real(method, path, body); };
}
async function clean(page, check, what) {
  const a = await audit(page, PANE);
  check(`${what}: nothing past the edge, round, nameless or too small to press`, a.sideways <= 0 && !a.past.length && a.round === 0 && !a.flat.length && !a.unnamed.length && !a.small.length, a);
  const cut = await page.evaluate((s) => [...document.querySelectorAll(s + " button")].filter((b) => b.offsetWidth && (b.scrollWidth > b.clientWidth + 1 || b.scrollHeight > b.clientHeight + 1)).map((b) => b.textContent.slice(0, 40)), PANE);
  check(`${what}: no button's words are cut off`, !cut.length, cut);
}

async function atWidth(browser, check, width) {
  const w = `offers ${width}`, size = { width, height: width < 700 ? 780 : 860 };
  {
    const { page, hive } = await open(browser, size);
    const text = await page.locator(PANE).innerText();
    check(`${w}: says it is a trial, with the honey there is`, /made up/.test(text) && /100 trial honey/.test(text) && /12 set aside/.test(text), text.slice(0, 200));
    const [free, paid] = await Promise.all(["o-free", "o-paid"].map((id) => page.locator(`${PANE} [data-offer="${id}"]`).boundingBox()));
    check(`${w}: free and paid sit side by side, the same width`, !!free && !!paid && Math.abs(free.y - paid.y) < 2 && Math.abs(free.width - paid.width) < 2 && paid.x >= free.x + free.width, { free, paid });
    const pick = await page.locator(`${PANE} .bzo-pick`).allInnerTexts();
    check(`${w}: the pick is marked in words, once, on the first`, same(pick.map((t) => t.trim()), ["BeeZilla\u2019s pick", ""]), pick);
    const paidText = await page.locator(`${PANE} [data-offer="o-paid"]`).innerText();
    check(`${w}: a paid offer shows its split and that its maker is new`, /28 to the maker, 7 to BeeZilla/.test(paidText) && /New here/.test(paidText), paidText);
    const nos = await page.locator(`${PANE} .bzo-offers [data-key$=":no"]`).evaluateAll((all) => all.map((n) => { const s = getComputedStyle(n), r = n.getBoundingClientRect(); return Math.round(r.width - parseFloat(s.getPropertyValue("--bz-fold-tip") || 0)); }));
    check(`${w}: each No is 36px wide or more where it can be pressed`, nos.length === 2 && nos.every((n) => n >= 36), nos);
    if (width > 700) check(`${w}: so is the piece of the Hive that always shows, from top to bottom`, await page.locator("#bzAgents .bzag-peek").evaluate((n) => n.getBoundingClientRect().height) >= 36);
    check(`${w}: her still face stands by the idea`, await page.locator(`${PANE} .bzo-idea img[data-bz-bee-still]`).count() === 1);
    const html = await page.locator(PANE).innerHTML();
    check(`${w}: no install number is anywhere in the view`, !["5520817", "7719302", "2093348", "8811203", "6602915"].some((n) => html.includes(n)));
    check(`${w}: the lists start folded`, same(await page.locator(`${PANE} .bzo-head`).evaluateAll((all) => all.map((b) => b.getAttribute("aria-expanded"))), ["false", "false", "false"]) && !(await page.locator(`${PANE} .bzo-row:visible`).count()));
    await clean(page, check, `${w} first view`);
    await shot(page, `offers-${width}-first`);

    for (const s of ["needs", "offers", "mine"]) await key(page, `section:${s}`).click();
    check(`${w}: the lists open`, await page.locator(`${PANE} .bzo-row:visible`).count() === 6, await page.locator(`${PANE} .bzo-row:visible`).count());
    await key(page, "look:o-other").click();
    check(`${w}: a row on offer opens to its answers`, await key(page, "offer:o-other:yes").isVisible());
    await key(page, "offer:o-paid:always").click();
    check(`${w}: "from now on" asks for a monthly amount`, await key(page, "offer:o-paid:limit").isVisible() && await focused(page) === "offer:o-paid:limit");
    // The question belongs to both columns: a half-wide card would push Approve out of the window.
    const from = await page.evaluate((s) => {
      const q = (n) => document.querySelector(s + " " + n), box = (n) => { const r = n.getBoundingClientRect(); return { l: r.left, t: r.top, r: r.right, b: r.bottom, h: r.height, w: r.width }; };
      const pane = document.querySelector(s), live = document.querySelector("#bzHive .bzx-live"), sure = q('[data-key="offer:o-paid:sure"]');
      return { ask: box(sure.closest(".bzx-sure")), grid: box(q(".bzo-offers")), free: box(q('[data-offer="o-free"]')), paid: box(q('[data-offer="o-paid"]')), limit: box(q('[data-key="offer:o-paid:limit"]')), sure: box(sure),
        view: { t: box(pane).t, b: live.offsetHeight ? Math.min(box(pane).b, box(live).t) : box(pane).b }, about: sure.closest(".bzx-sure").textContent };
    }, PANE);
    check(`${w}: that question is as wide as both cards, under them`, Math.abs(from.ask.w - from.grid.w) < 2 && from.ask.t >= Math.max(from.free.b, from.paid.b) - 1, from);
    check(`${w}: with the amount and Approve in view, and what it is for`, from.limit.t >= from.view.t && from.sure.b <= from.view.b + 1 && /Infographics|infographics/.test(from.about), from);
    await clean(page, check, `${w} everything open`);
    await shot(page, `offers-${width}-open`);

    const dragged = await page.evaluate((s) => {
      const n = document.querySelector(s + " .bzo-row[data-bz-card]"), dt = new DataTransfer();
      n.dispatchEvent(new DragEvent("dragstart", { bubbles: true, dataTransfer: dt }));
      try { return Object.assign({ draggable: n.draggable }, JSON.parse(dt.getData("application/x-beezilla-card"))); } catch { return null; }
    }, PANE);
    check(`${w}: a need can be dragged to the board as a note`, !!dragged && dragged.draggable && dragged.kind === "note" && /Logos/.test(dragged.title), dragged);

    await key(page, "offer:o-paid:limit").fill("30");
    await key(page, "offer:o-paid:sure").click();
    await comes(page, () => writes(hive).length === 1);
    check(`${w}: approving a kind sends the yes with its limit`, same(last(hive), { method: "POST", path: "/api/buzzy/hive/offers/o-paid/answer", body: { answer: "always", limitHoney: 30 } }), last(hive));
    check(`${w}: the answered idea goes away, and what was unfolded stays`, await comes(page, async () => !(await page.locator(`${PANE} .bzo-idea`).count())) && await key(page, "offer:o-other:yes").isVisible());
    check(`${w}: no page errors`, !page.errors.length, page.errors);
    await page.close();
  }
  {
    // The two forms.
    const { page, hive } = await open(browser, size);
    await key(page, "form:need").click();
    check(`${w}: the form opens in place with the kinds of work, by field`, await comes(page, async () => await key(page, "need:skill").locator("optgroup").count() === 3) && await focused(page) === "need:skill");
    await clean(page, check, `${w} need form`);
    await shot(page, `offers-${width}-need`);
    check(`${w}: the form has no box for free text`, !(await page.locator(`${PANE} textarea, ${PANE} input[type="text"], ${PANE} input:not([type])`).count()));
    await key(page, "need:send").click();
    check(`${w}: nothing goes out without a kind of work`, !writes(hive).length && /Pick a kind of work/.test(await page.locator(`${PANE} .bzo-form:visible .bzo-bad`).innerText()));
    await key(page, "need:skill").selectOption("menus");
    await key(page, "need:amount").fill("3");
    await key(page, "need:max").fill("25");
    failNextWrite(hive, { status: 409, code: "too_many", error: "You have five open already. Stop one first." });
    await key(page, "need:send").click();
    check(`${w}: a refusal shows beside the form and keeps what was chosen`, await comes(page, async () => /five open already/.test(await page.locator(`${PANE} .bzo-form:visible .bzo-bad`).innerText())) && await key(page, "need:amount").inputValue() === "3");
    await shot(page, `offers-${width}-refused`);
    await key(page, "need:send").click();
    await comes(page, () => writes(hive).length === 2);
    check(`${w}: a need goes out as fixed fields only`, same(last(hive), { method: "POST", path: "/api/buzzy/hive/needs", body: { skill: "menus", amount: 3, days: 7, pay: "either", maxHoney: 25 } }), last(hive));
    check(`${w}: it then waits for a yes, with the risk in words and what would go out`, await comes(page, async () => { const t = await page.locator(`${PANE} .bzo-asks`).innerText(); return /Risk 5 of 10/.test(t) && /Looking for menus/.test(t); }));
    check(`${w}: the form is closed after sending`, !(await page.locator(`${PANE} .bzo-form:visible`).count()));
    await clean(page, check, `${w} waiting`);
    const ask = hive.asks.at(-1).id;
    await key(page, `ask:${ask}:no`).click();
    await comes(page, () => writes(hive).length === 3);
    check(`${w}: No is sent for that ask`, same(last(hive), { method: "POST", path: `/api/buzzy/hive/asks/${ask}`, body: { answer: "no" } }), last(hive));

    await key(page, "form:skill").click();
    await comes(page, async () => await key(page, "skill:skill").locator("option").count() > 1);
    await key(page, "skill:skill").selectOption("logos");
    await key(page, "skill:honey").fill("15");
    await clean(page, check, `${w} skill form`);
    await shot(page, `offers-${width}-skill`);
    await key(page, "skill:send").click();
    await comes(page, () => writes(hive).length === 4);
    check(`${w}: a skill goes out as fixed fields only`, same(last(hive), { method: "POST", path: "/api/buzzy/hive/skills", body: { skill: "logos", honey: 15, days: 7 } }), last(hive));

    if (await key(page, "section:mine").getAttribute("aria-expanded") === "false") await key(page, "section:mine").click();
    await key(page, "stop:n-mine").click();
    await comes(page, () => writes(hive).length === 5);
    check(`${w}: Stop takes a need back`, last(hive).path === "/api/buzzy/hive/needs/n-mine/stop" && await comes(page, async () => !(await key(page, "stop:n-mine").count())), last(hive));
    check(`${w}: no page errors in the forms`, !page.errors.length, page.errors);
    await page.close();
  }
  {
    // Ways out: Esc in a form closes the form, then Esc closes the window; a press outside closes nothing.
    const { page } = await open(browser, size);
    await key(page, "form:need").click();
    await key(page, "need:amount").focus();
    await page.keyboard.press("Escape");
    check(`${w}: Esc in a form closes only the form`, !(await page.locator(`${PANE} .bzo-form:visible`).count()) && await page.locator("#bzHive").count() === 1 && await focused(page) === "form:need", await focused(page));
    await key(page, "form:need").click();
    await key(page, "need:close").click();
    check(`${w}: its X closes the form`, !(await page.locator(`${PANE} .bzo-form:visible`).count()) && await page.locator("#bzHive").count() === 1);
    if (width > 700) {
      await page.mouse.click(width - 8, 500);
      check(`${w}: a press outside leaves the window open`, await page.locator("#bzHive").count() === 1);
      await key(page, "form:need").focus();
    }
    await page.keyboard.press("Escape");
    check(`${w}: Esc then closes the window`, await comes(page, async () => !(await page.locator("#bzHive").count())));
    await page.evaluate(() => window.BeeZillaHive.open({ view: "offers" }));
    await page.waitForSelector(`${PANE} .bzo-post`);
    await page.locator("#bzHive .bzh-x").click();
    check(`${w}: the window's X closes it`, !(await page.locator("#bzHive").count()));
    await page.close();
  }
  {
    const { page, hive } = await open(browser, { ...size, mode: "lockdown" });
    await page.waitForTimeout(4500);                 // longer than the window waits between looks
    check(`${w}: in Lockdown nothing of the Hive shows`, !(await page.locator(PANE).innerText()).trim() && !(await page.locator(PANE).isVisible()) && !(await page.locator(PANE).evaluate((n) => n.childElementCount)));
    const asked = hive.log.filter((l) => l.path.startsWith("/api/buzzy/hive/"));
    check(`${w}: in Lockdown nothing about the Hive is asked`, !asked.length, asked);
    await shot(page, `offers-${width}-lockdown`);
    await page.close();
  }
}

export async function run(browser, check) {
  for (const width of [1280, 390, 320]) await atWidth(browser, check, width);

  {
    // By keyboard alone.
    const { page, hive } = await open(browser, { width: 1280 });
    await page.locator("#bzHive").focus();
    const tabTo = async (k) => { for (let i = 0; i < 40; i++) { if (await focused(page) === k) return true; await page.keyboard.press("Tab"); } return false; };
    check("offers keyboard: Tab reaches the paid offer's yes", await tabTo("offer:o-paid:yes"), await focused(page));
    failNextWrite(hive, { status: 402, code: "not_enough_honey", error: "You don't have enough honey for this one." });
    await page.keyboard.press("Enter");
    check("offers failed answer: says why, and the keyboard's place is kept", await comes(page, async () => /enough honey/.test(await page.locator("#bzHive .bzx-live").innerText())) && await comes(page, async () => await focused(page) === "offer:o-paid:yes"), await focused(page));
    await page.keyboard.press("Enter");
    await comes(page, () => writes(hive).length === 2);
    check("offers keyboard: Enter on yes answers that offer", same(last(hive), { method: "POST", path: "/api/buzzy/hive/offers/o-paid/answer", body: { answer: "yes" } }), last(hive));
    check("offers keyboard: focus stays in the window after the answer", await comes(page, async () => !(await key(page, "offer:o-paid:yes").count())) && await page.evaluate(() => !!document.activeElement.closest("#bzHive")), await focused(page));
    await tabTo("section:needs");
    await page.keyboard.press("Space");
    check("offers keyboard: Space unfolds a list", await key(page, "section:needs").getAttribute("aria-expanded") === "true" && await page.locator(`${PANE} .bzo-row:visible`).count() === 3);
    await page.close();
  }
  {
    // Many of everything: two offers and three rows show, the rest is one press away.
    const hive = hiveStandIn();
    for (let i = 0; i < 3; i++) {
      hive.offers.push({ ...hive.offers[1], id: `o-more${i}` }, { ...hive.offers[2], id: `o-else${i}` });
      hive.needs.push({ ...hive.needs[1], id: `n-more${i}` });
      hive.ideas[0].offerIds.push(`o-more${i}`);
    }
    const { page } = await open(browser, { width: 320, height: 780, hive });
    const more = key(page, "more:idea:n-mine");
    check("offers many: the rest is behind \u201cShow 3 more\u201d", await more.innerText() === "Show 3 more" && await more.getAttribute("aria-expanded") === "false" && await page.locator(`${PANE} .bzo-idea .bzo-offer:visible`).count() === 2);
    await more.click();
    check("offers many: and opens", await page.locator(`${PANE} .bzo-idea .bzo-offer:visible`).count() === 5 && await more.getAttribute("aria-expanded") === "true");
    await clean(page, check, "offers many 320");
    await shot(page, "offers-320-many");
    // Straight to an offer that is folded away twice.
    await page.evaluate(() => window.BeeZillaHive.open({ view: "offers", offerId: "o-else2" }));
    check("offers: opening at an offer unfolds it and goes to its yes", await comes(page, async () => await focused(page) === "offer:o-else2:yes"), await focused(page));
    const box = await key(page, "offer:o-else2:yes").boundingBox();
    check("offers: and it is on screen", !!box && box.y >= 0 && box.y + box.height <= 780, box);
    await page.close();
  }
  {
    // Nothing leads: the lists start open. With real trading on, nothing says trial.
    const hive = hiveStandIn();
    hive.ideas = []; hive.asks = []; hive.realTrading = true;
    const { page } = await open(browser, { width: 390, height: 780, hive });
    check("offers quiet: the lists start open when nothing waits", same(await page.locator(`${PANE} .bzo-head`).evaluateAll((all) => all.map((b) => b.getAttribute("aria-expanded"))), ["true", "true", "true"]));
    check("offers quiet: empty parts aren't there", !(await page.locator(`${PANE} .bzo-lead`).count()));
    check("offers real trading: no trial words", !/trial|made up/i.test(await page.locator(PANE).evaluate((n) => n.textContent)));
    await clean(page, check, "offers quiet 390");
    await shot(page, "offers-390-quiet");
    await page.close();
  }
  {
    // The list of kinds can't be had: the form says so and offers to get it again.
    const { page, hive } = await open(browser, { width: 390, height: 780 });
    const real = hive.handle;
    hive.handle = (method, path, body) => { if (path.endsWith("/catalogue")) { hive.handle = real; return { status: 500, json: null }; } return real(method, path, body); };
    await key(page, "form:skill").click();
    check("offers form: says when the list didn't come", await comes(page, async () => await key(page, "skill:again").isVisible()));
    await clean(page, check, "offers no list 390");
    await key(page, "skill:again").click();
    check("offers form: and gets it when asked again", await comes(page, async () => await key(page, "skill:skill").locator("option").count() === 6));
    await page.close();
  }
}
