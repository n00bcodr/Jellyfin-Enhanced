import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHarness } from '../helpers/harness.mjs';
import { pressEnter } from '../helpers/window-keys.mjs';

function setup(t, tv) {
  const h = createHarness({ JE: { t: key => key, escapeHtml: value => String(value) } });
  t.after(() => h.close());
  if (tv) h.document.documentElement.classList.add('layout-tv');
  h.load('core/ui-kit.js');
  h.load('jellyseerr/modal.js');
  const created = h.JE.jellyseerrModal.create({
    title: 'Title', subtitle: 'Sub', bodyHtml: h.JE.jellyseerrModal.createAdvancedOptionsHTML('movie'), onSave() {}
  });
  const select = created.modalElement.querySelector('#movie-quality');
  select.innerHTML = '<option value="1">HD</option><option value="2">4K</option>';
  select.value = '1';
  h.document.body.appendChild(created.modalElement);
  const key = (init, target = h.document.activeElement || h.document.body) => {
    const event = new h.window.KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });
    target.dispatchEvent(event);
    return event;
  };
  return { h, created, select, key };
}

test('TV layout opens an in-dialog list for a select and applies the choice', t => {
  const { h, created, select, key } = setup(t, true);
  let changes = 0;
  select.addEventListener('change', () => changes++);
  assert.equal(key({ key: 'Enter' }, select).defaultPrevented, true);
  const picker = created.modalElement.querySelector('.jellyseerr-tv-picker');
  assert.ok(picker);
  const options = picker.querySelectorAll('button');
  assert.deepEqual([...options].map(o => o.textContent), ['HD', '4K']);
  assert.equal(h.document.activeElement, options[0]);
  options[1].click();
  assert.equal(select.value, '2');
  assert.equal(changes, 1);
  assert.equal(created.modalElement.querySelector('.jellyseerr-tv-picker'), null);
  assert.equal(h.document.activeElement, select);
});

test('OK held too long on a select neither chooses from the list it opened nor opens the list again', t => {
  const { h, created, select } = setup(t, true), list = () => created.modalElement.querySelector('.jellyseerr-tv-picker');
  select.focus();
  pressEnter(h);
  pressEnter(h, true);
  assert.ok(list(), 'the list stays open');
  list().children[1].focus();
  pressEnter(h);
  assert.deepEqual([select.value, h.document.activeElement], ['2', select]);
  pressEnter(h, true);
  assert.equal(list(), null, 'the list stays closed');
});

test('Back closes only the list and not the dialog', t => {
  const { h, created, select, key } = setup(t, true);
  let popped = 0;
  h.window.history.back = () => popped++;
  key({ key: 'Enter' }, select);
  assert.ok(created.modalElement.querySelector('.jellyseerr-tv-picker'));
  key({ key: 'Escape' });
  assert.equal(created.modalElement.querySelector('.jellyseerr-tv-picker'), null);
  assert.equal(popped, 0);
  assert.equal(h.document.activeElement, select);
  key({ key: 'Unidentified', keyCode: 10009 }, select);
  assert.equal(popped, 0);
});

test("a TV remote's Back closes the dialog and its held repeats stay with it", t => {
  const { h, created, key } = setup(t, true);
  let popped = 0;
  h.window.history.back = () => popped++;
  created.show();
  assert.equal(key({ key: 'Unidentified', keyCode: 10009 }).defaultPrevented, true);
  assert.equal(popped, 1);
  assert.equal(key({ key: 'Unidentified', keyCode: 10009, repeat: true }).defaultPrevented, true);
  assert.equal(popped, 1);
  // The rewrite's dialog closes on the first Back itself (upstream's waits for popstate and pops again here):
  // once the 500 ms are over, Back is no longer swallowed and reaches Jellyfin.
  const now = h.window.performance.now();
  h.window.performance.now = () => now + 1000;
  assert.equal(key({ key: 'Unidentified', keyCode: 10009 }).defaultPrevented, false);
  assert.equal(popped, 1);
});

test('selects are left to the browser outside the TV layout', t => {
  const { created, select, key } = setup(t, false);
  assert.equal(key({ key: 'Enter' }, select).defaultPrevented, false);
  assert.equal(created.modalElement.querySelector('.jellyseerr-tv-picker'), null);
});

test('remote navigation stays inside the dialog', t => {
  const { created } = setup(t, true);
  assert.ok(created.modalElement.classList.contains('focuscontainer'));
});

test('closing gives focus back to what opened the dialog', t => {
  const { h, created } = setup(t, true);
  const opener = h.document.createElement('button');
  h.document.body.appendChild(opener);
  opener.focus();
  created.show();
  created.modalElement.querySelector('button').focus();
  created.close();
  assert.equal(h.document.activeElement, opener);
});

test('a Request button disabled by its successful request hands focus to its card poster', t => {
  const { h, created } = setup(t, true);
  const card = h.document.createElement('div');
  card.className = 'jellyseerr-card';
  card.innerHTML = '<div class="jellyseerr-poster-image" tabindex="0"></div><button class="jellyseerr-request-button"></button>';
  h.document.body.appendChild(card);
  const opener = card.querySelector('button');
  opener.focus();
  created.show();
  created.modalElement.querySelector('button').focus();
  opener.disabled = true;
  created.close();
  assert.equal(h.document.activeElement, card.querySelector('.jellyseerr-poster-image'));
});
