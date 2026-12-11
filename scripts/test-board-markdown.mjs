// node --test scripts/test-board-markdown.mjs (no browser or network needed).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

function fixture() {
  const frames = [], timers = new Map();
  let clock = 0, nextTimer = 0;
  const sandbox = {
    URL, location: new URL('https://board.example/buzzy/talk'), requestAnimationFrame: f => frames.push(f),
    performance: { now: () => clock },
    setTimeout: (fn, ms) => { timers.set(++nextTimer, { fn, due: clock + ms }); return nextTimer; },
    clearTimeout: id => timers.delete(id),
  };
  function advance(ms) {
    clock += ms;
    for (const [id, timer] of timers) if (timer.due <= clock) { timers.delete(id); timer.fn(); }
    for (const frame of frames.splice(0)) frame();
  }
  sandbox.window = sandbox;
  for (const file of ['vendor/marked/marked-17.0.5.js', 'board-markdown.js']) {
    vm.runInNewContext(readFileSync(new URL('../public/buzzy/' + file, import.meta.url), 'utf8'), sandbox);
  }
  // No HTML parser in this DOM: every actual element must come from createElement.
  function node(tag, text = '') {
    const classes = new Set();
    return { tag, tagName: tag.toUpperCase(), text, children: [], ownerDocument: doc, isConnected: true,
      classList: { add: s => classes.add(s), remove: s => classes.delete(s), contains: s => classes.has(s) },
      appendChild(child) {
        const nodes = child.tag === 'fragment' ? child.children : [child];
        for (const c of nodes) { c.parentNode = this; this.children.push(c); }
        return child;
      },
      contains(other) { return other === this || this.children.some(c => c.contains(other)); },
      closest(sel) {
        assert.equal(sel, '.bz-md');
        return classes.has('bz-md') ? this : this.parentNode?.closest(sel);
      },
      querySelectorAll(sel) {
        assert.equal(sel, '.bz-md a[href]');
        return all('a', this).filter(a => a.href && a.closest('.bz-md'));
      },
      focus(opts) { this.focusOptions = opts; doc.activeElement = this; },
      replaceChildren(fragment) { this.textContent = ''; this.appendChild(fragment); },
      get textContent() { return this.text + this.children.map(c => c.textContent).join(''); },
      set textContent(value) {
        if (this.contains(doc.activeElement)) doc.activeElement = doc.body;
        this.text = value;
        for (const c of this.children) c.parentNode = null;
        this.children = [];
      },
      set innerHTML(_) { throw Error('Markup must never enter an HTML sink'); },
    };
  }
  const doc = { createElement: tag => node(tag), createTextNode: s => node('text', s), createDocumentFragment: () => node('fragment') };
  const root = node('div'), all = (t, n = root) => [...(n.tag === t ? [n] : []), ...n.children.flatMap(c => all(t, c))];
  doc.body = node('body');
  doc.activeElement = doc.body;
  return { root, all, doc, node, frames, timers, advance, sandbox, ...sandbox.BeeZillaBoardMarkdown };
}

test('headings, nested lists, emphasis, code, quotes and GFM tables keep their semantics', () => {
  const { root, all, render } = fixture();
  const tick = String.fromCharCode(96), fence = tick.repeat(3);
  render(root, ['## Plan', '', '3. **bold** and *italic*', '   - ~~old~~', '', '> Bread &amp; fruit', '',
    '| Item | Count |', '| --- | --- |', '| Figs | 2 |', '', tick+'src/**/test'+tick, '', fence+'txt', '2 ** 3 ** 2 < tag', fence].join('\n'));
  for (const tag of ['h2','ul','strong','em','del','blockquote','thead','tbody','th','td','pre']) assert.ok(all(tag).length, tag);
  assert.equal(all('ol')[0].start, 3);
  assert.equal(all('blockquote')[0].textContent, 'Bread & fruit');
  assert.deepEqual(all('code').map(n => n.textContent), ['src/**/test', '2 ** 3 ** 2 < tag']);
});

test('raw tags are literal, markdown images do not load, and only safe links navigate', () => {
  const { root, all, render } = fixture();
  render(root, 'Hello <b>literal</b> ![map](https://e.example/map.png) [web](https://e.example/a) [board](/buzzy/talk) [unsafe](data:text/plain,test) [alias](//e.example/elsewhere)');
  assert.equal(all('b').length + all('img').length, 0);
  assert.match(root.textContent, /<b>literal<\/b> map/);
  const links = all('a'); assert.deepEqual(links.map(l => l.href), ['https://e.example/a', 'https://board.example/buzzy/talk']);
  assert.equal(links[0].rel, 'noopener noreferrer'); assert.equal(links[1].target, undefined);
  assert.match(root.textContent, /unsafe alias/);
});

test('split stream tokens coalesce, recover when closed, and never paint a former session', () => {
  const { root, all, frames, queue } = fixture();
  const passes = [], around = (el, paint) => { passes.push(el.textContent); paint(); };
  queue(root, '**part', around); queue(root, '**partial', around); assert.equal(frames.length, 1); frames.shift()();
  assert.equal(root.textContent, '**partial');
  queue(root, '**partial**', around); frames.shift()(); assert.equal(all('strong')[0].textContent, 'partial');
  assert.deepEqual(passes, ['', '**partial']);
  queue(root, 'stale', around); root.isConnected = false; frames.shift()(); assert.equal(root.textContent, 'partial');
});

test('missing lexer leaves the complete answer readable as literal text', () => {
  const { root, render, sandbox } = fixture();
  sandbox.marked = undefined; render(root, '## Still here\n<img>');
  assert.equal(root.textContent, '## Still here\n<img>'); assert.equal(root.classList.contains('bz-md'), false);
});

test('focused link survives stream repaint but an unrelated focus or destination is never replaced', () => {
  const { root, all, doc, node, render, queue, keepLinkFocus, advance } = fixture();
  const initial = '[read](https://e.example/one) and [read](https://e.example/one)';
  render(root, initial); all('a')[1].focus();
  queue(root, initial + ' now'); advance(16);
  assert.equal(doc.activeElement, all('a')[1]);
  assert.equal(doc.activeElement.focusOptions.preventScroll, true);
  const restore = keepLinkFocus(root), replacement = node('div');
  root.textContent = '';
  render(replacement, initial);
  restore(replacement);
  assert.equal(doc.activeElement, all('a', replacement)[1]);
  const other = node('button'); other.focus();
  restore(replacement);
  assert.equal(doc.activeElement, other);
  all('a', replacement)[1].focus();
  render(replacement, '[read](https://e.example/different)'); assert.equal(doc.activeElement, doc.body);
});

test('long prefixes batch future chunks but final rendering is immediate and never overwritten', () => {
  const { root, all, advance, timers, render, queue } = fixture();
  const prefix = 'A long paragraph with some steps.\n\n'.repeat(510);
  queue(root, prefix + 'First version.'); advance(16);
  assert.match(root.textContent, /First version\.$/);
  queue(root, prefix + 'Second version.'); advance(16);
  queue(root, prefix + 'Latest prefix.'); advance(60);
  assert.match(root.textContent, /First version\.$/); assert.equal(timers.size, 1);
  advance(70); assert.match(root.textContent, /Latest prefix\.$/); assert.equal(timers.size, 0);
  queue(root, prefix + 'Outdated partial.'); advance(16); assert.equal(timers.size, 1);
  render(root, prefix + '## Final');
  assert.equal(timers.size, 0);
  assert.equal(all('h2')[0].textContent, 'Final');
  advance(600); assert.equal(all('h2')[0].textContent, 'Final');
});
