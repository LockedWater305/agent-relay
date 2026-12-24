// BeeZilla speaks first: one question in a bar at the top. OK only shows more, X puts it away and it
// comes back from her face, No is a no, and only Yes is a yes.
import { asksFor, hiveOn } from "./trade.mjs";

export async function answersTheBar({ me, check }) {
  const { page, origin } = me, hive = hiveOn(page), say = (s) => `the question bar: ${s}`;
  const bar = page.getByRole("region", { name: "BeeZilla asks" }), sent = () => me.requests.filter((r) => r.method === "POST" && /\/hive\/(question|asks)\//.test(r.path)).length;
  const asks = async (kind) => {
    await page.goto(`${origin}/buzzy/talk`, { waitUntil: "load" });
    await asksFor(hive, kind, { pay: "Free only" });
    await hive.has(new RegExp(`^Yes: .*${kind}`), 15000);
    await hive.win.getByRole("button", { name: "Close the Hive" }).click();
    await bar.waitFor({ timeout: 20000 });
  };
  const state = async (kind) => { const m = (await me.api("/api/buzzy/hive/market")).json; return m.needs.find((n) => n.mine && n.skillName === kind)?.state; };

  await asks("jingles");
  const line = await bar.innerText();
  check(say("with the window closed she asks at the top, in one line"), /Can I ask the practice Hive for jingles\?/.test(line), line);
  await me.shot("g1-bar");
  const had = sent();
  await bar.getByRole("button", { name: "OK, tell me more" }).click();
  check(say("OK shows the question in full and agrees to nothing"), await bar.getByText(/Looking for jingles/).isVisible() && await bar.getByRole("button", { name: "Yes", exact: true }).isVisible() && sent() === had && (await state("jingles")) === "asking", await bar.innerText());
  await me.shot("g2-ok");
  await bar.getByRole("button", { name: "Put it away for now" }).click();
  await bar.waitFor({ state: "detached" });
  const face = page.getByRole("button", { name: "1 question from BeeZilla" }).filter({ visible: true }).first();
  check(say("put away it leaves 1 question with BeeZilla, and nothing was answered"), await face.waitFor({ timeout: 5000 }).then(() => true, () => false) && sent() === had, sent());
  await me.shot("g3-put-away");
  await page.reload({ waitUntil: "load" });
  await face.waitFor();
  await page.waitForTimeout(2500);
  check(say("a reload doesn't push it back in their face"), !(await bar.isVisible()));
  await face.click();
  await bar.waitFor();
  check(say("a press on it brings the question back at once"), /Can I ask the practice Hive for jingles\?/.test(await bar.innerText()), await bar.innerText());
  await bar.getByRole("button", { name: "OK, tell me more" }).click();
  await bar.getByRole("button", { name: "Yes", exact: true }).click();
  await bar.getByText(/Thank you/).waitFor();
  check(say("Yes in there is the yes"), (await state("jingles")) !== "asking" && sent() === had + 1, { state: await state("jingles"), sent: sent() - had });

  await asks("3D models");
  await bar.getByRole("button", { name: "No", exact: true }).click();
  await bar.getByText(/Thank you/).waitFor();
  check(say("No is a no: it is taken back and nothing went out"), (await state("3D models")) === "stopped", await state("3D models"));
}
