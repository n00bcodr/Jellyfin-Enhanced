// The moment the tags wait for: the page is laid out for the next frame.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHarness } from '../../helpers/harness.mjs';
import { createAfterLayout } from '../../../../client/src/features/media-tags/pipeline/after-layout.ts';

/** A browser that lays out and draws frames when the test says. */
function browser(t, { observer = true, hidden = false } = {}) {
  const frames = [], watching = new Set(), h = createHarness();
  if (hidden) Object.defineProperty(h.document, 'hidden', { value: true });
  const b = {
    /** Reports what an observer started to watch, as after a layout. */
    layout() { for (const it of [...watching]) { watching.delete(it); it.callback(); } },
    frame() { for (const fn of frames.splice(0)) fn(); } };
  const globals = { document: h.document, requestAnimationFrame: fn => { frames.push(fn); },
    ResizeObserver: observer ? class { constructor(callback) { this.callback = callback; } observe() { watching.add(this); } disconnect() { watching.delete(this); } } : undefined };
  const before = Object.keys(globals).map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)]);
  for (const [name, value] of Object.entries(globals)) Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
  t.after(() => { for (const [name, was] of before) if (was) Object.defineProperty(globalThis, name, was); else delete globalThis[name]; h.close(); });
  return b;
}

test('what is asked for until the browser has laid the page out runs then, together and once; what that asks for comes with the next frame', async t => {
  const b = browser(t), afterLayout = createAfterLayout(), seen = [];
  t.mock.method(console, 'warn', () => {});
  afterLayout(() => { seen.push('a'); throw new Error('one that fails'); });
  afterLayout(() => { seen.push('b'); afterLayout(() => seen.push('c')); });
  assert.deepEqual(seen, [], 'not before the layout');
  b.layout();
  assert.deepEqual(seen, ['a', 'b']);
  b.layout();
  assert.deepEqual(seen, ['a', 'b'], 'the observer would report it too late for this frame, as an error');
  b.frame(); b.layout();
  assert.deepEqual(seen, ['a', 'b', 'c']);
  await Promise.resolve();
  afterLayout(() => seen.push('d')); b.layout(); b.layout();
  assert.deepEqual(seen, ['a', 'b', 'c', 'd'], 'and not again with a later layout');
  await Promise.resolve();
  afterLayout(paintIsNext => seen.push(paintIsNext)); b.layout();
  assert.equal(seen.pop(), true, 'the paint comes next');
});

test('a browser that cannot say when it laid the page out: at once', t => {
  browser(t, { observer: false });
  const seen = [];
  createAfterLayout()(paintIsNext => seen.push('old browser', paintIsNext));
  assert.deepEqual(seen, ['old browser', false]);
});

test('a tab that is not shown: at once', t => {
  browser(t, { hidden: true });
  const seen = [];
  createAfterLayout()(() => seen.push('hidden tab'));
  assert.deepEqual(seen, ['hidden tab']);
});
