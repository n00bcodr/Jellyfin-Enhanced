import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { createHarness } from '../helpers/harness.mjs';

// The plugin was updated while a page is open (client/src/bootstrap/loader/page-update.ts): it loads itself again when
// nobody notices, once per build.
const source = createRequire(import.meta.url)('esbuild').buildSync({
  absWorkingDir: fileURLToPath(new URL('../../../', import.meta.url)), bundle: true, write: false, format: 'iife', globalName: '__update', target: 'es2020', logLevel: 'silent',
  entryPoints: ['client/src/bootstrap/loader/page-update.ts'],
}).outputFiles[0].text;

function page(t, state = {}) {
  const h = createHarness({ html: '' });
  t.after(() => h.close());
  const { createPageUpdate, pageInUse } = h.window.eval(`${source};__update`);
  const around = { visible: true, inUse: false, tried: null, remembers: true, reloads: 0, ...state };
  const update = createPageUpdate({
    after(ms, callback) { const timer = setTimeout(callback, ms); return () => clearTimeout(timer); },
    visible: () => around.visible, inUse: () => around.inUse, tried: () => around.tried,
    remember(build) { if (around.remembers) around.tried = build; return around.remembers; },
    reload() { around.reloads++; }
  });
  return { h, update, around, pageInUse, wait: ms => new Promise(resolve => { setTimeout(resolve, ms); }) };
}

test('the page loads itself again as the user goes on to another page, not before', async t => {
  const { update, around, wait } = page(t);
  update.navigated();
  update.otherBuild('2');
  await wait(3600_000);
  assert.equal(around.reloads, 0);
  update.navigated();
  assert.equal(around.reloads, 1);
});

test('a page nobody looks at loads itself again after half a minute; a glance elsewhere changes nothing', async t => {
  const { update, around, wait } = page(t);
  update.otherBuild('2');
  around.visible = false; update.visibilityChanged();
  await wait(10_000);
  around.visible = true; update.visibilityChanged();
  await wait(60_000);
  assert.equal(around.reloads, 0);
  around.visible = false; update.visibilityChanged();
  await wait(31_000);
  assert.equal(around.reloads, 1);
});

test('while something plays or is being saved it stays, also when it is hidden', async t => {
  const { update, around, wait } = page(t, { visible: false, inUse: true });
  update.otherBuild('2');
  update.navigated();
  await wait(3600_000);
  assert.equal(around.reloads, 0);
  around.inUse = false;
  await wait(31_000);
  assert.equal(around.reloads, 1);
});

test('once per build: a page given out old again does not load itself for ever, and one that cannot remember never does', async t => {
  const again = page(t, { tried: '2' });
  again.update.otherBuild('2');
  again.update.navigated();
  assert.equal(again.around.reloads, 0);
  again.update.otherBuild('3');
  again.update.navigated();
  assert.equal(again.around.reloads, 1);
  const forgets = page(t, { remembers: false });
  forgets.update.otherBuild('2');
  forgets.update.navigated();
  assert.equal(forgets.around.reloads, 0);
});

test('what counts as in use: a film, an open dialog, a field somebody types in; left behind with the page, typed text does not', t => {
  const { h, pageInUse } = page(t);
  const { document } = h.window;
  // jsdom lays nothing out: an element is on screen here unless it, or what it is in, is hidden.
  h.window.HTMLElement.prototype.getClientRects = function () { return this.closest('.hide') ? [] : [{}]; };
  const inUse = html => { document.body.innerHTML = html; return [pageInUse(false), pageInUse(true)]; };
  assert.deepEqual(inUse('<p>Nothing</p><input type="checkbox" checked><input value="as it came">'), [false, false]);
  assert.deepEqual(inUse('<video></video>'), [true, true]);
  assert.deepEqual(inUse('<div class="dialog opened"></div>'), [true, true]);
  assert.deepEqual(inUse('<div class="hide"><div class="dialog opened"></div></div>'), [false, false]);
  assert.deepEqual(inUse('<div class="MuiPopover-root MuiModal-hidden" aria-hidden="true" style="visibility: hidden"></div>'), [false, false], 'a closed menu of Jellyfin\'s is kept on the page');
  assert.deepEqual(inUse('<div class="MuiPopover-root"></div>'), [true, true]);
  document.body.innerHTML = '<textarea></textarea>';
  document.querySelector('textarea').value = 'half a review';
  assert.deepEqual([pageInUse(false), pageInUse(true)], [true, false]);
  document.body.innerHTML = '<input>';
  document.querySelector('input').focus();
  assert.deepEqual([pageInUse(false), pageInUse(true)], [true, false]);
});

test('changes left waiting for Apply on a settings page that is gone keep the page, for as long as their owner is signed in', t => {
  const { h, pageInUse } = page(t);
  const { window } = h;
  let theirs = true;
  // As the settings page listens (admin/config/page/form-watch.ts), also after Jellyfin has dropped it.
  window.addEventListener('je:unsaved', event => { if (theirs) event.preventDefault(); });
  assert.equal(pageInUse(true), false, 'nothing of that page is asked while nothing was left');
  window.jeKeptChanges = { values: { SeerrUrl: 'http://seerr.test' } };
  assert.equal(pageInUse(true), true);
  theirs = false;
  assert.equal(pageInUse(true), false);
});

test('asking a settings page whether something is unsaved does not tell Jellyfin that the page ends', t => {
  const { h, pageInUse } = page(t);
  const { window } = h;
  window.document.body.innerHTML = '<div id="JellyfinEnhancedPage"></div>';
  let ended = 0;
  // As Jellyfin listens: it ends its notices for the administrator, and reports a film on another device as stopped.
  window.addEventListener('beforeunload', () => { ended++; });
  assert.equal(pageInUse(true), false);
  assert.equal(ended, 0);
});
