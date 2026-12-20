import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHarness, englishT } from '../helpers/harness.mjs';

const tick = () => new Promise(resolve => setTimeout(resolve, 20));

/** A search page with the real controller and styles; the icon and the Seerr calls are stubbed. */
async function searchPage(t) {
  const h = createHarness({
    html: `<div id="searchPage"><input id="searchTextInput"><div class="searchResults">
      <div class="verticalSection" id="movies"></div>
      <div class="noItemsMessage" id="empty"></div>
      <div class="verticalSection jellyseerr-section"><h2 class="sectionTitle">Discover<button></button></h2></div>
    </div></div>`,
    JE: { pluginConfig: { JellyseerrEnabled: true }, t: englishT, toast() {}, core: {}, internals: { jellyseerrUi: {} },
      helpers: { onBodyMutation() {}, onNavigate() {} } },
  });
  t.after(() => h.close());
  const icon = {};
  h.JE.jellyseerrAPI = {
    checkUserStatus: async () => ({ active: true, userFound: true }),
    search: async () => ({ results: [] }),
  };
  h.load('jellyseerr/ui/ui-styles.js');
  Object.assign(h.JE.jellyseerrUI, {
    addSeasonModalStyles() {},
    updateJellyseerrIcon(active, userFound, mode, cycle) { Object.assign(icon, { mode, cycle }); },
    renderJellyseerrResults() {},
    clearInjectedSearchResults() {},
    hideHoverPopover() {},
    toggleHoverPopoverLock() {},
  });
  h.load('jellyseerr/jellyseerr.js');
  h.JE.initializeJellyseerrScript();
  await tick();
  const shown = selector => h.window.getComputedStyle(h.document.querySelector(selector)).display !== 'none';
  const visible = () => ['#movies', '#empty', '.jellyseerr-section'].filter(shown);
  return { h, icon, visible };
}

test('the icon cycles mixed, Seerr-only and library-only, including rows that arrive later', async t => {
  const { h, icon, visible } = await searchPage(t);
  const addLateRow = id => h.document.querySelector('.searchResults')
    .insertAdjacentHTML('beforeend', `<div class="verticalSection" id="${id}"></div>`);
  const title = () => h.document.querySelector('.sectionTitle').firstChild.textContent;

  icon.cycle();
  assert.equal(icon.mode, 'seerr');
  assert.deepEqual(visible(), ['.jellyseerr-section']);
  assert.equal(title(), englishT('jellyseerr_results_title'));
  addLateRow('late');
  assert.equal(h.window.getComputedStyle(h.document.querySelector('#late')).display, 'none');

  icon.cycle();
  assert.equal(icon.mode, 'library');
  assert.deepEqual(visible(), ['#movies', '#empty']);
  assert.ok(h.document.querySelector('.sectionTitle button'), 'the refresh button stays in the heading');

  icon.cycle();
  assert.equal(icon.mode, 'all');
  assert.deepEqual(visible(), ['#movies', '#empty', '.jellyseerr-section']);
});

test('clearing the search box returns to mixed results', async t => {
  const { h, icon, visible } = await searchPage(t);
  const input = h.document.querySelector('#searchTextInput');
  icon.cycle();

  input.value = '';
  input.dispatchEvent(new h.window.Event('input'));

  assert.equal(icon.mode, 'all');
  assert.deepEqual(visible(), ['#movies', '#empty', '.jellyseerr-section']);
});
