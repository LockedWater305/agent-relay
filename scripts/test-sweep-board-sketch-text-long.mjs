import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const source = readFileSync("public/buzzy/whiteboard.js", "utf8");
function section(from, to) {
  const start = source.indexOf(from), end = source.indexOf(to, start + from.length);
  assert(start >= 0 && end > start, "Draw helpers moved: " + from);
  return source.slice(start, end);
}
const helpers = [
  section("    function marksOf(", "    function fillSketch("),
  section("    function wireSketchCanvas(", "    function paintStrip("),
].join("\n");

let focused = null;
const rememberFocus = (node) => { focused = node; };
class Element {
  constructor(tag, cls, text = "") {
    this.tag = tag; this.cls = cls; this.textContent = text; this.value = ""; this.disabled = false;
    this.children = []; this.listener = {}; this.attributes = {}; this.parentNode = null;
  }
  appendChild(node) { this.insertBefore(node, null); }
  insertBefore(node, anchor) {
    node.parentNode = this;
    this.children.splice(anchor ? this.children.indexOf(anchor) : this.children.length, 0, node);
  }
  setAttribute(k, v) { this.attributes[k] = v; }
  addEventListener(k, fn) { this.listener[k] = fn; }
  querySelector(s) {
    for (const child of this.children) {
      const [tag, cls] = s.split(".");
      if ((!tag || child.tag === tag) && (!cls || child.cls.split(" ").includes(cls))) return child;
      const found = child.querySelector(s);
      if (found) return found;
    }
    return null;
  }
  remove() {
    if (this.parentNode) this.parentNode.children.splice(this.parentNode.children.indexOf(this), 1);
    this.parentNode = null;
  }
  get nextSibling() { return this.parentNode?.children[this.parentNode.children.indexOf(this) + 1] ?? null; }
  contains(node) { return node === this || this.children.some(child => child.contains(node)); }
  focus() { rememberFocus(this); }
  fire(event, fields = {}) {
    let stopped = false;
    const e = { preventDefault() {}, stopPropagation() { stopped = true; }, ...fields };
    function bubble(node) {
      if (!node || stopped) return;
      node.listener[event]?.(e);
      bubble(node.parentNode);
    }
    bubble(this);
  }
}

function graphics() {
  const state = [], recorded = [];
  const g = {
    font: "600 14px sans-serif",
    save() { state.push(this.font); }, restore() { this.font = state.pop(); },
    measureText(text) { return { width: Array.from(text).length * (Number(this.font.match(/ (\d+)px/)?.[1]) || 14) * .51 }; },
    clearRect() { recorded.length = 0; }, setTransform() {}, fillRect() {},
    fillText(text, x, y) { recorded.push({ text, x, y, w: this.measureText(text).width, font: this.font }); },
  };
  return { g, recorded };
}
function canvasOf(g) {
  const cv = new Element("canvas", "wb-sk-canvas");
  cv.getContext = () => g;
  cv.getBoundingClientRect = () => ({ left: 0, top: 0, width: 440, height: 300 });
  return cv;
}
const lengthy = "Meeting note for the design team: the first drawing shows a wooden bridge beside the garden. Leave enough room for a small row of plants, keep the path going all the way to the stone wall, and place a little hexagon above the door. Read the last sentence as well: a yellow paper bird sits near the lamp.";
assert(lengthy.length > 200);
const wrapDraw = (drawing) => JSON.parse(drawing).filter(m => m.t === "text");
const { g, recorded } = graphics(), cv = canvasOf(g);
const card = new Element("div", "wb-k-sketch");
card.appendChild(cv);
const c = { id: "sketch", w: 440, h: 300, drawing: "[]" };
const data = [], scans = [], cancels = [];
const textTool = new Element("button", "wb-sk-tool");
textTool.isConnected = true;
let snapshots = 0, prompts = 0;
const ctx = vm.createContext({
  nodes: { sketch: card }, drawing: { card: c, tool: "text", color: "#111111", size: "m" },
  sketchTextEditor: null, stripBtns: { text: textTool },
  SKETCH_W: 440, SKETCH_H: 300, PEN_SIZES: { s: 3, m: 7, l: 16 }, SKETCH_TEXT_MAX: 1500, SKETCH_SAVED_DRAWING_MAX: 150_000,
  clamp: (x, min, max) => Math.max(min, Math.min(max, x)),
  window: {
    devicePixelRatio: 1,
    prompt() { prompts++; return lengthy; },
    BeeZillaFieldDictation: { scan(node) { scans.push(node); }, cancelWithin(node) { cancels.push(node); } },
  },
  el: (tag, cls, text) => new Element(tag, cls, text),
  snapshot() { snapshots++; }, persist() { data.push(c.drawing); }, drawLinks() {}, positionStrip() {},
});
vm.runInContext(helpers, ctx);
ctx.wireSketchCanvas(cv, c);
cv.fire("pointerdown", { button: 0, clientX: 12, clientY: 15 });
const formOf = () => card.querySelector(".wb-sk-text-edit");
assert.ok(formOf(), "Draw/Text opens an in-board editor; the old path saved " + (wrapDraw(c.drawing)[0]?.text?.length || 0) + " of " + lengthy.length + " characters");
assert.equal(prompts, 0);

function setWords(words) {
  const form = formOf();
  assert.ok(form, "the in-card editor stays open");
  const input = form.querySelector("textarea");
  input.value = words;
  input.fire("input");
  return input;
}
function submit() { formOf().fire("submit"); }
assert.equal(scans.length, 1);
const opened = formOf();
cv.fire("pointerdown", { button: 0, clientX: 16, clientY: 18 });
assert.equal(formOf(), opened, "only one mark editor exists in a drawing");
assert.equal(scans.length, 1);
assert.equal(focused, opened.querySelector("textarea"));
assert.equal(cancels.length, 0);
assert.equal(setWords(lengthy).attributes["data-bz-dictate"], "Words on the drawing");
assert.match(formOf().querySelector(".wb-sk-text-count").textContent, new RegExp(lengthy.length + " / 1.?500"));
submit();
assert.equal(formOf(), null);
assert.equal(snapshots, 1);
assert.equal(data.length, 1);
assert.equal(wrapDraw(c.drawing)[0].text, lengthy);
assert(recorded.length > 1, "long labels wrap on canvas");
assert.equal(recorded.map(x => x.text).join(" "), lengthy);
for (const line of recorded) {
  assert(line.x >= 0 && line.x + line.w <= c.w);
  assert(line.y >= 0 && line.y + Number(line.font.match(/ (\d+)px/)[1]) <= c.h);
}

// Save/reload uses the board's serialized drawing, and Make it real renders that
// same content on an opaque canvas. No image provider is needed to grade the export.
const restored = JSON.parse(JSON.stringify(c));
const flat = graphics();
ctx.paintMarks(restored, canvasOf(flat.g), true);
assert.equal(flat.recorded.map(x => x.text).join(" "), lengthy, "the flattened drawing keeps every word after reload");
const hit = ctx.sketchTextLayout(g, wrapDraw(restored.drawing)[0], ctx.sketchSize(restored));
cv.fire("pointerdown", { button: 0, clientX: hit.x + 3, clientY: hit.y + 3 });
assert.equal(formOf().querySelector("textarea").value, lengthy);
const edited = lengthy + " The bird faces the shop window.";
const editedInput = setWords(edited);
const editor = formOf();
const canceledBeforeMax = cancels.length;
ctx.sketchTextView({ detail: { id: "sketch", mode: "maximized" } });
assert.equal(formOf(), editor, "maximizing the same drawing keeps the typed draft");
assert.equal(editedInput.value, edited);
assert.equal(cancels.length, canceledBeforeMax + 1);
assert.equal(cancels.at(-1), editor, "maximum mode cancels only this editor's capture");
let trapped = false;
editedInput.fire("keydown", { key: "Tab", preventDefault() { trapped = true; } });
assert.equal(trapped, false, "native Tab order stays available");
editor.fire("focusout", { relatedTarget: editor.querySelector("button") });
assert.equal(cancels.length, canceledBeforeMax + 1, "moving within the editor doesn't cancel it");
editor.fire("focusout", { relatedTarget: textTool });
assert.equal(cancels.length, canceledBeforeMax + 2, "leaving the editor cannot strand a capture");
submit();
assert.equal(wrapDraw(c.drawing).length, 1, "editing replaces the mark instead of adding a second one");
assert.equal(wrapDraw(c.drawing)[0].text, edited);

cv.fire("pointerdown", { button: 0, clientX: hit.x + 3, clientY: hit.y + 3 });
const before = c.drawing;
const oversized = "Too long ".repeat(180);
assert(oversized.length > 1500);
assert.equal(setWords(oversized).value, oversized, "an over-limit draft stays editable instead of being chopped");
assert.match(formOf().querySelector(".wb-sk-text-problem").textContent, /1.?500/);
submit();
assert.equal(c.drawing, before);
setWords("line\n".repeat(100));
assert.match(formOf().querySelector(".wb-sk-text-problem").textContent, /won't fit/);
submit();
assert.equal(c.drawing, before);
setWords("cancelled draft").fire("keydown", { key: "Escape" });
assert.equal(formOf(), null);
assert.equal(c.drawing, before);
assert.equal(focused, textTool, "Escape returns focus to the Text tool");

cv.fire("pointerdown", { button: 0, clientX: 100, clientY: 15 });
setWords("switching card does not save this");
const abandoned = formOf(), writesBeforeSwitch = data.length;
ctx.sketchTextView({ detail: { id: "other", mode: "active" } });
assert.equal(formOf(), null);
assert.equal(c.drawing, before);
assert.equal(data.length, writesBeforeSwitch);
assert.equal(cancels.at(-1), abandoned);

const almostFull = JSON.stringify([{ t: "pen", p: [], unknown: "x".repeat(149_940) }]);
assert(almostFull.length < 150_000);
c.drawing = almostFull;
cv.fire("pointerdown", { button: 0, clientX: 12, clientY: 15 });
setWords(lengthy);
submit();
assert.equal(c.drawing, almostFull, "adding text does not overrun the existing saved drawing cap");
assert.match(formOf().querySelector(".wb-sk-text-problem").textContent, /drawing is full/i);
console.log("PASS Draw/Text: full long text, in-board editing, saved/flattened output, and no silent over-limit clipping");

// Use the shared production dictation module with a simulated trusted click,
// delayed permission and recorder. No real audio or transcription calls.
function fieldScope(label) {
  const parent = new Element("div", "field-scope");
  const field = new Element("textarea", "");
  field.tagName = "TEXTAREA";
  field.setAttribute("data-bz-dictate", label);
  field.getAttribute = (key) => field.attributes[key] ?? null;
  field.matches = (s) => s === "[data-bz-dictate]";
  field.closest = () => null;
  field.isConnected = true;
  field.getClientRects = () => [{}];
  field.insertAdjacentElement = (_pos, node) => parent.appendChild(node);
  parent.querySelectorAll = () => [field];
  parent.appendChild(field);
  return parent;
}
const scopeA = fieldScope("Words on the drawing"), unrelated = fieldScope("Unrelated draft");
let tracksStopped = 0, recordersStarted = 0, providerPosts = 0;
const permission = [];
class FixtureRecorder {
  static isTypeSupported(type) { return /^audio\/webm/.test(type); }
  constructor(_stream, opts) { this.state = "inactive"; this.mimeType = opts.mimeType; }
  start() { this.state = "recording"; recordersStarted++; }
  stop() { this.state = "inactive"; this.onstop?.(); }
}
const dictWin = {
  isSecureContext: true, MediaRecorder: FixtureRecorder, Blob, AbortController,
  navigator: { mediaDevices: { getUserMedia: () => new Promise(resolve => { permission.push(resolve); }) } },
  addEventListener() {}, clearTimeout() {}, setTimeout() { return 1; },
  fetch() { providerPosts++; throw new Error("no provider calls in the fixture"); },
};
const dictDoc = {
  readyState: "loading", addEventListener() {}, createElement: (tag) => {
    const e = new Element(tag, "");
    e.append = (...nodes) => nodes.forEach(node => e.appendChild(node));
    return e;
  },
};
vm.runInNewContext(readFileSync("public/buzzy/field-dictation.js", "utf8"), { window: dictWin, document: dictDoc });
const dict = dictWin.BeeZillaFieldDictation;
dict.scan(scopeA);
dict.scan(unrelated);
const clickMic = (scope, isTrusted = true) => scope.querySelector("button").fire("click", { isTrusted });
function allowMic() {
  assert.ok(permission.length);
  permission.shift()({ getTracks: () => [{ stop() { tracksStopped++; } }] });
  return new Promise(resolve => setImmediate(resolve));
}
clickMic(scopeA, false);
assert.equal(permission.length, 0, "a programmatic click cannot request a real microphone");
clickMic(unrelated);
await allowMic();
assert.equal(recordersStarted, 1);
dict.cancelWithin(scopeA);
assert.equal(tracksStopped, 0, "the drawing editor does not own the other field's recording");
assert.match(unrelated.querySelector("button").textContent, /Stop & fill/);
dict.cancelWithin(unrelated);
assert.equal(tracksStopped, 1);
clickMic(scopeA);
dict.cancelWithin(scopeA); // Close while the microphone permission is still pending.
await allowMic();
assert.equal(tracksStopped, 2, "late permission is immediately released");
assert.equal(recordersStarted, 1);
clickMic(scopeA);
await allowMic();
assert.equal(recordersStarted, 2);
dict.cancelWithin(scopeA);
assert.equal(tracksStopped, 3);
assert.equal(providerPosts, 0, "all cancellations discard the clip without uploading it");
console.log("PASS field mic: scoped cancellation, late permission release, unrelated dictation untouched, no upload");
