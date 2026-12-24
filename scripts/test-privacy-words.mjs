// Guard: the mode setting says what the server says, and Open always asks first.
// Owner, 2026-11-28: the tooltips are "BZilla looks for opportunities...", Lockdown "goes the
// extra mile", Open "shared with everyone so they can build on your work and send you back
// positive changes". Plain node, no dependencies; reads the sources as text.
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createContext, runInContext } from "node:vm";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (p) => readFileSync(path.join(root, p), "utf8");
const js = read("public/buzzy/privacy.js");
const ts = read("src/lib/buzzy/openBoards.ts");
const ui = read("public/buzzy/mode-setting.js"); // the setting itself, first in Settings
const nav = read("public/buzzy/nav.js");
const pilot = read("public/buzzy/pilot.js");

let failures = 0;
const check = (ok, what) => {
  if (!ok) {
    failures++;
    console.error("FAIL:", what);
  }
};

// Join the run of string literals (a + b + c) that starts right here, as written in the source.
function literal(src) {
  const parts = [];
  const re = /\s*(?:\+\s*)?("(?:[^"\\]|\\.)*")/y;
  let m;
  while ((m = re.exec(src))) parts.push(JSON.parse(m[1]));
  return parts.join("");
}
function after(text, marker) {
  const i = text.indexOf(marker);
  return i < 0 ? null : text.slice(i + marker.length);
}

const words = after(ts, "export const MODE_WORDS");
check(words !== null, "openBoards.ts exports MODE_WORDS");
for (const mode of ["advocate", "lockdown", "open"]) {
  const server = literal(after(words ?? "", `${mode}:`) ?? "");
  const page = literal(after(after(js, `${mode}: {`) ?? "", "desc:") ?? "");
  check(server.length > 20, `MODE_WORDS.${mode} was read (${server.length} chars)`);
  check(page === server, `privacy.js ${mode} desc equals MODE_WORDS.${mode}\n  page:   ${page}\n  server: ${server}`);
  check(new RegExp(`role="radio" data-mode="${mode}"`).test(ui), `Settings has the ${mode} radio`);
}
check(/label: "Open",/.test(js), 'Open\'s label is "Open"');
check(!/Open to the world/.test(js), 'privacy.js no longer says "Open to the world"');
check(/var fallback = "advocate"/.test(js), "the page's default is Advocate");

// Each radio carries its sentence as a hover tooltip and as its accessible name.
check(/w = M\.words\(rm\);/.test(ui) && /words: function \(mode\) \{ return MODES\[mode\] \|\| null; \}/.test(js), "the setting's words are privacy.js's own");
check(/r\.title = w\.desc;/.test(ui), "each radio's title is its mode's sentence");
check(/setAttribute\("aria-label", w\.label \+ ": " \+ w\.desc\)/.test(ui), 'each radio\'s aria-label is "<Mode>: <sentence>"');

check(/desc\.textContent = m\.desc;/.test(ui), "the chosen mode's sentence stands under the row");

// The question exists, starts hidden, and Open's yes is sent from the Yes button only.
for (const id of ["privacyConfirm", "privacyConfirmText", "privacyYes", "privacyNo"]) check(ui.includes(`id="${id}"`), `Settings has #${id}`);
check(/id="privacyConfirm"[^>]* hidden>/.test(ui), "the question starts hidden");
check(/#bzDock \[hidden\]\{display:none!important\}/.test(nav), "hidden means hidden in the dock, whatever a page's own styles say");
const yeses = ui.match(/choose\("open"/g) || [];
check(yeses.length === 1, `mode-setting.js chooses Open for the account in exactly one place (found ${yeses.length})`);
const yesFn = after(ui, "function yes() {") ?? "";
const yesBody = yesFn.slice(0, yesFn.indexOf("function choose"));
check(yesBody.includes('M.choose("open", true)'), "that one place is the Yes handler");
check(/yesBtn\.addEventListener\("click", yes\)/.test(ui), "the Yes button runs yes()");
check((ui.match(/\byes\)/g) || []).length === 1, "nothing else runs yes()");
check(/noBtn\.addEventListener\("click", notNow\)/.test(ui), "Not now runs notNow()");
const chooseFn = after(ui, "function choose(mode) {") ?? "";
check(/if \(mode === "open"\) \{ ask\(\); return; \}/.test(chooseFn.slice(0, 400)), "choosing Open asks instead of switching");

// What privacy.js will do with it: Open needs the yes, `confirm` leaves only with one, and the page
// says Open only once the account does.
const chooseApi = after(js, "choose: function (mode, yes) {") ?? "";
check(/if \(mode === "open" && yes !== true\) \{\s*return Promise\.resolve\(\{ ok: false, status: 409, confirmNeeded: true/.test(chooseApi.slice(0, 400)), "without a yes, Open is refused before anything is sent");
const confirms = (js.match(/[{,] confirm: (?!j\b|confirmSaid)/g) || []).length;
check(confirms === 1 && /save\(yes === true \? \{ mode: mode, confirm: yes \} : \{ mode: mode \}\)/.test(chooseApi), `"confirm" is sent from one place, only with a yes (found ${confirms})`);
check(/if \(res\.ok\) \{[^}]*owe\(false\); apply\(mode\); \}/.test(chooseApi), "Open is applied only after the server says yes");
const pickFn = after(js, "function pick(mode) {") ?? "";
check(/if \(!MODES\[mode\] \|\| mode === "open"\) return/.test(pickFn.slice(0, 120)), "pick() never takes Open");
check(/was === "open"\) \{ owe\(false\); apply\("open"\); res\.stillOpen = true; \}/.test(pickFn), "leaving Open that did not save shows Open again");
check(/your boards are still shared\. Please try again\./.test(ui) && /Saved in this browser only\./.test(ui), "and the setting says so, or that it is saved in this browser only");

// Lockdown's sentence says what still goes out, and not only what is off.
const locked = literal(after(words ?? "", "lockdown:") ?? "");
for (const [part, what] of [
  ["no web lookups, and no music, picture or 3D makers", "what is off"],
  ["nothing goes to the Hive", "the Hive"],
  ["the app sends none of your work up to your cloud account", "the push from the app"],
  ["your messages still reach the AI provider that answers you", "the AI that answers"],
  ["any voice goes through BeeZilla's speech AI", "speech"],
  ["with your own AI key, yours, or it is off", "speech with an own key"],
  ["On the website, your work is already in your cloud account", "the website"],
]) check(locked.includes(part), `Lockdown's sentence names ${what}`);
check(locked.length <= 440, `Lockdown's sentence still fits the pop-up on a phone (${locked.length} characters)`);

// Lockdown that did not reach the account says so and keeps trying: privacy.js itself, run with
// stand-ins for the page, the network and the clock.
const tick = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };
async function page({ store = {}, answers }) {
  const timers = [], sent = [];
  const window = { addEventListener() {}, dispatchEvent() {} };
  runInContext(js, createContext({
    window, CustomEvent: class {},
    localStorage: { getItem: (k) => store[k] ?? null, setItem: (k, v) => { store[k] = v; }, removeItem: (k) => { delete store[k]; } },
    setTimeout: (fn, ms) => { timers.push({ fn, ms }); },
    fetch: async (_url, init) => {
      const mode = init.method === "PUT" ? JSON.parse(init.body).mode : null;
      sent.push(mode ?? "GET");
      const status = answers(mode, sent.length);
      if (!status) throw new Error("offline");
      return { ok: status === 200, status, json: async () => ({ ok: true, saved: true, mode: "advocate" }) };
    },
  }));
  await tick();
  return {
    store, sent, timers, unsaved: () => window.BeeZillaMode.unsaved(),
    pick: async (m) => { window.BeeZillaMode.pick(m); await tick(); },
    later: async () => { for (const t of timers.splice(0)) t.fn(); await tick(); },
  };
}
check(/this browser only so far: it has not reached your account yet\. BeeZilla keeps trying\./.test(ui) && /if \(M\.unsaved\(\)\)/.test(ui), "Settings says that Lockdown has not reached the account, for as long as it hasn't");
{
  let up = false;
  const p = await page({ answers: (mode) => (mode && !up ? 0 : 200) });
  await p.pick("lockdown");
  check(p.unsaved() && p.store["bz.privacy"] === "lockdown", "Lockdown that was not saved is on here, and known to be unsaved");
  await p.later();
  check(p.sent.filter((s) => s === "lockdown").length === 2 && p.unsaved(), "it is tried again, and still says so while it fails");
  up = true;
  await p.later();
  check(!p.unsaved() && p.timers.length === 0, "once the account has it, the plain sentence is back and the trying ends");
  const next = await page({ store: p.store, answers: () => 200 });
  check(next.store["bz.privacy"] === "advocate" && next.sent.join() === "GET", "after that the account decides again");
}
{
  const p = await page({ answers: (mode) => (mode ? 0 : 200) });
  await p.pick("lockdown");
  const left = { ...p.store };
  const q = await page({ store: p.store, answers: () => 200 });
  await q.later();
  check(q.store["bz.privacy"] === "lockdown" && q.sent.join() === "GET,lockdown", `the next page keeps an unsaved Lockdown and saves it (${q.sent})`);
  const r = await page({ store: left, answers: (mode) => (mode ? 503 : 200) });
  await r.later();
  await r.pick("advocate");
  await r.later();
  check(r.sent.filter((s) => s === "lockdown").length === 1 && r.store["bz.privacy"] === "advocate", `another choice ends the trying (${r.sent})`);
}
{
  // The retry was on its way when they chose Advocate, and landed after it.
  let p = null, during = null;
  p = await page({ answers: (mode, n) => { if (mode === "lockdown" && n === 3) { during?.(); return 200; } return mode === "lockdown" ? 0 : 200; } });
  await p.pick("lockdown");
  during = () => { p.store["bz.privacy"] = "advocate"; };
  await p.later();
  check(p.sent.at(-1) === "advocate", `a late Lockdown does not stand against a newer choice (${p.sent})`);
}

// The pilot leaves the question on screen after choosing Open.
const pv = after(pilot, 'case "privacy":') ?? "";
const pvBody = pv.slice(0, pv.indexOf('case "history"'));
check(/if \(v !== "open"\) steps\.push\(\{ sel: "#bzSettings \.bzs-close"/.test(pvBody), 'pilot.js closes Settings after every mode except "open"');
check((pvBody.match(/bzs-close/g) || []).length === 1, "pilot.js has no unconditional final Close click");
check(!/privacyYes/.test(pilot), "pilot.js never answers the question");

if (failures) {
  console.error(`privacy words: ${failures} check(s) failed`);
  process.exit(1);
}
console.log("privacy words: all checks passed");
