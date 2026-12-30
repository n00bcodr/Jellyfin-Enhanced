import test from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate as nextTurn } from 'node:timers/promises';
import { createHarness, deferred } from '../helpers/harness.mjs';

// The Requests page's title row refresh, through the real renderPage. A reload re-renders the page
// (loadAllData draws the loading state at once), which replaces the button the user pressed.
function page(t) {
  const state = { canApproveRequests: false, requestsFilter: 'all', requests: [], downloads: [], history: [],
    isLoading: false, refreshing: false, downloadsActiveTab: 'all' };
  let pending = null; let loads = 0;
  const P = { state, clearAvatarObjectUrlCache() {}, hydrateAvatarImages() {}, hydrateExternalLinks() {},
    handleRequestAction() {}, handleRemoveRequest() {},
    // The shape of requests-page-data.js's loadAllData: loading state drawn at once, data drawn when it settles.
    loadAllData: () => {
      loads++; state.isLoading = true; P.renderPage();
      pending = deferred();
      return pending.promise.finally(() => { state.isLoading = false; P.renderPage(); });
    } };
  const h = createHarness({ html: '<main id="je-downloads-container"></main>',
    JE: { t: key => (key === 'common_refresh' ? 'Refresh' : key === 'requests_requests' ? 'Requests' : undefined),
      pluginConfig: { JellyseerrEnabled: true, ShowDownloadsInRequests: true },
      internals: { requestsPage: P }, cdn: { selfhst: p => '/fixtures/' + p } } });
  t.after(() => h.close());
  h.load('core/ui-kit.js'); h.load('core/page-chrome.js');
  h.JE.escapeHtml = h.JE.core.ui.escapeHtml;
  h.load('arr/requests/requests-page-render-helpers.js');
  h.load('arr/requests/requests-page-render-cards.js');
  h.load('arr/requests/requests-page-render.js');
  const button = () => h.document.querySelector('.je-page-topbar .je-page-refresh');
  return { ...h, P, state, button, settle: ok => (ok ? pending.resolve() : pending.reject(new Error('offline'))), loads: () => loads };
}

test('the Requests page has the shared title row with its icon and a refresh button', t => {
  const h = page(t);
  h.P.renderPage();
  assert.equal(h.document.querySelector('.je-page-title .je-page-name').textContent, 'Requests');
  assert.equal(h.document.querySelector('.je-page-title .je-page-icon').textContent, 'download');
  assert.equal(h.button().getAttribute('aria-label'), 'Refresh');
  assert.equal(h.document.querySelector('.je-refresh-btn'), null, 'the Downloads section has no refresh of its own');
});

test('refresh stays busy on the button the re-render draws, ignores repeat clicks, and keeps focus', async t => {
  const h = page(t);
  h.P.renderPage();
  const first = h.button();
  first.focus();
  first.click();
  const drawn = h.button();
  assert.notEqual(drawn, first, 'the loading render replaced the button');
  assert.equal(drawn.getAttribute('aria-busy'), 'true');
  assert.equal(drawn.disabled, false, 'never disabled, so focus can stay on it');
  assert.equal(h.document.activeElement, drawn, 'focus moved to the new button');
  drawn.click();
  assert.equal(h.loads(), 1, 'a click while busy does nothing');
  h.settle(true); await nextTurn(); await nextTurn();
  assert.equal(h.button().hasAttribute('aria-busy'), false);
  assert.equal(h.document.activeElement, h.button(), 'focus kept after the reload');
  h.button().click();
  assert.equal(h.loads(), 2, 'a new click after it settles reloads again');
});

test('a failed reload clears the busy state too', async t => {
  const h = page(t);
  h.P.renderPage();
  h.button().click();
  h.settle(false); await nextTurn(); await nextTurn();
  assert.equal(h.state.refreshing, false);
  assert.equal(h.button().hasAttribute('aria-busy'), false);
});
