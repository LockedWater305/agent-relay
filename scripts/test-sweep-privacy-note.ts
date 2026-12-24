/**
 * Privacy notes (docs/decisions/a-privacy-note-beside-the-work.md): which note fits how a person is
 * set up, that each kind comes up once, that it goes with the account, where it stands on the board
 * at every size, what the page does with it, and that it is in nothing the board saves or tells an
 * AI. How it looks in a real browser is probe-privacy-note.mjs.
 *
 * Run: npx tsx scripts/test-sweep-privacy-note.ts   (CI runs every test-sweep-* by name)
 */
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import vm from "node:vm";
import { PGlite } from "@electric-sql/pglite";
import JSZip from "jszip";
import type { Sql } from "../src/lib/db";
import { buildExportBundle, deleteAccountData } from "../src/lib/buzzy/portability";
import { kindOfAddress, noteKinds, privacyNotesRoute } from "../src/lib/buzzy/privacyNotes";
import { deleteKey, saveKey } from "../src/lib/buzzy/userKeys";

const read = (p: string) => readFileSync(new URL("../" + p, import.meta.url), "utf8");
let pass = 0, fail = 0;
const ok = async (name: string, fn: () => void | Promise<void>) => {
  try { await fn(); pass++; console.log(`  ok   ${name}`); }
  catch (e) { fail++; console.log(`  FAIL ${name}: ${(e as Error).message}`); }
};

const GEMINI = "https://generativelanguage.googleapis.com/v1beta/openai";
const checkJs = read("public/buzzy/key-check.js"), noteJs = read("public/buzzy/privacy-note.js"), board = read("public/buzzy/whiteboard.js");

// ── a page small enough to read ──────────────────────────────────────────────
class El {
  kids: any[] = []; parent: any = null; attrs: Record<string, string> = {}; on: Record<string, any[]> = {}; style: Record<string, string> = {};
  hidden = false; inert = false; own = ""; id = ""; className = ""; type = ""; title = ""; href = ""; target = ""; rel = ""; tabIndex = 0; w = 0; h = 0;
  constructor(public page: any, public tagName: string) {}
  get children() { return this.kids; }
  get firstChild() { return this.kids[0] ?? null; }
  get textContent(): string { return this.own + this.kids.map((k) => k.textContent).join(" "); }
  set textContent(v: string) { this.kids.forEach((k) => { k.parent = null; }); this.kids = []; this.own = v; }
  get offsetWidth() { return this.w || (this.className.includes("bzpn-up") ? 24 : this.className.includes("bzpn-tag") ? 84 : this.className === "bzpn" ? 280 : 0); }
  get offsetHeight() { return this.h || (this.className.includes("bzpn-up") ? 62 : this.className.includes("bzpn-tag") ? 32 : this.className === "bzpn" ? 380 : 0); }
  get classList() { return { toggle: (c: string, on: boolean) => { this.className = [...this.className.split(" ").filter((x) => x && x !== c), ...(on ? [c] : [])].join(" "); } }; }
  setAttribute(k: string, v: string) { this.attrs[k] = String(v); }
  getAttribute(k: string) { return this.attrs[k] ?? null; }
  appendChild(c: any) { c.remove(); c.parent = this; this.kids.push(c); return c; }
  insertBefore(c: any, before: any) { c.remove(); c.parent = this; this.kids.splice(before ? this.kids.indexOf(before) : this.kids.length, 0, c); return c; }
  remove() { if (this.parent) this.parent.kids = this.parent.kids.filter((k: any) => k !== this); this.parent = null; }
  all(): any[] { return [this, ...this.kids.flatMap((k) => k.all())]; }
  contains(n: any) { return this.all().includes(n); }
  addEventListener(t: string, f: any) { (this.on[t] ??= []).push(f); }
  getBoundingClientRect() { return { left: 0, top: 0, width: this.w, height: this.h }; }
  getClientRects() { return this.w ? [1] : []; }
  focus() { this.page.active = this; }
  pass(e: any) { (this.on[e.type] ?? []).forEach((f: any) => f(e)); if (this.parent && !e.stopped) this.parent.pass(e); }
  fire(type: string, more = {}) {
    const e: any = { type, target: this, defaultPrevented: false, stopped: false, preventDefault() { e.defaultPrevented = true; }, stopPropagation() { e.stopped = true; }, ...more };
    this.pass(e);
    return e;
  }
}
const settle = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); await new Promise((r) => setImmediate(r)); };

/** The page with a board of 1440 x 760 whose Chat card stands where a board opens. */
async function open(answers: { kind?: string | null; kinds?: string[]; down?: boolean } = {}, withBoard = true) {
  const page: any = { active: null };
  const el = (t: string) => new El(page, t);
  const head = el("head"), btn = el("button"), list = el("div");
  list.hidden = true;
  const calls: string[] = [], listeners: Record<string, any[]> = {}, shown: any[] = [];
  const world = el("div"), canvas = el("div"), tools = el("div");
  canvas.w = 1440; canvas.h = 760;
  const state = {
    box: { x: 0, y: 0, w: 1440, h: 760 }, chat: { x: 300, y: 20, w: 360, h: 480 }, cards: [{ x: 300, y: 20, w: 360, h: 480 }],
    view: { x: 0, y: 0, z: 1 }, seen: { l: 72, t: 0, r: 1440, b: 760 }, tall: 680,
  };
  const b: any = { beside: { world, canvas, tools, redraw: () => { win.BeeZillaPrivacyNote.draw(b); }, where: () => state, show: (r: any) => { shown.push(r); state.view = r ? { x: 600 - r.x, y: 200 - r.y, z: 1 } : { x: 0, y: 0, z: 1 }; b.beside.redraw(); } } };
  const win: any = {
    URL, Promise, Array, Math, String, Object,
    document: {
      head, get activeElement() { return page.active; }, createElement: el, createElementNS: (_n: string, t: string) => el(t),
      getElementById: (id: string) => ({ bzNotesBtn: btn, bzNotes: list } as any)[id] ?? null, querySelectorAll: () => page.open ?? [], querySelector: () => null,
    },
    addEventListener: (t: string, f: any) => { (listeners[t] ??= []).push(f); },
    BeeZillaWhiteboard: { current: () => (page.folded ? null : b) },
    fetch: async (url: string, init: any) => {
      calls.push(`${init.method} ${url}${init.body ?? ""}`);
      if (answers.down) throw new Error("offline");
      return { ok: true, json: async () => ({ ok: true, kind: answers.kind ?? null, kinds: answers.kinds ?? [] }) };
    },
  };
  win.window = win;
  page.folded = !withBoard;
  const ctx = vm.createContext(win);
  vm.runInContext(checkJs, ctx); vm.runInContext(noteJs, ctx);
  const tell = async (t: string, more = {}) => { const e: any = { type: t, defaultPrevented: false, preventDefault() { e.defaultPrevented = true; }, ...more }; (listeners[t] ?? []).forEach((f) => f(e)); await settle(); return e; };
  return {
    page, win, world, canvas, state, calls, shown, btn, list, tell, api: win.BeeZillaPrivacyNote, answers,
    note: () => world.kids.find((k) => k.className === "bzpn"), tag: () => canvas.kids.find((k) => /bzpn-tag/.test(k.className)), line: () => world.kids.find((k) => k.attrs.class === "bzpn-line"),
    redraw: () => b.beside.redraw(),
  };
}

async function main() {
  process.env.BZ_ALLOW_LOCAL_AI_KEY_URL = "1"; // saving a key looks no name up
  process.env.BZ_KEY_SEAL_SECRET = "only-for-this-test-0123456789abcdef";
  delete process.env.BZ_RUNTIME;
  const db = new PGlite();
  for (const f of readdirSync("migrations").filter((n) => n.endsWith(".sql")).sort()) await db.exec(readFileSync("migrations/" + f, "utf8"));
  const query = (text: string, values: unknown[] = []) => db.query(text, values).then((r) => r.rows);
  const sql = Object.assign((parts: TemplateStringsArray, ...values: unknown[]) => query(parts.reduce((a, t, i) => a + "$" + i + t), values), { query }) as unknown as Sql;
  const put = async (user: string, baseUrl: string) => assert.equal((await saveKey(sql, user, { provider: "custom", baseUrl, apiKey: "test-key-0123456789" })).ok, true);
  const next = async (user: string) => (await privacyNotesRoute(sql, user, "POST")).body.kind;
  const seen = async (user: string) => (await sql<{ kind: string }>`SELECT kind FROM buzzy_privacy_notes_seen WHERE user_id = ${user} ORDER BY kind`).map((r) => r.kind);

  console.log("\nWhich note, and once\n");
  await ok("the address decides: Google's Gemini API, another company, or no company", () => {
    for (const [address, kind] of [
      [GEMINI, "google-key"], ["https://GenerativeLanguage.googleapis.com/v1beta/openai", "google-key"], ["https://openrouter.ai/api/v1", "other-ai"], ["https://api.openai.com/v1", "other-ai"],
      ["https://generativelanguage.googleapis.com.example.com/v1", "other-ai"], ["http://localhost:11434/v1", null], ["http://192.168.1.7:8080/v1", null], ["", null], ["not an address", null],
    ] as const) assert.equal(kindOfAddress(address), kind, address);
  });
  await ok("no key of their own, no note, and nothing is written down", async () => {
    assert.equal(await next("ann"), null);
    assert.deepEqual(await seen("ann"), []);
  });
  await ok("an own key: its note comes up once, and another kind once more when the key changes", async () => {
    await put("ann", "https://api.example.com/v1");
    assert.deepEqual([await next("ann"), await next("ann")], ["other-ai", null]);
    await put("ann", GEMINI);
    assert.deepEqual([await next("ann"), await next("ann")], ["google-key", null]);
    await put("ann", "https://api.example.com/v1");
    assert.equal(await next("ann"), null, "seen before");
  });
  await ok("two tabs at the same moment: one of them gets it", async () => {
    await put("bo", GEMINI);
    assert.deepEqual((await Promise.all([next("bo"), next("bo"), next("bo")])).filter(Boolean), ["google-key"]);
  });
  await ok("Settings has it again whenever it fits, and looking marks nothing", async () => {
    await put("cy", GEMINI);
    const look = await privacyNotesRoute(sql, "cy", "GET");
    assert.deepEqual([look.status, look.body], [200, { ok: true, kinds: ["google-key"] }]);
    assert.deepEqual(await seen("cy"), []);
    assert.equal(await next("cy"), "google-key");
    assert.deepEqual((await privacyNotesRoute(sql, "cy", "GET")).body.kinds, ["google-key"]);
    await deleteKey(sql, "cy");
    assert.deepEqual((await privacyNotesRoute(sql, "cy", "GET")).body.kinds, []);
  });
  await ok("a model on their own computer sends nothing to a company, so there is no such note", async () => {
    await put("di", "http://127.0.0.1:11434/v1");
    assert.equal(await next("di"), null);
  });
  await ok("a saved key that can't be opened answers nothing: no note claims that it does", async () => {
    await put("ed", GEMINI);
    await sql`UPDATE buzzy_user_ai_keys SET key_sealed = 'v1.a.b.c' WHERE user_id = 'ed'`;
    assert.deepEqual(await noteKinds(sql, "ed"), []);
  });
  await ok("the app on a computer: a key in its own settings counts too, on the website it is nobody's", async () => {
    const was = process.env.BZ_CHAT_BASE_URL, wasKey = process.env.BZ_CHAT_KEY;
    process.env.BZ_CHAT_BASE_URL = GEMINI;
    process.env.BZ_CHAT_KEY = "a-key-of-theirs";
    assert.deepEqual(await noteKinds(sql, "fay"), []);
    process.env.BZ_RUNTIME = "local";
    assert.deepEqual(await noteKinds(sql, "fay"), ["google-key"]);
    process.env.BZ_CHAT_BASE_URL = "https://gateway.example.com/v1";
    assert.deepEqual(await noteKinds(sql, "fay"), ["other-ai"], "a key of theirs, at another company");
    process.env.BZ_CHAT_KEY = "bz1.claims.signature";
    assert.deepEqual(await noteKinds(sql, "fay"), [], "the pass of their BeeZilla account is no key of theirs");
    delete process.env.BZ_RUNTIME;
    if (was === undefined) delete process.env.BZ_CHAT_BASE_URL; else process.env.BZ_CHAT_BASE_URL = was;
    if (wasKey === undefined) delete process.env.BZ_CHAT_KEY; else process.env.BZ_CHAT_KEY = wasKey;
  });
  await ok("signed out, and other methods, are refused", async () => {
    assert.deepEqual([(await privacyNotesRoute(sql, "", "POST")).status, (await privacyNotesRoute(sql, "ann", "DELETE")).status], [401, 405]);
  });
  await ok("the server's part reads no message, board or memory", () => {
    const tables = [...read("src/lib/buzzy/privacyNotes.ts").matchAll(/(?:FROM|INTO|UPDATE)\s+(buzzy_\w+)/g)].map((m) => m[1]);
    assert.deepEqual(tables, ["buzzy_privacy_notes_seen"]);
  });

  console.log("\nWhere it stands\n");
  const { win } = await open();
  const P = win.BeeZillaPrivacyNote.place, K = win.BeeZillaKeyCheck;
  // The strips and rooms of test-bounding-box.mjs, with the real arithmetic of whiteboard.js.
  const W: any = { console, localStorage: { getItem: () => null, setItem() {}, removeItem() {} }, setTimeout: () => 0, clearTimeout() {} };
  W.window = W; vm.runInContext(board, vm.createContext(W));
  const bb = W.BeeZillaWhiteboard.boundingBox, LINE = Number(/var LINE_ROOM = (\d+);/.exec(board)![1]);
  for (const [w, h] of [[1920, 900], [1440, 760], [1280, 620], [768, 700], [390, 560], [320, 480], [320, 300]] as const) {
    await ok(`${w}x${h}: outside the bounding box, clear of How it works, and the word covers nothing`, () => {
      const small = w <= 760, room = { l: (small ? 8 : 72) + LINE, t: small ? 68 : 8, r: w - 8, b: h - (small ? 110 : 8) };
      const size = { w: Math.min(360, room.r - room.l), h: Math.min(480, room.b - room.t) };
      const chat = { x: 900, y: -200, ...size }, at = bb.start(room, size), box = bb.of(chat, at, { w, h });
      const how = { w: 252, h: 180, ...bb.howSpot(box, { w: 252, h: 180 }, []) }, cards = [chat, how], note = { w: 280, h: 380 };
      const spot = P.spot(box, note, cards), rect = { ...spot, ...note };
      assert.ok(P.free(spot, note, box, cards), JSON.stringify(spot));
      assert.ok(rect.x + rect.w < box.x, "to the left of it");
      const line = P.line(rect, chat);
      assert.ok(Math.abs(line.end.x - chat.x) < 1 && line.end.y > chat.y + chat.h * 0.6 && line.end.y < chat.y + chat.h, "it ends low on the chat's side, below the yellow plug");
      const screen = (r: any) => ({ ...r, x: r.x - box.x, y: r.y - box.y });
      const area = { l: small ? 0 : 64, t: small ? 60 : 0, r: w, b: h };
      const howTag = small ? { x: 3, y: at.y + size.h / 2 + 12, w: 24, h: 90 } : { x: 72, y: at.y + size.h / 2 + 12, w: 110, h: 32 };
      const tag = P.tag(line.pts.map(screen), { flat: { w: 84, h: 32 }, up: { w: 24, h: 62 } }, area, [...cards.map(screen), howTag]);
      assert.ok(tag, "the word has a place");
      assert.ok(tag.x >= area.l && tag.x + tag.w <= area.r && tag.y >= area.t && tag.y + tag.h <= area.b, JSON.stringify(tag));
      assert.ok(![...cards.map(screen), howTag].some((c) => P.meets(tag, c)), JSON.stringify(tag));
    });
  }
  await ok("a card in its place: it goes below it, never on it", () => {
    const box = { x: 0, y: 0, w: 1440, h: 760 }, size = { w: 280, h: 380 }, first = P.spot(box, size, []);
    const cards = [{ ...first, w: 200, h: 100 }, { x: first.x + 60, y: first.y + 120, w: 260, h: 600 }];
    const at = P.spot(box, size, cards);
    assert.ok(P.free(at, size, box, cards), JSON.stringify(at));
  });
  await ok("the line runs between the facing sides, wherever the chat was moved", () => {
    const note = { x: 0, y: 0, w: 280, h: 380 };
    for (const chat of [{ x: 900, y: 0, w: 360, h: 480 }, { x: -900, y: 50, w: 360, h: 480 }, { x: 40, y: 900, w: 360, h: 480 }, { x: 40, y: -900, w: 360, h: 480 }]) {
      const { pts, end } = P.line(note, chat), on = (p: any, r: any) => p.x >= r.x - 1 && p.x <= r.x + r.w + 1 && p.y >= r.y - 1 && p.y <= r.y + r.h + 1;
      assert.ok(on(pts[0], note) && on(end, chat), JSON.stringify(chat));
      assert.ok(!pts.slice(2, -2).some((p: any) => on(p, note) || on(p, chat)), "it crosses neither");
    }
  });
  await ok("no place that covers nothing: no word, rather than one on top of something", () => {
    assert.equal(P.tag([{ x: 50, y: 50 }], { flat: { w: 84, h: 32 }, up: { w: 24, h: 62 } }, { l: 0, t: 0, r: 100, b: 100 }, [{ x: 0, y: 0, w: 100, h: 100 }]), null);
  });

  console.log("\nWhat the page does\n");
  await ok("nothing before a finished answer; then one question, and the note with its line and its word", async () => {
    const p = await open({ kind: "google-key" });
    await settle();
    assert.deepEqual(p.calls, []);
    await p.tell("bz:answered");
    assert.deepEqual(p.calls, ["POST /api/buzzy/privacy-notes"], "it says nothing about the answer");
    const text = p.note().textContent;
    assert.match(text, /^\s*Privacy considerations/); assert.ok(text.includes(K.GOOGLE));
    assert.match(p.line().textContent, /Privacy/); assert.match(p.tag().textContent, /^Privacy$/);
    assert.equal(p.tag().hidden, false);
    assert.deepEqual([p.shown.length, p.page.active], [0, null], "neither the view nor the focus moved");
    assert.equal(p.note().inert, true, "out of sight, out of the Tab order");
    assert.equal(p.note().style.maxHeight, "680px", "never taller than what can be seen at once");
    await p.tell("bz:answered");
    assert.equal(p.calls.length, 1, "it stays; nothing is asked again");
  });
  await ok("the word leads to it and back; its X puts it away for good and gives the chat back", async () => {
    const p = await open({ kind: "other-ai" }); await p.tell("bz:answered");
    p.tag().fire("click");
    assert.deepEqual([p.shown.length, p.page.active, p.api.reading(), p.tag().textContent, p.note().inert], [1, p.note(), true, "Back to chat", false]);
    p.tag().fire("click");
    assert.deepEqual([p.shown[1], p.api.reading(), p.page.active], [null, false, p.canvas]);
    p.tag().fire("click");
    p.answers.kind = null;
    p.note().all().find((k: any) => k.className === "bzpn-x").fire("click");
    assert.deepEqual([p.note(), p.tag(), p.line(), p.shown.at(-1), p.page.active], [undefined, undefined, undefined, null, p.canvas]);
    await p.tell("bz:answered"); await p.tell("bz:answered");
    assert.deepEqual([p.note(), p.calls.length], [undefined, 2], "the account has nothing new: it is not asked after every answer");
  });
  await ok("Esc puts it away from inside it, or when it is in sight; not from a box, nor when something else is open", async () => {
    const p = await open({ kind: "other-ai" }); await p.tell("bz:answered");
    await p.tell("keydown", { key: "Escape" });
    assert.ok(p.note(), "out of sight: that Esc was for something else");
    p.tag().fire("click");
    p.page.active = new El(p.page, "TEXTAREA"); await p.tell("keydown", { key: "Escape" }); assert.ok(p.note());
    p.page.active = null; p.page.open = [{ getClientRects: () => [1] }]; await p.tell("keydown", { key: "Escape" }); assert.ok(p.note());
    p.page.open = [];
    assert.equal((await p.tell("keydown", { key: "Escape" })).defaultPrevented, true); assert.equal(p.note(), undefined);
    const q = await open({ kind: "other-ai" }); await q.tell("bz:answered");
    const e = q.tag().fire("keydown", { key: "Escape" });
    assert.deepEqual([e.stopped, q.note()], [true, undefined]);
  });
  await ok("a press on it is no press on the board under it", async () => {
    const p = await open({ kind: "other-ai" }); await p.tell("bz:answered");
    for (const n of [p.note(), p.tag()]) for (const k of ["pointerdown", "dblclick"]) assert.equal(n.fire(k).stopped, true);
  });
  await ok("a new card lands on it: it steps aside", async () => {
    const p = await open({ kind: "other-ai" }); await p.tell("bz:answered");
    const at = { x: parseInt(p.note().style.left, 10), y: parseInt(p.note().style.top, 10) };
    p.state.cards.push({ x: at.x + 20, y: at.y + 20, w: 200, h: 100 }); p.redraw();
    assert.ok(parseInt(p.note().style.top, 10) >= at.y + 120, p.note().style.top);
    const still = p.note().style.top; p.redraw(); assert.equal(p.note().style.top, still, "and stays there");
  });
  await ok("with the board folded away it asks for nothing, so the note isn't used up unseen", async () => {
    const p = await open({ kind: "other-ai" }, false); await p.tell("bz:answered");
    assert.deepEqual(p.calls, []);
    p.page.folded = false; await p.tell("bz:answered"); assert.ok(p.note());
  });
  await ok("a failed question is asked again after the next answer, and says nothing", async () => {
    const p = await open({ kind: "other-ai", down: true }); await p.tell("bz:answered"); assert.equal(p.note(), undefined);
    p.answers.down = false; await p.tell("bz:answered"); assert.ok(p.note());
  });
  await ok("the key changed: a note that may no longer be so goes, and the next answer asks", async () => {
    const p = await open({ kind: "other-ai" }); await p.tell("bz:answered"); await p.tell("bz:ai-key");
    assert.equal(p.note(), undefined);
    p.answers.kind = "google-key"; await p.tell("bz:answered"); assert.match(p.note().textContent, /Gemini/);
  });
  await ok("Settings: the same words, on any page, and plain words when there is none", async () => {
    const p = await open({ kinds: ["google-key"] }, false);
    p.btn.fire("click"); await settle();
    assert.deepEqual([p.list.hidden, p.btn.attrs["aria-expanded"], p.calls[0]], [false, "true", "GET /api/buzzy/privacy-notes"]);
    assert.ok(p.list.textContent.includes(K.GOOGLE));
    p.btn.fire("click"); assert.equal(p.list.hidden, true);
    p.answers.kinds = []; p.btn.fire("click"); await settle(); assert.match(p.list.textContent, /no note about how your AI is set up now.*don't catch everything/);
    p.btn.fire("click"); p.answers.down = true; p.btn.fire("click"); await settle(); assert.match(p.list.textContent, /couldn't be reached/);
  });

  console.log("\nIts words\n");
  await ok("every kind the server can name has words: the risk, and how to make it more private", () => {
    assert.deepEqual(Object.keys(P && win.BeeZillaPrivacyNote.words.notes).sort(), ["google-key", "other-ai"]);
    assert.equal(win.BeeZillaPrivacyNote.words.title, "Privacy considerations");
    for (const n of Object.values(win.BeeZillaPrivacyNote.words.notes) as any[]) assert.ok(n.risk.every((t: string) => t.length > 40) && n.steps.length >= 2);
  });
  await ok("what Google's terms say stands in one place, with its date, as the terms' words and not as a charge", () => {
    assert.match(K.GOOGLE, /^Google's terms for its Gemini API \(effective March 23, 2026\) say that without billing/);
    assert.match(K.GOOGLE, /people may read them/); assert.match(K.GOOGLE, /With billing turned on it doesn't/); assert.match(K.GOOGLE, /European Economic Area, Switzerland or the United Kingdom/);
    const all = ["key-check.js", "privacy-note.js", "voice-stage.js", "setup.js"].map((f) => read("public/buzzy/" + f)).join("\n");
    assert.equal(all.split("effective March 23, 2026").length - 1, 1);
    assert.match(checkJs, /READ THE PAGE AGAIN BEFORE EACH/);
    assert.doesNotMatch(all, /alleged/i);
  });
  await ok("nothing promises that a note always comes", () => {
    const words = JSON.stringify(win.BeeZillaPrivacyNote.words) + read("public/buzzy/nav.js").match(/data-bzs="notes"[\s\S]{0,500}/)![0];
    assert.match(words, /Where we see a privacy risk, we leave a note/); assert.doesNotMatch(words, /\balways\b/i);
  });
  await ok("the quiet line beside a key box: Google's address or the shape of Google's key, before saving", () => {
    const g = (a: string, k: string) => K.googleLine(a, k) !== "";
    const key = "AIza" + "x".repeat(35);
    for (const [a, k, want] of [[GEMINI, "", true], ["", key, true], ["https://api.openai.com/v1", ` ${key} `, true], ["", "AQ." + "a1".repeat(20), true], ["https://generativelanguage.googleapis.com.example.com", "", false],
      ["https://us-central1-aiplatform.googleapis.com/v1", "", false], ["", "sk-test-0123456789abcdef", false], ["", "AIza", false], ["", "", false], ["nonsense", "", false]] as const) assert.equal(g(a, k), want, `${a} ${k}`);
    for (const f of ["voice-stage.js", "setup.js"]) assert.match(read("public/buzzy/" + f), /K\.googleLine\(/, f);
    assert.ok(read("public/buzzy/setup.html").indexOf("/buzzy/key-check.js") < read("public/buzzy/setup.html").indexOf("/buzzy/setup.js"));
  });

  console.log("\nA key typed into the chat\n");
  await ok("looksLikeKey: keys that name themselves, a long scrambled word on its own or beside the word key; nothing else", () => {
    // Made up here, in pieces, so that no scanner takes one for real.
    const x = (n: number) => "a1B2c3D4e5F6g7H8".repeat(8).slice(0, n), hex = "0f3a9c1e7b5d2846".repeat(4);
    const keys = [
      "sk-" + x(40), "sk-proj-" + x(60), "sk-ant-api03-" + x(60), "sk-or-v1-" + hex, "AIza" + x(35), "AQ." + x(40), "gsk_" + x(50), "xai-" + x(60), "hf_" + x(34), "r8_" + x(37),
      "ghp_" + x(36), "github_pat_" + x(60), "AKIA" + "ABCDEFGH12345678", "sk_" + "live_" + x(24), "xoxb-" + "123456789012-" + x(24),
      `here you go: sk-${x(40)} thanks`, `OPENAI_API_KEY=sk-${x(40)}`, `curl "https://generativelanguage.googleapis.com/v1beta/models?key=AIza${x(35)}"`, hex, `my key is ${hex}`, `The API key: ${x(40)}`,
    ];
    const not = [
      "", "What's the weather like?", "Where do I put my API key?", "sk-8 is a road near here", "Write about the risk-free rate and task-based pricing", "How do I get an sk- key from OpenAI?",
      "123e4567-e89b-12d3-a456-426614174000", "https://docs.google.com/document/d/1" + x(43) + "/edit", "https://www.youtube.com/watch?v=dQw4w9WgXcQ", "spring-sale-poster-final-version-2026-12-24.png",
      "spring-sale-poster-final-version-2026-12-24", "Supercalifragilisticexpialidocious", "+1 306 555 0123 4567 8901 2345 6789", `Explain what this hash is: ${hex}`, "The key is to start early and finish on time", "4111 1111 1111 1111",
    ];
    assert.ok(keys.length + not.length >= 30);
    for (const k of keys) assert.equal(K.looksLikeKey(k), true, k.slice(0, 24) + "…");
    for (const t of not) assert.equal(K.looksLikeKey(t), false, t);
  });
  await ok("Talk holds it: nothing is sent, the words stay, and each answer does what it says", () => {
    const talk = read("public/buzzy/talk.html"), from = talk.indexOf("    var keyAnyway = null;"), to = talk.indexOf("    function toggleMic() {");
    assert.ok(from > 0 && to > from);
    const el = (id: string) => ({ id, hidden: true, textContent: "", value: "", focused: 0, focus() { this.focused++; } }), els: any = {};
    for (const id of ["chatInput", "keyHold", "keyHoldText"]) els[id] = el(id);
    const sent: string[] = [], opened: number[] = [];
    const ctx: any = vm.createContext({
      window: { BeeZillaKeyCheck: K, bzOpenKeyDialog: () => opened.push(1) }, document: { getElementById: (id: string) => els[id] ?? null }, Promise,
      voice: { turnSeq: 0, mic: true, sending: true }, quietWindow() {}, paintVoice() {}, rearmListening() { ctx.rearmed = true; },
      sendChatMessage: () => { sent.push(els.chatInput.value); }, sendFromBox: () => ctx.sendNow(),
    });
    vm.runInContext(talk.slice(from, to), ctx);
    const box = els.chatInput, row = els.keyHold, key = "use sk-" + "a1B2c3D4".repeat(5);
    box.value = "Hello"; ctx.sendNow(); assert.deepEqual([sent.length, row.hidden], [1, true]);
    box.value = key; ctx.voice.sending = true; ctx.sendNow();
    assert.deepEqual([sent.length, row.hidden, box.value, ctx.rearmed, ctx.voice.sending], [1, false, key, true, false]);
    assert.match(els.keyHoldText.textContent, /wasn't sent.*its own box/); assert.ok(!els.keyHoldText.textContent.includes("sk-"), "it isn't repeated");
    ctx.sendNow(); assert.equal(sent.length, 1, "Enter again is not a yes");
    ctx.keyHoldAnswer("open"); assert.deepEqual([opened.length, sent.length, row.hidden, box.value], [1, 1, true, key]);
    ctx.sendNow(); ctx.keyHoldAnswer("back"); assert.deepEqual([box.focused, row.hidden, sent.length], [1, true, 1]);
    ctx.sendNow(); ctx.keyHoldAnswer("send"); assert.deepEqual([sent.length, sent[1], row.hidden], [2, key, true]);
    ctx.sendNow(); assert.deepEqual([sent.length, row.hidden], [2, false], "that yes was for one send");
  });

  console.log("\nIt is no part of the board\n");
  await ok("the board lends its layer and keeps nothing: no card, no link, no stored word of it", () => {
    assert.doesNotMatch(noteJs, /addCard|state\.(?:cards|links)|localStorage|sessionStorage|persist|innerHTML/);
    const uses = board.split("\n").filter((l) => /BeeZillaPrivacyNote/.test(l));
    assert.equal(uses.length, 2, "drawn once a frame, and asked whether they are at it");
    assert.ok(!uses.some((l) => /cards|links|persist/.test(l)));
    for (const f of ["src/lib/buzzy/whiteboards.ts", "src/lib/buzzy/boardView.ts", "src/lib/buzzy/pageShare.ts", "src/lib/buzzy/chat.nitro.ts", "src/lib/buzzy/server.ts"]) assert.doesNotMatch(read(f), /privacyNote|privacy_notes/i, f);
    assert.match(read("public/buzzy/voice-stage.js"), /if \(!data\) \{ paintFace\(\); return; \}[\s\S]*dispatchEvent\(new CustomEvent\("bz:answered"\)\)/, "only a finished answer, and nothing of it is passed on");
  });

  console.log("\nIt goes with the account\n");
  await ok("deleting the account deletes what was shown, and only theirs", async () => {
    assert.equal((await deleteAccountData(sql, "ann")).buzzy_privacy_notes_seen, 2);
    assert.deepEqual([await seen("ann"), await seen("bo")], [[], ["google-key"]]);
  });
  await ok("the export holds the kinds and the moments, and nothing else", async () => {
    const zip = await JSZip.loadAsync(await new Response((await buildExportBundle(sql, "bo")).stream).arrayBuffer());
    assert.match(await zip.file("privacy_notes.csv")!.async("string"), /^kind,shown_at\ngoogle-key,[^\n]+$/);
    const none = await JSZip.loadAsync(await new Response((await buildExportBundle(sql, "ann")).stream).arrayBuffer());
    assert.equal(none.file("privacy_notes.csv"), null);
  });
  await ok("the migration runs again without harm, and its rollback removes the table", async () => {
    await db.exec(read("migrations/0112_buzzy_privacy_notes.sql"));
    assert.deepEqual(await seen("bo"), ["google-key"]);
    await db.exec(read("migrations/rollback/0112_buzzy_privacy_notes.down.sql"));
    assert.equal((await sql.query("SELECT to_regclass('buzzy_privacy_notes_seen')::text AS t"))[0]!.t, null);
  });

  await db.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
