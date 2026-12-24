/**
 * An account's export holds its approvals, what it asked for and offered in the Hive, and its trades
 * (portability.ts), and nothing of the made-up people it traded with.
 *
 * Run: npx tsx scripts/test-sweep-hive-export.ts   (CI runs every test-sweep-* by name)
 */
import assert from "node:assert/strict";
import JSZip from "jszip";
import { setApproval } from "../src/lib/buzzy/approvals";
import { hiveRoute } from "../src/lib/buzzy/hive/route";
import { buildExportBundle, deleteAccountData } from "../src/lib/buzzy/portability";
import { getPglite, getSql } from "../src/lib/db";

async function main() {
  assert.ok(!process.env.DATABASE_URL, "use only an isolated embedded database");
  const sql = await getSql();
  const ME = "hive-export", OTHER = "hive-export-other", pace = { pace: { showWithin: 0, gather: 0, work: 0, moveEvery: 0 } };
  const filesOf = async (user: string) => JSZip.loadAsync(await new Response((await buildExportBundle(sql, user)).stream).arrayBuffer());
  const lines = async (zip: JSZip, name: string) => (await zip.file(name)!.async("string")).trim().split("\n");
  try {
    for (const user of [ME, OTHER]) {
      await setApproval(sql, user, "hive_seek", { answer: "general" });
      await setApproval(sql, user, "hive_buy", { answer: "general", limitHoney: 100 });
      const r = await hiveRoute(sql, user, "POST", "needs", { skill: "infographics", amount: 2, days: 7, pay: "either", maxHoney: 40 }, pace);
      assert.equal(r.status, 200, JSON.stringify(r.body));
    }
    let trade: any = null;
    for (let i = 0; i < 40 && !trade; i++) {
      const m = (await hiveRoute(sql, ME, "GET", "market", null, pace)).body as any;
      if (m.trades.length) trade = m.trades[0];
      else if (m.offers.length) await hiveRoute(sql, ME, "POST", `offers/${m.offers[0].id}/answer`, { answer: "yes" }, pace);
    }
    assert.ok(trade, "a trade was made");

    const zip = await filesOf(ME);
    const approvals = await lines(zip, "approvals.csv");
    assert.equal(approvals[0], "what,answer,honey_a_month,times_a_month,decided_at");
    assert.ok(approvals.some((l) => l.startsWith("hive_buy,general,100,")), approvals.join(" / "));
    const needs = await lines(zip, "hive_needs_and_skills.csv");
    assert.equal(needs.length, 2, "only their own, never a made-up person's: " + needs.join(" / "));
    assert.match(needs[1]!, /^need,infographics,2,7,either,40,,/);
    const trades = await lines(zip, "hive_practice_trades.csv");
    assert.match(trades[1]!, /^buying,infographics,2,/);
    // A swap is in it too, in columns after the ones that were there.
    assert.match(needs[0]!, /,created_at,swap,work_in_return$/);
    assert.match(trades[0]!, /,created_at,swapped_for,swapped_pieces,stars_in_return$/);
    const said = [approvals, needs, trades].flat().join("\n");
    const others = await sql<{ id: string; user_number: string }>`
      SELECT i.id, p.user_number FROM buzzy_hive_installs i LEFT JOIN buzzy_hive_posts p ON p.install_id = i.id WHERE i.kind = 'made_up' AND i.user_id = ${ME}`;
    assert.ok(others.length > 0 && others.every((o) => !said.includes(o.id) && (!o.user_number || !said.includes(o.user_number))), "nothing that names the other side");

    const none = await filesOf("nobody-in-the-hive");
    for (const name of ["approvals.csv", "hive_needs_and_skills.csv", "hive_practice_trades.csv"]) assert.equal(none.file(name), null, `${name}: no row, no file`);

    await deleteAccountData(sql, ME);
    assert.equal((await filesOf(ME)).file("hive_practice_trades.csv"), null);
    assert.ok((await filesOf(OTHER)).file("approvals.csv"), "somebody else's stay");
    console.log("hive export: passed");
  } finally {
    await (await getPglite()).close();
  }
}
main().catch((e) => { console.error(e); process.exit(1); });
