// node --test scripts/test-desktop-sketch.mjs
// Run the inline script served at /buzzy/sketch?job=fixture. No account or live requests.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";

const html = readFileSync(new URL("../public/buzzy/sketch.html", import.meta.url), "utf8");
const pages = readFileSync(new URL("../src/lib/buzzy/pages.nitro.ts", import.meta.url), "utf8");
const script = html.match(/<script>([\s\S]*?)<\/script>/)[1];
const settle = () => new Promise(resolve => setImmediate(resolve));

async function openBoard() {
  const events = () => ({
    listeners: {},
    addEventListener(type, handler) { (this.listeners[type] ??= []).push(handler); },
    fire(type, event = {}) { for (const h of this.listeners[type]) h(event); },
  });
  const ids = Object.fromEntries([...html.matchAll(/<(\w+)\b[^>]*\bid="([\w-]+)"/g)].map(([, tag, id]) => [
    id, { ...events(), tagName: tag.toUpperCase(), style: {}, getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 600 }) },
  ]));
  const document = { ...events(), getElementById: id => ids[id], querySelectorAll: () => [] };
  const window = events();
  let strokes = 0;
  ids.board.getContext = () => ({
    clearRect() { strokes = 0; }, stroke() { strokes++; },
    setTransform() {}, setLineDash() {}, beginPath() {}, moveTo() {}, lineTo() {},
  });
  const mark = { id: "road", tool: "line", x1: 10, x2: 100, y1: 20, y2: 20 };
  const reads = [], timers = new Set();
  runInNewContext(script, {
    window, document, URLSearchParams, location: { search: "?job=fixture" },
    setTimeout(fn) { timers.add(fn); return fn; }, clearTimeout(fn) { timers.delete(fn); },
    async fetch(path, options) {
      reads.push(path);
      assert.equal(options.method || "GET", "GET");
      return { ok: true, json: () => path.endsWith("/fixture") ? { project: { title: "Map" } }
        : { board: { strokes: [mark], images: [] }, images: [{ url: "/fixture/1" }] } };
    },
  });
  await settle();
  assert.deepEqual(reads, ["/api/buzzy/projects/fixture", "/api/buzzy/art?job=fixture"]);
  assert.equal(ids.pTitle.textContent, "Map");
  assert.equal(strokes, 1);
  ids.board.fire("pointerdown", { clientX: 50, clientY: 20 });
  assert.equal(strokes, 2, "line plus selection highlight");
  return {
    ids, timers, strokes: () => strokes,
    key(target, key, modifiers = {}) {
      let canceled = false;
      window.fire("keydown", { target, key, ...modifiers, preventDefault() { canceled = true; } });
      return canceled;
    },
  };
}

for (const id of ["prompt", "regionPrompt"]) {
  test(id + ": text editing leaves the selected mark and undo history alone", async () => {
    const f = await openBoard();
    for (const [key, modifiers] of [
      ["Backspace"], ["Delete"], ["z", { ctrlKey: true }], ["z", { metaKey: true }],
      ["z", { shiftKey: true, metaKey: true }], ["y", { ctrlKey: true }],
    ]) {
      const canceled = f.key(f.ids[id], key, modifiers);
      assert.equal(f.strokes(), 2, key + " must not delete the selected line");
      assert.equal(canceled, false, key + " belongs to the field");
      assert.equal(f.timers.size, 0, "no board autosave scheduled");
    }
  });
}

test("other form fields, composition and handled events do not trigger board shortcuts", async () => {
  const f = await openBoard();
  for (const target of [{ tagName: "TEXTAREA" }, { tagName: "SELECT" }, { isContentEditable: true }]) {
    assert.equal(f.key(target, "Delete"), false);
  }
  assert.equal(f.key(f.ids.board, "Backspace", { isComposing: true }), false);
  assert.equal(f.key(f.ids.board, "Delete", { defaultPrevented: true }), false);
  assert.equal(f.strokes(), 2);
});

test("board shortcuts still delete, undo and redo with readable feedback", async () => {
  const f = await openBoard();
  assert.equal(f.key(f.ids.board, "Delete"), true);
  assert.equal(f.strokes(), 0);
  assert.match(f.ids.status.textContent, /Deleted the selected mark/);
  assert.equal(f.key(f.ids.board, "z", { metaKey: true }), true);
  assert.equal(f.strokes(), 1);
  assert.match(f.ids.status.textContent, /Undid/);
  assert.equal(f.key(f.ids.board, "y", { ctrlKey: true }), true);
  assert.equal(f.strokes(), 0);
  assert.match(f.ids.status.textContent, /Redid/);
});

test("Sketch is routed, both prompts keep names while typing, and status is announced", () => {
  assert.match(pages, /const PAGES = new Set\(\[[^\]]*"sketch"/);
  for (const field of ["prompt", "regionPrompt"]) {
    assert.match(html, new RegExp('<input id="' + field + '"[^>]+aria-label="[^"]+"'));
  }
  assert.match(html, /id="status" role="status" aria-live="polite" aria-atomic="true"/);
});
