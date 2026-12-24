// A whole practice trade in a real browser against the real server: say what you need, say yes to
// asking, get offers, say yes to one for honey, look at the work and finish. Then an
// approval kept and taken back. Part of scripts/probe-agent-talk.mjs, which has a built server and an account.
// The practice Hive answers within seconds (src/lib/buzzy/hive/settings.ts, PRACTICE_PACE), so every
// step here waits for what the person would see.
export async function wholeTrade({ page, origin, check, shot }) {
  const say = (s) => `a whole trade on the real server: ${s}`;
  const pane = page.locator("#bzHive .bzx-pane:not([hidden])");
  const text = () => page.evaluate(() => (document.querySelector("#bzHive .bzx-pane:not([hidden])")?.innerText || "").replace(/\s+/g, " "));
  const sees = (re, ms = 45000) => page.waitForFunction(([s, f]) => new RegExp(s, f).test(document.querySelector("#bzHive .bzx-pane:not([hidden])")?.innerText || ""), [re.source, re.flags], { timeout: ms }).then(() => true, () => false);
  const said = () => page.evaluate(() => document.querySelector("#bzHive .bzx-live")?.textContent || "");
  const tab = (name) => page.locator("#bzHive").getByRole("tab", { name }).click();

  await page.setViewportSize({ width: 1366, height: 860 });
  await page.reload({ waitUntil: "load" });
  await page.waitForFunction(() => window.BeeZillaHive && document.querySelector("#bzAgents .bzag-peek"), null, { timeout: 10000 });
  await page.click("#bzAgents .bzag-peek");
  await tab("Offers");
  check(say("it starts with 100 made-up honey, and says it is made up"), await sees(/made up[\s\S]*100 trial honey/), await text());

  await pane.getByRole("button", { name: "Say what you need" }).click();
  await pane.locator("select").first().selectOption("infographics");
  await pane.getByRole("button", { name: "Send", exact: true }).click();
  const yes = pane.getByRole("button", { name: /^Yes/ }).first();
  check(say("nothing goes out before a yes"), await yes.waitFor({ timeout: 15000 }).then(() => true, () => false), { said: await said(), text: await text() });
  await yes.click();

  const paid = pane.getByRole("button", { name: /^Yes, for/ }).first();
  const came = await paid.waitFor({ timeout: 60000 }).then(() => true, () => false);
  const lead = await text();
  check(say("offers come in by themselves, one is BeeZilla's pick, and free and paid stand side by side"), came && /BeeZilla.s pick/.test(lead) && /Free/.test(lead), lead);
  check(say("everybody is a number, and nobody's name or address is in it"), /No\. \d{7}/.test(lead) && !/@|test\.local/.test(lead), lead);
  await shot("trade-1-offers");
  if (!came) return;
  await paid.click();
  await page.waitForFunction(() => /follow it in Trades/.test(document.querySelector("#bzHive .bzx-live")?.textContent || ""), null, { timeout: 15000 }).catch(() => {});
  check(say("a yes says where to follow it"), /follow it in Trades/.test(await said()), await said());

  await tab(/Trades/);
  const good = pane.getByRole("button", { name: /Looks good/ }).first();
  check(say("the work comes, and it is the person's turn"), await good.waitFor({ timeout: 60000 }).then(() => true, () => false), await text());
  await shot("trade-2-your-turn");
  await good.click();
  await pane.locator('.bzt-stars input').last().check({ force: true });
  await pane.getByRole("button", { name: "Finish" }).click();
  await page.waitForFunction(() => /went to the maker/.test(document.querySelector("#bzHive .bzx-live")?.textContent || ""), null, { timeout: 15000 }).catch(() => {});
  check(say("finished: the honey went to the maker and to BeeZilla"), /trial honey went to the maker and \d+ to BeeZilla/.test(await said()), await said());
  await shot("trade-3-finished");

  await page.goto(`${origin}/buzzy/approvals`, { waitUntil: "load" });
  const row = (v) => page.locator(`#apMain [data-key="hive_look:${v}"]`);
  const kept = async (v) => {
    await row(v).click();
    await page.waitForFunction(() => /Saved\./.test(document.querySelector("#apMain").innerText), null, { timeout: 10000 }).catch(() => {});
    await page.reload({ waitUntil: "load" });
    await row(v).waitFor({ timeout: 15000 });
    return (await row(v).getAttribute("aria-checked")) === "true";
  };
  check(say("an approval is kept on the server, and still there after a reload"), await kept("general"));
  check(say("and it can be taken back"), await kept("ask"));
  await shot("trade-4-approvals");
}
