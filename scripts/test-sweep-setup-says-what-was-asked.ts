/**
 * Setup says everything it was planned to say, so no step, choice or warning is lost in a rewrite.
 *
 * test-sweep-setup-steps.ts holds how setup may speak (nothing promised, nothing half-built passed off as
 * done). This one holds WHAT it says, one check per planned item, by what a sentence is about and not by its
 * exact words: a better sentence passes, a missing one doesn't. A planned item that isn't in the words yet is
 * printed as OPEN. It doesn't fail the run, and becomes a check the moment the words are there.
 *
 * Run: npx tsx scripts/test-sweep-setup-says-what-was-asked.ts   (CI runs every test-sweep-* by name)
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { LEVELS, LEVEL_CHOICES, modeChoices, setupSteps, type SetupFacts, type StepId } from "../src/lib/buzzy/setupSteps";

let pass = 0, fail = 0, open = 0;
const ok = (name: string, fn: () => void) => {
  try { fn(); pass++; console.log(`  ok   ${name}`); }
  catch (e) { fail++; console.log(`  FAIL ${name}: ${(e as Error).message}`); }
};
/** Planned, and not said yet. */
const later = (name: string, there: boolean) => {
  if (there) { pass++; console.log(`  ok   ${name}`); } else { open++; console.log(`  OPEN ${name}`); }
};

const FACTS: SetupFacts[] = [false, true].flatMap((local) => [false, true].map((ownKey) => ({ local, ownKey })));
const label = (f: SetupFacts) => `${f.local ? "app" : "website"}${f.ownKey ? ", own key" : ""}`;
const step = (f: SetupFacts, id: StepId) => {
  const s = setupSteps(f).find((x) => x.id === id);
  assert.ok(s, `there is no "${id}" step`);
  return s;
};
const wordsOf = (v: unknown): string => typeof v === "string" ? v : v && typeof v === "object" ? Object.values(v).map(wordsOf).filter(Boolean).join(" ") : "";
/** On every copy of BeeZilla, for everybody. */
const everywhere = (id: StepId, wants: [string, RegExp][]) => {
  for (const f of FACTS) for (const [what, re] of wants) assert.match(wordsOf(step(f, id)), re, `${label(f)}: ${id} doesn't say ${what}`);
};
const mode = (f: SetupFacts, name: string) => {
  const m = modeChoices(f).find((x) => x.mode === name);
  assert.ok(m, `there is no ${name}`);
  return m;
};
const level = (n: number) => {
  const l = LEVEL_CHOICES.find((x) => x.level === n);
  assert.ok(l, `there is no ${n}`);
  return l;
};
const file = (path: string) => readFileSync(new URL("../" + path, import.meta.url), "utf8");

console.log("\nThe pages, in order\n");

ok("what it is, then what it stands for, then what it does, then the choices", () => {
  for (const f of FACTS) assert.deepEqual(setupSteps(f).map((s) => s.id), ["what", "privacy", "control", "first", "pillars", "ai", "mode", "background"], label(f));
});
ok("an agent that works for you, and goes on between conversations", () => everywhere("what", [
  ["it is an agent that works for you", /agent that works for you/i],
  ["it goes on between conversations", /between conversations/i],
  ["how much is up to you", /you decide how much/i],
]));
ok("privacy: made as if somebody were after you, and most of your life is none of its business", () => everywhere("privacy", [
  ["it is designed as if somebody wanted to use your information against you", /as if somebody[^.]*against you/i],
  ["health is none of its business", /health/i], ["nor faith", /faith|religion/i], ["nor family", /family/i],
  ["nor politics", /politic/i], ["nor your address", /where you live|address/i],
  ["what you write goes to the AI that answers", /goes to the AI/i],
]));
ok("control: warnings are on the board, they stop nobody, and nobody promises to catch everything", () => {
  everywhere("control", [
    ["you are in control", /you're in control/i],
    ["warnings are notes on the board", /note[^.]*on the board/i],
    ["a warning doesn't stop you", /won't stop you/i],
    ["not every risk is caught", /won't catch everything/i],
    ["it doesn't help to hurt somebody else", /hurt somebody else|harm somebody else/i],
  ]);
  for (const f of FACTS) assert.doesNotMatch(wordsOf(setupSteps(f)), /we(?:'ll| will) (?:always )?(?:tell|warn|alert) you|BeeZilla (?:will|'ll) (?:always )?(?:tell|warn|alert) you/i, "a warning is promised");
});
ok("what you want comes before what BeeZilla's makers want, said as an aim", () => everywhere("first", [
  ["your wishes come first", /what you want comes before what we want/i],
  ["BeeZilla is meant to earn a share", /earn a share/i],
  ["the better free way is told, even with nothing earned", /free[^.]*even though we'd earn nothing/i],
  ["it is an aim", /aim/i], ["and no guarantee", /not a guarantee/i],
]));
ok("the three things it does for you: efficiency, security, opportunity", () => {
  for (const f of FACTS) {
    const s = step(f, "pillars");
    assert.deepEqual(s.points.map((p) => p.name), ["Efficiency", "Security", "Opportunity"], label(f));
    assert.match(s.points[1]!.text, /once you say it may/i, "security waits for a yes");
    assert.match(s.points[2]!.text, /honey/i, "opportunity names honey");
  }
});
ok("connecting an AI comes before the mode and the background use, and can be skipped", () => {
  everywhere("ai", [["you can bring your own key", /your own key/i], ["some companies learn from what you send", /learn from what you send/i]]);
  assert.ok(file("public/buzzy/setup.js").includes("Skip for now"), "the page has no way to skip it");
});

console.log("\nThe mode: three choices, and one has to be made\n");

ok("Advocate is recommended and in the middle, and nothing else is", () => {
  for (const f of FACTS) assert.deepEqual(modeChoices(f).map((m) => [m.mode, m.recommended]), [["lockdown", false], ["advocate", true], ["open", false]], label(f));
});
ok("Lockdown: as private as it gets, does much less, and an outside AI still gets your words", () => {
  for (const f of FACTS) {
    const m = mode(f, "lockdown"), all = wordsOf(m);
    assert.match(m.line, /as private as BeeZilla can make it/i);
    assert.match(all, /much less for you/i, "it limits a lot");
    assert.match(all, /Nothing goes to the Hive/i);
    assert.match(m.aware, /outside AI you plug in still receives what you write/i);
    assert.match(all, f.local ? /Nothing goes up to your cloud account/i : /still kept in your BeeZilla account/i, label(f));
  }
});
ok("Advocate: looks out for you, finds better ways, and offers what you're good at after your yes", () => {
  for (const f of FACTS) {
    const all = wordsOf(mode(f, "advocate"));
    for (const re of [/most people/i, /looks out for you/i, /better ways/i, /good at to others, once you've said yes/i, /nobody sees a board of yours/i]) assert.match(all, re);
  }
});
ok("Open: shared with everyone, others build on it, changes come back, and not for private work", () => {
  for (const f of FACTS) {
    const m = mode(f, "open"), all = wordsOf(m);
    for (const re of [/everyone signed in/i, /build on your boards and send you changes/i, /quick experiments/i]) assert.match(all, re);
    if (!f.local) { assert.match(m.aware, /client work and private matters out/i); assert.match(m.aware, /second account/i); }
  }
});
ok("there is no way past the mode without picking one, and Later picks nothing", () => {
  // That it works is pressed in a browser by probe-setup.mjs; this only sees that nobody took it out.
  const page = file("public/buzzy/setup.js");
  for (const part of ["needsMode(id)", "pickFirst()", "Pick a mode first", "later: true"]) assert.ok(page.includes(part), `setup.js has no ${part}`);
});

console.log("\nHow much of the AI use\n");

ok("0, 3, 7, 10, 15 and 20 percent of a month, each with its own words, none recommended", () => {
  assert.deepEqual([...LEVELS], [0, 3, 7, 10, 15, 20]);
  assert.deepEqual(LEVEL_CHOICES.map((l) => l.level), [0, 3, 7, 10, 15, 20]);
  assert.equal(new Set(LEVEL_CHOICES.map((l) => l.name + l.text)).size, 6);
  for (const l of LEVEL_CHOICES) { assert.ok(l.name && l.text, String(l.level)); assert.doesNotMatch(wordsOf(l), /recommend|most people|best/i, String(l.level)); }
  for (const f of FACTS) assert.match(step(f, "background").lead, /each month/i);
});
ok("0 only answers, and warns that this makes it much like any other assistant", () => {
  assert.match(level(0).text, /answers you and does nothing in between/i);
  assert.match(level(0).warning ?? "", /won't look out for you between conversations/i);
  assert.match(level(0).warning ?? "", /much like the others/i);
});
ok("3 is the basics, 7 names all three things, 10 goes deeper, 15 is for complicated work", () => {
  assert.match(level(3).text, /basics/i);
  for (const re of [/efficiency/i, /security/i, /opportunity/i]) assert.match(level(7).text, re);
  assert.match(level(10).text, /deeper into all three/i);
  assert.match(level(15).text, /complicated workflows/i);
});
ok("20 is Generous mode: it helps new people start, and says thank you", () => {
  assert.equal(level(20).name, "Generous mode");
  assert.match(level(20).text, /help new people get started/i);
  assert.match(level(20).thanks ?? "", /thank you/i);
  for (const n of [0, 3, 7, 10, 15]) assert.ok(!level(n).thanks && !(n && level(n).warning), String(n));
});
ok("the page shows the warning and the thanks of the amount that is chosen", () => {
  const page = file("public/buzzy/setup.js");
  assert.ok(/\.warning\b/.test(page) && /\.thanks\b/.test(page), "setup.js shows no warning or no thanks");
});

console.log("\nTalking about it\n");

await import("../public/buzzy/setup-match.js" as string);
const { matchSay } = (globalThis as unknown as { BeeZillaSetupMatch: { matchSay(step: string, words: string, data: unknown): { kind: string } } }).BeeZillaSetupMatch;
const answers = (id: StepId, question: string) => {
  const f = FACTS[0]!;
  return matchSay(id, question, { steps: setupSteps(f), modes: modeChoices(f), levels: LEVEL_CHOICES }).kind === "explain";
};
ok("every page has questions she can answer from its own words", () => {
  const asked: [StepId, string][] = [["what", "What does that mean?"], ["privacy", "Who can see my boards?"], ["control", "Where do the warnings show up?"],
    ["first", "What if something free is better?"], ["pillars", "What does efficiency mean?"], ["ai", "What is an API key?"], ["mode", "What does Lockdown do?"], ["background", "What is generous mode?"]];
  for (const [id, q] of asked) assert.ok(answers(id, q), `${id}: ${q}`);
});

const web = FACTS[0]!;
later("Open says to use a separate computer as well as a second account", /separate computer|another computer|second computer/i.test(wordsOf(mode(web, "open"))));
later("20 names helping newcomers as a fourth thing beside the three", /fourth/i.test(wordsOf(level(20))));
later("20 says what it is for: BeeZilla and the Hive as the way the world uses AI", /\bworld\b/i.test(wordsOf(level(20))));
later("she answers a question about a page's title or first lines: \"What is BeeZilla?\"", answers("what", "What is BeeZilla?"));
later("\"How does BeeZilla make money?\"", answers("first", "How does BeeZilla make money?"));
later("\"What are the three things?\"", answers("pillars", "What are the three things?"));

console.log(`\n${pass} passed, ${fail} failed, ${open} open`);
if (fail) process.exit(1);
