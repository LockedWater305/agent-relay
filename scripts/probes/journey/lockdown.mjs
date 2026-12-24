// Lockdown in the middle of a trade. From that moment every request and every row is counted: nothing
// goes to the Hive, the trade stands still, a tab and another device that were already open can't act
// either, and approvals say they are paused. Back in Advocate the trade goes on; what was withdrawn
// stays withdrawn.
import { allApprovals } from "./approvals.mjs";
import { personAt, toHive } from "./person.mjs";
import { asksFor, askYes, hiveOn } from "./trade.mjs";

// What a person's rows in the Hive are, when the server under test lets the probe look
// (BZ_PROBE_SQL: an address that takes { text } and answers { rows }). Without it the server's own
// answers are compared, before and after.
const SQL = process.env.BZ_PROBE_SQL || "";
async function rowsOf(userId) {
  if (!SQL) return null;
  const ask = async (text, params) => {
    const r = await (await fetch(SQL, { method: "POST", body: JSON.stringify({ text, params }) })).json();
    if (r.error) throw new Error(r.error);
    return r.rows;
  };
  const out = {};
  for (const { t } of await ask("SELECT table_name AS t FROM information_schema.tables WHERE table_schema = 'public' AND (table_name LIKE 'buzzy_hive_%' OR table_name = 'buzzy_approvals')")) {
    const [r] = await ask(`SELECT count(*)::int AS n, md5(coalesce(string_agg(x::text, '|' ORDER BY x::text), '')) AS sum FROM ${t} x WHERE strpos(x::text, $1) > 0`, [userId]);
    out[t] = `${r.n} ${r.sum}`;
  }
  return out;
}

/** Changes the mode the way a person does: the sign at the foot of the page, then Settings. */
export async function choosesMode(page, mode) {
  const sign = page.getByRole("button", { name: /^Mode: / });
  await sign.click();
  const saved = page.waitForResponse((r) => r.url().endsWith("/api/buzzy/privacy") && r.request().method() === "PUT");
  await page.getByRole("radio", { name: new RegExp(`^${mode}`) }).click();
  const r = await saved;
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: new RegExp(`^Mode: ${mode}`) }).waitFor();
  return r.status();
}

export async function locksDown({ browser, me, cookie, check, log }) {
  const { page, origin } = me, hive = hiveOn(page), say = (s) => `Lockdown in the middle of a trade: ${s}`;
  const market = async (on = me) => (await on.api("/api/buzzy/hive/market")).json;
  await page.goto(`${origin}/buzzy/talk`, { waitUntil: "load" });

  // A trade both sides said yes to, one more thing that waits for a yes, and two places left open.
  await asksFor(hive, "posters", { pay: "Honey only" });
  await hive.has(askYes("posters"), 15000);
  await hive.press(askYes("posters"));
  const buy = hive.pane.getByRole("button", { name: /^Yes, for ◈ .*1 poster/ }).first();
  await buy.waitFor({ timeout: 45000 });
  await buy.click();
  await hive.sees(/follow it in Trades/, 10000);
  await asksFor(hive, "headlines");
  await hive.has(askYes("headlines"), 15000);
  const tab = await me.tab(), tabHive = hiveOn(tab);
  const device = await personAt(browser, { origin, cookie, name: "other-device" }), devHive = hiveOn(device.page);
  for (const [p, h] of [[tab, tabHive], [device.page, devHive]]) {
    await p.goto(`${origin}/buzzy/talk`, { waitUntil: "load" });
    await h.open();
    await h.tab(/^Offers/);
    await h.has(askYes("headlines"), 15000);
  }
  const open = (m) => m.trades.find((t) => t.title === "1 poster");
  let before = await market();
  for (const end = Date.now() + 15000; !["making", "delivered"].includes(open(before)?.state) && Date.now() < end;) {
    await page.waitForTimeout(200);
    before = await market();
  }
  const held = before.held;
  check(say("the trade is under way and its honey is set aside"), held > 0 && ["making", "delivered"].includes(open(before)?.state), before.trades);
  const userId = SQL ? (await me.api("/api/auth/get-session")).json.user.id : "";

  // Settings takes the Hive window's place at the side, so the window is opened again after each change.
  const change = async (mode) => { if (me.narrow) await hive.win.getByRole("button", { name: "Close the Hive" }).click(); return choosesMode(page, mode); };
  const status = await change("Lockdown");
  const since = Date.now(), rows = await rowsOf(userId);
  check(say("switched on from Settings"), status === 200, status);
  await hive.open();
  check(say("the window says so, and shows no offers, no trades and no honey"), await hive.sees(/Lockdown is on, so nothing goes to the Hive/, 8000) && !/◈|poster/.test(await hive.text()) && (await hive.win.getByRole("tab").filter({ visible: true }).count()) === 0, await hive.text());
  await me.shot("e1-lockdown");

  // The other tab of this browser, at once, and the other device, whose page doesn't know yet.
  const press = async (h) => { const b = h.pane.getByRole("button", { name: askYes("headlines") }).first(); if (await b.isVisible().catch(() => false)) await b.click({ timeout: 3000 }).catch(() => {}); };
  await press(tabHive);
  await press(devHive);
  await me.shot("e2-other-tab", tab);
  await device.shot("e3-pressed");
  check(say("the tab that was already open says it too, by itself"), await tabHive.sees(/Lockdown is on, so nothing goes to the Hive/, 10000) && !(await tabHive.has(/^Yes/, 300)), await tabHive.text());
const gone = await devHive.pane.getByRole("button", { name: /^Yes/ }).first().waitFor({ state: "hidden", timeout: 10000 }).then(() => true, () => false);
  check(say("and so does the other device, which was told why its yes didn't count"), gone && await devHive.sees(/Lockdown is on/, 1000), await devHive.text());

  const sign = (p) => p.getByRole("button", { name: /^Mode: Lockdown/ }).waitFor({ timeout: 8000 }).then(() => true, () => false);
  check(say("the sign beside the gear says Lockdown in both, too"), await sign(tab) && await sign(device.page));

  // Every door that writes, knocked on directly.
  const doors = [["needs", { skill: "logos" }], ["skills", { skill: "logos", honey: 5 }], ["look", { skill: "logos" }], ...before.asks.map((a) => [`asks/${a.id}`, { answer: "yes" }]), ...before.asks.map((a) => [`question/${a.id}`, { answer: "ok" }]),
    ...before.offers.map((o) => [`offers/${o.id}/answer`, { answer: "yes" }]), ...before.needs.map((n) => [`needs/${n.id}/stop`, {}]), ...["accept", "return", "deliver"].map((s) => [`trades/${open(before).id}/${s}`, s === "return" ? { reason: "too_late" } : {}])];
  const got = [];
  for (const [path, body] of doors) got.push([path.split("/")[0], (await device.api(`/api/buzzy/hive/${path}`, "POST", body)).json?.code]);
  check(say(`every one of ${doors.length} ways to act on the Hive is refused, and says why`), got.every((g) => g[1] === "lockdown"), got);

  await page.waitForTimeout(6000); // longer than an open window waits between two looks
  const went = me.requests.filter((r) => r.at >= since && toHive(r));
  check(say("nothing was sent to the Hive from either tab of this browser"), went.every((r) => r.method === "GET"), went);
  check(say("and nothing about trading was asked for either"), !went.some((r) => r.path !== "/api/buzzy/hive"), went.map((r) => r.path));
  if (rows) {
    const now = await rowsOf(userId);
    check(say("not one row of theirs was added, changed or taken away since"), JSON.stringify(now) === JSON.stringify(rows), Object.keys(now).filter((k) => now[k] !== rows[k]).map((k) => [k, rows[k], now[k]]));
  } else log("rows aren't counted here (BZ_PROBE_SQL is not set): the server's own answers are compared instead");
  const locked = await market();
  check(say("the server shows an empty Hive that says why"), locked.locked === true && !locked.trades.length && !locked.offers.length && !locked.needs.length && locked.honey === 0, locked);

  await tab.goto(`${origin}/buzzy/approvals`, { waitUntil: "load" });
  await allApprovals(tab);
  await tab.getByRole("heading", { name: "Buy with honey" }).waitFor();
  check(say("Approvals says they are paused"), /Lockdown is on/.test(await tab.getByRole("status").filter({ hasText: /Lockdown/ }).first().innerText().catch(() => "")) && /paused/i.test(await tab.locator("main").first().innerText()), (await tab.locator("main").first().innerText()).slice(0, 400));
  await me.shot("e4-approvals-paused", tab);

  // And back.
  await change("Advocate");
  await hive.open();
  await hive.tab(/^Trades/);
  check(say("back in Advocate the same trade goes on, with its honey still set aside"), await hive.has(/^Looks good: 1 poster/, 30000) && (await hive.honey()).aside === held, await hive.text());
  await me.shot("e5-goes-on");
  await hive.press(/^Looks good: 1 poster/);
  await hive.press("Skip rating");
  check(say("and can be finished"), await hive.sees(/trial honey went to the maker/, 10000), await hive.text());
  const after = await market();
  check(say("what was withdrawn stays withdrawn: no need, no skill and no question came back"), !after.needs.some((n) => n.mine && ["open", "asking"].includes(n.state)) && !after.skills.some((s) => s.state !== "stopped") && !after.asks.length && !after.offers.some((o) => o.state === "waiting"), { needs: after.needs, skills: after.skills, asks: after.asks });
  check(say("no page errors on the other device"), !device.problems.length, device.problems);
  await tab.close();
  await device.context.close();
}
