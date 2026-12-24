// What the Hive's screens may ask and show, without a browser: public/buzzy/hive-data.js run on a made-up
// page. In Lockdown nothing about the Hive is asked of the server; a price or a risk that can't be read is
// never shown as free or safe; an answer is sent as the one that was given.
// usage: node scripts/test-sweep-hive-screens.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { hiveStandIn } from "./fixtures/hive-stand-in.mjs";

const read = (n) => readFileSync(new URL("../public/buzzy/" + n, import.meta.url), "utf8");
function load({ mode = "advocate", hive = hiveStandIn(), change = (j) => j } = {}) {
  const events = [], sent = [];
  const window = { bzPrivacy: () => mode, dispatchEvent: (e) => events.push(e.detail.what) };
  const fetch = async (path, o) => {
    sent.push([o.method, path, o.body ? JSON.parse(o.body) : null]);
    const r = hive.handle(o.method, path, o.body ? JSON.parse(o.body) : null);
    return { ok: r.status < 400, status: r.status, json: async () => change(structuredClone(r.json)) };
  };
  vm.runInNewContext(read("hive-data.js"), { window, fetch, CustomEvent: class { constructor(t, i) { this.detail = i.detail; } }, encodeURIComponent });
  return { D: window.BeeZillaHiveData, sent, events, hive, setMode: (m) => { mode = m; } };
}
const plain = (v) => JSON.parse(JSON.stringify(v));

{ // Lockdown: no request at all, whatever is pressed
  const { D, sent } = load({ mode: "lockdown" });
  const m = await D.market();
  assert.deepEqual([m.locked, m.needs.length, m.offers.length, m.asks.length, m.say], [true, 0, 0, 0, "Lockdown is on, so nothing goes to the Hive."]);
  for (const r of [await D.answerOffer("o-free", "yes"), await D.askForLess("o-paid", 10), await D.answerAsk("a-free", "always"), await D.need({ skill: "logos" }), await D.skill({ skill: "logos", honey: 1 }), await D.stop("needs", "n-mine"),
    await D.trade("t-buy", "accept"), await D.answerQuestion("a-free", "ok"), await D.catalogue(), await D.honeyLines()]) assert.equal(r.code, "lockdown");
  assert.equal((await D.question()).question, null);
  assert.deepEqual(sent, [], "nothing goes to the Hive");
}
{ // Switched on while an answer is on its way: what comes back is not shown
  const h = load();
  const wait = h.D.market();
  h.setMode("lockdown");
  const m = await wait;
  assert.deepEqual([m.locked, m.offers.length], [true, 0]);
}
{ // A price that can't be read is not free, and a risk that can't be read is the highest
  const { D } = load({ change: (j) => { if (j.offers) { j.offers[0].honey = "soon"; j.offers[1].honey = 35.4; } if (j.items) j.items[0].risk = null; return j; } });
  const m = await D.market();
  assert.ok(!m.offers.some((o) => o.id === "o-free"), "an offer without a readable price is left out");
  assert.deepEqual([m.offers[0].honey, m.offers[0].free], [35, false]);
  const items = (await D.approvals()).items;
  assert.equal(items.find((a) => a.id === "cheaper_way").risk, 10);
}
{ // Work asked for in return is never shown as free, and nothing that says so half is shown at all
  const swapped = (change) => load({ hive: hiveStandIn().addSwaps(), change }).D.market();
  const o = (await swapped()).offers.find((x) => x.id === "o-swap");
  assert.deepEqual(plain([o.free, o.pay, o.honey, o.swap.title, o.counter.choices]), [false, "swap", 0, "2 logos", [{ value: 1, words: "1 logo" }]]);
  for (const lose of [(x) => { x.swap = null; }, (x) => { x.swap.title = ""; }, (x) => { delete x.pay; x.swap = { title: null }; }]) {
    const m = await swapped((j) => { const x = (j.offers || []).find((k) => k.id === "o-swap"); if (x) lose(x); return j; });
    assert.ok(!m.offers.some((x) => x.id === "o-swap"), "a swap that doesn't say what it asks for is left out");
  }
  const t = (await swapped()).trades[0];
  assert.deepEqual([t.swap.make.title, t.swap.get.state, t.canStop], ["2 logos", "in", true]);
  const { D, sent } = load({ hive: hiveStandIn().addSwaps() });
  await D.askForLess("o-swap", 1);
  await D.trade("t-swap", "stop");
  assert.deepEqual(plain(sent), [["POST", "/api/buzzy/hive/offers/o-swap/answer", { answer: "less", to: 1 }], ["POST", "/api/buzzy/hive/trades/t-swap/stop", {}]]);
}
{ // The answer that was given is the answer that is sent, and only then
  const { D, sent, events } = load();
  await D.answerOffer("o-paid", "always", 40);
  await D.answerAsk("a-work", "no");
  await D.setApproval("hive_look", { answer: "ask" });
  assert.deepEqual(plain(sent), [["POST", "/api/buzzy/hive/offers/o-paid/answer", { answer: "always", limitHoney: 40 }], ["POST", "/api/buzzy/hive/asks/a-work", { answer: "no" }], ["PUT", "/api/buzzy/approvals/hive_look", { answer: "ask" }]]);
  assert.ok(events.includes("approval") && events.includes("market"));
  assert.equal((await D.answerOffer("o-paid", "yes")).code, "already_answered");
  assert.equal((await D.setApproval("send_file", { answer: "general" })).code, "always_ask");
}
{ // Safest first; a server without these routes says so instead of showing anything
  const { D, hive } = load();
  const risks = (await D.approvals()).items.map((a) => a.risk);
  assert.deepEqual(plain(risks), plain(risks).sort((a, b) => a - b));
  hive.off = true;
  assert.equal((await D.market()).code, "off");
}
// The screens themselves: only hive-data.js talks to the server; no made-up Hive ships in the app; other
// people's install numbers never reach a screen; words from the Hive are never put in as markup.
for (const f of ["hive.js", "hive-offers.js", "hive-trades.js", "ask-bar.js", "approvals.html"]) {
  const s = read(f).replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, "");
  assert.doesNotMatch(s, /\bfetch\s*\(|\/api\/buzzy\/(?:hive|approvals)/, `${f} asks the server itself`);
  assert.doesNotMatch(s, /\.install\b/, `${f} shows an install number`);
  assert.doesNotMatch(s, /innerHTML\s*=\s*(?!["'][^"']*["']\s*;|SVG|ICON|X_)[^;]*(?:\.(?:title|does|words|why|line|detail|name|note)\b)/, `${f} puts the Hive's words in as markup`);
  assert.doesNotMatch(s, /stand-in|hiveStandIn/, `${f} carries made-up data`);
}
// Trading is practice, and every place that speaks of it says so: nobody else is there, no honey is worth
// anything, and there is no check that a sentence could promise.
{
  const says = (f, re, why) => assert.match(read(f), re, `${f}: ${why}`);
  says("agents.js", /practice trades with made-up people/, "the window's own line");
  says("hive-trades.js", /the people and the honey are made up/, "the honey's line");
  says("approvals.html", /The Hive is practice: its people and honey are made up\./, "the page's own line");
  for (const f of ["agents.js", "hive.js", "hive-offers.js", "hive-trades.js", "ask-bar.js", "approvals.html"]) assert.doesNotMatch(read(f), /safety check|trades with other people/, f);
  const words = readFileSync(new URL("../src/lib/buzzy/hive/words.ts", import.meta.url), "utf8");
  const lines = words.slice(words.indexOf("export function askLine"), words.indexOf("export const lookWords")).match(/case "hive_[^\n]+/g);
  assert.equal(lines.length, 7);
  for (const l of lines) {
    assert.match(l, /practice Hive|made-up (?:maker|buyer)/, l);
    assert.doesNotMatch(l, /\} honey\b/, l);
  }
}
{ // A mode the server couldn't read pauses the approvals without being called Lockdown
  const { D } = load({ change: (j) => (j.items ? { ...j, paused: true, unread: true } : j) });
  const r = await D.approvals();
  assert.deepEqual([r.paused, r.unread], [true, true]);
  assert.deepEqual([(await load({ mode: "lockdown" }).D.approvals()).unread], [false]);
  assert.match(read("approvals.html"), /unread \? "Your privacy mode couldn\\u2019t be read/);
}
{ // A colony's example name is work or a hobby, never something private
  const themes = read("agents.js").match(/var THEMES = \[[\s\S]*?\n {2}\];/)[0];
  assert.ok(themes.match(/name: "/g).length >= 8);
  assert.doesNotMatch(themes, /name: "[^"]*(?:health|family|money|legal)|purpose: "[^"]*(?:health|wellbeing|family|money)/i);
}
{ // A folded row is one shape: its outer ends point outward, like a button on its own
  const css = read("shapes.css"), t = "var\\(--bz-fold-tip\\)", end = `calc\\(100% - ${t}\\) 0, 100% 50%, calc\\(100% - ${t}\\) 100%`;
  assert.match(css, new RegExp(`\\.bz-fold > :first-child \\{ clip-path: polygon\\(${t} 0, ${end}, ${t} 100%, 0 50%\\)`));
  assert.match(css, new RegExp(`\\.bz-fold > \\* \\{[^}]*clip-path: polygon\\(0 0, ${end}, 0 100%, ${t} 50%\\)`));
  assert.doesNotMatch(css, /\.bz-fold > :(?:last|only)-child/);
}
console.log("hive-screens: Lockdown asks nothing, prices and risks fail safe, answers go as given");
