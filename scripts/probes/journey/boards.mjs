// One board shared by link after its own yes, read by somebody who isn't signed in, stopped, shared
// again, and stopped for good by Lockdown. Then a conversation deleted.
import { choosesMode } from "./lockdown.mjs";
import { personAt } from "./person.mjs";

/** Says something to BeeZilla and waits for the stand-in model's answer to it. */
async function talks(page, words) {
  await page.getByRole("textbox", { name: "What would you like to make?" }).or(page.locator("#chatInput")).first().fill(words);
  await page.keyboard.press("Enter");
  await page.waitForFunction((w) => [...document.querySelectorAll("#chatMessages .bubble:not(.me):not(.streaming)")].some((b) => b.innerText.includes(w)), words, { timeout: 30000 });
}

export async function sharesABoard({ browser, me, check }) {
  const { page, origin } = me, say = (s) => `sharing one board: ${s}`;
  const other = "Which herbs grow well in the shade?", mine = "Which bread keeps the longest?";
  await page.goto(`${origin}/buzzy/talk`, { waitUntil: "load" });
  await talks(page, other);
  await page.goto(`${origin}/buzzy/talk`, { waitUntil: "load" }); // every visit starts a new conversation
  await talks(page, mine);
  const see = page.getByRole("button", { name: "See the Idea Board" });
  const shareButton = page.getByRole("button", { name: "Share this board", exact: true });
  if (!(await shareButton.isVisible().catch(() => false))) await see.click();
  const strip = page.getByRole("dialog", { name: "Share this board" }), ask = page.getByRole("dialog", { name: /page|shared/i });
  await shareButton.click();
  await strip.getByRole("tab", { name: /^By link/ }).click();
  await strip.getByText("By link: Off").waitFor();
  await me.shot("f1-share-strip");
  await strip.getByRole("button", { name: "Share by link" }).click();
  const yes = ask.getByRole("button", { name: "Yes, share this page" });
  await yes.waitFor();
  const words = await ask.innerText();
  check(say("it says first who can read it and what goes in the copy"), /anyone who has the link/.test(words) && /A copy of this goes public/.test(words) && /Left out/.test(words), words);
  const before = await me.api("/api/buzzy/board-shares?board=" + encodeURIComponent(await page.evaluate(() => window.bzTabSession())));
  check(say("nothing is shared before the yes"), !me.requests.some((r) => r.method === "POST" && /-shares/.test(r.path)) && before.json.choices.every((c) => !c.on), before.json);
  await me.shot("f2-asks-first");
  await yes.click();
  const link = ask.getByRole("textbox", { name: "The shared link" });
  await link.waitFor();
  const url = await link.inputValue();
  await me.shot("f3-shared");

  const stranger = await personAt(browser, { origin, name: "stranger" });
  const opens = async () => {
    const r = await stranger.page.goto(url.replace(/^https?:\/\/[^/]+/, origin), { waitUntil: "load" });
    return { status: r.status(), text: await stranger.page.locator("body").innerText() };
  };
  let seen = await opens();
  await stranger.shot("f4-what-they-see");
  check(say("somebody signed out sees that board"), seen.status === 200 && seen.text.includes(mine), seen);
  check(say("and nothing else: not the other conversation, no address, no way into the account"), !seen.text.includes(other) && !/test\.local/.test(await stranger.page.content()) && (await stranger.page.getByRole("link", { name: /Library|Memory|Account|Honey/ }).count()) === 0, seen.text.slice(0, 600));
  const theirs = await Promise.all(["sessions", "hive/market", "board-shares/with-me", "memory"].map(async (p) => (await stranger.context.request.get(`${origin}/api/buzzy/${p}`)).status()));
  check(say("the account behind it stays shut to them"), theirs.every((s) => s === 401), theirs);

  await ask.getByRole("button", { name: "Stop sharing" }).click();
  await page.getByRole("heading", { name: "No longer shared" }).waitFor();
  seen = await opens();
  check(say("stopped, the link is dead"), seen.status >= 400 && !seen.text.includes(mine), seen);
  await stranger.shot("f5-dead-link");
  await ask.getByRole("button", { name: "Close" }).last().click();

  await strip.getByRole("button", { name: "Share by link" }).click();
  await yes.click();
  await link.waitFor();
  const again = await link.inputValue();
  const visit = async () => { const r = await stranger.page.goto(again.replace(/^https?:\/\/[^/]+/, origin), { waitUntil: "load" }); return { status: r.status(), text: await stranger.page.locator("body").innerText() }; };
  check(say("shared again after another yes, it opens"), (await visit()).text.includes(mine), again);
  await ask.getByRole("button", { name: "Close" }).last().click();
  await choosesMode(page, "Lockdown");
  seen = await visit();
  check(say("Lockdown kills the link at once"), seen.status >= 400 && !seen.text.includes(mine), seen);
  await strip.getByText(/Lockdown is on, so boards can't be shared/).waitFor({ timeout: 8000 }).catch(() => {});
  check(say("and the board says why it can't be shared"), /Lockdown is on, so boards can't be shared/.test(await strip.innerText()), await strip.innerText());
  await me.shot("f6-lockdown");
  await choosesMode(page, "Advocate");
  seen = await visit();
  check(say("back in Advocate it is still off"), seen.status >= 400 && !seen.text.includes(mine), seen);
  await strip.getByRole("button", { name: "Share by link" }).waitFor({ timeout: 8000 }).catch(() => {});
  const now = await strip.innerText();
  check(say("and the board says it stays off until a new yes, and no longer speaks of Lockdown"), /stays off until you say yes again/.test(now) && /Share by link/.test(now) && !/Lockdown is on/.test(now), now);
  await me.shot("f7-still-off");
  await stranger.context.close();
}

export async function deletesOne({ me, check }) {
  const { page, origin } = me, say = (s) => `deleting a conversation: ${s}`;
  await page.goto(`${origin}/buzzy/talk`, { waitUntil: "load" });
  const list = async () => (await me.api("/api/buzzy/sessions")).json.sessions;
  let had = await list();
  if (had.length < 2) { await talks(page, "How long do eggs keep?"); await page.goto(`${origin}/buzzy/talk`, { waitUntil: "load" }); await talks(page, "Which tea has no caffeine?"); had = await list(); }
  await page.getByRole("tab", { name: "History" }).click();
  const bins = page.getByRole("button", { name: /^Delete/ });
  await bins.first().waitFor();
  check(say("each conversation in History has its own bin"), (await bins.count()) >= had.length, { bins: await bins.count(), had: had.length });
  await me.shot("h1-history");
  await bins.first().click();
  const sure = page.locator("#bzPane .bz-del-ask");
  await sure.waitFor();
  const words = await sure.innerText();
  check(say("it asks first and says what goes and what stays"), /goes|deleted/i.test(words) && (await list()).length === had.length, words);
  await me.shot("h2-asks");
  await sure.getByRole("button", { name: /^Delete/ }).click();
  await page.getByText(/^Deleted: /).waitFor();
  const left = await list(), gone = had.filter((s) => !left.some((x) => x.id === s.id));
  check(say("that one is gone and the others are still there"), left.length === had.length - 1 && gone.length === 1, { had: had.length, left: left.length });
  const read = await me.api("/api/buzzy/transcript?sessionId=" + gone[0].id);
  check(say("its words can't be read any more"), !(read.json?.messages ?? []).length, read);
  await page.reload({ waitUntil: "load" });
  await page.getByRole("tab", { name: "History" }).click();
  await bins.first().waitFor();
  check(say("and it stays gone after a reload"), (await list()).length === had.length - 1);
}
