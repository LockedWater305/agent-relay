// The mode is one main setting, first in Settings, with a sign beside the gear on every page
// (docs/decisions/the-mode-is-a-main-setting.md). Plain node, no browser: part 1 reads the sources,
// part 2 runs privacy.js and mode-setting.js on a small stand-in page and presses the buttons.
// The picture itself is scripts/probe-mode-in-settings.mjs (a real browser).
//   usage: node scripts/test-sweep-mode-setting.mjs
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import vm from "node:vm";

const root = path.resolve(import.meta.dirname, "..");
const at = (p) => path.join(root, p);
const read = (p) => (existsSync(at(p)) ? readFileSync(at(p), "utf8") : "");
let failed = 0, passed = 0;
const check = (name, ok, detail) => {
  if (ok) { passed++; return; }
  failed++;
  console.log("FAIL ", name, detail === undefined ? "" : "— " + (typeof detail === "string" ? detail : JSON.stringify(detail)));
};

const nav = read("public/buzzy/nav.js"), talk = read("public/buzzy/talk.html");
const privacy = read("public/buzzy/privacy.js"), setting = read("public/buzzy/mode-setting.js"), css = read("public/buzzy/mode-setting.css");
const ORDER = ["lockdown", "advocate", "open"];

// ── 1. Where it is ──────────────────────────────────────────────────────────────────────────
const secs = [...nav.matchAll(/<div class="bzs-sec" data-bzs="([\w-]+)"/g)].map((m) => m[1]);
check("the mode is the first section of Settings", secs[0] === "mode", secs.join());
check("Lockdown, Advocate, Open, in that order, as one group of choices", [...setting.matchAll(/role="radio" data-mode="(\w+)"/g)].map((m) => m[1]).join() === ORDER.join() && /class="fold bzm-row" role="radiogroup"/.test(setting));
check("the arrow keys walk in the order they stand", new RegExp(`var ORDER = \\["${ORDER.join('", "')}"\\];`).test(privacy));
check("Talk has no mode control: no button, no choices, no question", !/privacyBtn|privacyPop|privacyChip|privacyConfirm|class="[^"]*privacy|data-mode="(advocate|lockdown|open)"/.test(talk));
check("nothing styles or looks for the old pop-up and pill", readdirSync(at("public/buzzy")).filter((f) => /\.(css|js|html)$/.test(f)).every((f) => !/privacy-pop|privacyPop|privacy-chip|privacyChip|privacyMin|talk-privacy|pp-slider/.test(read("public/buzzy/" + f))));
const extras = talk.slice(talk.indexOf('<span class="talk-extras">'), talk.indexOf('<p class="talk-drop-hint"'));
check("Live voice and the paper clip stay on the Talk bar, and nothing else is beside them", [...extras.matchAll(/<button[^>]* id="(\w+)"/g)].map((m) => m[1]).join() === "liveBtn,paperToggle", extras.slice(0, 80));
check("the links under it: what each mode does, setting up, background help", ["/buzzy/setup#mode", "/buzzy/setup", "/buzzy/setup#background"].every((h) => setting.includes(`href="${h}"`)));
check("a phone's sign is an icon with its word in its label", /classList\.toggle\("bz-hex-icon"/.test(setting) && /#privacyBtn\.bz-hex-icon \.pv-label \{ display: none; \}/.test(css) && /setAttribute\("aria-label", "Mode: " \+ m\.label/.test(setting));

// ── once per document, on every page ────────────────────────────────────────────────────────
const pages = readdirSync(at("public/buzzy")).filter((f) => f.endsWith(".html"));
const loaders = pages.filter((f) => /<script[^>]*src="\/buzzy\/privacy\.js"/.test(read("public/buzzy/" + f)));
check("Talk loads privacy.js early, once", (talk.match(/src="\/buzzy\/privacy\.js"/g) || []).length === 1, loaders);
check("nav.js loads it, and the setting, on every page with the gear", /\(window\.BeeZillaMode \? \[\] : \["\/buzzy\/privacy\.js"\]\)\.concat\("\/buzzy\/mode-setting\.js"\)/.test(nav) && /if \(hide\) close\(false\);\s*else loadMode\(\);/.test(nav));
check("…once: one ask per document, in order", /if \(modeAsked\) return;\s*modeAsked = true;/.test(nav) && /s\.async = false; \/\/ in this order/.test(nav));
check("Talk's copy that comes with its header is not asked for again", /if \(s\.src && window\.BeeZillaMode && \/\\\/buzzy\\\/privacy\\\.js/.test(nav));
check("a second run of either file does nothing", /"use strict";[\s\S]{0,300}if \(window\.BeeZillaMode\) return;/.test(privacy) && /if \(window\.BeeZillaModeSetting\) return;/.test(setting));

// ── what gives way to the wider dock ────────────────────────────────────────────────────────
check("the dock says how big it is", /:root \{ --bz-dock-w: \d+px; --bz-dock-h: \d+px; \}[\s\S]*@media \(max-width: 640px\) \{\s*:root \{ --bz-dock-w: 60px; --bz-dock-h: \d+px; \}/.test(css));
for (const f of ["browse.css", "oneboard.css", "recipes.html", "orchestrate.html"]) check(`${f} keeps clear of its height`, /var\(--bz-dock-h, 6[06]px\)/.test(read("public/buzzy/" + f)));
check("Sketch's foot keeps clear of its width", /var\(--bz-dock-w, 66px\)/.test(read("public/buzzy/sketch.html")));
check("the board's zoom bar steps aside for the whole dock", /function clearGear\(\) \{\s*zoom\.style\.marginRight = "";\s*var g = document\.getElementById\("bzDock"\);/.test(read("public/buzzy/whiteboard.js")));

// ── the words ───────────────────────────────────────────────────────────────────────────────
// No sentence sends a person to the Talk bar for the mode.
const walk = (dir) => readdirSync(at(dir), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(`${dir}/${e.name}`) : [`${dir}/${e.name}`]));
const wrong = [];
for (const f of [...walk("src/lib/buzzy"), ...walk("public/buzzy")].filter((f) => /\.(ts|tsx|js|html|css|json)$/.test(f))) {
  read(f).split("\n").forEach((line, i) => {
    if (/(privacy|lockdown|advocate|\bmodes?\b)[^.;"]{0,60}\bon the (?:website's )?Talk bar\b|website's Talk bar|Talk bar's privacy|privacy (?:button|slider|pop-up)|Talk bar → Privacy/i.test(line)) wrong.push(`${f}:${i + 1}`);
  });
}
check('no sentence says the mode is "on the Talk bar"', wrong.length === 0, wrong.join(", "));

// ── 2. What it does ─────────────────────────────────────────────────────────────────────────
class El {
  constructor(doc, tag, attrs = {}) { this.doc = doc; this.tagName = tag.toUpperCase(); this.attrs = { ...attrs }; this.kids = []; this.on = {}; this.text = ""; this.tabIndex = 0; this.title = ""; this.disabled = false; this.hidden = "hidden" in attrs; this.classes = new Set(); }
  get id() { return this.attrs.id || ""; } set id(v) { this.attrs.id = v; }
  get textContent() { return this.text; } set textContent(v) { this.text = String(v); }
  get classList() { const c = this.classes; return { toggle: (n, on) => (on ? c.add(n) : c.delete(n)) }; }
  set innerHTML(html) {
    this.html = html; this.kids = [];
    const inside = [this];
    for (const m of html.matchAll(/<(\/?)(div|button|a)\b([^>]*)>([^<]*)/g)) {
      if (m[1]) { inside.pop(); continue; }
      const attrs = Object.fromEntries([...m[3].matchAll(/([\w-]+)(?:="([^"]*)")?/g)].map((x) => [x[1], x[2] ?? ""]));
      inside.push(inside.at(-1).appendChild(new El(this.doc, m[2], attrs))); inside.at(-1).text = m[4];
    }
  }
  get innerHTML() { return this.html || ""; }
  setAttribute(k, v) { this.attrs[k] = String(v); } getAttribute(k) { return this.attrs[k] ?? null; }
  addEventListener(t, f) { (this.on[t] ||= []).push(f); }
  fire(t, e = {}) { (this.on[t] || []).forEach((f) => f({ preventDefault() { this.stopped = true; }, ...e })); }
  click() { if (!this.disabled) this.fire("click"); }
  focus() { this.doc.activeElement = this; }
  scrollIntoView() {}
  appendChild(k) { k.parent = this; this.kids.push(k); return k; }
  insertBefore(k, ref) { k.parent = this; this.kids.splice(this.kids.indexOf(ref), 0, k); }
  contains(x) { for (; x; x = x.parent) if (x === this) return true; return false; }
  all() { return this.kids.flatMap((k) => [k, ...k.all()]); }
  querySelectorAll(sel) {
    const want = [...sel.matchAll(/\[([\w-]+)="([^"]*)"\]/g)].map((m) => [m[1], m[2]]);
    return this.all().filter((k) => want.every(([a, v]) => k.attrs[a] === v));
  }
  querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
}
const tick = async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); await new Promise((r) => setImmediate(r)); };

// A page with the dock nav.js builds, an account behind /api/buzzy/privacy, and this browser's storage.
async function page({ account = { mode: "advocate", saved: false }, stored = null, put = () => ({ status: 200, body: { ok: true } }), get = true, late = false } = {}) {
  const doc = { activeElement: null };
  doc.body = new El(doc, "body"); doc.head = new El(doc, "head");
  const byId = (id) => doc.body.all().find((k) => k.id === id) || doc.head.all().find((k) => k.id === id) || null;
  doc.getElementById = byId; doc.createElement = (t) => new El(doc, t);
  const dock = doc.body.appendChild(new El(doc, "div", { id: "bzDock" }));
  const gear = dock.appendChild(new El(doc, "button", { id: "bzGear" }));
  const panel = dock.appendChild(new El(doc, "div", { id: "bzSettings", hidden: "" }));
  panel.appendChild(new El(doc, "div", { "data-bzs": "mode", hidden: "" }));
  const store = new Map(stored ? [["bz.privacy", stored]] : []), puts = [], events = [], listeners = {};
  class Ev { constructor(type, init = {}) { this.type = type; this.detail = init.detail; this.defaultPrevented = false; } preventDefault() { this.defaultPrevented = true; } }
  const win = {
    document: doc, CustomEvent: Ev, Event: Ev, Promise, JSON, String, Array, setTimeout() {}, // trying again is test-privacy-words.mjs's
    localStorage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) },
    addEventListener: (t, f) => (listeners[t] ||= []).push(f),
    dispatchEvent: (e) => { events.push(e.type); (listeners[e.type] || []).forEach((f) => f(e)); return !e.defaultPrevented; },
    fetch: async (_url, init) => {
      if (init.method !== "PUT") return get ? { ok: true, json: async () => ({ ok: true, ...account }) } : { ok: false, status: 500 };
      const body = JSON.parse(init.body); puts.push(body);
      const r = await put(body, puts.length);
      if (!r) throw new Error("offline");
      return { ok: r.status === 200, status: r.status, json: async () => r.body };
    },
  };
  win.window = win;
  let from = null;
  win.BeeZillaSettings = {
    gear, panel, isOpen: () => !panel.hidden, from: () => from,
    open: (f) => { if (!panel.hidden) return; from = f || gear; panel.hidden = false; win.dispatchEvent(new Ev("bz:settings", { detail: { open: true } })); },
    close: () => { panel.hidden = true; win.dispatchEvent(new Ev("bz:settings", { detail: { open: false } })); },
  };
  const ctx = vm.createContext(win);
  const files = late ? [setting, privacy] : [privacy, setting];
  files.forEach((src, i) => vm.runInContext(src, ctx, { filename: `file-${i}` }));
  await tick();
  const radio = (m) => dock.querySelector(`[role="radio"][data-mode="${m}"]`);
  return {
    win, doc, dock, panel, puts, events, store, ctx, radio, id: byId,
    on: () => ORDER.filter((m) => radio(m).attrs["aria-checked"] === "true").join(),
    mode: () => win.bzPrivacy(), focus: () => doc.activeElement && (doc.activeElement.id || doc.activeElement.attrs["data-mode"]),
    esc: () => win.dispatchEvent(new Ev("bz:settings-esc")), key: async (k) => { doc.activeElement.fire("keydown", { key: k }); await tick(); },
    press: async (el) => { el.focus(); el.click(); await tick(); },
  };
}

if (setting) {
  let p = await page({ account: { mode: "lockdown", saved: true } });
  check("a saved Lockdown shows on load, on the sign and in Settings", p.mode() === "lockdown" && p.on() === "lockdown" && p.id("privacyBtn").attrs["data-mode"] === "lockdown" && /Lockdown/.test(p.id("privacyBtn").innerHTML));
  check("loading changes nothing on the account", p.puts.length === 0);
  await p.press(p.radio("lockdown"));
  check("nor does pressing the mode the account already has", p.puts.length === 0);
  check("the sign stands before the gear", p.dock.kids.map((k) => k.id).join() === "privacyBtn,bzGear,bzSettings", p.dock.kids.map((k) => k.id).join());
  await p.press(p.id("privacyBtn"));
  check("pressing the sign opens Settings with focus on the mode that is on", !p.panel.hidden && p.focus() === "lockdown" && p.id("privacyBtn").attrs["aria-expanded"] === "true");
  await p.press(p.id("privacyBtn"));
  check("pressing it again closes Settings", p.panel.hidden && p.id("privacyBtn").attrs["aria-expanded"] === "false");

  p = await page();
  check("someone who never chose is on Advocate, and it isn't written down as a choice", p.on() === "advocate" && !p.store.has("bz.privacy") && p.puts.length === 0);
  await p.press(p.radio("advocate"));
  check("pressing the mode it already shows makes it their choice", JSON.stringify(p.puts) === '[{"mode":"advocate"}]' && p.on() === "advocate" && p.win.BeeZillaMode.saved() && /Your mode is Advocate/.test(p.id("privacySaid").textContent), [p.puts, p.id("privacySaid").textContent]);
  await p.press(p.radio("advocate"));
  check("…once", p.puts.length === 1);

  p = await page();
  await p.press(p.id("privacyBtn"));
  await p.key("ArrowRight");
  check("Open asks first: nothing is sent or changed, and the Yes has focus", p.id("privacyConfirm").hidden === false && p.puts.length === 0 && p.mode() === "advocate" && p.on() === "advocate" && p.focus() === "privacyYes");
  check("Esc answers Not now, and Settings stays", p.esc() === false && p.id("privacyConfirm").hidden && !p.panel.hidden && p.focus() === "advocate");
  check("the next Esc is Settings' own", p.esc() === true);
  await p.press(p.radio("open")); await p.press(p.id("privacyNo"));
  check("Not now changes nothing", p.id("privacyConfirm").hidden && p.puts.length === 0 && p.mode() === "advocate" && p.focus() === "advocate");
  await p.press(p.radio("open")); p.win.BeeZillaSettings.close();
  check("closing Settings with the question open is Not now", p.id("privacyConfirm").hidden && p.puts.length === 0);
  p.win.BeeZillaSettings.open(); await p.press(p.radio("open")); await p.press(p.id("privacyYes"));
  check("Yes shares: one request, with the yes in it", JSON.stringify(p.puts) === '[{"mode":"open","confirm":true}]' && p.mode() === "open" && p.on() === "open" && p.id("privacyConfirm").hidden && p.focus() === "open", p.puts);
  await p.key("ArrowLeft"); await p.key("ArrowLeft");
  check("the arrows walk Open, Advocate, Lockdown", p.on() === "lockdown" && p.focus() === "lockdown" && p.puts.slice(1).map((b) => b.mode).join() === "advocate,lockdown", p.puts);
  check("no request but the Yes carries a confirm", p.puts.filter((b) => "confirm" in b).length === 1);

  p = await page({ account: { mode: "open", saved: true, sharing: true }, put: () => null });
  await p.press(p.id("privacyBtn")); await p.press(p.radio("advocate"));
  check("leaving Open that did not save says the boards are still shared, and shows Open", p.mode() === "open" && p.on() === "open" && /still shared/.test(p.id("privacySaid").textContent), p.id("privacySaid").textContent);
  await Promise.all([p.press(p.radio("lockdown")), p.press(p.radio("advocate"))]); await tick();
  check("…also after two quick tries", p.mode() === "open" && /still shared/.test(p.id("privacySaid").textContent), p.mode());

  p = await page({ put: () => ({ status: 500, body: {} }) });
  await p.press(p.id("privacyBtn")); await p.press(p.radio("lockdown"));
  check("a Lockdown the account did not get holds in this browser, and says so", p.mode() === "lockdown" && p.on() === "lockdown" && /this browser only/.test(p.id("privacySaid").textContent));
  p.win.BeeZillaSettings.close(); p.win.BeeZillaSettings.open();
  check("…and still says so when Settings is opened again", /this browser only/.test(p.id("privacySaid").textContent));
  await p.press(p.radio("open")); await p.press(p.id("privacyYes"));
  check("a Yes that did not save shares nothing and says where you still are", p.mode() === "lockdown" && !p.id("privacyConfirm").hidden && /nothing is shared and you are still on Lockdown/.test(p.id("privacyConfirmErr").textContent) && !p.id("privacyConfirmErr").hidden && !p.id("privacyYes").disabled);

  p = await page({ account: { mode: "advocate", saved: false, openAvailable: false, openSays: "Open needs the website." } });
  await p.press(p.id("privacyBtn")); await p.press(p.radio("open"));
  check("where Open isn't available it says why, with no Yes to press", p.id("privacyConfirmText").textContent === "Open needs the website." && p.id("privacyYes").hidden && p.id("privacyNo").textContent === "OK" && p.focus() === "privacyNo");
  p = await page({ put: (b) => (b.mode === "open" ? { status: 409, body: { code: "not_available_here", error: "Not on this computer." } } : { status: 200, body: {} }) });
  await p.press(p.id("privacyBtn")); await p.press(p.radio("open")); await p.press(p.id("privacyYes"));
  check("…also when only the answer to Yes says so", p.id("privacyConfirmText").textContent === "Not on this computer." && p.id("privacyYes").hidden && p.mode() === "advocate");

  // The app and the website each keep a mode (src/lib/buzzy/appMode.ts): said when there are two.
  check("with one mode to speak of, nothing about another is shown", p.id("privacyWhere").hidden && p.win.BeeZillaMode.where() === null && p.radio("open").attrs["aria-disabled"] === "false");
  const where = { here: "app", says: "This is the app's.", link: { label: "Change the website's mode", url: "https://beezilla.example/buzzy/setup#mode" } };
  const words = { advocate: "Advocate here.", lockdown: "Lockdown here.", open: "Open there." };
  p = await page({ account: { mode: "advocate", saved: true, openAvailable: false, openSays: "Open needs the website.", where, words } });
  const line = p.id("privacyWhere"), link = line.kids.find((k) => k.className === "bzs-link");
  check("in the app it says which mode this is, and links to the website's in the browser", !line.hidden && line.kids[0].textContent === "This is the app's." && link.textContent === where.link.label && link.href === where.link.url && link.target === "_blank");
  check("…the modes are described as they are there", p.id("privacyDesc").textContent === "Advocate here." && p.radio("lockdown").attrs["aria-label"] === "Lockdown: Lockdown here.");
  check("…and Open is marked as off with its reason in view, before anything is pressed", p.radio("open").attrs["aria-disabled"] === "true" && p.id("privacyOpenOff").textContent === "Open needs the website." && p.puts.length === 0);
  p = await page({ account: { mode: "advocate", saved: true, openAvailable: true, where: { here: "website", says: "This is the website's." }, words } });
  check("on the website with a linked computer the modes keep their own words", p.id("privacyWhere").kids.length === 1 && /looks for opportunities/.test(p.id("privacyDesc").textContent));
  p = await page({ account: { mode: "advocate", saved: true, where: { here: "app", says: "Here.", link: { label: "x", url: "javascript:alert(1)" } } } });
  check("only a web address becomes a link", p.id("privacyWhere").kids.length === 1);

  p = await page({ stored: "open", account: { mode: "advocate", saved: false } });
  check("an Open kept only in this browser is not a yes", p.mode() === "advocate" && p.puts.length === 0);
  p = await page({ stored: "lockdown", account: { mode: "advocate", saved: false } });
  check("a Lockdown chosen before there was an account is carried up once", p.mode() === "lockdown" && JSON.stringify(p.puts) === '[{"mode":"lockdown"}]', p.puts);

  const M = p.win.BeeZillaMode;
  const refused = await M.choose("open");
  check("BeeZillaMode.choose still refuses Open without a yes", refused.ok === false && refused.confirmNeeded === true && p.puts.length === 1);
  const chose = await M.choose("advocate");
  check("…and changes the page once the account has it", chose.ok && M.get() === "advocate" && M.saved() && p.on() === "advocate");

  const before = p.puts.length, readers = p.events.filter((e) => e === "bz:mode-ready").length;
  vm.runInContext(privacy, p.ctx); vm.runInContext(setting, p.ctx); await tick();
  check("run again, both files leave the page as it was", p.win.BeeZillaMode === M && p.puts.length === before && p.events.filter((e) => e === "bz:mode-ready").length === readers && p.dock.kids.filter((k) => k.id === "privacyBtn").length === 1);

  p = await page({ account: { mode: "lockdown", saved: true }, late: true });
  check("the setting may arrive before privacy.js", p.on() === "lockdown" && !!p.id("privacyBtn"));
} else check("public/buzzy/mode-setting.js exists", false);

console.log(failed ? `\nmode setting: ${failed} failed, ${passed} passed` : `mode setting: all ${passed} checks passed`);
process.exit(failed ? 1 : 0);
