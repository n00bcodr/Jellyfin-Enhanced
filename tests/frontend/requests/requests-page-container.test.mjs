import test from 'node:test';
import assert from 'node:assert/strict';
import { createHarness } from '../helpers/harness.mjs';

/**
 * Real page rendering with a cached, hidden Home view that still holds the Requests tab container
 * (Jellyfin keeps recent views in the DOM), next to the standalone #/downloads page (S6).
 */
function page(t) {
  const state = { canApproveRequests: false, requestsFilter: 'all', requests: [], downloads: [], history: [], isLoading: false,
    downloadsActiveTab: 'all', downloadsSearchQuery: '', downloadsSearchVisible: false, pageVisible: false, _customTabContainer: null };
  const P = { state, clearAvatarObjectUrlCache() {}, hydrateAvatarImages() {}, hydrateExternalLinks() {}, handleRequestAction() {}, handleRemoveRequest() {} };
  const h = createHarness({
    html: `<div class="mainAnimatedPages">
      <div id="userPluginPreferencesPage" class="mainAnimatedPage hide"><div id="je-downloads-container"></div></div>
      <div id="home" class="mainAnimatedPage hide"><div class="jellyfinenhanced requests"><div id="je-downloads-container-tab"></div></div></div>
      <div id="details" class="mainAnimatedPage"></div>
    </div>`,
    JE: { pluginConfig: { JellyseerrEnabled: true, ShowDownloadsInRequests: true }, internals: { requestsPage: P }, cdn: { selfhst: p => '/fixtures/' + p } },
  });
  t.after(() => h.close());
  h.load('core/ui-kit.js');
  h.load('core/page-chrome.js');
  h.JE.escapeHtml = h.JE.core.ui.escapeHtml;
  h.load('arr/requests/requests-page-render-helpers.js');
  h.load('arr/requests/requests-page-render-cards.js');
  h.load('arr/requests/requests-page-render.js');
  const tab = h.document.getElementById('je-downloads-container-tab');
  /** Open the standalone page the way showPage does (visible, address #/downloads, other views hidden). */
  const showStandalone = () => {
    const el = P.createPageContainer();
    h.document.getElementById('details').classList.add('hide');
    el.classList.remove('hide');
    state.pageVisible = true;
    h.window.location.hash = '#/downloads';
    return el.querySelector('#je-downloads-container');
  };
  return { ...h, P, state, tab, showStandalone };
}

const request = (id, title) => ({ id, title, type: 'movie', requestStatus: 2, mediaStatus: 'Approved' });

test('after the Requests tab was mounted on Home, the standalone Downloads page renders into its own container, not the cached hidden tab (S6)', t => {
  const h = page(t);
  // The Home tab mounted (renderForCustomTab passes its child); the admin then left Home for a details page.
  h.state.requests = [request(1, 'Tab render')];
  h.P.renderPage(h.tab);
  const tabHtml = h.tab.innerHTML;
  assert.ok(tabHtml.includes('Tab render'));

  // View in Downloads opens the standalone page; its data render has no explicit target.
  const own = h.showStandalone();
  h.state.requests = [request(2, 'Standalone render')];
  h.P.renderPage();
  assert.ok(own.querySelector('.je-active-downloads-section'), 'the visible page has the sections');
  assert.ok(own.querySelector('.je-requests-section').textContent.includes('Standalone render'));
  assert.equal(h.tab.innerHTML, tabHtml, 'the hidden tab is left as it was');
  assert.equal(h.document.querySelector('#userPluginPreferencesPage #je-downloads-container').innerHTML, '', 'nor a cached Plugin Pages copy');
  assert.equal(h.state._customTabContainer, h.tab, 'the tab container is kept for the tab');

  // A filter or page change re-renders one section: also into the visible page.
  h.state.requests = [request(3, 'Section render')];
  h.P.renderSection('requests');
  assert.ok(own.querySelector('.je-requests-section').textContent.includes('Section render'));
  assert.equal(h.tab.innerHTML, tabHtml);
});

test('with the standalone page hidden again, renders without a target go back to the still-connected tab container', t => {
  const h = page(t);
  h.P.renderPage(h.tab);
  const own = h.showStandalone();
  h.P.renderPage();
  // hidePage: the page is hidden and no longer visible; back on Home the tab polls (renderPage with no target).
  h.P.createPageContainer().classList.add('hide');
  h.state.pageVisible = false;
  h.window.location.hash = '#/home';
  h.document.getElementById('home').classList.remove('hide');
  const before = own.innerHTML;
  h.state.requests = [request(4, 'Tab again')];
  h.P.renderPage();
  assert.ok(h.tab.querySelector('.je-requests-section').textContent.includes('Tab again'));
  assert.equal(own.innerHTML, before);
  h.state.requests = [request(5, 'Tab section')];
  h.P.renderSection('requests');
  assert.ok(h.tab.querySelector('.je-requests-section').textContent.includes('Tab section'));

  // The tab's own remount still targets its new container explicitly.
  const next = h.document.createElement('div');
  h.document.querySelector('.jellyfinenhanced.requests').replaceChildren(next);
  h.P.renderPage(next);
  assert.equal(h.state._customTabContainer, next);
  assert.ok(next.querySelector('.je-requests-section'));
});

test('a poll that builds the same markup keeps the DOM, its focus and hydrated state (#15)', t => {
  const h = page(t);
  h.state.requests = [request(1, 'One')];
  h.P.renderPage(h.tab);
  const tabButton = h.tab.querySelectorAll('.je-requests-tab')[2];
  tabButton.focus();
  const grid = h.tab.querySelector('.je-requests-grid');
  h.P.renderPage(h.tab);
  assert.equal(h.tab.querySelector('.je-requests-grid'), grid, 'unchanged markup is not rebuilt');
  h.state.requests = [request(1, 'One'), request(2, 'Two')];
  h.P.renderPage(h.tab);
  assert.notEqual(h.tab.querySelector('.je-requests-grid'), grid);
  assert.equal(h.document.activeElement.getAttribute('data-value'), tabButton.getAttribute('data-value'), 'focus returns to the same (third) filter tab after a real change');
  assert.ok(h.document.activeElement.getAttribute('data-value'));
});

test('filter tabs and pagination run from data-action, not inline handlers (#17)', t => {
  const h = page(t);
  const calls = [];
  h.P.filterRequests = f => calls.push(['filter', f]);
  h.P.nextPage = () => calls.push(['next']);
  h.state.requests = [request(1, 'One')];
  h.state.requestsTotalPages = 3;
  h.P.renderPage(h.tab);
  assert.equal(h.tab.querySelector('[onclick]'), null);
  h.tab.querySelector('[data-action="requests-filter"][data-value="pending"]').click();
  h.tab.querySelector('[data-action="requests-next"]').click();
  assert.deepEqual(calls, [['filter', 'pending'], ['next']]);
});
