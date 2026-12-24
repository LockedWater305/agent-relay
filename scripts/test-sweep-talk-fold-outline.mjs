// The Talk box's outline follows its own clip, dent included (public/buzzy/shapes.js dented). No browser:
// the clips are what one computes. probe-talk-fold.mjs measures the real thing on the page.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (name) => readFileSync(new URL("../public/buzzy/" + name, import.meta.url), "utf8");
const js = read("shapes.js"), css = read("shapes.css");
const from = js.indexOf("  function dented("), to = js.indexOf("  // A box of its own:");
assert.ok(from > 0 && to > from, "shapes.js draws the dented box from its clip");
const dented = new Function(js.slice(from, to) + "\nreturn dented;")();

const pill = "polygon(0px 0px, calc(100% - 14px) 0px, 100% 50%, calc(100% - 14px) 100%, 0px 100%, 0px 57.2px, 14px 28.6px, 14px 28.6px)";
assert.deepEqual(dented(pill, 500, 100), [[0, 0], [486, 0], [500, 50], [486, 100], [0, 100], [0, 57.2], [14, 28.6], [14, 28.6]]);
const phone = "polygon(0px 0px, calc(100% - 10px) 0px, 100% 50%, calc(100% - 10px) 100%, 0px 100%, 0px 46.4px, 17.0912px 36.531px, 17.0912px 9.869px)";
assert.deepEqual(dented(phone, 240, 54.4).slice(5), [[0, 46.4], [17.0912, 36.531], [17.0912, 9.869]]);
// A button's six corners, no clip, and anything it can't read: the outline it always had.
for (const other of ["none", "polygon(14px 0px, calc(100% - 14px) 0px, 100% 50%, calc(100% - 14px) 100%, 14px 100%, 0px 50%)",
  pill.replace("57.2px", "var(--x)"), "path('M0 0L1 1')", ""]) assert.equal(dented(other, 500, 100), null, other);

// The dent is as tall as the button, never as the box, and high contrast gets a plain box.
assert.match(css, /\.talk-bar > \.talk-btn \+ \.talk-field \{[^}]*var\(--tb-dent-h\)[^}]*\}/);
assert.match(css, /--tb-dent-h: var\(--tb-h\)/);
assert.match(css.slice(css.indexOf(".talk-bar { --tb-in: 0px; }") - 400), /forced-colors: active\) \{[\s\S]*?\.talk-bar > \.talk-btn \+ \.talk-field \{ clip-path: none !important; \}/);
// The space it reaches back over is the bar's own gap (the second of two, between things side by side), wherever a page sets one.
for (const name of ["talk.html", "oneboard.css", "whiteboard.css"]) for (const rule of read(name).match(/\.talk-bar\s*\{[^}]*\}/g) || [])
  assert.doesNotMatch(rule, /[\s;{]column-gap:\s*[\d.]|[\s;{]gap:\s*(?:[\d.]+\w*\s*[;}]|[\d.]+\w*\s+[\d.])/, `${name}: set --tb-gap, not gap, or the button and the box come apart: ${rule.slice(0, 80)}`);
console.log("PASS talk-fold-outline");
