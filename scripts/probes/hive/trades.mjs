// The Hive window's Trades (public/buzzy/hive-trades.js) in a real browser, at 1280, 390 and 320 wide, with
// the made-up Hive: what shows, every answer a trade can take and the request it makes, the keyboard alone,
// Esc and X, Lockdown, and a request that fails. Run by whoever imports it: run(browser, check).
import { audit, openPage, shot } from "../../fixtures/hive-page.mjs";

const PANE = '[data-hive-view="trades"]';
const key = (k) => `${PANE} [data-key="${k}"]`;
const writes = (hive) => hive.log.filter((l) => l.method !== "GET");
// Fails the next answer, not the look the window takes every few seconds, which could come first.
function failNextWrite(hive, error) {
  const real = hive.handle;
  hive.handle = (method, path, body) => { if (method !== "GET") { hive.failNext = { status: 500, code: "failed", error }; hive.handle = real; } return real(method, path, body); };
}
const buying = (id, state, more = {}) => ({ id, side: "buying", who: "3300412", skill: "logos", title: "Trade " + id, honey: 10, split: { maker: 8, platform: 2 }, state, paused: false, turn: state === "delivered" ? "you" : "them", days: 2, delivery: null, why: null, stars: null, ...more });

async function openTrades(browser, width, prepare, mode) {
  const { page, hive } = await openPage(browser, { width, height: width < 700 ? 780 : 860, mode });
  if (prepare) prepare(hive);
  await page.evaluate(() => window.BeeZillaHive.open({ view: "trades" }));
  await page.waitForSelector("#bzHive");
  if (mode !== "lockdown") await page.waitForSelector(`${PANE} [data-key="fold:honey"]`);
  return { page, hive };
}
const live = (page, text) => page.waitForFunction((t) => (document.querySelector("#bzHive .bzx-live") || {}).textContent.includes(t), text).then(() => true, () => false);
const gone = (page, sel) => page.waitForSelector(sel, { state: "detached" }).then(() => true, () => false);
const focused = (page) => page.evaluate(() => (document.activeElement && document.activeElement.getAttribute("data-key")) || "");
async function clean(page, check, name) {
  const a = await audit(page, "#bzHive");
  check(`${name}: nothing past the edge, round, unnamed or too small to press`, a.sideways <= 0 && !a.past.length && a.round === 0 && !a.flat.length && !a.unnamed.length && !a.small.length, a);
  const cut = await page.evaluate((s) => [...document.querySelectorAll(`${s} button, ${s} .bzt-steps > li, ${s} .bzt-pick`)].filter((n) => n.offsetWidth && n.scrollWidth > n.clientWidth + 1).map((n) => n.textContent), PANE);
  check(`${name}: no label runs out of its control`, !cut.length, cut);
}

export async function run(browser, check) {
  for (const width of [1280, 390, 320]) {
    const at = (t) => `trades ${width}: ${t}`;
    {
      const { page, hive } = await openTrades(browser, width, (h) => h.trades.push(buying("t-way", "making"), buying("t-pause", "making", { side: "selling", turn: "you", paused: true })));
      const first = await page.evaluate((s) => ({
        heads: [...document.querySelectorAll(s + " h3")].map((n) => n.textContent),
        cards: [...document.querySelectorAll(s + " .bzt-card h4")].map((n) => n.textContent), ways: document.querySelectorAll(s + " .bzt-way").length,
        folded: [...document.querySelectorAll(s + " .bzt-body")].every((n) => n.hidden),
        now: [...document.querySelectorAll(s + " .bzt-steps [aria-current=step]")].map((n) => n.textContent),
      }), PANE);
      check(at("your turn, under way, finished, what she did and the honey, in that order"), first.heads.join("/") === "Your turn/Under way/Finished (1)/What BeeZilla did for you (1)/Your honey", first);
      check(at("an ask on a trade and its trade are one card"), first.cards.length === 2 && first.cards.includes("Make a menu for No. 4120077?") && !first.cards.includes("One menu"), first.cards);
      check(at("six things at most at first, the rest folded"), first.cards.length + first.ways + 3 <= 6 && first.folded, first);
      check(at("the step row says where the trade is"), first.now.join() === "Being made", first.now);
      const accent = await page.evaluate((s) => { const c = (n) => getComputedStyle(n).backgroundColor, l = [...document.querySelectorAll(s + " .bzt-steps > li")]; return { now: c(l[1]), rest: [c(l[0]), c(l[2]), c(l[3])] }; }, PANE);
      check(at("only the step it is at wears the accent"), !accent.rest.includes(accent.now), accent);
      const said = await page.locator(PANE).innerText();
      check(at("the risk, the split and the trial wording show"), /Risk 8 of 10/.test(said) && /10 to the maker, 2 to BeeZilla/.test(said) && /made up/.test(said), said);
      check(at("an install number never shows"), !hive.trades.some((t) => t.install && said.includes(t.install)), said);
      await clean(page, check, at("the first view"));
      await shot(page, `trades-${width}-first`);

      await page.click(key("more:way"));
      check(at("a paused trade says why it waits"), /Paused while Lockdown is on/.test(await page.locator(PANE).innerText()));
      await page.click(key("fold:ended"));
      await page.click(key("fold:notes"));
      check(at("the link to what she may do"), (await page.getAttribute(key("approvals"), "href")) === "/buzzy/approvals");
      await page.click(key("fold:honey"));
      await page.waitForSelector("#bzt-body-honey li");
      check(at("the honey lines are asked for and shown"), hive.log.some((l) => l.path === "/api/buzzy/hive/honey") && /Set aside for a logo/.test(await page.locator("#bzt-body-honey").innerText()));
      await clean(page, check, at("everything unfolded"));
      await shot(page, `trades-${width}-unfolded`);

      // Looks good: a rating is asked for, and a failed request loses nothing.
      await page.click(key("t-buy:good"));
      await page.click(key("t-buy:finish"));
      check(at("finishing without a rating asks for one and sends nothing"), (await live(page, "Pick a number")) && !writes(hive).length, writes(hive));
      await page.locator(key("stars:t-buy:4")).check();
      await clean(page, check, at("the rating"));
      await shot(page, `trades-${width}-good`);
      failNextWrite(hive, "That didn\u2019t go through.");
      await page.click(key("t-buy:finish"));
      check(at("a failed request says so and keeps the rating"), (await live(page, "That didn\u2019t go through.")) && (await page.locator(key("stars:t-buy:4")).isChecked()), writes(hive));
      await page.click(key("t-buy:finish"));
      await gone(page, key("t-buy:good"));
      const last = writes(hive).at(-1);
      check(at("looks good sends the rating"), last && last.path.endsWith("/trades/t-buy/accept") && last.body.stars === 4, last);
      check(at("it says where the honey went"), await live(page, "went to the maker"));

      // The ask on a trade, then the hand-over.
      await page.click(key("ask:a-work:yes"));
      await page.waitForSelector(key("t-sell:deliver"));
      check(at("yes answers the ask"), writes(hive).at(-1).path.endsWith("/asks/a-work") && writes(hive).at(-1).body.answer === "yes", writes(hive).at(-1));
      await page.click(key("t-sell:deliver"));
      await gone(page, key("t-sell:deliver"));
      check(at("hand it over delivers"), writes(hive).at(-1).path.endsWith("/trades/t-sell/deliver"), writes(hive).at(-1));
      check(at("what was unfolded stays unfolded after a repaint"), (await page.locator("#bzt-body-ended li").count()) >= 2);
      check(at("no script errors"), !page.errors.length, page.errors);
      await page.close();
    }
    {
      // Send it back, then skip the rating, with several waiting.
      const { page, hive } = await openTrades(browser, width, (h) => { h.asks = h.asks.filter((a) => !a.tradeId); h.trades = ["a", "b", "c", "d", "e"].map((x) => buying("t-" + x, "delivered", { delivery: { title: "Piece " + x, pieces: 1, note: "" } })); });
      const shown = await page.locator(`${PANE} .bzt-card`).count();
      check(at("a long list is cut short"), shown < 5 && (await page.locator(key("more:turn")).innerText()) === `Show ${5 - shown} more`, shown);
      await page.click(key("more:turn"));
      check(at("and opens whole"), (await page.locator(`${PANE} .bzt-card`).count()) === 5 && (await page.getAttribute(key("more:turn"), "aria-expanded")) === "true");
      await page.click(key("t-a:back"));
      await page.locator(key("why:t-a:not_good_enough")).check();
      await clean(page, check, at("the reasons"));
      await shot(page, `trades-${width}-back`);
      await page.click(key("t-a:sendback"));
      await gone(page, key("t-a:back"));
      check(at("send it back sends the reason"), writes(hive).at(-1).path.endsWith("/trades/t-a/return") && writes(hive).at(-1).body.reason === "not_good_enough", writes(hive).at(-1));
      await page.click(key("t-b:good"));
      await page.click(key("t-b:skip"));
      await gone(page, key("t-b:good"));
      check(at("skip finishes without a rating"), writes(hive).at(-1).path.endsWith("/trades/t-b/accept") && !("stars" in writes(hive).at(-1).body), writes(hive).at(-1));
      await page.click("#bzHive .bzh-x");
      check(at("X closes the window"), await gone(page, "#bzHive"));
      await page.close();
    }
    {
      // The keyboard alone.
      const { page, hive } = await openTrades(browser, width);
      await page.focus("#bzxTab-trades");
      const reach = async (k) => { for (let i = 0; i < 40 && (await focused(page)) !== k; i++) await page.keyboard.press("Tab"); return (await focused(page)) === k; };
      check(at("Tab reaches Looks good"), await reach("t-buy:good"));
      await page.keyboard.press("Enter");
      check(at("focus goes to the rating"), (await focused(page)) === "stars:t-buy:1", await focused(page));
      await page.keyboard.press("Escape");
      check(at("Esc closes the question first, not the window"), (await page.locator(".bzt-panel").count()) === 0 && (await page.locator("#bzHive").count()) === 1 && (await focused(page)) === "t-buy:good", await focused(page));
      await page.keyboard.press("Enter");
      await page.keyboard.press("ArrowRight");
      await page.keyboard.press("ArrowRight");
      check(at("the arrow keys pick a rating"), await page.locator(key("stars:t-buy:3")).isChecked());
      check(at("Tab reaches Finish"), await reach("t-buy:finish"));
      await page.keyboard.press("Enter");
      await gone(page, key("t-buy:good"));
      check(at("the keyboard's rating is sent"), writes(hive).at(-1)?.body?.stars === 3, writes(hive));
      check(at("focus stays in the window"), await page.evaluate(() => document.querySelector("#bzHive").contains(document.activeElement)));
      await page.keyboard.press("Escape");
      check(at("Esc closes the window"), await gone(page, "#bzHive"));
      await page.close();
    }
    {
      const { page, hive } = await openTrades(browser, width, (h) => { h.trades = []; h.asks = []; h.notes = []; });
      const said = await page.locator(PANE).innerText();
      check(at("with nothing there: one friendly line and the honey"), /Nothing here yet/.test(said) && (await page.locator(`${PANE} h3`).allInnerTexts()).join() === "Your honey", said);
      await clean(page, check, at("with nothing there"));
      await shot(page, `trades-${width}-empty`);
      // Lockdown while it is open: gone at once, and nothing more is asked about the Hive.
      hive.locked = true;
      await page.evaluate(() => { localStorage.setItem("bz.privacy", "lockdown"); window.dispatchEvent(new CustomEvent("bz:privacy", { detail: { mode: "lockdown" } })); });
      const n = hive.log.length;
      await page.waitForTimeout(4600);
      check(at("Lockdown while it is open empties the view"), (await page.locator(`${PANE} *`).count()) === 0 && !(await page.locator(PANE).isVisible()));
      check(at("and asks nothing more about the Hive"), hive.log.length === n, hive.log.slice(n));
      await page.close();
    }
    {
      const { page, hive } = await openTrades(browser, width, null, "lockdown");
      await page.waitForTimeout(500);
      check(at("opened in Lockdown nothing of the Hive shows"), (await page.locator("#bzHive .bzt-part").count()) === 0 && /Lockdown is on/.test(await page.locator("#bzHive").innerText()));
      check(at("opened in Lockdown nothing about the Hive is asked"), !hive.log.some((l) => l.path.startsWith("/api/buzzy/hive")), hive.log);
      await shot(page, `trades-${width}-lockdown`);
      await page.close();
    }
  }
}
