/**
 * Setting up BeeZilla, without a database: the steps and their words, what may be saved, who is
 * sent to setup first, and that nothing is looked through while setup waits for a mode.
 *
 * The words are held to two rules (src/lib/buzzy/setupSteps.ts): say what is there today, or say
 * it is being built; and promise nothing a lawyer would have to check.
 *
 * Run: npx tsx scripts/test-sweep-setup-steps.ts   (CI runs every test-sweep-* by name)
 */
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import {
  BEING_BUILT, LEVELS, LEVEL_CHOICES, STEP_IDS, isLevel, isStep, modeChoices, setupAnswers, setupSteps, type SetupFacts,
} from "../src/lib/buzzy/setupSteps";
import { cleanChange, firstVisitOn, goesToSetup, mayBeFirstVisit, setupRoute, type FirstVisitFacts } from "../src/lib/buzzy/setup";
import { openBoardsRoute } from "../src/lib/buzzy/openBoards";
import type { Sql } from "../src/lib/db";

let pass = 0, fail = 0;
const ok = async (name: string, fn: () => void | Promise<void>) => {
  try { await fn(); pass++; console.log(`  ok   ${name}`); }
  catch (e) { fail++; console.log(`  FAIL ${name}: ${(e as Error).message}`); }
};
const ROOT = process.cwd();
const FACTS: SetupFacts[] = [false, true].flatMap((local) => [false, true].map((ownKey) => ({ local, ownKey })));

function strings(v: unknown, at = "", out: [string, string][] = []): [string, string][] {
  if (typeof v === "string") out.push([at, v]);
  else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) strings(x, `${at}.${k}`, out);
  return out;
}

async function main() {
  console.log("\nSetup: the steps and their words\n");

  await ok("eight steps, in order, each with its words", () => {
    for (const f of FACTS) {
      const steps = setupSteps(f);
      assert.deepEqual(steps.map((s) => s.id), ["what", "privacy", "control", "first", "pillars", "ai", "mode", "background"]);
      assert.deepEqual(steps.map((s) => s.id), [...STEP_IDS]);
      for (const s of steps) assert.ok(s.short && s.short.length <= 11 && s.title && s.lead, s.id);
    }
    assert.ok(isStep("mode") && !isStep("nope") && !isStep(undefined));
  });

  await ok("every sentence keeps the two rules", () => {
    for (const f of FACTS) {
      for (const [at, s] of strings({ steps: setupSteps(f), modes: modeChoices(f), levels: LEVEL_CHOICES, answers: setupAnswers(f), BEING_BUILT })) {
        if (/\.(id|mode)$/.test(at)) continue;
        assert.doesNotMatch(s, /\balways\b/i, `${at}: ${s}`);
        assert.doesNotMatch(s, /guarantee[^,.]*you/i, `${at}: ${s}`);
        assert.doesNotMatch(s, /anonymous/i, `${at}: ${s}`);
        assert.doesNotMatch(s, /will save/i, `${at}: ${s}`);
        assert.doesNotMatch(s, /\u2014/, `${at}: no em dash: ${s}`);
        assert.doesNotMatch(s, /\bbeezilla\b|\bBeezilla\b|\bBZilla\b/, `${at}: the name is BeeZilla: ${s}`);
      }
    }
  });

  await ok("what isn't there yet is marked as being built", () => {
    assert.equal(BEING_BUILT, "Being built");
    const pillars = setupSteps(FACTS[0]!).find((s) => s.id === "pillars")!;
    assert.ok(pillars.points.length === 3 && pillars.points.every((p) => !p.building), "the three things are there now");
    assert.ok(pillars.points[0]!.later && pillars.points[1]!.later, "what is missing of them is said beside them");
    assert.ok(setupSteps(FACTS[0]!)[0]!.points.some((p) => p.building && /between conversations/.test(p.text)), "work between conversations isn't");
    const background = setupSteps(FACTS[0]!).find((s) => s.id === "background")!;
    assert.match(background.note ?? "", /nothing spends it yet/);
  });

  await ok("three modes: only Advocate is recommended, and it is in the middle", () => {
    for (const f of FACTS) {
      const m = modeChoices(f);
      assert.deepEqual(m.map((x) => x.mode), ["lockdown", "advocate", "open"]);
      assert.deepEqual(m.map((x) => x.recommended), [false, true, false]);
      assert.match(m[0]!.aware, /outside AI you plug in still receives what you write/, "Lockdown says what still leaves");
      assert.match(m[0]!.aware, f.ownKey ? /goes to that AI company too if BeeZilla can use it for voice, or voice is off/ : /goes to BeeZilla's speech AI/, "and where speech goes, as MODE_WORDS does");
      for (const x of m) assert.ok(x.line && x.does.length && x.aware, x.mode);
    }
  });

  await ok("six amounts: 0 warns, 20 says thanks, none is recommended", () => {
    assert.deepEqual([...LEVELS], [0, 3, 7, 10, 15, 20]);
    assert.deepEqual(LEVEL_CHOICES.map((l) => l.level), [...LEVELS]);
    for (const l of LEVEL_CHOICES) {
      assert.equal(!!l.warning, l.level === 0, `${l.level}: only 0 warns`);
      assert.equal(!!l.thanks, l.level === 20, `${l.level}: only 20 says thanks`);
      assert.ok(!("recommended" in l), `${l.level} has no recommendation`);
      assert.doesNotMatch(strings(l).map(([, s]) => s).join(" "), /recommend|most people|best choice|suggested/i, String(l.level));
    }
    assert.equal(LEVEL_CHOICES[5]!.name, "Generous mode");
    assert.ok(isLevel(0) && isLevel(20) && !isLevel(5) && !isLevel("3") && !isLevel(null));
  });

  // aiUse.ts reads it to show it, and asks backgroundRoom.ts what it comes to. That nothing spends it is
  // held by test-sweep-background-room.ts.
  await ok("no code outside setup reads the background amount, but the page that shows it", () => {
    const files: string[] = [];
    const walk = (d: string) => { for (const n of readdirSync(d)) { const p = join(d, n); if (statSync(p).isDirectory()) walk(p); else if (/\.(ts|tsx)$/.test(n)) files.push(p); } };
    walk(join(ROOT, "src"));
    for (const p of files) {
      const rel = p.slice(ROOT.length + 1).split("\\").join("/");
      if (/^src\/lib\/buzzy\/setup(Steps|\.nitro)?\.ts$/.test(rel)) continue;
      const src = readFileSync(p, "utf8");
      const shows: Record<string, RegExp> = { "src/lib/buzzy/aiUse.ts": /\breadSetup\b/g, "src/lib/buzzy/backgroundRoom.ts": /\bisLevel\b/g };
      assert.doesNotMatch(shows[rel] ? src.replace(shows[rel], "") : src, /\b(readSetup|getSetup|LEVEL_CHOICES|isLevel)\b/, `${rel} reads the level`);
      // The account's own export and deletion hold it; openBoards.ts asks only whether setup is open.
      if (/buzzy_setup/.test(src)) {
        assert.ok(["src/lib/buzzy/portability.ts", "src/lib/buzzy/openBoards.ts"].includes(rel), `${rel} reads buzzy_setup`);
        if (rel.endsWith("openBoards.ts")) assert.doesNotMatch(src, /SELECT[^`]*\blevel\b[^`]*FROM buzzy_setup/, "openBoards.ts never reads the level");
      }
    }
  });

  console.log("\nSetup: what may be saved\n");

  await ok("a change is one to four valid things; anything else is refused in a plain sentence", () => {
    assert.deepEqual(cleanChange({ step: "ai", level: 0, finished: true, later: true }), { ok: true, change: { step: "ai", level: 0, finished: true, later: true } });
    for (const body of [null, [], "x", {}, { other: 1 }, { step: "nope" }, { step: null }, { level: 5 }, { level: "3" }, { level: null }, { finished: false }, { later: "yes" }, { step: "ai", level: 4 }]) {
      const r = cleanChange(body);
      if (r.ok) throw new Error(`accepted ${JSON.stringify(body)}`);
      assert.equal(r.reply.status, 400);
      assert.match(String(r.reply.body.error), /^[A-Z].{10,120}\.$/, JSON.stringify(body));
    }
  });

  // A stand-in database: it answers by what a statement reads, and remembers every one.
  const fake = (answers: [RegExp, Record<string, unknown>[]][]) => {
    const seen: string[] = [];
    const sql = ((s: TemplateStringsArray) => {
      const text = s.join("?");
      seen.push(text);
      return Promise.resolve(answers.find(([re]) => re.test(text))?.[1] ?? []);
    }) as unknown as Sql;
    return { sql, seen };
  };

  await ok("signed out: 401, and nothing is looked up; another method: 405", async () => {
    const { sql, seen } = fake([]);
    for (const m of ["GET", "PUT"]) assert.equal((await setupRoute(sql, "", m, { step: "ai" })).status, 401);
    assert.equal(seen.length, 0);
    assert.equal((await setupRoute(sql, "u", "DELETE", null)).status, 405);
    assert.equal((await setupRoute(sql, "u", "PUT", { level: 4 })).status, 400);
    assert.equal(seen.length, 0, "a refused change writes nothing");
  });

  await ok("GET says where the person is and what this copy of BeeZilla has", async () => {
    const { sql } = fake([[/FROM buzzy_setup/, [{ step: "mode", level: 7, finished_at: null, later_at: null }]], [/FROM buzzy_privacy_mode/, []], [/FROM buzzy_user_ai_keys/, []]]);
    const web = (await setupRoute(sql, "u", "GET", null, {})).body as any;
    assert.deepEqual([web.ok, web.at, web.level, web.finished], [true, "mode", 7, false]);
    assert.deepEqual(web.facts, { local: false, ownKey: false });
    assert.deepEqual(web.mode, { mode: "advocate", saved: false });
    assert.deepEqual([web.steps.length, web.modes.length, web.levels.length, web.building], [8, 3, 6, "Being built"]);
    assert.deepEqual(web.answers, setupAnswers(web.facts), "the answers to ordinary questions come with it");
    assert.ok(web.openAvailable === true && !("openSays" in web));
    const app = (await setupRoute(sql, "u", "GET", null, { BZ_RUNTIME: "local" })).body as any;
    assert.ok(app.openAvailable === false && /no one to share with/.test(app.openSays) && app.facts.local === true);
  });

  console.log("\nSetup: the first visit\n");

  const ask = (o: Partial<Parameters<typeof mayBeFirstVisit>[0]> = {}) =>
    mayBeFirstVisit({ env: { BZ_SETUP_FIRST_VISIT: "1" }, page: "talk", shell: false, cookie: true, query: [], ...o });

  await ok("off unless it is switched on", () => {
    assert.ok(!firstVisitOn({}) && !firstVisitOn({ BZ_SETUP_FIRST_VISIT: "" }) && !firstVisitOn({ BZ_SETUP_FIRST_VISIT: "0" }) && firstVisitOn({ BZ_SETUP_FIRST_VISIT: "1" }));
    assert.equal(ask({ env: {} }), false);
  });

  await ok("only a plain visit to Talk by someone with a session, never the shell's own fetch", () => {
    assert.equal(ask(), true);
    assert.equal(ask({ query: ["utm_source", "fbclid"] }), true, "an advertised link is still a plain visit");
    assert.equal(ask({ page: "library" }), false);
    assert.equal(ask({ shell: true }), false);
    assert.equal(ask({ cookie: false }), false);
    assert.equal(ask({ query: ["job"] }), false, "a link to one job opens that job");
  });

  await ok("only someone who has done nothing here yet", () => {
    const fresh: FirstVisitFacts = { finished: false, later: false, modeSaved: false, hasConversation: false };
    assert.equal(goesToSetup(fresh), true);
    for (const k of Object.keys(fresh)) assert.equal(goesToSetup({ ...fresh, [k]: true }), false, k);
    assert.equal(goesToSetup(null), false, "no answer in time means Talk");
  });

  console.log("\nSetup: nothing is looked through before a mode is chosen\n");

  const PRIVATE = /FROM buzzy_(chat_messages|sessions|whiteboards)/;
  const opportunities = async (setup: Record<string, unknown>[], mode: Record<string, unknown>[]) => {
    const { sql, seen } = fake([[/FROM buzzy_setup/, setup], [/FROM buzzy_privacy_mode/, mode]]);
    const r = await openBoardsRoute(sql, "u", "GET", "opportunities", null, {});
    return { r, seen };
  };

  await ok("setup started, no mode chosen: an empty answer, and none of their work is read", async () => {
    const { r, seen } = await opportunities([{ before: false }], []);
    assert.equal(r.status, 200);
    assert.deepEqual(r.body.opportunities, []);
    assert.equal(r.body.active, true);
    assert.match(String(r.body.message), /Choose a mode in Setup/);
    // The one statement that asks whether there was a conversation before setup reads no word of one.
    const guard = seen.filter((s) => /FROM buzzy_setup/.test(s));
    for (const s of guard) assert.doesNotMatch(s, /\b(title|content|summary|state)\b/);
    assert.ok(!seen.some((s) => PRIVATE.test(s) && !guard.includes(s)), "no conversation, title or board was read");
  });

  await ok("no setup row, a mode they chose, or conversations from before setup: as before", async () => {
    for (const [setup, mode] of [[[], []], [[{ before: true }], []], [[{ before: false }], [{ mode: "advocate", open_since: null, open_handle: null }]]]) {
      const { r, seen } = await opportunities(setup!, mode!);
      assert.equal(r.status, 200);
      assert.ok(seen.some((s) => PRIVATE.test(s) && !/FROM buzzy_setup/.test(s)), "their work is compared");
    }
  });

  console.log(`\n${pass} passed, ${fail} failed`);
  if (fail) process.exit(1);
}
main().catch((e) => { console.error(e); process.exit(1); });
