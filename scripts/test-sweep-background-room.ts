/**
 * What BeeZilla may spend between conversations (src/lib/buzzy/backgroundRoom.ts): the level is a
 * ceiling, and the answer is 0 whenever something is off, too small, too early or can't be read.
 * And the promise on the screens that nothing spends it yet: this fails as soon as something does.
 *
 * Run: npx tsx scripts/test-sweep-background-room.ts   (run by run-sweep-tests.mjs)
 */
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { NEAR_END_DAYS, WORTH_IT_CENTS, backgroundRoom, roomSays, type RoomQuestion, type RoomWhy } from "../src/lib/buzzy/backgroundRoom";
import { LEVELS } from "../src/lib/buzzy/setupSteps";

let pass = 0, fail = 0;
const ok = (name: string, fn: () => void) => {
  try { fn(); pass++; console.log(`  ok   ${name}`); }
  catch (e) { fail++; console.log(`  FAIL ${name}: ${(e as Error).message}`); }
};

const NOW = new Date("2027-01-15T12:00:00Z");
const inDays = (d: number) => new Date(NOW.getTime() + d * 86_400_000);
/** A $300 plan, a third of it used, that renews in two days. */
const plan = (more: Partial<RoomQuestion> = {}): RoomQuestion =>
  ({ level: 7, mode: "advocate", billing: "plan", monthlyValueCents: 30_000, usedCents: 10_000, backgroundCents: 0, renewsAt: inDays(2), now: NOW, ...more });
/** An own key: an ordinary month costs $100, and the person named $5. */
const key = (more: Partial<RoomQuestion> = {}): RoomQuestion =>
  ({ level: 10, mode: "advocate", billing: "use", monthlyValueCents: 10_000, usedCents: 3_000, backgroundCents: 0, amountCents: 500, now: NOW, ...more });
const is = (q: RoomQuestion, cents: number, why: RoomWhy, note = "") => assert.deepEqual(backgroundRoom(q), { cents, why }, note);
const ODD = [undefined, null, NaN, Infinity, -1, "100", {}, true];

console.log("\nBackground work: how much it may use\n");

ok("the level is a percentage of the plan: 3 of $300 is $9, 20 is $60", () => {
  for (const [level, cents] of [[3, 900], [7, 2100], [10, 3000], [15, 4500], [20, 6000]] as const) is(plan({ level }), cents, "room");
});

ok("level 0, no level, and a level nobody can choose: nothing", () => {
  is(plan({ level: 0 }), 0, "level_zero");
  is(plan({ level: null }), 0, "no_level");
  for (const level of [5, 21, 100, -3, "7", NaN, true, {}]) is(plan({ level }), 0, "level_unread", String(level));
});

ok("Lockdown: nothing, whatever else is true; a mode that can't be read: nothing either", () => {
  for (const q of [plan(), plan({ level: 20 }), key()]) is({ ...q, mode: "lockdown" }, 0, "lockdown");
  for (const mode of [null, undefined, "", "Advocate", 1]) is(plan({ mode }), 0, "mode_unread", String(mode));
  is(plan({ mode: "open" }), 2100, "room");
});

ok("a plan worth under about $20 a month: nothing", () => {
  assert.equal(WORTH_IT_CENTS, 2000);
  is(plan({ monthlyValueCents: 1999, usedCents: 0, level: 20 }), 0, "small");
  is(plan({ monthlyValueCents: 0, usedCents: 0 }), 0, "small");
  is(plan({ monthlyValueCents: 2000, usedCents: 0, level: 20 }), 400, "room");
  is(key({ monthlyValueCents: 1999 }), 0, "small");
});

ok("use, value, background use or renewal that can't be read: nothing", () => {
  for (const odd of ODD) {
    is(plan({ monthlyValueCents: odd }), 0, "value_unread", String(odd));
    is(plan({ usedCents: odd }), 0, "use_unread", String(odd));
    is(plan({ backgroundCents: odd }), 0, "use_unread", String(odd));
    is(plan({ billing: odd }), 0, "billing_unread", String(odd));
    is(key({ backgroundCents: odd }), 0, "use_unread", String(odd));
  }
  for (const odd of [undefined, null, "", "soon", NaN, 5, new Date("x"), inDays(-1), NOW]) is(plan({ renewsAt: odd }), 0, "renewal_unread", String(odd));
});

ok("only near the end of the plan", () => {
  assert.equal(NEAR_END_DAYS, 5);
  is(plan({ renewsAt: inDays(5.01) }), 0, "too_early");
  is(plan({ renewsAt: inDays(29) }), 0, "too_early");
  is(plan({ renewsAt: inDays(5) }), 2100, "room");
  is(plan({ renewsAt: inDays(2).toISOString() }), 2100, "room", "a date as text");
});

ok("only what is left over", () => {
  is(plan({ usedCents: 29_500 }), 500, "room", "less is left than the level allows");
  is(plan({ usedCents: 30_000 }), 0, "nothing_left");
  is(plan({ usedCents: 45_000 }), 0, "nothing_left");
});

ok("what background work already used comes off the level", () => {
  is(plan({ backgroundCents: 2000 }), 100, "room");
  is(plan({ backgroundCents: 2100 }), 0, "level_used");
  is(plan({ backgroundCents: 9000 }), 0, "level_used");
});

ok("a key billed by use: only up to an amount in dollars they named, and no waiting for an end", () => {
  is(key(), 500, "room");
  is(key({ amountCents: 5000 }), 1000, "room", "10 percent of an ordinary $100 month is still the ceiling");
  is(key({ backgroundCents: 450 }), 50, "room");
  is(key({ backgroundCents: 500 }), 0, "level_used");
  for (const odd of [...ODD, 0]) is(key({ amountCents: odd }), 0, "no_amount", String(odd));
});

ok("never above the level, never above what is left, never below nothing, and in whole cents: 20,000 made-up plans", () => {
  let seed = 7, rooms = 0;
  const rnd = () => ((seed = (seed * 48271) % 2147483647) / 2147483647);
  for (let i = 0; i < 20_000; i++) {
    const value = Math.floor(rnd() * 60_000), level = LEVELS[Math.floor(rnd() * LEVELS.length)]!, used = Math.floor(rnd() * value * 1.3), background = Math.floor(rnd() * used * 0.2);
    const billing = rnd() < 0.5 ? "plan" : "use", amountCents = Math.floor(rnd() * 3000);
    const { cents, why } = backgroundRoom({ level, mode: rnd() < 0.1 ? "lockdown" : "open", billing, monthlyValueCents: value, usedCents: used, backgroundCents: background, renewsAt: inDays(rnd() * 10 - 1), amountCents, now: NOW });
    assert.ok(Number.isInteger(cents) && cents >= 0);
    assert.equal(cents > 0, why === "room");
    if (!cents) continue;
    rooms++;
    assert.ok(background + cents <= (value * level) / 100, "above the level");
    if (billing === "plan") assert.ok(used + cents <= value, "above what is left");
    else assert.ok(background + cents <= amountCents, "above the amount they named");
  }
  assert.ok(rooms > 1000, `only ${rooms} of them had room, so this proves little`);
});

ok("every answer has its own plain sentence, and none of them promises anything", () => {
  const whys: RoomWhy[] = ["lockdown", "mode_unread", "no_level", "level_zero", "level_unread", "billing_unread", "value_unread", "small", "use_unread", "renewal_unread", "too_early", "nothing_left", "level_used", "no_amount", "room"];
  for (const why of whys) {
    const s = roomSays({ cents: why === "room" ? 150 : 0, why });
    assert.match(s, why === "room" ? /up to \$1\.50\.$/ : /could use nothing/, why);
    assert.doesNotMatch(s, /will save|always|guarantee|anonymous/i);
  }
});

console.log("\nBackground work: nothing spends it yet\n");

const ROOT = resolve(import.meta.dirname, "..");
const files: string[] = [];
const walk = (d: string) => { for (const n of readdirSync(d)) { const p = join(d, n); if (statSync(p).isDirectory()) walk(p); else if (/\.(ts|tsx|mts)$/.test(n)) files.push(p); } };
walk(join(ROOT, "src"));
if (statSync(join(ROOT, "routes"), { throwIfNoEntry: false })) walk(join(ROOT, "routes"));
const source = new Map(files.map((p) => [p.slice(ROOT.length + 1).split("\\").join("/"), readFileSync(p, "utf8").replace(/\/\*[\s\S]*?\*\//g, " ").replace(/(^|[^:"'`])\/\/[^\n]*/g, "$1")]));
const read = (p: string) => readFileSync(join(ROOT, p), "utf8");

ok("the room is only asked for to show it, and nothing writes background use", () => {
  const who = (re: RegExp) => [...source].filter(([, s]) => re.test(s)).map(([p]) => p).sort();
  // When background work arrives, it belongs here, and the sentences below change with it.
  assert.deepEqual(who(/\bbackgroundRoom\s*\(/), ["src/lib/buzzy/aiUse.ts", "src/lib/buzzy/backgroundRoom.ts"]);
  assert.deepEqual(who(/\bBACKGROUND_SCOPE\b/), ["src/lib/buzzy/aiUse.ts", "src/lib/buzzy/backgroundRoom.ts"]);
  assert.deepEqual(who(/scope:\s*["'`]background["'`]/), []);
});

/**
 * Every file that asks an AI for something or has a picture made, and who asked for it. A new one stops
 * here: name the person's own act that starts it, or have it ask backgroundRoom() first.
 */
const ASKS_AN_AI: Record<string, string> = {
  "src/lib/buzzy/llm.ts": "the calls themselves",
  "src/lib/buzzy/server.ts": "an answer to what somebody wrote, and the repeating jobs somebody set up",
  "src/lib/buzzy/chat.nitro.ts": "an answer, and the test of a key somebody just saved",
  "src/lib/buzzy/sessions.ts": "the title of a conversation, after an answer in it",
  "src/lib/buzzy/tags.ts": "the search words of a file somebody just made or uploaded",
  "src/lib/buzzy/agentTalk.ts": "one agent asking another, inside an answer",
  "src/lib/buzzy/runner.ts": "a saved flow somebody pressed Run on",
  "src/lib/buzzy/browserAgent.ts": "steps in the web browser, inside an answer",
  "src/lib/buzzy/videoBookTurn.ts": "a video book somebody asked for",
  "src/lib/buzzy/videoBookJob.ts": "a video book somebody asked for, within the budget they gave it",
  "src/lib/buzzy/art.ts": "the picture maker itself",
  "src/lib/buzzy/art.nitro.ts": "a picture somebody asked for on Sketch",
};
ok("everything that asks an AI does it for something a person asked for", () => {
  const callers = [...source].filter(([, s]) => /\b(chatCompletion(Full|Stream)?|generateImage)\s*\(/.test(s)).map(([p]) => p).sort();
  assert.deepEqual(callers, Object.keys(ASKS_AN_AI).sort());
});

ok("no clock starts any of it: the timers that go on by themselves are known", () => {
  const clocks = [...source].filter(([, s]) => /\bsetInterval\s*\(|scheduledTasks|defineTask\s*\(|node-cron/.test(s)).map(([p]) => p).filter((p) => p.startsWith("src/lib/buzzy/")).sort();
  // A sign of life while an answer or a browser picture is on its way; the cloud coming down to a linked
  // computer (rows and files, no AI); closing browser windows nobody uses.
  assert.deepEqual(clocks, ["src/lib/buzzy/boardNodes.nitro.ts", "src/lib/buzzy/chat.nitro.ts", "src/lib/buzzy/cloudSyncLocal.ts", "src/lib/buzzy/remoteBrowser.ts"]);
  assert.deepEqual(clocks.filter((p) => p in ASKS_AN_AI), ["src/lib/buzzy/chat.nitro.ts"]);
  const beats = source.get("src/lib/buzzy/chat.nitro.ts")!.split(/\bsetInterval\s*\(/).slice(1).map((after) => after.slice(0, after.search(/\},\s*[\d_]+\s*\)/)));
  assert.equal(beats.length, 2);
  for (const beat of beats) assert.ok(beat.length > 0 && beat.length < 600 && !/chatCompletion|chatLoop|generateImage|runScheduledJob/.test(beat), beat.slice(0, 200));
});

ok("the screens say so for as long as it is true", () => {
  assert.match(read("src/lib/buzzy/setupSteps.ts"), /nothing spends it yet/);
  assert.match(read("src/lib/buzzy/aiUse.ts"), /Nothing spends it yet\./);
  assert.match(read("public/buzzy/options-data.js"), /nothing spends it yet/);
});

console.log(`\nbackground room: ${pass} passed, ${fail} failed\n`);
process.exit(fail ? 1 : 0);
