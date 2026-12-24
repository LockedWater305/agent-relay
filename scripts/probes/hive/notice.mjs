// What BeeZilla noticed in the person's own work, from the bar to the Hive (ask-bar.js, hive-offers.js), on
// the real Talk page in a real browser, by keyboard at three widths: a yes to an offer opens the form and
// sends nothing, and a look tells what came back. When the bar comes is in ask-bar.mjs.
import { audit, openPage, shot } from "../../fixtures/hive-page.mjs";
import { hiveStandIn } from "../../fixtures/hive-stand-in.mjs";

const SIZES = [[1280, 860], [390, 844], [320, 640]];
const BAR = "#bzAsk", FORM = "#bzoForm-skill-box";
const sent = (hive) => hive.log.filter((l) => l.method === "POST" && !/\/preview$/.test(l.path)).map((l) => l.path.replace("/api/buzzy/hive/", "") + " " + JSON.stringify(l.body));
const up = (page) => page.waitForSelector(BAR, { state: "visible", timeout: 8000 });
const good = (a) => !a.missing && a.sideways <= 0 && !a.past.length && a.round === 0 && !a.unnamed.length && !a.small.length;
const focusIn = (page, sel) => page.evaluate((s) => !!document.activeElement && !!document.activeElement.closest(s), sel);
/** Tab until the focus is on the button with these words, then Enter. */
async function byKeys(page, name) {
  for (let i = 0; i < 40; i++) {
    if (await page.evaluate((n) => { const a = document.activeElement; return !!a && a.localName === "button" && (a.getAttribute("aria-label") || a.textContent) === n; }, name)) { await page.keyboard.press("Enter"); return true; }
    await page.keyboard.press("Tab");
  }
  return false;
}
const withIdea = (sort, more = {}) => { const hive = Object.assign(hiveStandIn(), more); hive.notice(sort); return hive; };

async function offerAt(browser, check, width, height) {
  const say = (t) => `${width}: ${t}`;
  const flows = [{ id: "recipe:1", title: "Quickgraph", steps: ["Find the three numbers", "Draw them in two colours"], skill: "infographics" }, { id: "flow:2", title: "Menu maker", steps: ["Read the list"], skill: "menus" }];
  const { page, hive } = await openPage(browser, { width, height, hive: withIdea("offer", { flows }) });
  await up(page);
  check(say("the idea comes in the bar"), (await page.locator(".bzask-line").textContent()).includes("finished several infographics"));
  await page.locator(BAR).getByRole("button", { name: "OK, tell me more" }).focus();
  await page.keyboard.press("Enter");
  await page.locator("#bzAskMore").waitFor({ state: "visible" });
  check(say("OK shows more and sends nothing; the yes says what it does"), sent(hive).length === 0 && await page.locator("#bzAskMore").getByRole("button", { name: "Show me the offer" }).count() === 1);
  check(say("the bar keeps its rules"), good(await audit(page, BAR)), await audit(page, BAR));
  await shot(page, `notice-${width}-offer`);
  check(say("the yes can be reached and pressed by keyboard"), await byKeys(page, "Show me the offer"));
  await page.locator(FORM).waitFor({ state: "visible" });
  await page.waitForFunction((f) => !document.querySelector(f + " .bzo-seen").hidden, FORM);
  const f = await page.evaluate((sel) => {
    const q = (s) => document.querySelector(sel + " " + s);
    return { skill: q("[name=skill]").value, honey: q("[name=honey]").value, days: q("[name=days]").value, flow: q("[name=madeWith]").value, steps: [...document.querySelectorAll(sel + " .bzo-steps li")].map((n) => n.textContent), seen: q(".bzo-seen .bzo-goes").textContent };
  }, FORM);
  check(say("the form is filled in, with what others would see and what it is made with"), JSON.stringify(f) === JSON.stringify({ skill: "infographics", honey: "10", days: "7", flow: "recipe:1", steps: flows[0].steps, seen: "Offers infographics: 10 honey for each, within 7 days." }), f);
  check(say("nothing has gone to the Hive but the answer to the idea"), sent(hive).join() === 'question/nt_offer {"answer":"ok"}', sent(hive));
  await page.waitForTimeout(400);
  check(say("the focus is in the form, and the bar is gone"), await focusIn(page, FORM) && await page.locator(BAR).count() === 0);
  check(say("the form keeps the screen rules"), good(await audit(page, FORM)), await audit(page, FORM));
  await page.locator(FORM + " .bzo-seen").scrollIntoViewIfNeeded();
  await shot(page, `notice-${width}-form`);
  await page.locator(FORM + " [name=honey]").fill("37");
  await page.waitForFunction((s) => /These don't stand out/.test(document.querySelector(s).textContent), FORM + " .bzo-seen");
  check(say("a price that stands out is said while it is typed"), true);
  await page.locator(FORM + " [name=honey]").fill("20");
  await page.waitForFunction((s) => /20 honey/.test(document.querySelector(s).textContent), FORM + " .bzo-seen");
  await page.waitForTimeout(4500);     // the window looks at the Hive every four seconds
  check(say("a new picture of the Hive leaves the form as it is"), await page.locator(FORM + " [name=honey]").inputValue() === "20" && await page.locator(FORM).isVisible());
  await page.locator(FORM + " [name=skill]").selectOption("logos");
  const none = await page.locator(FORM + " [name=madeWith]").inputValue();
  await page.locator(FORM + " [name=skill]").selectOption("infographics");
  check(say("another kind of work doesn't keep the flow that was picked for them"), none === "" && await page.locator(FORM + " [name=madeWith]").inputValue() === "recipe:1", none);
  await page.locator(FORM + " [data-key='skill:send']").focus();
  await page.keyboard.press("Enter");
  await page.locator(".bzo-asks").getByText("Offer infographics on the Hive?").waitFor();
  check(say("sent, it waits for the Hive's own yes"), sent(hive)[1] === 'skills {"skill":"infographics","honey":20,"days":7,"madeWith":"recipe:1"}' && hive.skills[0].state === "asking", sent(hive));
  await page.evaluate(() => document.querySelectorAll('#bzHive [data-key="section:mine"][aria-expanded="false"]').forEach((b) => b.click()));
  check(say("the person sees which flow it is made with"), await page.getByText("Made with your flow \u201cQuickgraph\u201d. Only you see that.").isVisible());
  check(say("no script errors"), page.errors.length === 0, page.errors);
  await page.close();
}

async function lookAt(browser, check, width, height) {
  const say = (t) => `${width}: ${t}`;
  const { page, hive } = await openPage(browser, { width, height, hive: withIdea("look") });
  await up(page);
  await page.locator(BAR).getByRole("button", { name: "OK, tell me more" }).focus();
  await page.keyboard.press("Enter");
  check(say("a look shows the words that go out before the yes"), (await page.locator("#bzAskMore").textContent()).includes("Who offers logos? Asked once") && sent(hive).length === 0);
  check(say("a yes by keyboard"), await byKeys(page, "Yes"));
  await page.locator(".bzask-line", { hasText: "2 offers for logos came back" }).waitFor();
  const bar = page.locator(BAR);
  check(say("what came back is told in the bar, with nothing left to say yes to"), (await page.locator("#bzAskMore").textContent()).includes("lowest price is 18 trial honey") && await bar.getByRole("button", { name: /^(Yes|No|Not today)$/ }).count() === 0 && await focusIn(page, BAR));
  check(say("the bar keeps its rules"), good(await audit(page, BAR)), await audit(page, BAR));
  await shot(page, `notice-${width}-back`);
  await byKeys(page, "See it in the Hive");
  await page.locator('#bzHive [data-offer="o-other"]').first().waitFor({ state: "visible" });
  check(say("and it can be looked at; nothing is taken"), sent(hive).join() === 'question/nt_look {"answer":"ok"}', sent(hive));
  check(say("no script errors"), page.errors.length === 0, page.errors);
  await page.close();
}

/** What the web said is a stranger's text: it is read as letters, and nothing in it is a link, a picture or a script. */
async function webAt(browser, check, width, height) {
  const say = (t) => `${width}: ${t}`;
  const { page, hive } = await openPage(browser, { width, height, hive: withIdea("web") });
  await up(page);
  await page.locator(BAR).getByRole("button", { name: "OK, tell me more" }).focus();
  await page.keyboard.press("Enter");
  check(say("the web: the words that go out are shown before the yes"), (await page.locator("#bzAskMore").textContent()).includes("\u201cfaster ways to make logos\u201d") && sent(hive).length === 0);
  check(say("the web: a yes by keyboard"), await byKeys(page, "Yes"));
  await page.locator(".bzask-line", { hasText: "I searched the web" }).waitFor();
  const seen = await page.evaluate(() => { const m = document.querySelector("#bzAskMore"); return { text: m.textContent, inside: m.querySelectorAll("img, a, script").length, ran: !!window.__ran }; });
  check(say("the web: what came back is only text, whatever is in it"), seen.text.includes("<img src=x") && seen.text.includes("https://logos.example.com/") && seen.inside === 0 && !seen.ran, seen);
  check(say("the web: the bar keeps its rules with a long address in it"), good(await audit(page, BAR)), await audit(page, BAR));
  check(say("the web: one answer went to the server, and no script errors"), sent(hive).join() === 'question/nt_web {"answer":"ok"}' && page.errors.length === 0, [sent(hive), page.errors]);
  await shot(page, `notice-${width}-web`);
  await page.close();
}

/** BeeZilla's own draft in the offer's list: there to pick, with its steps, and never picked for them. */
async function draftIn(browser, check) {
  const draft = { id: "draft:infographics:search,sums", title: "BeeZilla\u2019s draft: How I make infographics", steps: ["Search the web", "Work out the sums", "Finished infographic"], skill: null };
  const { page } = await openPage(browser, { width: 390, height: 844, hive: withIdea("offer", { flows: [draft] }) });
  await up(page);
  await page.locator(BAR).getByRole("button", { name: "OK, tell me more" }).click();
  await page.locator("#bzAskMore").getByRole("button", { name: "Show me the offer" }).click();
  const pick = page.locator(FORM + " [name=madeWith]");
  await pick.waitFor({ state: "visible" });
  check("a draft is in the list and isn't picked for them", await pick.inputValue() === "" && await pick.locator("option", { hasText: draft.title }).count() === 1);
  await pick.selectOption(draft.id);
  check("picked, it shows its steps", (await page.locator(FORM + " .bzo-steps li").allTextContents()).join() === draft.steps.join());
  await page.close();
}

export async function run(browser, check) {
  for (const [w, h] of SIZES) { await offerAt(browser, check, w, h); await lookAt(browser, check, w, h); await webAt(browser, check, w, h); }
  await draftIn(browser, check);

  // The first question: a no and "Not today", and both are only sent when they are pressed.
  for (const [name, answer] of [["No", "no"], ["Not today", "later"]]) {
    const { page, hive } = await openPage(browser, { width: 390, height: 844, hive: withIdea("first") });
    await up(page);
    await page.locator(BAR).getByRole("button", { name: "OK, tell me more" }).click();
    await page.locator("#bzAskMore").getByRole("button", { name, exact: true }).click();
    await page.locator(".bzask-line", { hasText: answer === "no" ? "won\u2019t ask this again" : "another day" }).waitFor();
    check(`the first question: ${name}`, sent(hive).join() === `question/nt_first {"answer":"${answer}"}`, sent(hive));
    await page.close();
  }

  // The yes that was given can be taken back on the Approvals page, by keyboard.
  {
    const { page, hive } = await openPage(browser, { width: 390, height: 844, path: "/buzzy/approvals" });
    const row = page.locator('[data-kind="look_through"]');
    await row.waitFor();
    check("Approvals: no answer yet, a Yes and a No, and nothing in between", await row.getByRole("radio").count() === 2 && await row.locator('[aria-checked="true"]').count() === 0 && (await row.textContent()).includes("hasn\u2019t had your answer yet") && await row.getByRole("button", { name: /More answers|Take it back/ }).count() === 0);
    await row.getByRole("radio", { name: "Yes" }).focus();
    await page.keyboard.press("Enter");
    await row.getByText("Saved. You can change it any time.").waitFor();
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("Enter");
    await row.getByText("Saved. BeeZilla won\u2019t do this.").waitFor();
    const puts = hive.log.filter((l) => l.method === "PUT").map((l) => l.path.split("/").pop() + " " + l.body.answer);
    check("Approvals: yes, then no, by keyboard", puts.join() === "look_through general,look_through never" && await row.getByRole("radio", { name: "No" }).getAttribute("aria-checked") === "true", puts);
    check("Approvals: the row keeps the screen rules", good(await audit(page, '[data-kind="look_through"]')), await audit(page, '[data-kind="look_through"]'));
    await shot(page, "notice-390-approvals");
    await page.close();
  }
}
