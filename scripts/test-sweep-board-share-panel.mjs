// The Share strip on an Idea Board (public/buzzy/board-share.js) and the link window it opens
// (page-share.js), run without a browser: what is asked, in which order, and what is sent.
// The real page, sizes and overlaps are scripts/probe-board-share.mjs.
// Run: node scripts/test-sweep-board-share-panel.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

// ── just enough of a page: a tree, events that bubble, focus, and simple selectors ─────────────
/** A node and everything it stands in, innermost first. */
const up = (n) => (n ? [n, ...up(n.parentNode)] : []);
let page;
class El {
  constructor(tag) { this.tagName = tag.toUpperCase(); this.nodeType = 1; this.children = []; this.parentNode = null; this.attrs = {}; this.on = {}; this.own = ""; this.hidden = false; this.disabled = false; this.tabIndex = 0; this.offsetHeight = 400;
    const css = this.style = { setProperty: (k, v) => { css[k] = v; }, removeProperty: (k) => { delete css[k]; } }; }
  get className() { return this.attrs.class || ""; } set className(v) { this.attrs.class = v; }
  get id() { return this.attrs.id || ""; } set id(v) { this.attrs.id = v; }
  get classList() { const all = () => this.className.split(/\s+/).filter(Boolean); return { add: (c) => { if (!all().includes(c)) this.className = [...all(), c].join(" "); }, remove: (c) => { this.className = all().filter((x) => x !== c).join(" "); }, contains: (c) => all().includes(c) }; }
  setAttribute(k, v) { this.attrs[k] = String(v); } getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; }
  get textContent() { return this.own + this.children.map((c) => c.textContent).join(" "); } set textContent(v) { this.children = []; this.own = String(v); }
  get firstChild() { return this.children[0] || null; }
  insertBefore(n, ref) { n.remove(); const i = ref ? this.children.indexOf(ref) : this.children.length; assert.ok(i >= 0, "insertBefore: the reference is a child"); this.children.splice(i, 0, n); n.parentNode = this; return n; }
  appendChild(n) { return this.insertBefore(n, null); }
  removeChild(n) { this.children.splice(this.children.indexOf(n), 1); n.parentNode = null; if (page && n.contains(page.document.activeElement)) page.document.activeElement = page.document.body; return n; }
  remove() { if (this.parentNode) this.parentNode.removeChild(this); }
  contains(n) { for (; n; n = n.parentNode) if (n === this) return true; return false; }
  matches(sel) { return [...sel.matchAll(/\.([\w-]+)|\[([\w-]+)(?:="([^"]*)")?\]|^([a-z]+)/g)].every(([, c, a, v, t]) => c ? this.classList.contains(c) : a ? (v === undefined ? a in this.attrs : this.attrs[a] === v) : this.tagName === t.toUpperCase()); }
  walk() { return this.children.flatMap((c) => [c, ...c.walk()]); }
  querySelectorAll(sel) { return this.walk().filter((n) => sel.split(",").some((s) => n.matches(s.trim()))); }
  querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
  closest(sel) { return up(this).find((n) => n.matches && n.matches(sel)) || null; }
  getBoundingClientRect() { return { left: 0, top: 0, right: 400, bottom: 300, width: 400, height: 300 }; }
  getClientRects() { return [1]; }
  focus() { if (!this.disabled) page.document.activeElement = this; }
  addEventListener(t, f) { (this.on[t] ||= []).push(f); } removeEventListener(t, f) { this.on[t] = (this.on[t] || []).filter((x) => x !== f); }
  fire(type, init = {}) {
    const e = { type, target: this, defaultPrevented: false, stopped: false, preventDefault() { this.defaultPrevented = true; }, stopPropagation() { this.stopped = true; }, ...init };
    for (const n of up(this)) { if (e.stopped) break; for (const f of [...(n.on[type] || [])]) f(e); }
    return e;
  }
  click() { assert.ok(!this.disabled, "pressed a disabled button: " + this.textContent); this.focus(); this.fire("click"); }
}
const settle = async () => { for (let i = 0; i < 30; i++) await Promise.resolve(); await new Promise((r) => setTimeout(r, 0)); };

function start(answer) {
  const doc = new El("html"), body = new El("body");
  doc.appendChild(body);
  const document = Object.assign(doc, { body, activeElement: body, documentElement: doc, getElementById: (id) => doc.walk().find((n) => n.id === id) || null, createElement: (t) => new El(t), createElementNS: (_n, t) => new El(t) });
  const calls = [], copied = [];
  const window = { document, innerWidth: 1280, innerHeight: 800, on: {},
    addEventListener: (t, f) => (window.on[t] ||= []).push(f), removeEventListener: (t, f) => { window.on[t] = (window.on[t] || []).filter((x) => x !== f); },
    dispatchEvent: (e) => { for (const f of [...(window.on[e.type] || [])]) f(e); } };
  class CustomEvent { constructor(type, o) { this.type = type; this.detail = o && o.detail; } }
  page = { document, window, calls, copied };
  const ctx = vm.createContext({ window, document, location: { origin: "https://bz.test" }, navigator: { clipboard: { writeText: async (t) => { copied.push(t); } } }, CustomEvent, Event: CustomEvent, setTimeout, clearTimeout, requestAnimationFrame: (f) => setTimeout(f, 0), localStorage: { getItem: () => null }, encodeURIComponent, Date, JSON, Promise, Array, console,
    fetch: async (url, init) => {
      const call = { method: init.method, url, body: init.body ? JSON.parse(init.body) : undefined };
      calls.push(call);
      const r = answer(call), text = JSON.stringify(r.body);
      return { ok: r.status < 400, status: r.status, json: async () => JSON.parse(text), text: async () => text };
    } });
  for (const f of ["page-share.js", "board-share.js"]) vm.runInContext(readFileSync(new URL("../public/buzzy/" + f, import.meta.url), "utf8"), ctx, { filename: f });
  page.mount = (board) => {
    const root = new El("section"), head = new El("div"), tools = new El("span"), sell = new El("button"), wb = new El("div");
    root.className = "wb-panel"; tools.className = "wb-tools"; sell.className = "wb-btn wb-sell-btn"; wb.className = "wb-body";
    tools.appendChild(sell); head.appendChild(tools); root.appendChild(head); root.appendChild(wb); body.appendChild(root);
    window.BeeZillaBoardShare.attach(tools, board);
    return { root, tools, wb, share: tools.querySelector(".wb-share-btn") };
  };
  page.strip = () => document.querySelector(".bzbs");
  page.act = (name) => document.querySelector(`[data-act="${name}"]`);
  page.button = (label) => document.querySelectorAll("button").find((b) => b.textContent.trim() === label);
  page.writes = () => calls.filter((c) => c.method !== "GET");
  return page;
}
const includes = [{ key: "board", label: "Your Idea Board", detail: "2 cards" }];
const c = (key, over = {}) => ({ key, name: { link: "By link", business: "My business", world: "The world" }[key], on: false, available: true, code: "", reason: "", since: "", who: "WHO " + key, includes, share: null, ...over });
const live = { on: true, since: "2026-12-23T10:00:00Z", share: { id: "bsh_" + "1".repeat(16), url: "/buzzy/b/bsh_" + "1".repeat(16), updatedAt: "2026-12-23T10:00:00Z", stopped: "" } };
const off = (key) => c(key, { available: false, code: "privacy_lockdown", reason: "LOCKDOWN SAYS WHY" });

// ── A yes for the team: what is said first, what is sent, and what is there afterwards ─────────
{
  let on = false;
  const p = start(({ method, url }) => {
    if (method === "POST") { on = true; return { status: 201, body: { ok: true } }; }
    if (method === "DELETE") { on = false; return { status: 200, body: { ok: true, revoked: true } }; }
    if (url.endsWith("/with-me")) return { status: 200, body: { ok: true, boards: [{ title: "Budget", by: "Ana", url: "/buzzy/b/bsh_" + "a".repeat(16), updatedAt: "2026-12-23T10:00:00Z" }, { title: "Odd", by: "X", url: "https://elsewhere.example/" }], world: [] } };
    return { status: 200, body: { ok: true, mode: "advocate", notIncluded: ["pictures"], choices: [c("link"), c("business", on ? live : {}), c("world", { available: false, code: "not_open_yet", reason: "Not open yet. Switched off for now." })] } };
  });
  const b = p.mount("sess_1");
  assert.equal(b.tools.children[0], b.share, "Share sits before Sell this orchestration");
  assert.equal(p.calls.length, 0, "nothing is asked before Share is pressed");
  b.share.click();
  await settle();
  assert.deepEqual(b.root.children.map((n) => n.className), ["", "bzbs", "wb-body"], "the strip sits between the tools and the board");
  assert.equal(b.root.style["--bzbs-body"], "400px", "the board keeps its height");
  assert.equal(p.calls[0].url, "/api/buzzy/board-shares?board=sess_1");
  const tabs = p.document.querySelectorAll('[role="tab"]');
  assert.deepEqual(tabs.map((t) => t.textContent.trim().replace(/\s+/g, " ")), ["By link Off", "My business Off", "The world Not open yet"]);
  assert.equal(p.document.activeElement, tabs[0], "the keyboard is on the choices");

  tabs[0].fire("keydown", { key: "ArrowRight" });
  assert.equal(p.document.activeElement, tabs[1]);
  assert.deepEqual(tabs.map((t) => t.getAttribute("aria-selected")), ["false", "true", "false"]);
  const text = p.document.querySelector(".bzbs-view").textContent;
  for (const must of ["My business: Off", "WHO business", "Your Idea Board: 2 cards", "Left out: pictures.", "made when you say yes"]) assert.ok(text.includes(must), must);
  assert.equal(p.act("see").href, "/api/buzzy/board-shares/preview?board=sess_1&audience=business");
  assert.deepEqual(p.writes(), [], "nothing is sent before the Yes");

  p.act("yes").click();
  assert.ok(p.button("Yes, share with my business").disabled, "it can't be pressed twice");
  p.strip().fire("keydown", { key: "Escape" });
  assert.ok(p.strip(), "nor closed while an answer is awaited");
  await settle();
  assert.deepEqual(p.writes().map((w) => [w.method, w.url, w.body]), [["POST", "/api/buzzy/board-shares", { board: "sess_1", audience: "business", confirm: true }]]);
  assert.match(p.document.querySelector(".bzbs-view").textContent, /My business: On since .*23.*What they see/);
  assert.equal(p.document.querySelector(".bzbs-status").textContent, "Shared.");
  assert.equal(p.document.activeElement, p.act("copy"), "the keyboard stays in the choice");
  p.act("copy").click();
  await settle();
  assert.deepEqual(p.copied, ["https://bz.test" + live.share.url]);
  p.act("update").click();
  await settle();
  assert.deepEqual(p.writes()[1].body, { board: "sess_1", audience: "business", confirm: true });
  p.act("stop").click();
  await settle();
  assert.equal(p.writes()[2].url, "/api/buzzy/board-shares/" + live.share.id);
  assert.match(p.document.querySelector(".bzbs-status").textContent, /^Stopped\./);

  // The world, switched off: its reason, and no button that shares.
  tabs[2].click();
  assert.match(p.document.querySelector(".bzbs-view").textContent, /The world: Not open yet.*Switched off/);
  assert.equal(p.document.querySelector(".bzbs-view").querySelectorAll("button").length, 0);
  // Shared with me: ours only, as plain links.
  const mine = p.document.querySelector(".bzbs-mine");
  assert.ok(!mine.hidden && mine.textContent.includes("Budget, from Ana") && !mine.textContent.includes("Odd"));

  // A press on the board leaves it open; Esc with focus anywhere closes it, and Share has focus.
  b.wb.click();
  assert.ok(p.strip());
  p.document.body.focus();
  // Settings lies over the page: one Esc is Settings' own, and the strip under it stays.
  const settings = new El("div");
  settings.id = "bzSettings";
  p.document.body.appendChild(settings);
  p.document.body.fire("keydown", { key: "Escape" });
  assert.ok(p.strip(), "Esc with Settings open closed the Share strip under it");
  settings.hidden = true;
  p.document.body.fire("keydown", { key: "Escape" });
  assert.equal(p.strip(), null);
  assert.equal(p.document.activeElement, b.share);
  assert.ok(!b.root.classList.contains("bzbs-on"));
  b.share.click();
  await settle();
  p.document.querySelector(".bzbs-x").click();
  assert.equal(p.strip(), null);

  // Open while the board is replaced: open on the next one, about that one, without taking focus.
  b.share.click();
  await settle();
  b.root.remove();
  p.document.body.focus();
  p.mount("sess_2");
  await new Promise((r) => setTimeout(r, 20));
  await settle();
  assert.ok(p.strip());
  assert.ok(p.calls.some((x) => x.url === "/api/buzzy/board-shares?board=sess_2"));
  assert.equal(p.document.activeElement, p.document.body);
}

// ── Lockdown: the reason on each, no way to share; an answer that fails is said ────────────────
{
  let down = false;
  const p = start(({ url }) => url.endsWith("/with-me") ? { status: 500, body: {} } : down ? { status: 503, body: {} } : ({ status: 200, body: { ok: true, mode: "lockdown", notIncluded: [], choices: [off("link"), { ...off("business"), share: { ...live.share, stopped: "Lockdown stopped it, until you say yes again." } }, off("world")] } }));
  const b = p.mount("talk");
  b.share.click();
  await settle();
  for (const t of p.document.querySelectorAll('[role="tab"]')) {
    t.click();
    const v = p.document.querySelector(".bzbs-view");
    assert.match(v.textContent, /: Off.*LOCKDOWN SAYS WHY/);
    assert.ok(!p.act("yes") && !p.act("link") && !p.act("see"), "nothing to share with");
  }
  p.document.querySelectorAll('[role="tab"]')[1].click();
  assert.match(p.document.querySelector(".bzbs-view").textContent, /until you say yes again/);
  assert.ok(p.act("drop"), "an old copy can still be deleted");
  down = true;
  p.window.dispatchEvent({ type: "bz:privacy", detail: { mode: "advocate" } });
  await settle();
  assert.match(p.document.querySelector(".bzbs-view").textContent, /went wrong.*Try again/);
  assert.deepEqual(p.writes(), []);
}

// ── By link: the one link window, for this board, with its own Yes ─────────────────────────────
{
  const stopped = { id: "pgs_" + "2".repeat(16), url: "/buzzy/p/ps_x", on: false, stopped: "Lockdown stopped it.", searchBlocked: true };
  let preview = { ok: true, canShare: true, includes, notIncluded: ["pictures"], stops: "WHAT STOPS IT", active: stopped };
  const p = start(({ method, url }) => {
    if (url.includes("page-shares/preview")) return { status: 200, body: preview };
    if (method === "POST") return { status: 200, body: { ok: true, share: { ...stopped, on: true, stopped: "" }, includes } };
    if (url.endsWith("/with-me")) return { status: 200, body: { ok: true, boards: [], world: [] } };
    return { status: 200, body: { ok: true, mode: "advocate", notIncluded: [], choices: [c("link"), c("business"), c("world")] } };
  });
  const b = p.mount("sess_9");
  b.share.click();
  await settle();
  p.act("link").click();
  await settle();
  assert.ok(p.calls.some((x) => x.url === "/api/buzzy/page-shares/preview?board=sess_9"), "the board Share was pressed on");
  const box = p.document.querySelector(".pshare-box");
  for (const must of ["Lockdown stopped it.", "same address back on", "WHAT STOPS IT", "Delete the old link"]) assert.ok(box.textContent.includes(must), must);
  assert.deepEqual(p.writes(), [], "still nothing sent");
  // Esc is the window's: the strip under it stays, and asks again what is on.
  const before = p.calls.length;
  p.document.activeElement.fire("keydown", { key: "Escape" });
  await settle();
  assert.equal(p.document.querySelector(".pshare-box"), null);
  assert.ok(p.strip());
  assert.equal(p.document.activeElement, p.act("link"), "focus is back where it was opened from");
  assert.ok(p.calls.slice(before).some((x) => x.url.startsWith("/api/buzzy/board-shares?board=")));
  p.act("link").click();
  await settle();
  p.button("Yes, share this page").click();
  await settle();
  assert.deepEqual(p.writes()[0].body, { board: "sess_9", searchBlocked: true, confirm: true });
  p.window.BeeZillaPageShare.close();
  // In Lockdown the window never says that an old link still works.
  preview = { ok: true, canShare: false, message: "LOCKDOWN", active: stopped };
  p.window.BeeZillaPageShare.open("copy");
  await settle();
  const said = p.document.querySelector(".pshare-box").textContent;
  assert.match(said, /can't be shared right now.*link is off/);
  assert.doesNotMatch(said, /still/);
}

const src = (f) => readFileSync(new URL("../public/buzzy/" + f, import.meta.url), "utf8");
assert.match(src("voice-stage.js"), /BeeZillaBoardShare\.attach\(tools, boardKey\)/);
for (const f of ["fold.css", "board-share.css", "board-share.js"]) assert.ok(src("talk.html").includes(`/buzzy/${f}"`), f);
assert.ok(src("talk.html").indexOf('src="/buzzy/board-share.js"') < src("talk.html").indexOf('src="/buzzy/voice-stage.js"'));
for (const f of ["board-share.js", "page-share.js"]) assert.doesNotMatch(src(f), /Talk bar/, f);
console.log("board share panel: all passed");
