// The same purchase with the keyboard alone: Tab, arrows, Enter, Space and Esc. The mouse is never used.
import { hiveOn } from "./trade.mjs";

export async function buysByKeyboard({ me, check }) {
  const { page, origin } = me, hive = hiveOn(page), say = (s) => `by keyboard alone: ${s}`;
  const at = () => page.evaluate(() => {
    const n = document.activeElement;
    if (!n || n === document.body) return { name: "", inHive: false };
    const by = (n.getAttribute("aria-labelledby") || "").split(/\s+/).map((i) => document.getElementById(i)?.textContent || "").join(" ").trim();
    return { name: (n.getAttribute("role") === "tabpanel" ? "the view " : "") + (n.getAttribute("aria-label") || by || [...(n.labels || [])].map((l) => l.textContent).join(" ") || n.textContent || "").replace(/\s+/g, " ").trim(), inHive: !!n.closest("#bzHive"), ring: getComputedStyle(n).outlineStyle !== "none" || getComputedStyle(n).boxShadow !== "none" };
  });
  /** Tab (or Shift+Tab) until the focus is on what has this name. */
  const tabTo = async (name, key = "Tab", most = 90) => {
    for (let i = 0; i < most; i++) {
      if (name.test((await at()).name)) return true;
      await page.keyboard.press(key);
    }
    check(say(`Tab reaches ${name}`), false, await at());
    throw new Error(`the keyboard can't reach ${name}`);
  };
  const stays = async (when) => check(say(`the keyboard keeps its place ${when}`), (await at()).inHive, await at());

  await page.goto(`${origin}/buzzy/talk`, { waitUntil: "load" });
  await page.getByRole("button", { name: /Hive/ }).first().waitFor();
  await tabTo(/Hive/);
  await page.keyboard.press("Enter");
  await hive.sees(/made up/);
  await stays("in the window that opened");
  await tabTo(/^Say what you need$/);
  await page.keyboard.press("Enter");
  await hive.pane.getByLabel("Kind of work").first().locator("option", { hasText: /^infographics$/ }).waitFor({ state: "attached" });
  check(say("the form opens with the focus on its first field"), /Kind of work/.test((await at()).name), await at());
  await page.keyboard.type("infog");
  check(say("typing picks the kind of work"), (await hive.pane.getByLabel("Kind of work").first().inputValue()) === "infographics");
  await tabTo(/^Send$/);
  await page.keyboard.press("Enter");
  await hive.has(/^Yes: Can I ask/, 15000);
  await stays("after sending");
  await tabTo(/^Yes: Can I ask/);
  check(say("what has the focus is seen to have it"), (await at()).ring, await at());
  await me.shot("k1-yes");
  await page.keyboard.press("Enter");
  await hive.has(/^Yes, for ◈/);
  await stays("after the yes");
  await tabTo(/^Yes, for ◈/);
  await page.keyboard.press("Enter");
  await hive.sees(/follow it in Trades/, 10000);
  await stays("after buying");
  await tabTo(/^Offers/, "Shift+Tab");
  await page.keyboard.press("ArrowRight");
  check(say("the arrow keys go from Offers to Trades"), await hive.win.getByRole("tab", { name: /^Trades/, selected: true }).isVisible());
  await hive.has(/^Looks good/);
  await tabTo(/^Looks good/);
  await page.keyboard.press("Enter");
  await page.keyboard.press("Space");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  check(say("the stars are picked with the arrows"), await hive.pane.getByRole("radio", { checked: true }).first().getAttribute("value") === "3");
  await tabTo(/^Finish/);
  await page.keyboard.press("Enter");
  check(say("and the trade is finished"), await hive.sees(/trial honey went to the maker/, 10000), await hive.text());
  await stays("after finishing");
  await page.keyboard.press("Escape");
  const last = await at();
  check(say("Esc closes the window and goes back to the Hive's button"), !(await hive.win.isVisible()) && /Hive/.test(last.name), last);
}
