/**
 * A made-up buyer picked somebody else's offer (tellPassedOver in src/lib/buzzy/hive/move.ts): the person
 * hears it in one plain line, once a day at most for each kind of work, with a reason only when it is true
 * and without a number in it.
 *
 * Run: npx tsx scripts/test-sweep-hive-passed-over.ts   (CI runs every test-sweep-* by name)
 */
import assert from "node:assert/strict";
import { ratedHigher } from "../src/lib/buzzy/hive/blend";
import { CATALOGUE } from "../src/lib/buzzy/hive/catalogue";
import { passedOver } from "../src/lib/buzzy/hive/words";
import { freshDb, PRACTICE, Person, steps, together, type Row } from "./hive-kit";

const { db, run, sql } = await freshDb();
const { ok, end } = steps();
let n = 0;
const START = "A made-up buyer looked at your offer for logos and picked another one.";

const installOf = async (p: Person) => (await run("SELECT id FROM buzzy_hive_installs WHERE user_id = $1 AND kind = 'person'", [p.id]))[0]!.id as string;
const notes = async (p: Person) => (await run("SELECT line FROM buzzy_hive_notes WHERE user_id = $1 ORDER BY id", [p.id])).map((r) => r.line as string);

/** One made-up buyer who wants a logo, with these offers in. The best one goes by price, as they care about honey. */
interface Terms { honey: number; rating?: string; give?: boolean; days?: number }
async function buyerPicks(me: Person, mine: Terms, other: Terms, matters = "honey", skill = "logos"): Promise<Row> {
  await me.market();
  const id = ++n, hive = me.o.hive!;
  await run("INSERT INTO buzzy_hive_installs (id, user_id, hive, kind, seat) VALUES ($1, $3, $4, 'made_up', $5), ($2, $3, $4, 'made_up', $6)", [`buyer${id}`, `maker${id}`, me.id, hive, id * 2, id * 2 + 1]);
  await run("INSERT INTO buzzy_hive_purses (install_id, user_id, balance) VALUES ($1, $3, 500), ($2, $3, 500)", [`buyer${id}`, `maker${id}`, me.id]);
  await run(`INSERT INTO buzzy_hive_posts (id, user_id, hive, install_id, kind, skill, user_number, install_number, days, matters, swap, give_skill, state, slot, shown_at, ends_at)
    VALUES ($1, $2, $3, $4, 'need', $5, '1', '2', 30, $6, $7, $8, 'open', 1, now(), now() + interval '5 days')`,
    [`need${id}`, me.id, hive, `buyer${id}`, skill, matters, mine.give || other.give ? "also" : null, mine.give || other.give ? "icons" : null]);
  const from = await installOf(me);
  for (const [who, install, t] of [["mine", from, mine], ["other", `maker${id}`, other]] as const) {
    await run(`INSERT INTO buzzy_hive_offers (id, user_id, hive, need_id, from_install, to_install, skill, user_number, install_number, honey, days, record, give_skill, give_amount, give_days, give_worth)
      VALUES ($1, $2, $3, $4, $5, $6, $7, '3', '4', $8, $9, $10::jsonb, $11, $12, $13, $14)`,
      [`${who}${id}`, me.id, hive, `need${id}`, install, `buyer${id}`, skill, t.honey, t.days ?? 7,
        t.rating ? JSON.stringify({ delivered: "20 or more", rating: t.rating }) : null, t.give ? "icons" : null, t.give ? 1 : null, t.give ? 7 : null, t.give ? 5 : null]);
  }
  await me.market();
  const took = (await run("SELECT from_install FROM buzzy_hive_offers WHERE need_id = $1 AND state = 'yes'", [`need${id}`]))[0];
  assert.ok(took, "the buyer picked one");
  return { mine: took.from_install === from };
}
const alone = () => new Person(sql, together(`passed-${++n}`));

await ok("picked is somebody who asked for less: told in one line that says so", async () => {
  const p = alone();
  assert.equal((await buyerPicks(p, { honey: 50 }, { honey: 10 })).mine, false);
  assert.deepEqual(await notes(p), [`${START} The other one asked for less.`]);
  assert.equal((await p.market()).notes[0]!.line, (await notes(p))[0], "and it's in the window's list");
});
await ok("once a day for each kind of work, whatever the reason", async () => {
  const p = alone();
  for (let i = 0; i < 3; i++) await buyerPicks(p, { honey: 50 + i }, { honey: 10 });
  await buyerPicks(p, { honey: 50, rating: "above 3" }, { honey: 10, rating: "above 4.5" });
  assert.equal((await notes(p)).length, 1);
  await buyerPicks(p, { honey: 50 }, { honey: 10 }, "honey", "icons");
  assert.equal((await notes(p)).length, 2, "another kind of work is told by itself");
  await run("UPDATE buzzy_hive_notes SET created_at = now() - interval '25 hours' WHERE user_id = $1", [p.id]);
  await buyerPicks(p, { honey: 50 }, { honey: 10 });
  assert.equal((await notes(p)).length, 3);
});
await ok("rated higher, both, or no reason: only what both offers showed", async () => {
  const cases: [Terms, Terms, string, string][] = [
    [{ honey: 10, rating: "above 3" }, { honey: 10, rating: "above 4.5" }, "best", " The other one is rated higher."],
    [{ honey: 50, rating: "above 3" }, { honey: 10, rating: "above 4" }, "honey", " The other one asked for less, and is rated higher."],
    [{ honey: 50, rating: "above 4.5" }, { honey: 10, rating: "above 4" }, "honey", " The other one asked for less."],
    [{ honey: 10, days: 14 }, { honey: 10, days: 1 }, "time", ""],
    [{ honey: 10, days: 14 }, { honey: 10, days: 1, rating: "above 4.5" }, "time", ""],
  ];
  for (const [mine, other, matters, why] of cases) {
    const p = alone();
    assert.equal((await buyerPicks(p, mine, other, matters)).mine, false, JSON.stringify(other));
    assert.deepEqual(await notes(p), [START + why], "somebody new isn't called worse rated");
  }
});
await ok("work in return and honey can't be laid side by side, so no reason is given", async () => {
  const p = alone();
  const got = await buyerPicks(p, { honey: 50, days: 30 }, { honey: 0, give: true, days: 1 }, "time");
  assert.equal(got.mine, false);
  assert.deepEqual(await notes(p), [START]);
});
await ok("whoever is picked hears nothing of this", async () => {
  const p = alone();
  assert.equal((await buyerPicks(p, { honey: 10 }, { honey: 50 })).mine, true);
  assert.ok(!(await notes(p)).some((l) => /picked another/.test(l)));
});
await ok("no number, name or id in any of it", async () => {
  for (const l of (await run("SELECT line FROM buzzy_hive_notes WHERE line LIKE 'A made-up buyer%'")).map((r) => r.line as string)) assert.doesNotMatch(l, /\d|buyer\d|maker\d|person-/);
  for (const k of CATALOGUE) assert.equal(passedOver(k).replace(k.name, "logos"), START);
  assert.ok(ratedHigher({ delivered: "", rating: "above 3" }, { delivered: "", rating: "3 or below" }));
  assert.ok(!ratedHigher({ delivered: "", rating: "above 3" }, null) && !ratedHigher(null, { delivered: "", rating: "above 3" }));
});
await ok("in the practice Hive as it is: a dear offer hears it sooner or later, and never twice in a day", async () => {
  const p = new Person(sql, PRACTICE);
  const s = await p.post("skills", { skill: "logos", honey: 50, days: 7 });
  if (s.ask) await p.post(`asks/${s.ask.id}`, { answer: "yes" });
  for (let i = 0; i < 60 && !(await notes(p)).some((l) => l.startsWith(START)); i++) {
    await p.market();
    // A made-up buyer wants something once at a time and six times a day: another day comes.
    await run("UPDATE buzzy_hive_posts SET created_at = created_at - interval '1 day' WHERE hive = $1 AND kind = 'need'", [`practice:${p.id}`]);
    await run("UPDATE buzzy_hive_asks SET state = 'gone' WHERE user_id = $1 AND state = 'waiting'", [p.id]);
    await run("UPDATE buzzy_hive_trades SET state = 'called_off' WHERE hive = $1 AND state IN ('agreeing', 'making', 'delivered')", [`practice:${p.id}`]);
  }
  assert.equal((await notes(p)).filter((l) => l.startsWith(START)).length, 1);
});
await end(db);
