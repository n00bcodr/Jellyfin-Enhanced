// Upstream d398a5aa: selects, lists and status cards that finish filling in after the page took its saved snapshot
// made the form differ from it, so the unsaved-changes badge showed before the admin had touched anything. Until the
// admin really edits something (a trusted input, change or key other than Tab), a difference re-baselines instead.
import test from 'node:test';
import assert from 'node:assert/strict';
import { bootGenerated, settle } from '../../helpers/admin-config-page.mjs';

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

const open = async t => {
  const h = bootGenerated({ saved: { DEFAULT_PROVIDERS: 'Netflix', ShowFileSizes: false } });
  t.after(() => h.close());
  await h.ready();
  h.show();
  await settle(h.window, 100);
  await wait(650); // the page takes its saved snapshot 500 ms after the configuration has loaded
  return h;
};
const dirty = h => h.document.querySelector('.je-save-dock').classList.contains('je-dirty');

test('a field the page fills in late, and announces as a script does, is not an unsaved change', async t => {
  const h = await open(t);
  assert.equal(dirty(h), false, 'clean once loaded');
  const key = h.document.getElementById('DEFAULT_PROVIDERS');
  key.value = 'filled late';
  key.dispatchEvent(new h.window.Event('change', { bubbles: true }));
  assert.equal(dirty(h), false, 'a change nobody made is not unsaved');
});

test('a late difference the fallback poll finds is not an unsaved change either', async t => {
  const h = await open(t);
  h.document.getElementById('DEFAULT_PROVIDERS').value = 'filled later still';
  await wait(1150); // the poll runs every second
  assert.equal(dirty(h), false);
});

test('a real edit still shows as unsaved, and so does a later difference once the admin has edited', async t => {
  const h = await open(t);
  h.document.getElementById('DEFAULT_PROVIDERS').value = 'filled late';
  h.document.getElementById('DEFAULT_PROVIDERS').dispatchEvent(new h.window.Event('change', { bubbles: true }));
  h.document.getElementById('showFileSizes').click(); // the browser's own input and change events: trusted
  assert.equal(dirty(h), true, 'the click is an edit');
  h.document.getElementById('showFileSizes').click(); // back to the saved value
  assert.equal(dirty(h), false, 'undone by hand, clean again: the late fill was taken into the snapshot, not counted');
  const key = h.document.getElementById('DEFAULT_PROVIDERS');
  key.value = 'changed after an edit';
  key.dispatchEvent(new h.window.Event('change', { bubbles: true }));
  assert.equal(dirty(h), true, 'after a real edit every difference counts');
});
