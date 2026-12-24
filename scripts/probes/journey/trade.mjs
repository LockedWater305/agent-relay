// Trades from a person's side: say what is needed, nothing goes out before a yes, offers, one for
// honey, the work, and the honey counted to the last drop. Then the other side: a skill offered,
// somebody wants it, the work is made, honey is earned.
import { hiveOn } from "./person.mjs";

/** Fills in "Say what you need" and sends it. `pay` is the choice as it is written on the form. */
export async function asksFor(hive, kind, { pay = "Free or honey", most = "20" } = {}) {
  await hive.open();
  await hive.tab(/^Offers/);
  await hive.press("Say what you need");
  const form = hive.pane.getByRole("form", { name: "Say what you need" });
  // The list of kinds comes from the server, so wait until this one is in it.
  await form.getByLabel("Kind of work").locator("option", { hasText: new RegExp(`^${kind}$`) }).waitFor({ state: "attached" });
  await form.getByLabel("Kind of work").selectOption(kind);
  await form.getByRole("radio", { name: pay }).check();
  if (pay !== "Free only") await form.getByLabel(/The most honey/).fill(most);
  await form.getByRole("button", { name: "Send", exact: true }).click();
}
export const askYes = (kind) => new RegExp(`^Yes: Can I ask the practice Hive for ${kind}`);

/** The price a "Yes, for ◈ 10" names. */
const priceOf = async (button) => Number((await button.innerText()).replace(/\D/g, ""));

/** Buys one thing for honey and finishes it. Returns what it cost. */
export async function buys({ me, check }) {
  const { page } = me, hive = hiveOn(page);
  const say = (s) => `a trade: ${s}`;
  await page.goto(`${me.origin}/buzzy/talk`, { waitUntil: "load" });
  await hive.open();
  check(say("the window says the people and the honey are made up, and starts with 100"), await hive.sees(/made up/) && (await hive.honey()).have === 100, await hive.text());
  await me.shot("b1-hive-first-look");

  await asksFor(hive, "infographics");
  const asked = await hive.has(askYes("infographics"), 15000);
  const words = await hive.text();
  check(say("it hasn't gone out: it waits for a yes, with the exact words"), asked && /What would go out, word for word Looking for infographics: 1 infographic, within 7 days/.test(words) && /hasn’t gone out yet/.test(words), words);
  await page.waitForTimeout(1500);
  const before = await me.api("/api/buzzy/hive/market");
  check(say("so before the yes nobody else can see it, and nobody has answered"), before.json.needs.length === 1 && before.json.needs[0].state === "asking" && before.json.offers.length === 0, before.json.needs);
  await me.shot("b2-waits-for-yes");
  await hive.press(askYes("infographics"));

  const came = await hive.has(/^Yes, for ◈/);
  const offers = await hive.text();
  await me.shot("b3-offers");
  check(say("offers come in: free and for honey side by side, with BeeZilla's pick and her reason"), came && /BeeZilla’s pick/.test(offers) && /\bFree\b/.test(offers) && /Best offer for infographics [A-Z][^.]+\./.test(offers), offers);
  check(say("each paid one says what BeeZilla keeps"), /◈ \d+[^◈]*?\d+ to the maker, \d+ to BeeZilla/.test(offers), offers);
  check(say("everybody is a number, and the person's address is nowhere"), /No\. \d{7}/.test(offers) && !/test\.local/.test(offers), offers);
  if (!came) return 0;
  const yes = hive.pane.getByRole("button", { name: /^Yes, for ◈/ }).first(), price = await priceOf(yes);
  await yes.click();
  check(say("a yes says where to follow it"), await hive.sees(/follow it in Trades/, 10000));
  await hive.tab(/^Trades/);
  const adds = async (when) => {
    const h = await hive.honey(), done = when === "paid" ? price : 0;
    check(say(`the honey adds up, ${when}: ${h.have} to use + ${h.aside} set aside + ${done} paid = 100`), h.have + h.aside + done === 100, h);
    return h;
  };
  await adds("agreed");
  check(say("the work comes, and it is their turn"), await hive.has(/^Looks good/), await hive.text());
  await me.shot("b4-the-work");
  const held = await adds("set aside");
  check(say("while they look at it, its price is set aside"), held.aside === price, { held, price });
  await hive.press(/^Looks good/);
  await hive.pane.getByRole("radio", { name: /^4\b/ }).check({ force: true });
  await hive.press("Finish");
  check(say("finished: it says how much went to the maker and to BeeZilla"), await hive.sees(/\d+ trial honey went to the maker/, 10000), await hive.text());
  await hive.sees(/Finished \(1\)/, 10000);
  await adds("paid");
  await hive.press("Where it came from and went");
  await hive.sees(/To start with/, 8000);
  const lines = (await me.api("/api/buzzy/hive/honey")).json;
  check(say("the lines say that it was paid, not that it is still set aside"), /Paid for a trade/.test(await hive.text()) && !/Set aside for a trade/.test(await hive.text()), await hive.text());
  check(say("and every line of it ends at what they have"), lines.lines.reduce((n, l) => n + l.delta, 0) === lines.honey && lines.lines[0].after === lines.honey && lines.held === 0, lines);
  await me.shot("b5-finished");
  return price;
}

async function offersSkill(hive, kind, honey) {
  await hive.tab(/^Offers/);
  await hive.press("Offer something you’re good at");
  const form = hive.pane.getByRole("form", { name: /good at/ });
  await form.getByLabel("Kind of work").locator("option", { hasText: new RegExp(`^${kind}$`) }).waitFor({ state: "attached" });
  await form.getByLabel("Kind of work").selectOption(kind);
  await form.getByLabel(/Honey for each one/).fill(String(honey));
  await form.getByRole("button", { name: "Send", exact: true }).click();
}

/**
 * Offers three things they're good at for honey. Three, because a made-up buyer may well pick somebody
 * cheaper, and the next one comes a while later. The first is approved from now on, so the other two go
 * out by themselves.
 */
export async function offersSkills({ me, check }) {
  const hive = hiveOn(me.page), say = (s) => `earning: ${s}`;
  await hive.open();
  await offersSkill(hive, "logos", 5);
  const offer = /^Yes: .*logos/;
  check(say("their offer waits for a yes too, with the exact words"), await hive.has(offer, 15000) && /word for word [^.]*logo/i.test(await hive.text()), await hive.text());
  await me.shot("c1-skill-waits");
  await hive.press(/^Approve this kind from now on: .*logos/);
  await hive.press(/^Approve$/);
  await hive.sees(/from now on for this kind/, 10000);
  for (const kind of ["infographics", "icons"]) {
    await offersSkill(hive, kind, 5);
    check(say(`approved from now on, ${kind} go out without another question`), await hive.sees(/It’s on the Hive now\./, 10000), await hive.text());
  }
}

/** Somebody picks one of them: they say yes, do the work, hand it over and are paid. */
export async function earns({ me, check }) {
  const { page } = me, hive = hiveOn(page), say = (s) => `earning: ${s}`;
  const paid = async () => (await me.api("/api/buzzy/hive/honey")).json.lines.find((l) => l.why === "Earned");
  await page.goto(`${me.origin}/buzzy/talk`, { waitUntil: "load" });
  await hive.open();
  await hive.tab(/^Trades/);
  const wanted = /^Yes: /;
  const came = await hive.has(wanted, 90000), words = await hive.text();
  check(say("somebody wants one, and that waits for a yes, with its risk and what they'd get"), came && /Risk \d+ of 10/.test(words) && /You get \d+ trial honey/.test(words), words);
  const get = Number(/You get (\d+) trial honey/.exec(words)?.[1]);
  await me.shot("c2-somebody-wants-it");
  await hive.press(wanted);
  check(say("they do the work and hand it over"), await hive.has(/^Hand it over/, 15000), await hive.text());
  await me.shot("c3-hand-it-over");
  await hive.press(/^Hand it over/);
  check(say("it says whose turn it is"), await hive.sees(/their turn to look at it/, 8000), await hive.text());
  let line;
  for (const end = Date.now() + 40000; !(line = await paid()) && Date.now() < end;) await page.waitForTimeout(500);
  check(say("the buyer is happy with it, and they get what they were told"), line?.delta === get, { line, get });
  await hive.unfold("Where it came from and went");
  check(say("the window shows it"), await hive.sees(new RegExp(`Earned .{0,20}\\+${get}\\b`), 10000), await hive.text());
  await me.shot("c4-earned");
}

export { hiveOn };
