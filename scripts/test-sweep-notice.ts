/**
 * What BeeZilla notices in a person's own work and brings up (src/lib/buzzy/notice.ts), against the real
 * routes on a real database with every migration: nothing before the yes, nothing in Lockdown, private
 * conversations never count, one idea at a time and three a day, a no is final, nothing like a profile is
 * kept, and nothing goes to the Hive without the Hive's own yes.
 *
 * Run: npx tsx scripts/test-sweep-notice.ts   (CI runs every test-sweep-* by name)
 */
import { PGlite } from "@electric-sql/pglite";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import vm from "node:vm";
import { approvalsRoute } from "../src/lib/buzzy/approvals";
import { saveBoardRecipe } from "../src/lib/buzzy/boardRecipes";
import { hiveRoute } from "../src/lib/buzzy/hive/route";
import { FIRST_QUESTION, IDEAS_A_DAY, ideasIn, type Piece } from "../src/lib/buzzy/notice";
import { setMode } from "../src/lib/buzzy/openBoards";
import { putSetup } from "../src/lib/buzzy/setup";
import type { Sql } from "../src/lib/db";

let pass = 0, fail = 0;
const ok = async (name: string, fn: () => Promise<void> | void) => {
  try { await fn(); pass++; console.log(`  ok   ${name}`); }
  catch (e) { fail++; console.log(`  FAIL ${name}: ${(e as Error).stack}`); }
};
const db = new PGlite();
const read = (f: string) => readFileSync(f, "utf8");
for (const f of readdirSync("migrations").filter((n) => n.endsWith(".sql")).sort()) await db.exec(read("migrations/" + f));
const run = (text: string, params: unknown[]) => db.query(text, params).then((r) => r.rows as Record<string, any>[]);
const asked: string[] = [];
const sql = ((strings: TemplateStringsArray, ...values: unknown[]) => {
  let text = "";
  strings.forEach((s, i) => { text += s + (i < values.length ? "$" + (i + 1) : ""); });
  asked.push(text);
  return run(text, values);
}) as unknown as Sql;
(sql as unknown as { query: unknown }).query = (text: string, params?: unknown[]) => { asked.push(text); return run(text, params ?? []); };
const pace = { pace: { showWithin: 0, gather: 0, work: 0, moveEvery: 0 } };

const hive = async (user: string, method: string, rest: string, body: unknown = null) => (await hiveRoute(sql, user, method, rest, body, pace)) as { status: number; body: any };
const question = async (user: string) => (await hive(user, "GET", "question")).body.question;
const answer = (user: string, id: string, say: string) => hive(user, "POST", `question/${id}`, { answer: say });
const count = async (table: string, user: string) => Number((await run(`SELECT count(*)::int AS n FROM ${table} WHERE user_id = $1`, [user]))[0]!.n);
const approve = (user: string, category: string, say: string) => approvalsRoute(sql, user, "PUT", category, { answer: say });

let n = 0;
/** One conversation: its title, what was asked, and the files BeeZilla finished in it. */
async function talk(user: string, title: string, says: string[], files: { name?: string; kind?: string; contentType?: string }[] = []): Promise<string> {
  const id = `s_${++n}`;
  await run("INSERT INTO buzzy_sessions (id, user_id, title) VALUES ($1, $2, $3)", [id, user, title]);
  for (const s of says) await run("INSERT INTO buzzy_chat_messages (user_id, session_id, role, content) VALUES ($1, $2, 'user', $3)", [user, id, s]);
  if (files.length) {
    const artifacts = files.map((f) => ({ kind: "image", name: "picture.png", contentType: "image/png", bytes: 10, ...f, url: `/api/buzzy/assets/${++n}` }));
    await run("INSERT INTO buzzy_turn_log (user_id, session_id, artifacts) VALUES ($1, $2, $3::jsonb)", [user, id, JSON.stringify(artifacts)]);
  }
  return id;
}
/** Three finished infographics in three work conversations. */
async function maker(user: string, what = "infographic") {
  for (const topic of ["Bakery sales", "Delivery times", "Shop opening hours"]) {
    await talk(user, `${topic} ${what}`, [`Make a ${what} about ${topic.toLowerCase()} for the shop`], [{ name: `${what}.png` }]);
  }
}
/** As if some time had gone by and something new was said. */
const later = (user: string) => run("UPDATE buzzy_notice SET looked_at = now() - interval '1 hour' WHERE user_id = $1", [user]);
const nextDay = (user: string) => run("UPDATE buzzy_notice SET looked_at = now() - interval '1 day', raised_on = raised_on - 1 WHERE user_id = $1", [user]);

console.log("\nWhat BeeZilla notices\n");

// ── the rules, without a database ──
const piece = (t: string, name = "picture.png", more: Partial<Piece> = {}): Piece => ({ talk: t, url: `/f/${++n}`, name, kind: "image", type: "image/png", ...more });
const talks = (...list: [string, string, string[]][]) => list.map(([id, title, says]) => ({ id, title, asked: says }));

await ok("three finished pieces of a kind, from more than one conversation, is something they make", () => {
  const t = talks(["a", "Bakery logo", []], ["b", "Cafe logo", []]);
  assert.deepEqual(ideasIn(t, [piece("a"), piece("a"), piece("b")]), [{ sort: "offer", skill: "logos" }], "the title says what the picture is");
  assert.deepEqual(ideasIn(t, [piece("a"), piece("b")]), [], "two are too few");
  assert.deepEqual(ideasIn(t, Array.from({ length: 10 }, () => piece("a"))), [], "ten tries at one logo");
  const same = piece("a");
  assert.deepEqual(ideasIn(t, [same, same, piece("b")]), [], "one file is one piece");
});
await ok("a file's own name or type comes before the title, and two kinds at once count for none", () => {
  const t = talks(["a", "Bakery logo", []], ["b", "Cafe logo", []]);
  const sheet = { kind: "document", type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" };
  assert.deepEqual(ideasIn(t, [piece("a", "costs.xlsx", sheet), piece("a", "stock.xlsx", sheet), piece("b", "hours.xlsx", sheet)]), [{ sort: "offer", skill: "sheets" }]);
  assert.deepEqual(ideasIn(t, [piece("a", "letter.docx", { kind: "document", type: "" }), piece("a", "plan.docx", { kind: "document", type: "" }), piece("b", "note.docx", { kind: "document", type: "" })]), [], "a letter in a logo conversation is no logo");
  const both = talks(["a", "Logo and poster", []], ["b", "Poster with logo", []]);
  assert.deepEqual(ideasIn(both, [piece("a"), piece("a"), piece("b")]), []);
});
await ok("asking for the same kind in three conversations is often; without a few finished pieces nothing is said", () => {
  const says = ["Can you translate this page?", "Translate the menu"];
  const t = talks(["a", "Shop page", says], ["b", "Flyer text", says], ["c", "Sign", says]);
  const three = [piece("a", "x.png"), piece("b", "y.png"), piece("c", "z.png")];
  assert.deepEqual(ideasIn(t, three), [{ sort: "look", skill: "translation" }]);
  assert.deepEqual(ideasIn(t, three.slice(1)), []);
  assert.deepEqual(ideasIn(t.slice(1), three), [], "twice in one conversation is once");
});
await ok("what they make is said first, and a kind is never both", () => {
  const says = ["Make an infographic", "Translate this"];
  const t = talks(["a", "Sales infographic", says], ["b", "Hours infographic", says], ["c", "Prices infographic", says]);
  assert.deepEqual(ideasIn(t, [piece("a"), piece("b"), piece("c")]), [{ sort: "offer", skill: "infographics" }, { sort: "look", skill: "translation" }]);
});

// ── the yes, once ──
await ok("somebody who already uses BeeZilla is asked once, and until the yes no word of theirs is read", async () => {
  await maker("ann");
  asked.length = 0;
  const q = await question("ann");
  assert.deepEqual([q.id, q.kind, q.offerId], [FIRST_QUESTION, "permission", null]);
  assert.match(q.line, /^May I look through your work/);
  assert.match(q.detail, /looks personal is left out first, though I can miss something/, "no more is promised than is true");
  assert.ok(!asked.some((t) => /buzzy_chat_messages|buzzy_turn_log|buzzy_whiteboards|buzzy_papers|buzzy_board_recipes|buzzy_graphs/.test(t)), "nothing was looked through");
  assert.equal(await count("buzzy_notice_ideas", "ann"), 0);
  assert.equal((await answer("ann", q.id, "later")).status, 200);
  assert.equal(await question("ann"), null, "not today");
  await run("UPDATE buzzy_notice SET later_until = now() - interval '1 minute' WHERE user_id = 'ann'", []);
  assert.equal((await question("ann")).id, FIRST_QUESTION);
  assert.equal((await answer("ann", q.id, "ok")).status, 200);
  assert.equal((await answer("ann", q.id, "no")).body.code, "already_answered", "the first answer counts");
  assert.equal((await question("ann")).kind, "permission");
  assert.notEqual((await question("ann")).id, FIRST_QUESTION);
});
await ok("a no is a no: not asked again, nothing looked through; the Approvals page shows it and can change it", async () => {
  await maker("ben");
  await answer("ben", (await question("ben")).id, "no");
  asked.length = 0;
  assert.equal(await question("ben"), null);
  assert.ok(!asked.some((t) => /buzzy_chat_messages|buzzy_turn_log/.test(t)));
  const item = ((await approvalsRoute(sql, "ben", "GET", "", null)).body.items as any[]).find((i) => i.id === "look_through");
  assert.deepEqual([item.answer, item.yesOrNo, item.here, !!item.decidedAt], ["never", true, true, true]);
  assert.equal((await approve("ben", "look_through", "general")).status, 200);
  assert.match((await question("ben")).line, /infographics/);
  await approve("ben", "look_through", "never");
  assert.equal(await count("buzzy_notice_ideas", "ben"), 0, "a no takes away what was noticed");
  assert.equal(await question("ben"), null);
});
await ok("somebody new isn't asked, and neither is somebody in the middle of setup", async () => {
  await talk("new", "Bakery logo", ["A logo"]);
  assert.equal(await question("new"), null);
  await putSetup(sql, "halfway", { step: "privacy" }, {});
  await run("UPDATE buzzy_setup SET created_at = now() - interval '1 day' WHERE user_id = 'halfway'", []);
  await maker("halfway");
  assert.equal(await question("halfway"), null, "their mode isn't chosen yet");
});
await ok("Advocate picked on setup's own page is the yes; picked anywhere else, or by default, it isn't", async () => {
  await putSetup(sql, "sue", { step: "mode" }, {});
  await setMode(sql, "sue", { mode: "advocate" }, {});
  await maker("sue");
  assert.match((await question("sue")).line, /infographics/, "not asked twice");
  await maker("sal");
  await setMode(sql, "sal", { mode: "lockdown" }, {});
  await setMode(sql, "sal", { mode: "advocate" }, {});
  assert.equal((await question("sal")).id, FIRST_QUESTION);
  await maker("sid");
  await approve("sid", "look_through", "never");
  await putSetup(sql, "sid", { step: "mode" }, {});
  await setMode(sql, "sid", { mode: "advocate" }, {});
  assert.equal(await question("sid"), null, "a no from before stays");
});
await ok("Lockdown: never asked, nothing looked through, and what waited is gone for good", async () => {
  await maker("lou");
  await setMode(sql, "lou", { mode: "lockdown" }, {});
  asked.length = 0;
  assert.equal((await hive("lou", "GET", "question")).body.question, null);
  assert.ok(!asked.some((t) => /buzzy_chat_messages|buzzy_turn_log|buzzy_notice_ideas \(/.test(t)));
  assert.equal((await answer("lou", FIRST_QUESTION, "ok")).body.code, "lockdown");
  await setMode(sql, "lou", { mode: "advocate" }, {});
  await approve("lou", "look_through", "general");
  const q = await question("lou");
  assert.equal(await count("buzzy_notice_ideas", "lou"), 1);
  await setMode(sql, "lou", { mode: "lockdown" }, {});
  assert.equal(await count("buzzy_notice_ideas", "lou"), 0);
  await setMode(sql, "lou", { mode: "advocate" }, {});
  assert.equal((await answer("lou", q.id, "ok")).body.code, "already_answered");
});

// ── what counts ──
await ok("a private conversation never counts, whatever was made in it", async () => {
  await approve("pia", "look_through", "general");
  await talk("pia", "Clinic infographic", ["Make an infographic about my chemo and my blood tests"], [{ name: "infographic.png" }, { name: "infographic-2.png" }]);
  await talk("pia", "Bakery infographic", ["Make an infographic about bakery sales"], [{ name: "infographic.png" }]);
  await talk("pia", "Shop infographic", ["Make an infographic about shop hours"], [{ name: "infographic.png" }]);
  assert.equal(await question("pia"), null, "two that count, two that don't");
  await talk("pia", "Delivery infographic", ["Make an infographic about delivery times for the shop"], [{ name: "infographic.png" }]);
  await later("pia");
  assert.match((await question("pia")).line, /infographics/);
});
await ok("an upload is not something BeeZilla finished", async () => {
  await approve("una", "look_through", "general");
  for (let i = 0; i < 4; i++) {
    const s = await talk("una", "Bakery logo", ["Here is our bakery logo"]);
    await run("INSERT INTO buzzy_assets (user_id, sha256, filename, rel_path, content_type, bytes, body, session_id) VALUES ('una', $1, 'logo.png', 'logo.png', 'image/png', 1, 'x', $2)", [`u${i}`, s]);
  }
  assert.equal(await question("una"), null);
});
await ok("nothing like a profile: one line with a kind of work, and no words, numbers or conversations in it", async () => {
  await maker("kim");
  await approve("kim", "look_through", "general");
  await question("kim");
  const [row] = await run("SELECT * FROM buzzy_notice_ideas WHERE user_id = 'kim'", []);
  assert.deepEqual(Object.keys(row!).sort(), ["created_at", "id", "later_until", "offer_id", "says", "skill", "sort", "user_id"]);
  assert.deepEqual([row!.sort, row!.skill, row!.says], ["offer", "infographics", null], "it says something only for a draft or after a web search (test-sweep-notice-more.ts)");
  assert.equal(await count("buzzy_notice_said", "kim"), 0);
  assert.deepEqual(Object.keys((await run("SELECT * FROM buzzy_notice WHERE user_id = 'kim'", []))[0]!).sort(), ["later_until", "looked_at", "raised", "raised_on", "searched_at", "user_id"]);
  const words = (await run("SELECT table_name, column_name, data_type FROM information_schema.columns WHERE table_name LIKE 'buzzy_notice%' AND data_type IN ('jsonb', 'json', 'ARRAY')", []));
  assert.deepEqual(words, []);
});

// ── one at a time ──
await ok("one idea waits at a time, also with two windows, and nothing new without new work", async () => {
  await maker("max");
  await maker("max", "logo");
  await approve("max", "look_through", "general");
  const [a, b] = await Promise.all([question("max"), question("max")]);
  const q = a ?? b;
  assert.ok(q && (!a || !b || a.id === b.id));
  assert.equal(await count("buzzy_notice_ideas", "max"), 1);
  await answer("max", q.id, "later");
  await later("max");
  assert.equal(await question("max"), null, "put off, and nothing else in its place");
  await run("UPDATE buzzy_notice_ideas SET later_until = now() - interval '1 minute' WHERE user_id = 'max'", []);
  assert.equal((await question("max")).id, q.id);
  await answer("max", q.id, "no");
  assert.equal(await question("max"), null, "not one after the other");
  await run("UPDATE buzzy_notice SET looked_at = now() - interval '1 hour' WHERE user_id = 'max'", []);
  await run("UPDATE buzzy_sessions SET updated_at = now() - interval '2 hours' WHERE user_id = 'max'", []);
  assert.equal(await question("max"), null, "nothing was said since");
  await talk("max", "Something new", ["A new thing for the shop"]);
  assert.ok(await question("max"));
});
await ok("three a day, and a no is final for that kind", async () => {
  for (const what of ["infographic", "logo", "poster", "icon"]) await maker("tom", what);
  await approve("tom", "look_through", "general");
  const seen: string[] = [];
  for (let i = 0; i < 5; i++) {
    const q = await question("tom");
    if (q) { seen.push(q.line); assert.equal((await answer("tom", q.id, "no")).status, 200); }
    await later("tom");
    await talk("tom", `More ${i}`, ["Another thing for the shop"]);
  }
  assert.equal(seen.length, IDEAS_A_DAY);
  assert.equal(new Set(seen).size, IDEAS_A_DAY, seen.join(" / "));
  await nextDay("tom");
  const fourth = await question("tom");
  assert.ok(fourth && !seen.includes(fourth.line));
  await answer("tom", fourth.id, "no");
  for (let day = 0; day < 40; day += 10) {
    await run("UPDATE buzzy_notice_said SET said_at = said_at - interval '10 days' WHERE user_id = 'tom'", []);
    await nextDay("tom");
    assert.equal(await question("tom"), null);
  }
  assert.equal(await count("buzzy_notice_ideas", "tom"), 0);
});
await ok("an idea nobody answers is deleted after 30 days, also when only somebody else looks", async () => {
  await maker("eve");
  await approve("eve", "look_through", "general");
  assert.ok(await question("eve"));
  await run("UPDATE buzzy_notice_ideas SET created_at = now() - interval '31 days' WHERE user_id = 'eve'", []);
  await question("ann");
  assert.equal(await count("buzzy_notice_ideas", "eve"), 0);
});
await ok("in Open nothing is brought up", async () => {
  await maker("oli");
  await approve("oli", "look_through", "general");
  await setMode(sql, "oli", { mode: "open", confirm: true }, {});
  assert.equal(await question("oli"), null);
  assert.equal(await count("buzzy_notice_ideas", "oli"), 0);
});

// ── yes: something they make ──
await ok("yes to an offer sends nothing: it opens the form, whose words are exactly what goes out, on the Hive's own yes", async () => {
  await maker("ada");
  await approve("ada", "look_through", "general");
  const q = await question("ada");
  assert.equal(q.yes, "Show me the offer");
  const r = await answer("ada", q.id, "ok");
  assert.equal(r.body.open.skill, "infographics");
  assert.ok(Number.isInteger(r.body.open.honey) && r.body.open.days === 7);
  assert.equal(await count("buzzy_hive_asks", "ada"), 0);
  assert.equal((await run("SELECT 1 FROM buzzy_hive_posts p JOIN buzzy_hive_installs i ON i.id = p.install_id AND i.kind = 'person' WHERE p.user_id = 'ada'", [])).length, 0, "nothing is in the Hive");
  const seen = await hive("ada", "POST", "preview", r.body.open);
  assert.equal(seen.status, 200, JSON.stringify(seen.body));
  assert.equal(await count("buzzy_hive_asks", "ada"), 0, "looking at the words asks nothing");
  const sent = await hive("ada", "POST", "skills", r.body.open);
  assert.deepEqual([sent.body.skill.state, sent.body.ask.category], ["asking", "hive_offer"]);
  assert.equal(sent.body.ask.words, seen.body.words, "what was shown is what goes out");
  assert.match(seen.body.words, /^Offers infographics: (?:free|\d+ honey for each infographic), within \d+ days?\.$/);
  assert.equal(await question("ada").then((x) => x.id), sent.body.ask.id, "the Hive's own question comes next");
});
await ok("neither sort of idea lets out why: not what they're bad at, not their work", async () => {
  const src = read("src/lib/buzzy/hive/words.ts");
  const out = src.slice(src.indexOf("export function needWords"), src.indexOf("export const offerTitle"));
  assert.doesNotMatch(out + src.match(/export const lookWords.*/)![0], /often|improve|better|bad|weak|struggl|because|help with/i);
});

// ── yes: something others may do better ──
const translator = async (user: string) => {
  for (const t of ["Shop page", "Cafe page", "Delivery page"]) await talk(user, t, [`Translate the ${t.toLowerCase()} for the shop`], [{ name: "page.png" }]);
};
await ok("yes to a look is the Hive's yes for one look, and what came back is told", async () => {
  await translator("tia");
  await approve("tia", "look_through", "general");
  const q = await question("tia");
  assert.match(q.line, /^You often ask for translated pages\. May I look on the practice Hive/);
  assert.ok(q.detail.includes("Who offers translations? Asked once, and nothing stays behind."), "the words that go out are shown");
  const r = await answer("tia", q.id, "ok");
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.back.kind, "talk");
  assert.match(r.body.back.line, /^\d offers? for translations came back/);
  const m = (await hive("tia", "GET", "market")).body;
  assert.ok(m.offers.some((f: any) => f.id === r.body.back.offerId), "and it can be looked at");
  const cheapest = Math.min(...m.offers.map((f: any) => f.honey));
  assert.ok(r.body.back.detail.includes(cheapest ? `${cheapest} trial honey` : "free"));
  const [ask] = await run("SELECT category, state, decided_by FROM buzzy_hive_asks WHERE user_id = 'tia'", []);
  assert.deepEqual([ask!.category, ask!.state, ask!.decided_by], ["hive_look", "yes", "person"]);
  assert.equal((await run("SELECT 1 FROM buzzy_hive_posts WHERE user_id = 'tia' AND kind = 'need'", [])).length, 0, "no signal stays");
});
await ok("with a standing yes to looking BeeZilla looks and tells; with a never it isn't brought up", async () => {
  await translator("uma");
  await approve("uma", "look_through", "general");
  await approve("uma", "hive_look", "general");
  const q = await question("uma");
  assert.deepEqual([q.kind, !!q.offerId], ["talk", true]);
  assert.equal((await question("uma")).line, q.line, "the same until it is heard");
  assert.equal((await answer("uma", q.id, "ok")).status, 200);
  assert.equal(await count("buzzy_notice_ideas", "uma"), 0);
  await translator("vic");
  await approve("vic", "look_through", "general");
  await approve("vic", "hive_look", "never");
  assert.equal(await question("vic"), null);
  await maker("wes");
  await approve("wes", "look_through", "general");
  assert.ok(await question("wes"));
  await approve("wes", "hive_offer", "never");
  assert.equal(await question("wes"), null, "a never said while it waited");
});
await ok("a look that can't be done says why and keeps the idea; another person's id does nothing", async () => {
  await translator("yan");
  await approve("yan", "look_through", "general");
  const q = await question("yan");
  assert.equal((await answer("tia", q.id, "ok")).body.code, "already_answered");
  await run("INSERT INTO buzzy_hive_asks (id, user_id, hive, install_id, category, subject, state) SELECT 'ak_' || g, 'yan', i.hive, i.id, 'hive_look', 'look:' || g, 'no' FROM buzzy_hive_installs i, generate_series(1, 40) g WHERE i.user_id = 'yan' AND i.kind = 'person'", []);
  assert.equal((await answer("yan", q.id, "ok")).body.code, "too_many");
  assert.equal((await question("yan")).id, q.id);
});

await ok("the page reads all of it the way the server says it (hive-data.js on the real routes)", async () => {
  const wire = (user: string) => async (path: string, init: { method: string; body?: string }) => {
    const r = await hive(user, init.method, path.slice("/api/buzzy/hive/".length), init.body ? JSON.parse(init.body) : null);
    return { ok: r.status < 400, status: r.status, json: async () => JSON.parse(JSON.stringify(r.body)) };
  };
  const pageOf = (user: string) => {
    const window: any = { bzPrivacy: () => "advocate", dispatchEvent: () => true };
    vm.runInNewContext(read("public/buzzy/hive-data.js"), { window, fetch: wire(user), CustomEvent: class {}, encodeURIComponent });
    return window.BeeZillaHiveData;
  };
  await maker("pam");
  await translator("pat");
  const pam = pageOf("pam"), pat = pageOf("pat");
  for (const [user, D] of [["pam", pam], ["pat", pat]] as const) {
    const first = (await D.question()).question;
    assert.equal(first.id, FIRST_QUESTION, user);
    const r = await D.answerQuestion(first.id, "ok");
    assert.deepEqual([r.ok, r.open, r.back], [true, null, null]);
  }
  const offer = (await pam.question()).question;
  assert.deepEqual([offer.kind, offer.yes], ["permission", "Show me the offer"]);
  const opened = (await pam.answerQuestion(offer.id, "ok")).open;
  assert.equal(opened.skill, "infographics");
  assert.match((await pam.preview(opened)).words, /^Offers infographics: /);
  assert.deepEqual([...(await pam.flows()).flows], []);
  const back = (await pat.answerQuestion((await pat.question()).question.id, "ok")).back;
  assert.ok(back.kind === "talk" && back.detail && back.offerId && /came back/.test(back.line));
});

// ── what an offer is made with ──
await ok("an offer can be made with one of their own recipes: they see its steps, others see none of it", async () => {
  const graph = { nodes: [
    { id: "1", kind: "agent", title: "agent.md", body: "Plain words, two colours", x: 0, y: 0 },
    { id: "2", kind: "skill", title: "Find the three numbers", body: "From the sheet", x: 1, y: 0 },
    { id: "3", kind: "output", title: "One infographic", body: "", x: 2, y: 0 }], links: [] };
  const mine = await saveBoardRecipe(sql, "zoe", { name: "Quickgraph", graph });
  const hers = await saveBoardRecipe(sql, "zoe", { name: "My chemo diary", graph });
  const theirs = await saveBoardRecipe(sql, "ann", { name: "Somebody else's", graph });
  assert.ok(mine.ok && hers.ok && theirs.ok);
  const flows = (await hive("zoe", "GET", "flows")).body.flows;
  assert.deepEqual(flows.map((f: any) => [f.id, f.title, f.skill]), [[`recipe:${mine.recipe.id}`, "Quickgraph", "infographics"]], "private ones and other people's aren't listed");
  assert.deepEqual(flows[0].steps, ["agent.md", "Find the three numbers", "One infographic"]);
  for (const bad of [`recipe:${hers.recipe.id}`, `recipe:${theirs.recipe.id}`, "recipe:nope", 7]) {
    assert.equal((await hive("zoe", "POST", "skills", { skill: "infographics", honey: 10, madeWith: bad })).status, 400);
  }
  assert.equal((await run("SELECT 1 FROM buzzy_hive_posts p JOIN buzzy_hive_installs i ON i.id = p.install_id AND i.kind = 'person' WHERE p.user_id = 'zoe'", [])).length, 0);
  const start = { skill: "infographics", honey: 10, days: 7 };
  const r = await hive("zoe", "POST", "skills", { ...start, madeWith: `recipe:${mine.recipe.id}` });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.skill.madeWith, "Quickgraph");
  assert.doesNotMatch(r.body.ask.words + r.body.skill.words, /Quickgraph|three numbers|two colours/);
  await answer("zoe", r.body.ask.id, "ok");
  let offered: any[] = [];
  for (let i = 0; i < 40 && !offered.length; i++) { await hive("zoe", "GET", "market"); offered = await run("SELECT * FROM buzzy_hive_offers WHERE skill_id = $1", [r.body.skill.id]); }
  assert.ok(offered.length, "somebody made up was offered it");
  assert.doesNotMatch(JSON.stringify([offered, await run("SELECT * FROM buzzy_hive_posts WHERE id = $1", [r.body.skill.id])]), /Quickgraph|recipe:/);
  assert.equal((await hive("zoe", "GET", "market")).body.skills[0].madeWith, "Quickgraph");
  await run("DELETE FROM buzzy_board_recipes WHERE id = $1", [mine.recipe.id]);
  assert.equal((await hive("zoe", "GET", "market")).body.skills[0].madeWith, null, "a pointer, not a copy");
});
await ok("their own recipes for a kind of work count too, next to what was finished", () => {
  const t = talks(["a", "Sales infographic", []], ["b", "Hours", []]);
  assert.deepEqual(ideasIn(t, [piece("a"), piece("a", "infographic.png"), piece("b", "x.png")], ["infographics"]), [{ sort: "offer", skill: "infographics" }]);
  assert.deepEqual(ideasIn([], [], ["logos", "logos", "logos"]), [], "never on recipes alone");
});

// ── its place in the account ──
// The one search, after its own yes, is in webLook.ts: test-sweep-notice-more.ts.
await ok("no AI and no web: noticing is fixed rules on this server", () => {
  const src = [read("src/lib/buzzy/notice.ts"), read("src/lib/buzzy/hive/madeWith.ts")].join("\n").replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "");
  assert.doesNotMatch(src, /\bfetch\(|from "[^"]*(?:llm|search|webpage|researchBrief|honcho|browser)[^"]*"|console\./);
  assert.deepEqual([...read("src/lib/buzzy/notice.ts").matchAll(/lookOnWeb\(/g)].length, 2, "after a press, and after a standing yes");
});
await ok("it goes with the account and is in its export", async () => {
  const port = read("src/lib/buzzy/portability.ts");
  for (const table of ["buzzy_notice", "buzzy_notice_ideas", "buzzy_notice_said", "buzzy_hive_made_with"]) {
    const del = new RegExp(`^  ${table}: "(DELETE FROM ${table} WHERE user_id = \\$1 RETURNING 1)"`, "m").exec(port);
    assert.ok(del, table);
    await run(del[1]!, ["zoe"]);
    assert.equal(await count(table, "zoe"), 0);
  }
  for (const m of port.matchAll(/`(SELECT [^`]*(?:buzzy_notice_ideas|buzzy_notice_said|buzzy_hive_made_with)[^`]*)`/g)) assert.ok(Array.isArray(await run(m[1]!, ["tom", "", 10])));
  assert.equal([...port.matchAll(/ideas_from_beezilla\.csv|hive_made_with\.csv/g)].length, 2);
});
await ok("the migration runs again without harm, and its rollback removes the tables", async () => {
  await db.exec(read("migrations/0113_buzzy_notice.sql"));
  assert.ok(await count("buzzy_notice_said", "tom"), "what was there stays");
  await db.exec(read("migrations/rollback/0113_buzzy_notice.down.sql"));
  assert.deepEqual(await run("SELECT tablename FROM pg_tables WHERE tablename LIKE 'buzzy_notice%' OR tablename = 'buzzy_hive_made_with'", []), []);
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
