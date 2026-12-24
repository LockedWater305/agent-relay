// The first visit: every step of setup by its own Next, no way past the mode without a pick, Advocate
// and an amount chosen, both still there after a reload, and setup doesn't come back.
export async function setsUp({ me, check, log }) {
  const { page, origin } = me;
  const say = (s) => `setup: ${s}`;
  const where = async () => ((await page.locator("main").innerText()).match(/Step (\d) of 8/) || [])[1];
  const step = (n) => page.getByText(`Step ${n} of 8`, { exact: true }).waitFor();
  const next = page.getByRole("button", { name: "Next", exact: true });

  // A copy with BZ_SETUP_FIRST_VISIT=1 leads somebody new here by itself; without it they open it.
  await page.goto(`${origin}/buzzy/talk`, { waitUntil: "load" });
  const led = new URL(page.url()).pathname === "/buzzy/setup";
  log(led ? "a first visit to Talk leads to setup here" : "BZ_SETUP_FIRST_VISIT is off here, so setup is opened by its address");
  if (!led) await page.goto(`${origin}/buzzy/setup`, { waitUntil: "load" });
  await step(1);
  await me.shot("a1-setup-welcome");
  const titles = [];
  for (let n = 1; n < 7; n++) {
    titles.push(await page.getByRole("heading", { level: 1 }).innerText());
    await next.click();
    await step(n + 1);
  }
  check(say("six steps, each with a title of its own, lead to the mode"), new Set(titles).size === 6 && (await where()) === "7", titles);

  const modes = page.getByRole("radiogroup", { name: "Choose a mode" });
  check(say("three modes, none of them chosen yet"), (await modes.getByRole("radio").count()) === 3 && (await modes.getByRole("radio", { checked: true }).count()) === 0);
  await next.click({ force: true });
  const told = await page.getByText(/Pick a mode first/).first().waitFor({ timeout: 5000 }).then(() => true, () => false);
  check(say("going on without a mode is refused, and says why"), told && (await where()) === "7");
  await page.getByRole("button", { name: /^Step 8 of 8/ }).click();
  await page.waitForTimeout(200);
  check(say("the step after it doesn't let them past either"), (await where()) === "7");
  await me.shot("a2-setup-pick-first");
  await modes.getByRole("radio", { name: /Advocate/ }).click();
  await page.getByText("Saved. Your mode is Advocate.").waitFor();
  await next.click();
  await step(8);
  await page.getByRole("radio", { name: /^7%/ }).click();
  await page.getByText(/^Saved: 7%/).waitFor();
  await me.shot("a3-setup-amount");

  await page.reload({ waitUntil: "load" });
  await step(8);
  check(say("the amount is still there after a reload"), await page.getByRole("radio", { name: /^7%/ }).isChecked());
  await page.getByRole("button", { name: /^Step 7 of 8/ }).click();
  await step(7);
  check(say("and so is the mode"), await modes.getByRole("radio", { name: /Advocate/ }).isChecked());
  await next.click();
  await step(8);
  await page.getByRole("button", { name: "Start with BeeZilla" }).click();
  await page.waitForURL(/\/buzzy\/talk/);
  await page.goto(`${origin}/buzzy/talk`, { waitUntil: "load" });
  const kept = await me.api("/api/buzzy/setup");
  check(say("finished: Talk opens, and setup doesn't come back"), new URL(page.url()).pathname === "/buzzy/talk" && kept.json?.finished === true && kept.json?.level === 7 && kept.json?.mode?.saved === true, { at: page.url(), finished: kept.json?.finished, level: kept.json?.level, mode: kept.json?.mode });
}

/** Somebody who did all that earlier: only what it leaves behind, so a first visit doesn't lead to setup. */
export async function hasSetUp({ me }) {
  await me.page.goto(`${me.origin}/buzzy/setup`, { waitUntil: "load" });
  for (const [path, body] of [["privacy", { mode: "advocate" }], ["setup", { finished: true }]]) {
    const r = await me.api(`/api/buzzy/${path}`, "PUT", body);
    if (r.status !== 200) throw new Error(`${path}: ${r.status} ${JSON.stringify(r.json)}`);
  }
}
