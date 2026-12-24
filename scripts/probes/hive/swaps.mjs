// Work for work, and asking for less once, in a real browser at 1280, 390 and 320 wide, against the made-up
// Hive with swaps in it (scripts/fixtures): the form, an offer that asks for work, the question to a maker,
// both parts of a swap, every way out of one, and all of it by keyboard. Run by scripts/probe-hive-screens.mjs.
import { audit, openPage, shot } from "../../fixtures/hive-page.mjs";
import { hiveStandIn } from "../../fixtures/hive-stand-in.mjs";

const writes = (hive) => hive.log.filter((l) => l.method !== "GET" && !l.path.endsWith("/preview"));
const last = (hive) => writes(hive).at(-1);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const comes = async (page, test, ms = 6000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await test()) return true; await page.waitForTimeout(50); } return false; };
const focused = (page) => page.evaluate(() => (document.activeElement && document.activeElement.getAttribute("data-key")) || "");
const live = (page, text) => comes(page, async () => (await page.locator("#bzHive .bzx-live").innerText()).includes(text));

async function open(browser, width, view, prepare) {
  const hive = hiveStandIn().addSwaps();
  if (prepare) prepare(hive);
  const { page } = await openPage(browser, { width, height: width < 700 ? 780 : 860, hive });
  await page.waitForFunction(() => !!window.BeeZillaHive);
  await page.evaluate((v) => window.BeeZillaHive.open({ view: v }), view);
  const pane = `#bzHive [data-hive-view="${view}"]`;
  await page.waitForSelector(view === "offers" ? `${pane} .bzo-post` : `${pane} [data-key="fold:honey"]`);
  return { page, hive, pane, key: (k) => page.locator(`${pane} [data-key="${k}"]`) };
}
async function clean(page, check, pane, what) {
  const a = await audit(page, pane);
  check(`${what}: nothing past the edge, round, nameless or too small to press`, a.sideways <= 0 && !a.past.length && a.round === 0 && !a.unnamed.length && !a.small.length, a);
  const cut = await page.evaluate((s) => [...document.querySelectorAll(`${s} button, ${s} p, ${s} h4, ${s} h5, ${s} .bzt-steps > li`)].filter((n) => n.offsetWidth && !n.closest(".bzx-sr") && n.scrollWidth > n.clientWidth + 1).map((n) => n.textContent.slice(0, 40)), pane);
  check(`${what}: no words are cut off`, !cut.length, cut);
}

export async function run(browser, check) {
  for (const width of [1280, 390, 320]) {
    const at = (t) => `${width}: ${t}`;
    {
      // Offers: one that asks for work stands beside the others, and says so.
      const { page, hive, pane, key } = await open(browser, width, "offers");
      const card = page.locator(`${pane} [data-offer="o-swap"]`), said = await card.innerText();
      check(at("a swap says what you'd give, by when, and what you ask for that yourself"), /For 2 logos of yours/.test(said) && /You\u2019d make that within 7 days\. You ask 80 trial honey for that yourself\./.test(said), said);
      check(at("a swap is never called free"), !/\bfree\b/i.test(said), said);
      check(at("its yes says swap, and approving the kind is a number on the Approvals page"), await key("offer:o-swap:yes").innerText() === "Yes, swap" && !(await key("offer:o-swap:always").count()) && /how many a month in Settings/.test(said), said);
      check(at("beside it stands an offer of another sort"), await page.locator(`${pane} .bzo-idea [data-offer]:visible`).evaluateAll((l) => l.map((n) => n.getAttribute("data-offer")).join()) === "o-swap,o-free");
      const html = await page.locator(pane).innerHTML();
      check(at("no install number is anywhere"), !["4410772", "7741200", "2093348"].some((n) => html.includes(n)));
      await clean(page, check, pane, at("the first view"));
      await shot(page, `swaps-${width}-offers`);

      await key("offer:o-swap:less").click();
      check(at("asking for less opens a short list, and the keyboard is in it"), await focused(page) === "offer:o-swap:less-to" && same(await key("offer:o-swap:less-to").locator("option").allInnerTexts(), ["1 logo"]));
      await clean(page, check, pane, at("asking for less"));
      await shot(page, `swaps-${width}-less`);
      await page.keyboard.press("Escape");
      check(at("Esc puts it away, not the window, and goes back to its button"), !(await key("offer:o-swap:less-to").isVisible()) && await page.locator("#bzHive").count() === 1 && await focused(page) === "offer:o-swap:less", await focused(page));
      await key("offer:o-swap:less").click();
      await key("offer:o-swap:less-notnow").click();
      check(at("so does Not now, and nothing was sent"), !(await key("offer:o-swap:less-to").isVisible()) && !writes(hive).length, writes(hive));
      await key("offer:o-swap:less").click();
      await key("offer:o-swap:less-send").click();
      await comes(page, () => writes(hive).length === 1);
      check(at("Ask sends that one number"), same(last(hive), { method: "POST", path: "/api/buzzy/hive/offers/o-swap/answer", body: { answer: "less", to: 1 } }), last(hive));
      check(at("then it says what was asked, and it can't be asked again"), await comes(page, async () => /You asked for 1 logo instead\. Waiting for their answer/.test(await card.innerText())) && !(await key("offer:o-swap:less").count()), await card.innerText());
      Object.assign(hive.offers.find((o) => o.id === "o-swap").counter, { state: "no" });
      check(at("a no: the offer stands, for a yes or no"), await comes(page, async () => /They said no to 1 logo\. Now it\u2019s yes or no\./.test(await card.innerText()), 9000) && await key("offer:o-swap:yes").isVisible());
      check(at("the keyboard never fell out of the window"), await page.evaluate(() => !!document.activeElement.closest("#bzHive")));

      const less = page.locator(`${pane} .bzo-ask`, { hasText: "Somebody made up offers 25 trial honey" }), words = await less.innerText();
      check(at("a maker who is asked for less reads both prices, what a yes is and what a no is"), /not 50 trial honey/.test(words) && /Yes is a deal/.test(words) && /No leaves your offer at 50/.test(words) && /asks about this kind each time/.test(words), words);
      check(at("and can't say always"), !(await key("ask:a-less:always").count()));
      await key("ask:a-less:no").click();
      await comes(page, () => writes(hive).length === 2);
      check(at("No is sent for that question"), same(last(hive), { method: "POST", path: "/api/buzzy/hive/asks/a-less", body: { answer: "no" } }), last(hive));

      // The form.
      await key("form:need").click();
      await comes(page, async () => await key("need:skill").locator("option").count() > 1);
      check(at("the form first shows honey, not work"), await key("need:max").isVisible() && !(await key("need:give").isVisible()));
      await key("need:pay:swap").check();
      check(at("a swap asks which of your own skills, only those with a price, and no honey"), await key("need:give").isVisible() && !(await key("need:max").isVisible()) && !(await key("need:give").locator("option").allInnerTexts()).some((t) => /Bookkeeping/.test(t)), await key("need:give").locator("option").allInnerTexts());
      check(at("and says who hears it"), /only the one whose offer you take hears/.test(await page.locator(`${pane} .bzo-form:visible`).innerText()));
      await clean(page, check, pane, at("the form for a swap"));
      await shot(page, `swaps-${width}-need`);
      await key("need:skill").selectOption("infographics");
      await key("need:amount").fill("5");
      await key("need:give").selectOption("logos");
      await key("need:pay:any").check();
      check(at("free, honey or a swap: both the honey and the work, and what was picked stays"), await key("need:max").isVisible() && await key("need:give").inputValue() === "logos");
      await key("need:send").click();
      await comes(page, () => writes(hive).length === 3);
      check(at("all three go out as fixed fields"), same(last(hive).body, { skill: "infographics", amount: 5, days: 7, pay: "either", give: "logos", maxHoney: 20 }), last(hive));
      await key("form:need").click();
      await key("need:skill").selectOption("infographics");
      await key("need:pay:swap").check();
      await key("need:send").click();
      await comes(page, () => writes(hive).length === 4);
      check(at("a swap goes out without honey"), last(hive).body.pay === "swap" && !("maxHoney" in last(hive).body) && !!last(hive).body.give, last(hive));

      await key("form:skill").click();
      await comes(page, async () => await key("skill:skill").locator("option").count() > 1);
      await key("skill:skill").selectOption("menus");
      await key("skill:swaps").check();
      await key("skill:send").click();
      check(at("free work can't ask for work back, and the form says why"), /Put in a price/.test(await page.locator(`${pane} .bzo-form:visible .bzo-bad`).innerText()) && writes(hive).length === 4);
      await clean(page, check, pane, at("the skill form"));
      await shot(page, `swaps-${width}-skill`);
      await key("skill:honey").fill("20");
      await key("skill:send").click();
      await comes(page, () => writes(hive).length === 5);
      check(at("a skill says it takes work in return"), same(last(hive).body, { skill: "menus", honey: 20, days: 7, swaps: true }), last(hive));
      if (await key("section:mine").getAttribute("aria-expanded") === "false") await key("section:mine").click();
      check(at("your own need says what you'd give"), /You\u2019d give logos/.test(await page.locator(pane).innerText()));
      check(at("no page errors"), !page.errors.length, page.errors);
      await page.close();
    }
    {
      // Nothing to give yet: said in the form, and nothing goes out.
      const { page, hive, pane, key } = await open(browser, width, "offers", (h) => { h.skills = []; });
      await key("form:need").click();
      await comes(page, async () => await key("need:skill").locator("option").count() > 1);
      await key("need:skill").selectOption("logos");
      await key("need:pay:swap").check();
      check(at("with no skill of your own it says what to do first"), /First offer something you\u2019re good at, for honey/.test(await page.locator(`${pane} .bzo-form:visible`).innerText()) && !(await key("need:give").isVisible()));
      await key("need:send").click();
      check(at("and sends nothing"), !writes(hive).length && /First offer/.test(await page.locator(`${pane} .bzo-form:visible .bzo-bad`).innerText()));
      await page.close();
    }
    {
      // A swap from its question to its end.
      const { page, hive, pane, key } = await open(browser, width, "trades", (h) => {
        h.addTrade("t-wait", "making", ["1 poster", 7, "in"], ["3 icons", 3, "making"], { turn: "them" });
        h.addTrade("t-kept", "returned", ["1 poster", 7, "in"], ["3 icons", 3, "making"], { turn: null, why: "Both parts weren't in, in time." });
      });
      const card = page.locator(`${pane} .bzt-card`, { hasText: "2 logos for 5 infographics" }), said = await card.innerText();
      check(at("your turn: both parts, by when, where theirs is, and what happens if it goes wrong"), /You make 2 logos, within 7 days\. You get 5 infographics\./.test(said) && /Their part is in\. BeeZilla keeps it/.test(said) && /you each keep your own/.test(said), said);
      const ask = await page.locator(`${pane} .bzt-card`, { hasText: "Swap your logos for slide decks" }).innerText();
      check(at("the question names both parts, the risk and who keeps them"), /Risk 8 of 10/.test(ask) && /You make 1 logo/.test(ask) && /You get 2 slide decks/.test(ask) && /each keeps their own/.test(ask) && await key("ask:a-swap:yes").innerText() === "Yes, swap", ask);
      const waits = await page.locator(`${pane} .bzt-way`).innerText();
      check(at("waiting: yours is kept, and comes back if theirs isn't in on time"), /Yours is in, and BeeZilla keeps it/.test(waits) && /comes back to you and nobody saw it/.test(waits) && !/Free/.test(waits), waits);
      await clean(page, check, pane, at("trades"));
      await shot(page, `swaps-${width}-trades`);

      await key("t-wait:stop").click();
      await clean(page, check, pane, at("stopping"));
      await page.keyboard.press("Escape");
      check(at("Esc leaves the swap as it is"), !(await key("t-wait:stopnow").count()) && await focused(page) === "t-wait:stop" && !writes(hive).length, await focused(page));
      await key("t-wait:stop").click();
      await key("t-wait:stopnow").click();
      check(at("stopping it says that each keeps their own"), await live(page, "You each keep your own work") && same(last(hive), { method: "POST", path: "/api/buzzy/hive/trades/t-wait/stop", body: {} }), last(hive));

      await key("t-swap:deliver").click();
      check(at("handing in with theirs in: now both look"), await live(page, "Both parts are in") && await comes(page, async () => /What came: 5 pieces/.test(await card.innerText())) && last(hive).path.endsWith("/t-swap/deliver"), await card.innerText());
      await key("t-swap:good").click();
      check(at("looks good says when each gets the other's"), /When you\u2019ve both said so, you get 5 infographics and they get 2 logos/.test(await card.innerText()), await card.innerText());
      await clean(page, check, pane, at("looks good"));
      await shot(page, `swaps-${width}-good`);
      await page.locator(`${pane} [data-key="stars:t-swap:4"]`).check();
      await key("t-swap:finish").click();
      check(at("a yes from one side isn't the end yet"), await live(page, "when they say yours is good too") && same(last(hive).body, { stars: 4 }), last(hive));
      check(at("and the trade says what it waits for"), await comes(page, async () => /You said theirs is good\. Waiting for them to look at yours/.test(await page.locator(pane).innerText())));
      await key("fold:ended").click();
      const ended = await page.locator("#bzt-body-ended").innerText();
      check(at("one that fell through reads plainly, and nobody has the other's"), /1 poster for 3 icons/.test(ended) && /Ended\. Both parts weren't in, in time\./.test(ended) && /You each kept your own/.test(ended), ended);
      check(at("no script errors"), !page.errors.length, page.errors);
      await page.close();
    }
  }
  {
    // The keyboard alone: from the offer to sending it back.
    const { page, hive, key } = await open(browser, 1280, "trades", (h) => {
      h.asks = h.asks.filter((a) => a.id !== "a-swap"); h.trades = [];
      h.addTrade("t-look", "delivered", ["1 poster", 7, "good"], ["3 icons", 3, "in"], { turn: "you" });
      h.trades[0].swap.get.delivery = { title: "3 icons", pieces: 3, note: "This is practice, so there is no file." };
    });
    await page.focus("#bzxTab-trades");
    const reach = async (k) => { for (let i = 0; i < 40 && (await focused(page)) !== k; i++) await page.keyboard.press("Tab"); return (await focused(page)) === k; };
    check("keyboard: Tab reaches Send it back", await reach("t-look:back"));
    await page.keyboard.press("Enter");
    await page.keyboard.press("Space");
    check("keyboard: Space picks a reason", await key("why:t-look:not_what_was_asked").isChecked());
    check("keyboard: Tab reaches the last button", await reach("t-look:sendback"));
    await page.keyboard.press("Enter");
    check("keyboard: it's sent back, and each keeps their own", await live(page, "You each keep your own work") && same(last(hive), { method: "POST", path: "/api/buzzy/hive/trades/t-look/return", body: { reason: "not_what_was_asked" } }), last(hive));
    await page.close();
  }
  {
    // What can't be read is never shown as free work.
    const { page, pane } = await open(browser, 1280, "offers", (h) => { h.offers.find((o) => o.id === "o-swap").swap = null; });
    check("a swap that doesn't say what it asks for is left out", !(await page.locator(`${pane} [data-offer="o-swap"]`).count()));
    await page.close();
  }
}
