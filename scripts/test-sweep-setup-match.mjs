// Setting up BeeZilla by talking: what a sentence is taken to mean (public/buzzy/setup-match.js).
// A choice is only ever heard when the whole sentence says it. A "not", a "maybe" or a word that
// doesn't belong gives no choice. The words of the steps come from the real setupSteps.ts text.
//
// usage: node scripts/test-sweep-setup-match.mjs
import { readFileSync } from "node:fs";
import * as nodeModule from "node:module";
import vm from "node:vm";

const read = (p) => readFileSync(new URL("../" + p, import.meta.url), "utf8");
const src = read("public/buzzy/setup-match.js");
const box = vm.createContext({});
vm.runInContext(src, box);
const { matchSay } = box.BeeZillaSetupMatch;

// The real steps, modes and levels, so a renamed one is noticed here. setupSteps.ts is pure data.
let words;
if (typeof nodeModule.stripTypeScriptTypes === "function") {
  const js = nodeModule.stripTypeScriptTypes(read("src/lib/buzzy/setupSteps.ts"), { mode: "strip" });
  words = await import("data:text/javascript," + encodeURIComponent(js));
} else {
  words = await import("../src/lib/buzzy/setupSteps.ts"); // under tsx
}
const facts = { local: false, ownKey: false };
const data = { steps: words.setupSteps(facts), modes: words.modeChoices(facts), levels: words.LEVEL_CHOICES, answers: words.setupAnswers(facts) };

let failures = 0, ran = 0;
const show = (o) => Object.entries(o).filter(([, v]) => v !== undefined).map(([k, v]) => `${k}=${v}`).sort().join(" ");
function say(step, text, want) {
  ran++;
  const got = matchSay(step, text, data);
  if (show(got) === show(want)) return;
  failures++;
  console.log(`FAIL  [${step}] "${text}": wanted ${show(want)}, got ${show(got)}`);
}
const each = (step, list, want) => list.forEach((t) => say(step, t, want));
const none = { kind: "none" }, doubt = { kind: "none", why: "doubt" };

// Finding your way, on any step.
each("what", ["Next.", "next please", "Okay, next.", "Go on", "Let's go.", "Let's continue", "um, next step", "I'm ready", "Can we move on?", "What's next?", "Carry on, please", "Skip this.", "Skip this step, please", "I'm finished"], { kind: "next" });
each("privacy", ["Go back.", "back", "Can you go back, please?", "the previous step", "Could we go back a step"], { kind: "back" });
each("ai", ["later", "I'll do it later", "Can I choose later?", "maybe later", "I'll come back later"], { kind: "later" });
each("control", ["Say that again.", "repeat that please", "Can you say that again?", "Sorry?", "What was that?", "What?", "one more time", "I didn't catch that"], { kind: "repeat" });
each("mode", ["Stop.", "stop talking", "Okay, stop", "Turn off the microphone", "that's enough", "Please be quiet"], { kind: "stop" });
say("what", "Go to step six", { kind: "goto", id: "ai" });
say("what", "step 7", { kind: "goto", id: "mode" });
say("what", "take me to the privacy step", { kind: "goto", id: "privacy" });
say("background", "can you go back to the mode step", { kind: "goto", id: "mode" });
say("mode", "Start over", { kind: "goto", id: "what" });
say("mode", "go to the last step", { kind: "goto", id: "background" });
say("mode", "step twenty", none);
say("what", "skip the privacy part", none);

// Yes and no. "Okay" is a yes that goes on, never one that saves.
each("mode", ["Yes.", "yeah", "Yes, please.", "yep", "That's right", "Yes, use it", "use that one", "Yes, that's it.", "Go ahead", "Sure"], { kind: "yes" });
each("mode", ["Okay.", "got it", "Alright", "fine"], { kind: "yes", soft: true });
each("mode", ["No.", "no thanks", "Not that one.", "No, not that one", "don't", "never mind", "I don't want that one", "not now", "not right now", "cancel"], { kind: "no" });
say("mode", "Yes, next.", { kind: "next", yes: true });
each("mode", ["Yeah, no.", "yes, I don't think so", "yes and no"], none);

// Modes: by name, by place, by being the one we recommend.
each("mode", ["Lockdown", "lock down please", "Locked down.", "I want Lockdown", "I'd like the lockdown mode, please", "Let's go with lockdown", "Can I have Lockdown?", "the first one", "the one on the left", "option one"], { kind: "mode", mode: "lockdown" });
each("mode", ["Advocate", "The middle one.", "the middle one please", "the one in the middle", "second", "number two", "I'll take the advocate", "I think Advocate", "the recommended one", "How about the middle one?", "whatever you recommend"], { kind: "mode", mode: "advocate" });
each("mode", ["Open.", "open mode", "I want open", "the last one", "the third option"], { kind: "mode", mode: "open" });
say("mode", "Yes, Lockdown.", { kind: "mode", mode: "lockdown", yes: true });
say("mode", "No, Lockdown.", { kind: "mode", mode: "lockdown" });
say("mode", "No, I meant the middle one", { kind: "mode", mode: "advocate" });

// A "not" never picks. Naming one turns that one down.
each("mode", ["I don't want open", "not Open", "No open.", "anything but open", "No, not open", "I would never use open", "please not the open one"], { kind: "no", mode: "open" });
each("mode", ["no lockdown", "don't put me on lockdown"], { kind: "no", mode: "lockdown" });
each("mode", ["not the middle one", "not the last one", "I don't want the first one", "don't go back", "neither", "none of them"], none);

// Not sure is not a choice.
each("mode", ["maybe the middle one", "Advocate, I guess", "Lockdown or Advocate", "I'm not sure", "I don't know", "perhaps open", "either one"], doubt);

// Close to a name, and not it.
each("mode", ["open the door", "open my boards", "look down", "avocado", "add a cat", "lockdown the house", "the fifth one", "right one", "I opened a shop", "one two three", "the weather is nice", "next month I'm in Regina", "BeeZilla", "", "   ", "...", "[music]", "asdf qwer"], none);
// Names count only on the step that asks.
each("privacy", ["open", "advocate", "ten percent", "the middle one"], none);

// How much between conversations.
each("background", ["Ten percent.", "ten", "10%", "10 per cent please", "I'd say ten percent", "a close look", "up to ten percent"], { kind: "level", level: 10 });
each("background", ["Three.", "a light touch", "the second one"], { kind: "level", level: 3 });
each("background", ["The most generous.", "generous mode", "twenty", "the maximum", "the most", "the last one"], { kind: "level", level: 20 });
each("background", ["Nothing in the background.", "zero", "0 percent", "only when I ask", "Don't do anything in between", "never", "nothing", "do nothing", "not at all"], { kind: "level", level: 0 });
say("background", "going all in", { kind: "level", level: 15 });
say("background", "No, seven.", { kind: "level", level: 7 });
each("background", ["twelve percent", "ten dollars", "a hundred", "number three", "the middle one", "50 percent", "more", "not much", "less than ten", "ten people work here"], none);
each("background", ["fifteen or twenty", "maybe ten", "ten, I suppose"], doubt);
each("background", ["not ten", "I don't want ten percent"], { kind: "no", level: 10 });
say("background", "No.", { kind: "no" });

// Questions are answered from the page's words, and are never a choice.
each("mode", ["What does Advocate mean?", "what's advocate", "Tell me about Advocate", "Why advocate", "Is Advocate private?", "should I take Advocate"], { kind: "explain", mode: "advocate" });
each("mode", ["What does open do?", "Can people see my boards in open?", "Explain open mode"], { kind: "explain", mode: "open" });
say("mode", "what about lockdown", { kind: "explain", mode: "lockdown" });
each("mode", ["Is my stuff private there?", "what does that mean"], { kind: "explain", about: "this" });
say("mode", "can I change it later?", { kind: "explain", part: "lead" });   // that line says where
each("mode", ["What's the difference between Lockdown and Advocate?", "What are my options?", "what are the modes"], { kind: "explain", about: "all" });
each("mode", ["which one do you recommend?", "which one is best"], { kind: "explain", about: "recommended" });
say("background", "What does ten percent get me?", { kind: "explain", level: 10 });
say("background", "what is generous mode", { kind: "explain", level: 20 });
say("privacy", "What do you do with my health and religion?", { kind: "explain", point: 1 });
say("ai", "what is my own key", { kind: "explain", point: 0 });
// The ordinary questions, however they are put, and what they are not taken for.
each("privacy", ["How do you make money?", "how does BeeZilla earn money", "Do you take a cut?", "What's your business model?"], { kind: "explain", answer: "money" });
each("mode", ["Do you sell my data?", "is my information sold to anyone", "Are you selling our data?"], { kind: "explain", answer: "sell" });
each("what", ["Where is my data stored?", "where are my boards kept", "Where do you keep my stuff?"], { kind: "explain", answer: "stored" });
each("ai", ["Can I use my ChatGPT subscription?", "Does it work with Claude Pro?"], { kind: "explain", answer: "subscription" });
each("ai", ["Does Google train on my data?", "will Gemini learn from what I write?"], { kind: "explain", answer: "google" });
each("ai", ["Which one should I pick?", "what do you recommend I use", "which is best"], { kind: "explain", answer: "pick" });
say("mode", "Which one should I pick?", { kind: "explain", about: "recommended" });
say("pillars", "How do I earn money with this?", { kind: "explain", point: 2 });
say("ai", "Do some companies train on what I send?", { kind: "explain", part: "note" });
say("privacy", "What happens to my address?", { kind: "none" });
each("what", ["what time does the shop open", "who won the game last night", "how old is the queen"], none);

// Whatever is said about Open with a no in it, Open is never what comes out.
for (const lead of ["not", "no", "never", "don't pick", "I do not want", "I don't like", "anything except", "please don't use", "definitely not", "I'd rather not have"]) {
  ran++;
  const got = matchSay("mode", `${lead} open`, data);
  if (got.kind === "mode" || got.kind === "yes") { failures++; console.log(`FAIL  "${lead} open" gave ${show(got)}`); }
}
// Nothing here can throw or choose without the page's data.
for (const d of [undefined, null, {}, { steps: null, modes: "x", levels: 3 }]) {
  ran++;
  if (matchSay("mode", "Lockdown", d).kind !== "none" || matchSay("background", "ten", d).kind !== "none") { failures++; console.log("FAIL  a choice was made with no choices on the page"); }
}
ran++;
if (matchSay("mode", "Lockdown ".repeat(40), data).kind !== "none") { failures++; console.log("FAIL  a very long sentence was taken for a choice"); }
ran++;
if (/\b(?:document|fetch|XMLHttpRequest|localStorage)\s*[.(]/.test(src)) { failures++; console.log("FAIL  setup-match.js reaches for the page or the network"); }

console.log(failures ? `\n${failures} of ${ran} failed` : `setup-match: all ${ran} phrases understood as meant`);
process.exit(failures ? 1 : 0);
