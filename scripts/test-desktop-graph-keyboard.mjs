// node --test scripts/test-desktop-graph-keyboard.mjs
// Exercise the actual editor against a local DOM/event fixture. Do not call
// any runtime, approval, save, account, tool or model. No external fetch.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";

const html = readFileSync(new URL("../public/buzzy/graph.html", import.meta.url), "utf8");
const editor = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].find(m => m[1].includes("function loadList()"))[1];

function fixture() {
  const ids = {}, add = {}, requests = [], nodes = [];
  const document = {
    activeElement: null,
    getElementById: id => ids[id] ?? null,
    querySelectorAll: s => s === "[data-add]" ? Object.values(add) : [],
  };
  function attrs(tag) {
    return Object.fromEntries([...tag.matchAll(/([\w-]+)="([^"]*)"/g)].map(m => [m[1], m[2]]));
  }
  class Element {
    constructor(tag, attributes = {}) {
      this.tag = tag;
      this.attrs = attributes;
      this.style = {};
      this.value = attributes.value || "";
      this.events = {};
      this.classes = new Set((attributes.class || "").split(" "));
      this.classList = { toggle: (name, on) => on ? this.classes.add(name) : this.classes.delete(name) };
    }
    addEventListener(name, handler) { (this.events[name] ??= []).push(handler); }
    fire(name, event = {}) {
      for (const fn of this.events[name] || []) fn.call(this, { target: this, ...event });
    }
    getAttribute(name) { return this.attrs[name]; }
    setAttribute(name, value) { this.attrs[name] = value; }
    closest(selector) { return selector === ".node" && this.classes.has("node") ? this : null; }
    focus() { document.activeElement = this; }
    setPointerCapture(id) { this.capture = id; }
    remove() { nodes.splice(nodes.indexOf(this), 1); }
    querySelectorAll(s) { return s === ".node" ? nodes.slice() : []; }
    insertAdjacentHTML(_, markup) {
      for (const m of markup.matchAll(/<(button|div) ([^>]*class="node [^>]*)>/g)) {
        nodes.push(new Element(m[1], attrs(m[2])));
      }
    }
    set innerHTML(s) {
      this.markup = s;
      if (this !== ids.inspectorBody) return;
      for (const k of Object.keys(ids)) if (/^(f-|nodeBack$|del$)/.test(k)) delete ids[k];
      for (const m of s.matchAll(/<(input|button|textarea|select) ([^>]+)>/g)) {
        const el = new Element(m[1], attrs(m[2]));
        ids[el.attrs.id] = el;
      }
    }
  }
  for (const m of html.slice(0, html.indexOf("<dialog")).matchAll(/<(button|div|span|input|svg) ([^>]+)>/g)) {
    const el = new Element(m[1], attrs(m[2]));
    if (el.attrs.id) ids[el.attrs.id] = el;
    if (el.attrs["data-add"]) add[el.attrs["data-add"]] = el;
  }
  const fetch = (path, options) => {
    requests.push([path, options?.method || "GET"]);
    if (path === "/api/buzzy/assets?limit=1") return Promise.resolve({ status: 200 });
    if (path === "/api/buzzy/graphs?limit=20") return Promise.resolve({ json: () => ({ ok: true, graphs: [] }) });
    throw Error("unexpected request");
  };
  // Expose the local draft for assertions without clicking any action.
  const ctx = { document, fetch };
  const at = editor.indexOf("    var canvas =");
  assert.ok(at > 0);
  runInNewContext(editor.slice(0, at) + "globalThis.snapshot = () => JSON.stringify(state);\n" + editor.slice(at), ctx);
  const state = () => JSON.parse(ctx.snapshot());
  function activate(i, key = "Enter") {
    const step = nodes[i];
    assert.equal(step.tag, "button", "a native tab stop is required");
    assert.equal(step.attrs.type, "button");
    assert.equal(step.attrs["aria-controls"], "inspectorBody");
    step.focus();
    ids.canvas.fire("keydown", { key, target: step });
    // Enter and Space synthesize a single detail-zero native button click.
    ids.canvas.fire("click", { detail: 0, target: step });
  }
  function pointer(i) {
    const target = nodes[i];
    ids.canvas.fire("pointerdown", { pointerId: 9, clientX: 40, clientY: 40, target });
    ids.canvas.fire("pointerup", { pointerId: 9, target });
    ids.canvas.fire("click", { detail: 1, target });
  }
  return { ids, document, nodes, state, activate, pointer, add: kind => add[kind].fire("click"),
    localOnly() {
      assert.deepEqual(requests, [["/api/buzzy/assets?limit=1", "GET"], ["/api/buzzy/graphs?limit=20", "GET"]]);
    } };
}

test("keyboard selection opens the correct labelled fields and can return after a redraw", () => {
  const f = fixture();
  f.add("agent"); f.add("gate");
  f.activate(0);
  assert.equal(f.document.activeElement, f.ids["f-title"]);
  assert.equal(f.ids["f-title"].value, "Agent 1");
  assert.equal(f.nodes[0].attrs["aria-pressed"], "true");
  assert.equal(f.nodes[1].attrs["aria-pressed"], "false");
  const first = f.nodes[0];
  f.ids["f-title"].value = "Prepare a draft";
  f.ids["f-title"].fire("input");
  assert.notEqual(f.nodes[0], first);
  f.ids.nodeBack.fire("click");
  assert.equal(f.document.activeElement, f.nodes[0]);
  f.activate(1, " ");
  assert.match(f.ids.inspectorBody.markup, /stops here until you approve/);
  assert.deepEqual(f.state().nodes[1].config, { approval: true });
  assert.equal(f.state().nodes[0].title, "Prepare a draft");
  f.localOnly();
});

test("all native editor fields have associated labels; help, focus and changes are perceivable", () => {
  const f = fixture();
  const found = new Set();
  for (const kind of ["agent", "skill", "model", "review", "gate"]) {
    f.add(kind); f.activate(f.nodes.length - 1);
    for (const id of Object.keys(f.ids).filter(k => k.startsWith("f-"))) {
      assert.ok(f.ids.inspectorBody.markup.includes('<label for="' + id + '">'), id);
      found.add(id);
    }
  }
  assert.equal(found.size, 8);
  assert.equal(f.ids.title.attrs["aria-label"], "Workflow title");
  assert.equal(f.ids.status.attrs.role, "status");
  assert.equal(f.ids.linkHint.attrs.role, "status");
  assert.equal(f.ids.canvas.attrs["aria-describedby"], "nodeHelp");
  assert.match(html, /\.node:focus-visible/);
  f.localOnly();
});

test("link once by keyboard, retaining focus, gate approval and each native route kind", () => {
  const f = fixture();
  for (const kind of ["agent", "review", "gate", "skill"]) f.add(kind);
  const before = f.state().nodes;
  for (const [i, kind] of [[1, "review"], [2, "gate"], [3, "data"]]) {
    f.ids.linkBtn.fire("click");
    assert.equal(f.ids.linkBtn.attrs["aria-pressed"], "true");
    f.activate(i - 1);
    assert.match(f.ids.linkHint.textContent, /Choose the target/);
    const target = f.nodes[i];
    f.activate(i, " ");
    assert.equal(f.state().edges.length, i);
    assert.deepEqual(f.state().edges.at(-1), { from: before[i - 1].key, to: before[i].key, kind });
    assert.equal(f.ids.linkBtn.attrs["aria-pressed"], "false");
    assert.equal(f.document.activeElement, target);
    assert.equal(f.nodes[i], target);
    assert.ok(f.ids.status.textContent.includes(before[i].title));
  }
  assert.deepEqual(f.state().nodes, before);
  assert.equal(f.state().nodes[2].config.approval, true);
  f.localOnly();
});

test("Escape and choosing the same step cannot create a link; a new draft has no stale source", () => {
  const f = fixture();
  f.add("agent"); f.add("gate");
  f.ids.linkBtn.fire("click"); f.activate(0); f.activate(0);
  assert.equal(f.state().linkFrom, null);
  f.activate(0);
  let prevented = false;
  f.ids.canvas.fire("keydown", { key: "Escape", preventDefault() { prevented = true; } });
  assert.ok(prevented);
  assert.equal(f.document.activeElement, f.ids.linkBtn);
  assert.equal(f.ids.linkBtn.attrs["aria-pressed"], "false");
  f.activate(1);
  assert.deepEqual(f.state().edges, []);
  f.ids.linkBtn.fire("click"); f.activate(0); f.ids.new.fire("click");
  f.add("agent"); f.activate(0);
  assert.equal(f.state().linkFrom, null);
  assert.equal(f.document.activeElement, f.ids["f-title"]);
  f.localOnly();
});

test("pointer selection, dragging, and the existing gate route still work without replacing a captured button", () => {
  const f = fixture();
  f.add("agent"); f.add("gate");
  const target = f.nodes[0];
  f.ids.canvas.fire("pointerdown", { target, pointerId: 3, clientX: 40, clientY: 40 });
  assert.equal(target.capture, 3);
  assert.equal(f.nodes[0], target);
  f.ids.canvas.fire("pointermove", { clientX: 90, clientY: 130 });
  assert.equal(target.style.left, "80px");
  assert.equal(target.style.top, "120px");
  f.ids.canvas.fire("pointerup");
  f.ids.linkBtn.fire("click"); f.pointer(0); f.pointer(1);
  assert.deepEqual(f.state().edges, [{ from: "n1", to: "n2", kind: "gate" }]);
  assert.equal(f.state().nodes[1].config.approval, true);
  assert.equal(f.nodes[1].attrs["aria-pressed"], "true");
  f.localOnly();
});
