// je-test: with client-sources
import test from 'node:test';
import assert from 'node:assert/strict';
import { focusKeeper } from '../../../client/src/features/shared/focus-keeper.ts';
import { listSources, readSource } from './scan.mjs';

/** These hear where the focus goes and leave it there. */
const WATCHERS = [
  'client/src/features/details-providers/item-ahead.ts',
  'client/src/features/media-tags/editor/maintainerr-item-menu.ts',
  'client/src/features/media-tags/layout/fit-apply.ts',
];
const HEARS = /document(?:\.body)?\.addEventListener\('focus(?:in|out)?'|window\.addEventListener\('focus(?:in|out)'|addListener\(document(?:\.body)?, 'focus(?:in|out)?'/;

test('whatever hears of every focus on the page and moves it gives way through focusKeeper', () => {
  const hearing = listSources().filter(file => HEARS.test(readSource(file)));
  const without = hearing.filter(file => !/\/focus-keeper'/.test(readSource(file)));
  assert.deepEqual(without, WATCHERS, 'a window that takes the focus back uses focusKeeper: two that never give way freeze the page');
});

test('no window opens as a modal dialog of the browser: that makes the whole page behind it inert, and styles it all anew', () => {
  const modal = listSources().filter(file => /\.showModal\(\)/.test(readSource(file)));
  assert.deepEqual(modal, [], 'show() with createPageHold (features/shared/page-hold.ts) holds the page without that');
});

test('two windows that both take the focus back do not call each other without end', () => {
  const calls = [];
  const one = focusKeeper(() => { calls.push('one'); two.take(); });
  const two = focusKeeper(() => { calls.push('two'); one.take(); });
  one.take();
  assert.deepEqual(calls, ['one', 'two'], 'the other has the last word');
  one.take();
  assert.equal(calls.length, 4, 'and the next loss is answered again');
});

test('one that takes the focus back in a task of its own gets it after some rounds, and a second later the window insists again', async t => {
  let now = 0;
  t.mock.method(performance, 'now', () => now);
  let rounds = 0;
  const keeper = focusKeeper(() => {
    rounds++;
    // A page that never came to rest would hold up this test, too.
    if (rounds < 1000) queueMicrotask(() => { keeper.take(); });
  });
  const settled = () => new Promise(resolve => { setImmediate(resolve); });
  keeper.take();
  await settled();
  assert.equal(rounds, 100, 'more than a key held at the edge of a window needs, and an end');
  now = 1001;
  keeper.take();
  await settled();
  assert.equal(rounds, 200);
});
