// je-test: with admin-bare-1
// Upstream d398a5aa: selects, lists and status cards that finish filling in after the page has loaded make the form
// differ from what is stored, before the admin has touched anything. Changes save by themselves (upstream 7d80e3b2), so
// such a difference must never be taken for an edit: until the admin touches the form it becomes the new starting point.
import test from 'node:test';
import assert from 'node:assert/strict';
import { sharePage } from '../../helpers/admin-config-page.mjs';
import { advance } from '../../helpers/runtime/clock.mjs';

const shown = sharePage();
const open = t => shown(t, { saved: { DEFAULT_PROVIDERS: 'Netflix', ShowFileSizes: false }, wait: 100 });
const field = h => h.document.getElementById('DEFAULT_PROVIDERS');
const leaving = h => { const e = new h.window.Event('beforeunload', { cancelable: true }); h.window.dispatchEvent(e); return e.defaultPrevented; };
const saves = h => h.calls.patches.map(p => p.Changes);
const CHANGE_SAVED = 700; // the 400 ms a change waits for the next one, and the save
const LOOKED_AT = 1700; // the look once a second, and the wait and save it could start

test('a field the page fills in late is not saved, and leaving is not questioned', async t => {
  const h = await open(t);
  assert.equal(leaving(h), false, 'nothing to save once loaded');
  field(h).value = 'filled late';
  await advance(LOOKED_AT);
  assert.deepEqual(saves(h), []);
  assert.equal(leaving(h), false);
});

test('a late fill just before the first edit is not saved with it', async t => {
  const h = await open(t);
  field(h).value = 'filled late';
  const box = h.document.getElementById('showFileSizes');
  box.dispatchEvent(new h.window.Event('pointerdown', { bubbles: true })); // what a browser sends before the click
  box.click();
  await advance(CHANGE_SAVED);
  assert.deepEqual(saves(h), [{ ShowFileSizes: true }]);
});

test('once the admin has edited, a later difference without a change event is saved too', async t => {
  const h = await open(t);
  h.document.getElementById('showFileSizes').click();
  await advance(CHANGE_SAVED);
  field(h).value = 'changed by a button of the page';
  await advance(LOOKED_AT);
  assert.deepEqual(saves(h), [{ ShowFileSizes: true }, { DEFAULT_PROVIDERS: 'changed by a button of the page' }]);
});
