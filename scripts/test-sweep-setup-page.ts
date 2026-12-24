/**
 * The setup page's own script (public/buzzy/setup.js) run against a small stand-in page: what a
 * press saves, what it says when a save fails, that Open asks first, that a suggestion saves
 * nothing, that a key is never left behind, and that BeeZillaSetup keeps its promises to the
 * talking part. How it looks and how the keyboard feels in a real browser is probe-setup.mjs.
 *
 * Run: npx tsx scripts/test-sweep-setup-page.ts   (CI runs every test-sweep-* by name)
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { LEVEL_CHOICES, modeChoices, setupSteps } from "../src/lib/buzzy/setupSteps";

const read = (p: string) => readFileSync(new URL("../public/buzzy/" + p, import.meta.url), "utf8");
const page = read("setup.html"), js = read("setup.js"), css = read("setup.css");
let pass = 0, fail = 0;
const ok = async (name: string, fn: () => void | Promise<void>) => {
  try { await fn(); pass++; console.log(`  ok   ${name}`); }
  catch (e) { fail++; console.log(`  FAIL ${name}: ${(e as Error).message}`); }
};
const settle = async () => { for (let i = 0; i < 30; i++) await Promise.resolve(); await new Promise((r) => setImmediate(r)); };

// ── a page small enough to read: elements, bubbling events, focus ────────────
let active: any = null;
const focusOn = (n: any) => { active = n; };
/** A node and everything it stands in, innermost first. */
const up = (n: any): any[] => (n ? [n, ...up(n.parentNode)] : []);
class Node_ {
  children: any[] = []; parentNode: any = null; attrs: Record<string, string> = {}; on: Record<string, any[]> = {};
  hidden = false; disabled = false; value = ""; tabIndex = -1; id = ""; own = ""; type = ""; href = "";
  style = { props: {} as Record<string, string>, setProperty(k: string, v: string) { this.props[k] = v; } };
  constructor(public nodeName: string) {}
  get className() { return this.attrs.class ?? ""; } set className(v: string) { this.attrs.class = v; }
  get classList() {
    const all = () => this.className.split(/\s+/).filter(Boolean);
    return {
      contains: (c: string) => all().includes(c),
      add: (c: string) => { if (!all().includes(c)) this.className = [...all(), c].join(" "); },
      toggle: (c: string, want: boolean) => { this.className = [...all().filter((x) => x !== c), ...(want ? [c] : [])].join(" "); },
    };
  }
  get textContent(): string { return this.own + this.children.map((c) => c.textContent).join(""); }
  set textContent(v: string) { this.children.forEach((c) => { c.parentNode = null; }); this.children = []; this.own = v; }
  set innerHTML(v: string) { this.textContent = ""; assert.match(v, /^<svg /, "only the page's own icons are markup"); this.appendChild(new Node_("svg")); }
  get firstChild() { return this.children[0] ?? null; }
  appendChild(c: any) { if (c.parentNode) c.parentNode.children = c.parentNode.children.filter((x: any) => x !== c); c.parentNode = this; this.children.push(c); return c; }
  setAttribute(k: string, v: string) { this.attrs[k] = String(v); if (k === "type") this.type = v; }
  getAttribute(k: string) { return this.attrs[k] ?? null; }
  hasAttribute(k: string) { return k in this.attrs; }
  removeAttribute(k: string) { delete this.attrs[k]; }
  addEventListener(t: string, f: any) { (this.on[t] ??= []).push(f); }
  get isConnected(): boolean { return up(this).at(-1) === body; }
  matches(sel: string) { return sel.split(",").some((s) => { s = s.trim(); return s[0] === "." ? this.classList.contains(s.slice(1)) : s[0] === "[" ? this.getAttribute(s.slice(1).split("=")[0]!) === s.split('"')[1] : this.nodeName === s; }); }
  closest(sel: string): any { return up(this).find((n) => n.matches(sel)) ?? null; }
  all(): any[] { return [this, ...this.children.flatMap((c) => c.all())]; }
  querySelectorAll(sel: string) { return this.all().slice(1).filter((n) => n.matches(sel)); }
  querySelector(sel: string) { return this.querySelectorAll(sel)[0] ?? null; }
  focus() { focusOn(this); }
  getBoundingClientRect() { return { top: 0 }; }
  scrollIntoView() {}
  fire(type: string, more: Record<string, unknown> = {}) {
    if (this.disabled && type === "click") return;
    const e = { type, target: this, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; }, ...more };
    for (const n of up(this)) for (const f of n.on[type] ?? []) f(e);
    return e;
  }
}
class Text_ extends Node_ { constructor(t: string) { super("#text"); this.own = t; } matches() { return false; } }
const body = new Node_("body");

function open(o: { app?: () => Promise<unknown>; hash?: string; answer?: Record<string, unknown>; status?: number; local?: boolean; modeSaved?: boolean; mode?: string } = {}) {
  body.children = [];
  const root = new Node_("main"); root.id = "setupPage"; body.appendChild(root);
  for (const id of ["setupSteps", "setupWhere", "setupTitle", "setupLead", "setupBody", "setupNote", "setupSays", "setupFoot", "setupBack", "setupNext", "setupLater", "setupTalkSlot"]) {
    assert.ok(page.includes(`id="${id}"`), `setup.html has #${id}`);
    const n = new Node_(/Back|Next|Later/.test(id) ? "button" : "div"); n.id = id; root.appendChild(n);
    const tag = new RegExp(`<[^>]*id="${id}"[^>]*>([^<]*)`).exec(page)!;
    n.own = tag[1]!; n.hidden = / hidden[ >]/.test(tag[0]);
  }
  const facts: { local: boolean; ownKey: boolean; ai?: "beezilla" | "own" | "none" | "expired" } = { local: !!o.local, ownKey: false, ...(o.local ? { ai: "none" } : {}) };
  const calls: { method: string; url: string; body: any }[] = [];
  const events: [string, any][] = [];
  const went: string[] = [];
  const failing = new Set<string>();
  const key: any = { saved: false };
  const refuse = { ok: false, error: "The database is resting." };
  const listeners: Record<string, any[]> = {};
  const mode = {
    now: o.mode ?? "advocate", had: !!o.modeSaved, chose: [] as [string, unknown][],
    get() { return mode.now; }, saved() { return mode.had; }, info() { return { confirm: "Everyone will see your boards.", openSays: "" }; }, ready: Promise.resolve(),
    choose(m: string, yes?: boolean) {
      mode.chose.push([m, yes]);
      if (failing.has("mode")) return Promise.resolve({ ok: false, status: 0 });
      if (m === "open" && yes !== true) return Promise.resolve({ ok: false, confirmNeeded: true, confirm: "Everyone will see your boards." });
      mode.now = m; mode.had = true;
      return Promise.resolve({ ok: true });
    },
  };
  const win: any = {
    innerHeight: 800, ...(o.app ? { beezilla: { app: { openSettings: o.app } } } : {}), BeeZillaMode: mode, BeeZillaShell: { go: () => { throw new Error("setup is a page of its own: Talk loads for real"); } },
    addEventListener: (t: string, f: any) => { (listeners[t] ??= []).push(f); },
    removeEventListener: (t: string, f: any) => { listeners[t] = (listeners[t] ?? []).filter((x) => x !== f); },
    dispatchEvent: (e: any) => { events.push([e.type, e.detail]); (listeners[e.type] ?? []).forEach((f) => f(e)); },
  };
  const location = { hash: o.hash ?? "", pathname: "/buzzy/setup", search: "", get href() { return "/buzzy/setup"; }, set href(p: string) { went.push(p); } };
  const history = { state: null, replaceState: (_s: unknown, _t: string, u: string) => { location.hash = "#" + u.split("#")[1]; } };
  const fetch = (url: string, init: any) => {
    const sent = init.body ? JSON.parse(init.body) : undefined;
    calls.push({ method: init.method, url, body: sent });
    const json = (b: unknown, status = 200) => Promise.resolve({ ok: status < 400, status, json: () => Promise.resolve(b) });
    if (failing.has(init.method + " " + url)) return json(refuse, 500);
    if (url === "/api/buzzy/ai-key") {
      if (init.method === "PUT") Object.assign(key, { saved: true, provider: sent.provider, baseUrl: sent.baseUrl, hint: "wxyz", model: sent.model || null });
      if (init.method === "DELETE") { delete key.hint; key.saved = false; }
      facts.ownKey = key.saved;
      return json({ ok: true, key: { ...key }, works: true, providers: [{ id: "openrouter", label: "OpenRouter" }] });
    }
    if (init.method === "PUT") return json({ ok: true });
    return json({
      ok: true, facts: { ...facts }, steps: setupSteps(facts), modes: modeChoices(facts), levels: LEVEL_CHOICES, building: "Being built",
      at: "what", level: null, finished: false, mode: { mode: mode.now, saved: mode.had }, openAvailable: !o.local, ...(o.local ? { openSays: "No one to share with here." } : {}), ...o.answer,
    }, o.status ?? 200);
  };
  const document = {
    getElementById: (id: string) => root.all().find((n) => n.id === id) ?? null, createElement: (t: string) => new Node_(t), createTextNode: (t: string) => new Text_(t),
    get activeElement() { return active; },
  };
  class CustomEvent { detail: any; constructor(public type: string, init: any) { this.detail = init?.detail; } }
  active = null;
  vm.runInNewContext(read("key-check.js"), { window: win, URL, String });
  vm.runInNewContext(js, { window: win, document, location, history, fetch, CustomEvent, Promise, URL, JSON, String, Array, Math, Object, console });
  const $ = (id: string) => document.getElementById(id)!;
  const puts = () => calls.filter((c) => c.method === "PUT" && c.url === "/api/buzzy/setup").map((c) => c.body);
  const press = (label: string) => {
    const b = root.all().find((n) => n.nodeName === "button" && (n.textContent === label || n.getAttribute("aria-label") === label));
    assert.ok(b, `a button "${label}"`); b.fire("click"); return b;
  };
  const radios = () => root.querySelectorAll('[role="radio"]');
  const checked = () => radios().filter((r) => r.getAttribute("aria-checked") === "true").length;
  return { root, win, facts, $, calls, events, went, failing, mode, puts, press, radios, checked, location, listeners, key, says: () => $("setupSays").textContent, api: () => win.BeeZillaSetup };
}

async function main() {
  console.log("\nSetup: the page's script\n");

  await ok("it opens on the saved step, all eight steps named, without saving or moving focus", async () => {
    const p = open({ answer: { at: "control" } }); await settle();
    const names = p.$("setupSteps").children.map((b: any) => b.getAttribute("aria-label"));
    assert.equal(names.length, 8);
    assert.deepEqual(names.slice(1, 4), ["Step 2 of 8: Privacy, done", "Step 3 of 8: Control, you are here", "Step 4 of 8: You first, still to come"]);
    assert.deepEqual(p.$("setupSteps").children.map((b: any) => b.getAttribute("aria-current")).filter(Boolean), ["step"]);
    assert.equal(p.$("setupWhere").textContent, "Step 3 of 8");
    assert.equal(active, null);
    assert.deepEqual(p.puts(), []);
    assert.equal(JSON.stringify(p.events), '[["bz:setup-ready",{}],["bz:setup-step",{"id":"control"}]]');
    assert.match(p.$("setupBody").textContent, /Where we see a privacy risk, we leave a note/);
    assert.ok(!p.$("setupBody").textContent.includes("Being built"), "the notes are there");
    p.api().go("pillars");
    assert.ok(p.$("setupBody").textContent.includes("Being built"), "what isn't there says so");
  });

  await ok("Next, Back and a step's own button move, save the step and put focus on the title", async () => {
    const p = open(); await settle();
    assert.equal(p.$("setupBack").disabled, true);
    p.press("Next"); assert.equal(p.api().at(), "privacy"); assert.equal(active, p.$("setupTitle"));
    p.press("Back"); p.press("Step 6 of 8: Your AI, still to come"); await settle();
    assert.equal(p.api().at(), "ai");
    assert.deepEqual(p.puts(), [{ step: "privacy" }, { step: "what" }, { step: "ai" }]);
    assert.equal(p.location.hash, "#ai", "a reload comes back here");
    assert.equal(p.events.at(-1)![1].id, "ai");
  });

  await ok("the arrow keys move along the steps without opening them", async () => {
    const p = open(); await settle();
    const row = p.$("setupSteps").children;
    row[0].focus();
    row[0].fire("keydown", { key: "ArrowRight" }); assert.equal(active, row[1]);
    row[1].fire("keydown", { key: "End" }); assert.equal(active, row[7]);
    row[7].fire("keydown", { key: "ArrowRight" }); assert.equal(active, row[7]);
    row[7].fire("keydown", { key: "ArrowLeft" }); assert.equal(active, row[6]);
    assert.equal(p.api().at(), "what");
  });

  await ok("#background opens that step; a word that is no step is ignored", async () => {
    let p = open({ hash: "#background" }); await settle(); assert.equal(p.api().at(), "background");
    p = open({ hash: "#nope", answer: { at: "ai" } }); await settle(); assert.equal(p.api().at(), "ai");
  });

  await ok("three modes, none chosen, and Next waits for a pick", async () => {
    const p = open({ hash: "#mode" }); await settle();
    assert.equal(p.radios().length, 3);
    assert.equal(p.checked(), 0);
    assert.match(p.$("setupBody").textContent, /AdvocateRecommended/);
    assert.match(p.$("setupBody").textContent, /We recommend Advocate, and the choice is yours\. Until you pick, your account stays on Advocate\./);
    assert.equal(p.$("setupNext").getAttribute("aria-disabled"), "true");
    p.press("Next");
    assert.equal(p.api().at(), "mode");
    assert.match(p.says(), /Pick a mode first/);
    assert.equal(active, p.radios()[1], "focus is on the recommended one, which is not chosen");
    assert.equal(p.checked(), 0);
    assert.deepEqual([p.mode.chose, p.puts()], [[], []]);
    p.radios()[0].fire("click"); await settle();
    assert.equal(p.$("setupNext").getAttribute("aria-disabled"), null);
    p.press("Next"); assert.equal(p.api().at(), "background");
  });

  await ok("no other way past the modes either, and Later still leaves the account as it is", async () => {
    let p = open(); await settle();
    p.press("Step 8 of 8: Background, still to come");
    assert.equal(p.api().at(), "mode"); assert.match(p.says(), /Pick a mode first/);
    assert.equal(p.api().suggest({ level: 7 }), false);
    p.press("Later"); await settle();
    assert.deepEqual([p.puts().at(-1), p.went, p.mode.chose], [{ later: true }, ["/buzzy/talk"], []]);
    p = open({ answer: { at: "background" } }); await settle();
    assert.equal(p.api().at(), "mode", "left there before a mode was picked");
    p = open({ hash: "#background" }); await settle();          // the link in Settings
    p.press("Start with BeeZilla"); await settle();
    assert.equal(p.api().at(), "mode"); assert.deepEqual(p.went, []); assert.ok(!p.puts().some((b: any) => b.finished));
  });

  await ok("the arrows move between modes without saving; Space saves", async () => {
    const p = open({ hash: "#mode" }); await settle();
    const [lock, adv] = p.radios();
    lock.focus(); lock.fire("keydown", { key: "ArrowRight" }); assert.equal(active, adv);
    assert.deepEqual(p.mode.chose, []);
    adv.fire("keydown", { key: " " }); await settle();
    assert.deepEqual(p.mode.chose, [["advocate", false]]);
    assert.equal(adv.getAttribute("aria-checked"), "true");
    assert.match(p.says(), /Saved\. Your mode is Advocate/);
  });

  await ok("Open asks first: Not now and Esc share nothing, only Yes does", async () => {
    const p = open({ hash: "#mode" }); await settle();
    const card = p.radios()[2];
    for (const no of [() => p.press("Not now"), () => active.fire("keydown", { key: "Escape" })]) {
      card.fire("click"); await settle();
      assert.match(p.$("setupBody").textContent, /Everyone will see your boards/);
      assert.equal(active.textContent, "Share your boards with everyone?");
      no(); await settle();
      assert.doesNotMatch(p.$("setupBody").textContent, /Everyone will see your boards/);
      assert.match(p.says(), /Nothing is shared/);
    }
    assert.deepEqual(p.mode.chose, []);
    card.fire("click"); p.press("Yes, share my boards"); await settle();
    assert.deepEqual(p.mode.chose, [["open", true]]);
    assert.equal(p.api().data().mode.mode, "open");
  });

  await ok("a mode that didn't save says so and stays unchosen", async () => {
    const p = open({ hash: "#mode" }); await settle();
    p.failing.add("mode"); p.radios()[0].fire("click"); await settle();
    assert.match(p.says(), /That didn't save, so your mode is still Advocate/);
    assert.equal(p.checked(), 0);
    p.failing.clear(); p.radios()[0].fire("click"); await settle();
    assert.equal(p.checked(), 1, "and it can be tried again");
  });

  await ok("the app on a computer: Open can't be chosen and says why", async () => {
    const p = open({ hash: "#mode", local: true }); await settle();
    const card = p.radios()[2];
    assert.equal(card.getAttribute("aria-disabled"), "true");
    assert.match(p.$("setupBody").textContent, /Not here: No one to share with here\./);
    card.fire("click"); await settle();
    assert.deepEqual(p.mode.chose, []);
    assert.equal(p.api().suggest({ mode: "open" }), false);
  });

  await ok("in the app's window the AI step opens the app's Settings, asks for no key here, and looks again on the way back", async () => {
    let opened = 0;
    const p = open({ hash: "#ai", local: true, app: () => { opened++; return Promise.resolve({ ok: true }); } }); await settle();
    assert.equal(p.root.querySelectorAll("form").length, 0, "no key is typed on this page");
    assert.match(p.$("setupBody").textContent, /Nothing is connected yet\./);
    assert.match(p.$("setupLead").textContent, /this app has none yet, so it can't answer/);
    p.press("Open the app's Settings"); await settle();
    assert.equal(opened, 1);
    p.facts.ai = "own";
    p.win.dispatchEvent({ type: "focus" }); await settle();
    assert.match(p.$("setupBody").textContent, /Connected: your own AI key\./);
    assert.match(p.$("setupLead").textContent, /uses your own AI key/);
    assert.deepEqual(p.puts(), [], "coming back saves nothing");
  });
  await ok("Settings that doesn't open says where else it is; outside the app's window the key box stays", async () => {
    const p = open({ hash: "#ai", local: true, app: () => Promise.reject(new Error("no")) }); await settle();
    p.press("Open the app's Settings"); await settle();
    assert.match(p.$("setupBody").textContent, /also in the BeeZilla menu/);
    const cli = open({ hash: "#ai", local: true }); await settle();
    assert.equal(cli.root.querySelectorAll("form").length, 1);
    const web = open({ hash: "#ai", app: () => Promise.resolve({ ok: true }) }); await settle();
    assert.equal(web.root.querySelectorAll("form").length, 1, "the website never offers the app's window");
  });
  await ok("the mode step says which of two modes it changes, and nothing when there is one", async () => {
    const where = { here: "app", says: "This is the app's.", link: { label: "Change the website's mode", url: "https://beezilla.example/buzzy/setup#mode" } };
    const p = open({ hash: "#mode", local: true, answer: { where } }); await settle();
    assert.match(p.$("setupBody").textContent, /This is the app's\. Change the website's mode/);
    const web = open({ hash: "#mode" }); await settle();
    assert.equal(web.root.querySelector(".su-where-mode"), null);
  });

  await ok("six amounts, none chosen; 0 warns, 20 says thanks, and the note says nothing spends it", async () => {
    const p = open({ hash: "#background" }); await settle();
    assert.equal(p.radios().length, 6);
    assert.equal(p.checked(), 0);
    assert.doesNotMatch(p.$("setupBody").textContent, /Recommended/);
    assert.match(p.$("setupNote").textContent, /nothing spends it yet/);
    const warn = () => p.root.querySelector(".su-strong");
    p.radios()[0].fire("click"); await settle();
    assert.ok(!warn().hidden && /won't look out for you/.test(warn().textContent));
    p.radios()[2].fire("click"); await settle(); assert.equal(warn().hidden, true);
    p.radios()[5].fire("click"); await settle(); assert.match(warn().textContent, /Thank you/);
    assert.deepEqual(p.puts(), [{ level: 0 }, { level: 7 }, { level: 20 }]);
    p.failing.add("PUT /api/buzzy/setup"); p.radios()[1].fire("click"); await settle();
    assert.match(p.says(), /That didn't save, so your choice is still 20%/);
    assert.equal(p.radios()[5].getAttribute("aria-checked"), "true");
  });

  await ok("Lockdown says that background work is planned to stay off", async () => {
    for (const [mode, hidden] of [["lockdown", false], ["advocate", true]] as const) {
      const p = open({ hash: "#background", mode, modeSaved: true }); await settle();
      const line = p.root.all().find((n) => /plan is for background work to stay off in Lockdown/.test(n.textContent) && !n.children.length);
      assert.equal(line.hidden, hidden, mode);
    }
  });

  await ok("a suggestion marks a choice and saves nothing until Use this", async () => {
    const p = open({ modeSaved: true }); await settle();
    assert.equal(p.api().suggest({ level: 7 }), true);
    assert.equal(p.api().at(), "background");
    assert.equal(p.checked(), 0);
    await settle(); assert.deepEqual(p.puts(), [{ step: "background" }]);
    const use = p.press("Use this: 7 percent, A regular look"); await settle();
    assert.equal(use.getAttribute("aria-label"), null, "a label holding \"close\" (10 percent) would be cut to an icon's shape");
    assert.deepEqual(p.puts().at(-1), { level: 7 });
    assert.equal(p.api().suggest({ mode: "lockdown" }), true);
    p.api().clearSuggestion();
    assert.equal(p.root.querySelectorAll(".is-tipped").length, 0);
    assert.deepEqual(p.mode.chose, []);
    assert.equal(p.api().suggest({ level: 5 }), false);
    assert.equal(p.api().suggest({}), false);
  });

  await ok("choose() saves as a press does, and Open needs a yes there as well", async () => {
    const p = open(); await settle();
    const asked = await p.api().choose({ mode: "open" });
    assert.deepEqual([asked.ok, asked.needsConfirm, asked.confirm], [false, true, "Everyone will see your boards."]);
    assert.equal(p.api().at(), "mode", "the question is on screen");
    assert.deepEqual(p.mode.chose, []);
    assert.equal((await p.api().choose({ mode: "open", confirmed: true })).ok, true);
    assert.equal((await p.api().choose({ mode: "nope" })).ok, false);
    assert.equal((await p.api().choose({ level: 10 })).ok, true);
    p.failing.add("PUT /api/buzzy/setup");
    const no = await p.api().choose({ level: 3 });
    assert.deepEqual([no.ok, no.error], [false, "The database is resting."]);
    assert.equal(p.api().slot(), p.$("setupTalkSlot"));
  });

  await ok("an AI key is sent once and the box is emptied; Google's address gets its line first", async () => {
    const p = open({ hash: "#ai" }); await settle();
    const named = (n: string) => p.root.all().find((x) => x.getAttribute("name") === n);
    const key = named("apiKey"), form = p.root.all().find((x) => x.nodeName === "form");
    assert.equal(key.type, "password"); assert.equal(key.getAttribute("autocomplete"), "off");
    assert.match(form.textContent, /BeeZilla's AI answers you until you add one/);
    form.fire("submit"); assert.match(form.textContent, /Paste your API key first/); assert.equal(active, key);
    named("provider").value = "custom"; named("provider").fire("change");
    for (const [address, google] of [["https://generativelanguage.googleapis.com/v1beta/openai", true], ["https://googleapis.com.example.com/v1", false], ["https://notgoogleapis.com/v1", false]] as const) {
      named("baseUrl").value = address; named("baseUrl").fire("input");
      assert.equal(/Google's terms for its Gemini API \(effective March 23, 2026\)/.test(form.textContent), google, address);
    }
    named("provider").value = "openrouter"; named("provider").fire("change");
    key.value = "AIza" + "x".repeat(35); key.fire("input");
    assert.match(form.textContent, /Google's terms/, "the shape of the key says it too, before anything is sent");
    named("provider").value = "custom"; named("provider").fire("change");
    key.value = " sk-test-abcdefwxyz "; key.fire("input");
    assert.doesNotMatch(form.textContent, /Google's terms/);
    form.fire("submit"); await settle();
    const sent = p.calls.filter((c) => c.method === "PUT" && c.url === "/api/buzzy/ai-key");
    assert.deepEqual([sent.length, sent[0]!.body.apiKey, sent[0]!.body.test], [1, "sk-test-abcdefwxyz", true]);
    assert.equal(key.value, "");
    assert.match(form.textContent, /your key ending wxyz/);
    assert.match(p.$("setupLead").textContent, /yours is connected/, "the step's words follow");
    assert.doesNotMatch(p.root.textContent + p.location.hash + JSON.stringify(p.api().data()), /sk-test/);
    p.press("Remove my key"); await settle();
    assert.match(form.textContent, /No key of yours is saved/);
  });
  await ok("a saved or removed key is told to the page: what Lockdown does to voice may change with it", async () => {
    const p = open({ hash: "#ai" }); await settle();
    const told = () => p.events.filter(([t]) => t === "bz:ai-key").length;
    p.root.all().find((x) => x.getAttribute("name") === "apiKey").value = "sk-test-1234";
    p.root.all().find((x) => x.nodeName === "form").fire("submit"); await settle();
    assert.equal(told(), 1);
    p.press("Remove my key"); await settle();
    assert.equal(told(), 2);
  });
  await ok("where no key can be kept, none is asked for: it says why, and the way on is there", async () => {
    const why = "Keys can't be saved here yet: this BeeZilla has no secret of its own to lock them with.";
    const p = open({ hash: "#ai", answer: { keysOff: why } }); await settle();
    const named = (n: string) => p.root.all().find((x) => x.getAttribute("name") === n), form = p.root.all().find((x) => x.nodeName === "form");
    assert.ok(form.textContent.includes(why));
    for (const n of ["provider", "baseUrl", "apiKey", "model"]) assert.ok(up(named(n)).some((x: any) => x.hidden), `${n} isn't asked for`);
    named("apiKey").value = "sk-test-1234"; form.fire("submit"); await settle();
    assert.equal(p.calls.filter((c) => c.method === "PUT" && c.url === "/api/buzzy/ai-key").length, 0);
    p.press("Skip for now"); assert.equal(p.api().at(), "mode");
  });
  await ok("a refused key is said, not saved", async () => {
    const p = open({ hash: "#ai" }); await settle();
    p.failing.add("PUT /api/buzzy/ai-key");
    p.root.all().find((x) => x.getAttribute("name") === "apiKey").value = "sk-test-1234";
    p.root.all().find((x) => x.nodeName === "form").fire("submit"); await settle();
    assert.match(p.$("setupBody").textContent, /That key wasn't saved\. The database is resting\./);
    p.press("Skip for now"); assert.equal(p.api().at(), "mode", "skipping is Next");
  });
  await ok("nothing in the script stores or logs", () => {
    assert.doesNotMatch(js, /localStorage|sessionStorage|console\.|document\.cookie|indexedDB/);
    assert.doesNotMatch(js, /bz\.privacy|\/api\/buzzy\/privacy/, "the mode has one writer: BeeZillaMode");
  });

  await ok("Start finishes and goes to Talk; Later puts it off and goes to Talk", async () => {
    let p = open({ hash: "#background", modeSaved: true }); await settle();
    assert.equal(p.$("setupNext").textContent, "Start with BeeZilla");
    p.press("Start with BeeZilla"); await settle();
    assert.deepEqual(p.puts(), [{ finished: true, step: "what" }]); assert.deepEqual(p.went, ["/buzzy/talk"]);
    p = open(); await settle();
    p.press("Later"); await settle();
    assert.deepEqual(p.puts(), [{ later: true }]); assert.deepEqual(p.went, ["/buzzy/talk"]);
  });
  await ok("if that save fails it says so, and nobody is stuck", async () => {
    const p = open(); await settle();
    p.failing.add("PUT /api/buzzy/setup"); p.press("Later"); await settle();
    assert.deepEqual(p.went, []); assert.match(p.says(), /That didn't save/);
    p.press("Later"); await settle(); assert.deepEqual(p.went, ["/buzzy/talk"]);
  });
  await ok("signed out, or the steps not loading, is said with a way on", async () => {
    let p = open({ status: 401, answer: { ok: false } }); await settle();
    assert.match(p.$("setupLead").textContent, /Sign in to set up/); assert.equal(p.$("setupFoot").hidden, true);
    assert.equal(p.root.querySelector("a").href, "/buzzy/login?next=%2Fbuzzy%2Fsetup");
    p = open({ status: 500, answer: { ok: false, error: "Down." } }); await settle();
    assert.match(p.$("setupLead").textContent, /couldn't be loaded\. Down\./); p.press("Try again");
  });
  await ok("the mode changed in the bar above shows here", async () => {
    const p = open({ hash: "#mode" }); await settle();
    p.win.dispatchEvent({ type: "bz:privacy", detail: { mode: "lockdown" } });
    assert.equal(p.radios()[0].getAttribute("aria-checked"), "true");
  });
  await ok("leaving the page lets go of the window", async () => {
    const p = open(); await settle();
    body.children = []; p.root.parentNode = null;
    p.win.dispatchEvent({ type: "bz:page", detail: {} });
    assert.equal(p.api(), undefined);
    assert.equal(Object.values(p.listeners).flat().length, 0);
  });

  console.log("\nSetup: the page around it\n");

  await ok("the page loads what it needs, in order, and is in the pages the server serves", () => {
    for (const f of ["/buzzy/fold.css", "/buzzy/setup.css", "/buzzy/nav.css"]) assert.ok(page.includes(`href="${f}"`), f);
    assert.ok(page.indexOf('src="/buzzy/privacy.js"') < page.indexOf('src="/buzzy/setup.js"'));
    assert.match(page, /<script src="\/buzzy\/setup-talk\.js" defer><\/script>/);
    assert.match(readFileSync(new URL("../src/lib/buzzy/pages.nitro.ts", import.meta.url), "utf8"), /const PAGES = new Set\(\[[^\]]*"setup"/);
    assert.match(page, /<p class="su-says" id="setupSays" role="status" aria-live="polite">/);
  });
  await ok("the words on the page keep the setup rules", () => {
    const seen = page.replace(/<!--[\s\S]*?-->/g, "") + js.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
    assert.doesNotMatch(seen, /\balways\b|guarantee|anonymous|will save|\u2014/i);
    assert.doesNotMatch(css, /border-radius|clip-path:[^;]*!important/);
  });
  await ok("privacy.js gives a page of its own the mode, and a second copy changes nothing", () => {
    const src = read("privacy.js");
    const win: any = { addEventListener() {}, dispatchEvent() {} };
    let asked = 0;
    const ctx = { window: win, localStorage: { getItem: () => null, setItem() {} }, CustomEvent: class {}, Array, Promise, JSON, setTimeout() {},
      fetch: () => { asked++; return new Promise(() => {}); }, document: { addEventListener() {}, getElementById: () => null } };
    vm.runInNewContext(src, ctx);
    const first = win.BeeZillaMode;
    assert.ok(first && typeof first.choose === "function", "a page without the control has the mode");
    vm.runInNewContext(src, ctx);
    assert.ok(win.BeeZillaMode === first && asked === 1, "one reader and writer of the setting per page");
  });

  console.log(`\n${pass} passed, ${fail} failed`);
  if (fail) process.exit(1);
}
main().catch((e) => { console.error(e); process.exit(1); });
