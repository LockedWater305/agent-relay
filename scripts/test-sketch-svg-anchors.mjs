/* Node 24: node scripts/test-sketch-svg-anchors.mjs
 * Exercises the shipped SVG serializer and its existing anchor resolver.
 * Browser download versus PNG and local save persistence are separate checks.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const html = readFileSync(new URL('../public/buzzy/sketch.html', import.meta.url), 'utf8');
const body = (from, to) => {
  const lo = html.indexOf(from), hi = html.indexOf(to, lo + from.length);
  assert.ok(lo >= 0 && hi > lo, from);
  return html.slice(lo, hi);
};
const marks = [
  { id: 'line', tool: 'line', x1: 40, y1: 80, x2: 250, y2: 80 },
  { id: 'pen', tool: 'pen', points: [{ x: 18, y: 65 }, { x: 42, y: 90 }, { x: 66, y: 121 }] },
  { id: 'recent', tool: 'text', text: 'Recently saved A & B', anchor: 'line', x1: 55, y1: 80 },
  { id: 'pen-note', tool: 'text', text: 'Pen-attached note', anchor: 'pen', x1: 26, y1: 66 },
  { id: 'free', tool: 'text', text: 'Free note', x1: 30, y1: 189 },
  { id: 'missing', tool: 'text', text: 'Missing end', anchor: 'not-here', x1: 31, y1: 216 },
  { id: 'legacy-text', tool: 'text', text: 'Text is not an anchor target', anchor: 'free', x1: 32, y1: 230 },
];
const before = JSON.stringify(marks);
const script = body('    function anchorTarget(', '    // Selection follows') +
  body('    function svgText()', '    $("svg").addEventListener(') + '\nsvgText()';
const svg = vm.runInNewContext(script, {
  strokes: marks,
  stage: { getBoundingClientRect: () => ({ width: 600, height: 420 }) },
});
const found = [...svg.matchAll(/<text x="([^"]+)" y="([^"]+)"[^>]*>([^<]+)<\/text>/g)]
  .map(([, x, y, text]) => [text, [Number(x), Number(y)]]);
assert.deepEqual(Object.fromEntries(found), {
  'Recently saved A &amp; B': [145, 68],
  'Pen-attached note': [42, 78],
  'Free note': [30, 189],
  'Missing end': [31, 216],
  'Text is not an anchor target': [32, 230],
});
assert.equal(JSON.stringify(marks), before, 'export must not write board data');
console.log('Sketch SVG anchor and fallback coordinates verified.');
