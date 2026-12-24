// BeeZilla the way a person meets it, in a real browser against the real server. One new account:
//
//   a  sets up: every step, no way past the mode without a pick, Advocate and an amount, kept
//   b  says what they need in the Hive, nothing goes out before a yes, buys one offer for honey and
//      finishes; the honey adds up to the last drop
//   c  offers what they're good at, somebody wants it, they do the work and earn
//   d  approves one kind with a honey limit: the next goes by itself, the limit holds, taken back it asks
//   e  switches to Lockdown in the middle of a trade; every request and row from then on is counted
//   f  shares one board by link; a stranger sees that board and nothing else; stopped it is dead, and
//      Lockdown stops it for good
//   g  answers the question bar: OK, No, put away and brought back from BeeZilla's face
//   h  deletes one conversation
//
// Beside it, each with an account of its own: b and e on a phone (390 wide), and b with the keyboard
// alone. Things are found by the names a person reads (scripts/probes/journey/person.mjs).
// The people and the honey in the Hive are made up (src/lib/buzzy/hive/settings.ts).
//
// usage: node scripts/probe-whole-journey.mjs [origin] [main|phone|keyboard …]
//   The server is started as probe-agent-talk.mjs needs it: a stand-in model and the dev mail log
//   (BZ_MAIL_LOG). CI runs this after that probe on the same server (posttest:agent-hive), and npm gives
//   such a script no arguments: without an origin it is the one in the newest sign-in mail.
//   BZ_PROBE_COOKIE      the account for the main journey, instead of a new one: it must be unused
//   BZ_PROBE_SHOTS       a folder for a picture of every main step
//   CHROME_BIN / BZ_PROBE_CDP   which browser
//   BZ_PROBE_SQL         where the server under test answers { text, params } with { rows }, to count rows
import { createRequire } from "node:module";
import { existsSync, readFileSync } from "node:fs";
import { approvesAKind } from "./probes/journey/approvals.mjs";
import { deletesOne, sharesABoard } from "./probes/journey/boards.mjs";
import { buysByKeyboard } from "./probes/journey/keyboard.mjs";
import { locksDown } from "./probes/journey/lockdown.mjs";
import { newAccount, personAt } from "./probes/journey/person.mjs";
import { answersTheBar } from "./probes/journey/question.mjs";
import { hasSetUp, setsUp } from "./probes/journey/setup.mjs";
import { buys, earns, offersSkills } from "./probes/journey/trade.mjs";

const { chromium } = createRequire(import.meta.url)("playwright");
function mailedOrigin() {
  const log = process.env.BZ_MAIL_LOG || ".data/outbound-mail.jsonl";
  const last = existsSync(log) && readFileSync(log, "utf8").trim().split("\n").at(-1);
  return last ? /https?:\/\/[^/\s"]+(?=\/api\/auth\/magic-link)/.exec(last)?.[0] : "";
}
const args = process.argv.slice(2);
const ORIGIN = (args.find((a) => /^https?:/.test(a)) || process.env.BZ_ORIGIN || mailedOrigin() || "http://127.0.0.1:8080").replace(/\/+$/, "");

const LEGS = {
  // The skills are offered before the approvals and picked up after them: somebody has wanted one by then.
  main: { steps: [setsUp, buys, offersSkills, approvesAKind, earns, locksDown, sharesABoard, answersTheBar, deletesOne] },
  phone: { size: [390, 844], steps: [hasSetUp, buys, locksDown] },
  keyboard: { steps: [hasSetUp, buysByKeyboard] },
};
const asked = args.filter((a) => Object.hasOwn(LEGS, a));

let failures = 0, checks = 0;
const began = Date.now();
const browser = process.env.BZ_PROBE_CDP ? await chromium.connectOverCDP(process.env.BZ_PROBE_CDP)
  : await chromium.launch({ executablePath: process.env.CHROME_BIN || undefined, args: ["--no-sandbox"] });

async function walk(name) {
  const leg = LEGS[name];
  const check = (what, cond, detail) => {
    checks++;
    if (!cond) failures++;
    console.log(`${cond ? "PASS" : "FAIL"} [${name}] ${what}${cond || detail === undefined ? "" : "  " + JSON.stringify(detail).slice(0, 1200)}`);
  };
  const log = (line) => console.log(`     [${name}] ${line}`);
  const cookie = (name === "main" && process.env.BZ_PROBE_COOKIE) || await newAccount(ORIGIN, name);
  const me = await personAt(browser, { origin: ORIGIN, cookie, size: leg.size, name: name === "main" ? "" : name });
  for (const step of leg.steps) {
    const t = Date.now();
    try { await step({ browser, me, cookie, check, log }); } catch (e) {
      check(`${step.name} ran to its end`, false, String((e && e.stack) || e));
      await me.shot(`stopped-in-${step.name}`).catch(() => {});
      break; // the steps after it build on this one
    }
    log(`${step.name}: ${((Date.now() - t) / 1000).toFixed(1)} s`);
  }
  if (me.narrow) check("nothing runs off the side of the phone", !me.past.length, me.past.slice(0, 8));
  check("no page errors", !me.problems.length, me.problems.slice(0, 5));
  await me.context.close();
}

console.log(`the whole journey at ${ORIGIN}`);
await Promise.all((asked.length ? asked : Object.keys(LEGS)).map(walk));
console.log(`${failures ? `${failures} of ${checks} FAILED` : `ALL ${checks} PASSED`} in ${((Date.now() - began) / 1000).toFixed(0)} s`);
process.exit(failures ? 1 : 0);
