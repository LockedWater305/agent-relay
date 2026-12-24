// One kind approved from now on, with a monthly honey limit: the next purchase goes by itself, the limit
// holds, and once the approval is taken back BeeZilla asks again.
import { asksFor, askYes, hiveOn } from "./trade.mjs";

const NEEDS = ["logos", "slide decks", "infographics", "translations"];

/** The page shows the six safest kinds first; the rest is one press away. */
export async function allApprovals(page) { await page.getByRole("button", { name: /^Show \d+ more$/ }).click(); }

export async function approvesAKind({ me, check }) {
  const { page, origin } = me, hive = hiveOn(page), say = (s) => `approving a kind: ${s}`;
  const market = async () => (await me.api("/api/buzzy/hive/market")).json;
  const buying = async () => (await me.api("/api/buzzy/approvals")).json.items.find((i) => i.id === "hive_buy");
  const bought = (m) => m.trades.filter((t) => t.side === "buying").length;
  const need = async (kind) => { await asksFor(hive, kind, { pay: "Honey only" }); await hive.has(askYes(kind), 15000); await hive.press(askYes(kind)); };
  const until = async (test, ms = 45000) => {
    for (const end = Date.now() + ms; ;) {
      const m = await market();
      if (test(m) || Date.now() > end) return m;
      await page.waitForTimeout(400);
    }
  };

  // Approved where the first offer is, with the amount that goes with it.
  await need(NEEDS[0]);
  const always = /^Approve this kind from now on: 1 logo/;
  await hive.has(always);
  await hive.press(always);
  const most = hive.pane.getByLabel("At most this much honey a month");
  check(say("it asks how much a month before it says yes"), await most.isVisible() && /buys with trial honey within this amount a month/.test(await hive.text()), await hive.text());
  await most.fill("45");
  await me.shot("d1-from-now-on");
  await hive.press(/^Approve$/);
  await hive.sees(/from now on for this kind/, 10000);
  const one = await buying();
  check(say("kept, and this purchase counts towards the month"), one.answer === "general" && one.limit.honey === 45 && one.limit.usedHoney > 0, one);

  // The second one goes by itself.
  let had = bought(await market());
  await need(NEEDS[1]);
  const two = await until((m) => bought(m) > had);
  check(say("a second purchase goes by itself, without a question"), bought(two) === had + 1 && !two.asks.some((a) => a.category === "hive_buy"), two.asks);
  await hive.tab(/^Trades/);
  await hive.press(/^What BeeZilla did for you/);
  check(say("and she says so afterwards"), await hive.sees(/Agreed to buy slide decks from a made-up maker for \d+ trial honey/, 8000), await hive.text());
  await me.shot("d2-she-did-it");

  // The limit: set to exactly what is used, so not one more drop goes without a question.
  const row = page.getByRole("listitem").filter({ has: page.getByRole("heading", { name: "Buy with honey" }) });
  const openApprovals = async () => { await page.goto(`${origin}/buzzy/approvals`, { waitUntil: "load" }); await allApprovals(page); await row.waitFor(); };
  await openApprovals();
  const used = (await buying()).limit.usedHoney;
  check(say("Approvals shows what was used of the limit"), new RegExp(`${used} of 45 used this month`).test(await row.innerText()), await row.innerText());
  await row.getByLabel(/The most honey a month/).fill(String(used));
  await row.getByRole("button", { name: /^Save the monthly limit/ }).click();
  await row.getByText(new RegExp(`Saved. At most ${used} honey a month`)).waitFor();
  await me.shot("d3-approvals");
  const back = async () => { await page.goto(`${origin}/buzzy/talk`, { waitUntil: "load" }); await hive.open(); };
  await back();
  had = bought(await market());
  await need(NEEDS[2]);
  const three = await until((m) => bought(m) > had || m.asks.some((a) => a.category === "hive_buy"));
  check(say("over the limit nothing is bought: BeeZilla asks"), bought(three) === had && three.asks.some((a) => a.category === "hive_buy") && (await buying()).limit.usedHoney === used, { trades: bought(three), asks: three.asks });
  await hive.tab(/^Offers/);
  await hive.has(/^No: 1 infographic/);
  await hive.unfold("Yours on the Hive");
  await hive.press(/^Stop : Looking for infographics/);
  await hive.sees(/isn’t on the Hive any more/, 8000);

  // Room again, and then taken back: it is the taking back that makes her ask.
  await openApprovals();
  await row.getByLabel(/The most honey a month/).fill("500");
  await row.getByRole("button", { name: /^Save the monthly limit/ }).click();
  await row.getByText(/Saved. At most 500 honey a month/).waitFor();
  await row.getByRole("radio", { name: "Ask each time" }).click();
  await row.getByText(/Saved. BeeZilla asks you each time/).waitFor();
  await me.shot("d4-taken-back");
  await back();
  had = bought(await market());
  await need(NEEDS[3]);
  const four = await until((m) => bought(m) > had || m.asks.some((a) => a.category === "hive_buy"));
  check(say("taken back, the next one asks again"), bought(four) === had && four.asks.some((a) => a.category === "hive_buy"), { trades: bought(four), asks: four.asks });
}
