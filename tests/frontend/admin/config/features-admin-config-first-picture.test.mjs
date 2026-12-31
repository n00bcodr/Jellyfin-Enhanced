// The settings page shows its frame and the tab it opens with first and is put together after that, in short tasks. Nobody
// may meet the half of it: what is touched, searched or linked to must be there at any moment.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bootGenerated } from '../../helpers/admin-config-page.mjs';
import { advance } from '../../helpers/runtime/clock.mjs';

const PAGE = '#/configurationpage?name=Jellyfin%20Enhanced';
const turns = async () => { for (let i = 0; i < 40; i++) await null; };

/** The page right after the engine came: no timer has run, so this is what the browser paints first. */
async function firstPicture(t, options) {
  const h = bootGenerated({ engine: 'hold', ...options });
  t.after(() => h.close());
  while (!h.held.release) await advance(1);
  h.held.release();
  await turns();
  const { document } = h;
  return { ...h, undrawn: () => document.querySelectorAll('[data-je-section]').length, tab: () => [...document.querySelectorAll('.jellyfin-tab-content.active')].map(({ id }) => id).join(),
    button: id => document.querySelector(`.jellyfin-tab-button[data-tab="${id}"]`) };
}

test('the frame and the opened tab are there first, the other tabs follow', async t => {
  const h = await firstPicture(t);
  const { document } = h;
  assert.ok(document.querySelector('.jea-layout'));
  assert.equal(document.querySelectorAll('#overview > fieldset').length, 4);
  assert.equal(document.querySelector('#overview > .je-overview-intro + .je-section-nav + fieldset')?.nodeName, 'FIELDSET', 'the row of its cards stands between the intro and them, and does not push them down later');
  assert.equal(document.querySelectorAll('#display > fieldset').length, 0);
  assert.ok(h.undrawn() > 50);
  await h.ready();
  assert.equal(h.undrawn(), 0);
  assert.equal(document.querySelectorAll('.jea-nav-tree').length, 11, 'every tab with several cards lists them in the menu');
  assert.deepEqual(h.logged, []);
});

test('the tab drawn first is the one the page then stays on, whatever address or session opens it', async t => {
  const cases = [
    ['', {}, 'overview'], ['&tab=seerr', {}, 'seerr'], ['&tab=nothing', {}, 'overview'],
    ['', { jellyfinEnhancedActiveTab: 'extras' }, 'extras'], ['', { jellyfinEnhancedActiveTab: 'jellyseerr' }, 'seerr'], ['', { jellyfinEnhancedActiveTab: 'gone' }, 'overview'],
    ['&tab=arr', { jellyfinEnhancedActiveTab: 'extras' }, 'arr'], ['&jeSection=mdblistRatingsEnabled', { jellyfinEnhancedActiveTab: 'extras' }, 'display'],
    ['&jeSection=TMDB_API_KEY', {}, 'elsewhere'], ['&jeSection=media-tags&tab=rules', {}, 'media-tags'], ['&jeSection=tagScale', {}, 'media-tags'], ['&jeSection=unknown', { jellyfinEnhancedActiveTab: 'pages' }, 'pages'],
  ];
  for (const [address, session, expected] of cases) {
    const h = await firstPicture(t, { hash: PAGE + address, session });
    assert.equal(h.tab(), expected, `first: ${address} ${JSON.stringify(session)}`);
    assert.ok(h.button(expected).classList.contains('active'));
    await h.ready();
    assert.equal(h.tab(), expected, `then: ${address} ${JSON.stringify(session)}`);
    h.close();
  }
});

test('a click on another tab in the first moment opens it, whole', async t => {
  const h = await firstPicture(t);
  h.button('extras').click();
  assert.equal(h.tab(), 'extras');
  assert.equal(h.undrawn(), 0);
  assert.ok(h.document.querySelectorAll('#extras > fieldset').length > 5);
  await h.ready();
  assert.equal(h.tab(), 'extras');
  assert.deepEqual(h.logged, []);
});

test('a search typed in the first moment finds a setting of a tab that was not drawn', async t => {
  const h = await firstPicture(t);
  const { document, window } = h;
  const search = document.getElementById('settingsSearchInput');
  search.dispatchEvent(new window.FocusEvent('focusin', { bubbles: true }));
  search.value = 'splash';
  search.dispatchEvent(new window.Event('input', { bubbles: true }));
  await advance(600);
  assert.match(document.getElementById('settingsSearchCount').textContent, /[1-9]/);
  assert.equal(document.getElementById('enableCustomSplashScreen').closest('fieldset').classList.contains('je-search-hidden'), false);
});

test('settings stay out of sight until they have their values, also when these take long or do not come', async t => {
  let answer;
  const h = await firstPicture(t, { hash: `${PAGE}&tab=admin`, getConfig: () => new Promise((resolve, reject) => { answer = { resolve, reject }; }) });
  const filling = () => h.page().classList.contains('je-filling');
  assert.ok(filling());
  h.show();
  await h.ready();
  assert.ok(filling());
  answer.resolve({ MaintenanceModeMessage: 'Back at noon' });
  await turns();
  assert.equal(filling(), false);
  assert.equal(h.document.getElementById('maintenanceModeMessage').value, 'Back at noon');

  const failing = await firstPicture(t, { getConfig: async () => { throw new Error('down'); } });
  failing.show();
  await failing.ready();
  assert.equal(failing.page().classList.contains('je-filling'), false);
});

test('the settings are read once when the page is shown while it is put together', async t => {
  for (const at of ['before', 'after']) {
    const h = await firstPicture(t, { saved: { MaintenanceModeMessage: 'stored' } });
    if (at === 'before') h.show();
    await h.ready();
    if (at === 'after') h.show();
    await h.ready();
    assert.equal(h.document.getElementById('maintenanceModeMessage').value, 'stored');
    assert.equal(h.calls.gets, 1, at);
  }
});

test('a page that is dropped in the first moment ends without a word', async t => {
  const h = await firstPicture(t);
  h.page().remove();
  await advance(500);
  assert.deepEqual(h.logged, []);
});

test('a failure while the page is put together says so, and Retry gives the whole page', async t => {
  const h = await firstPicture(t);
  const { document } = h;
  document.getElementById('keyboard').remove();   // a part of the page is missing
  await h.ready();
  assert.match(document.querySelector('.je-admin-load-error').textContent, /could not load/);
  assert.equal(h.page().classList.contains('je-filling'), false);
  h.state.engine = 'ok';
  document.querySelector('.je-admin-load-error button').click();
  await h.ready();
  await h.ready();
  assert.equal(document.querySelector('.je-admin-load-error'), null);
  assert.equal(document.querySelectorAll('.jea-nav-tree').length, 11);
  h.button('extras').click();
  assert.equal(h.tab(), 'extras');
});
