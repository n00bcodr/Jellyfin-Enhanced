import test from 'node:test';
import assert from 'node:assert/strict';
import { createHarness } from '../helpers/harness.mjs';

/** Real download card renderers with the real escaping helper; arr values are untrusted text. */
function cards(t, { page = false } = {}) {
  const state = { downloads: [], requests: [], history: [], downloadsActiveTab: 'all', downloadsSearchQuery: '', downloadsSearchVisible: false, isLoading: false };
  const P = { state, clearAvatarObjectUrlCache() {}, hydrateAvatarImages() {}, hydrateExternalLinks() {} };
  const h = createHarness({ html: '<main id="out"></main><main id="je-downloads-container"></main>',
    JE: { pluginConfig: { ShowDownloadsInRequests: true, JellyseerrEnabled: false }, t: key => 'T:' + key, internals: { requestsPage: P }, cdn: { selfhst: p => '/fixtures/' + p } } });
  t.after(() => h.close());
  h.load('core/ui-kit.js'); h.load('core/page-chrome.js');
  h.JE.escapeHtml = h.JE.core.ui.escapeHtml;
  h.load('arr/requests/requests-page-render-helpers.js');
  h.load('arr/requests/requests-page-render-cards.js');
  if (page) h.load('arr/requests/requests-page-render.js');
  const out = h.document.getElementById('out');
  const render = html => { out.innerHTML = html; return out; };
  return { ...h, P: h.JE.internals.requestsPage, render };
}
const hostile = '"><img src=x onerror="window.pwned=1">';

test('download cards render arr titles, subtitles, poster URLs and media ids as text', t => {
  const h = cards(t);
  const el = h.render(h.P.renderDownloadCard({ source: 'Sonarr', instanceName: 'TV', status: 'downloading', progress: 50,
    title: hostile, subtitle: '<b>S01E01</b>', timeRemaining: '<u>soon</u>', posterUrl: 'http://arr/p.jpg' + hostile, jellyfinMediaId: hostile }));
  assert.equal(el.querySelectorAll('img[onerror="window.pwned=1"]').length, 0);
  assert.equal(el.querySelector('b'), null);
  assert.equal(el.querySelector('u'), null);
  assert.ok(el.textContent.includes('ETA: <u>soon</u>'));
  assert.equal(el.querySelector('.je-download-title').textContent, hostile);
  assert.equal(el.querySelector('.je-download-title').getAttribute('title'), hostile);
  assert.equal(el.querySelector('.je-download-subtitle').textContent, '<b>S01E01</b>');
  assert.equal(el.querySelector('.je-download-poster').getAttribute('src'), 'http://arr/p.jpg' + hostile);
  assert.equal(el.querySelector('.je-download-card').getAttribute('data-media-id'), hostile);
});

test('season pack cards escape the title, poster and episode range', t => {
  const h = cards(t);
  const item = { source: 'Sonarr', status: 'queued', title: hostile, posterUrl: hostile, seasonNumber: 2, jellyfinMediaId: 'abc', timeRemaining: '<u>x</u>' };
  const el = h.render(h.P.renderSeasonPackCard({ item, episodes: [item, item, item], episodeCount: 3, episodeRange: '<i>E01-E03</i>' }));
  assert.equal(el.querySelectorAll('img[onerror="window.pwned=1"]').length, 0);
  assert.equal(el.querySelector('i'), null);
  assert.equal(el.querySelector('u'), null);
  assert.equal(el.querySelector('.je-download-title').textContent, hostile);
  assert.ok(el.textContent.includes('<i>E01-E03</i>'));
});

test('every arr queue status gets a colour and a label, whatever its case', t => {
  const h = cards(t);
  const colors = h.P.getStatusColors();
  for (const status of ['downloadClientUnavailable', 'fallback', 'delay', 'Unknown', null, 'somethingNew', 'constructor', '__proto__']) {
    const el = h.render(h.P.renderDownloadCard({ source: 'Radarr', status, title: 'Movie', progress: 10 }));
    const badge = el.querySelectorAll('.je-download-badge')[1];
    assert.match(badge.getAttribute('style'), /background: (#|rgba)/, String(status));
    assert.equal(typeof h.P.statusColor(colors, status), 'string', String(status));
  }
  assert.equal(h.P.translateStatus('downloadClientUnavailable'), 'T:downloads_status_client_unavailable');
  assert.equal(h.P.translateStatus('delay'), 'T:downloads_status_delayed');
  assert.equal(h.P.translateStatus('fallback'), 'T:downloads_status_fallback');
  assert.equal(h.P.translateStatus('Unknown'), 'T:downloads_status_unknown');
  assert.equal(h.P.translateStatus('downloading'), 'T:downloads_status_downloading');
  assert.equal(h.P.translateStatus('All'), 'T:jellyseerr_discover_all');
  assert.equal(h.P.translateStatus('somethingNew'), 'somethingNew');
});

const ep = (n, status, extra = {}) => ({ source: 'Sonarr', instanceName: 'TV', title: 'Show', seasonNumber: 1, episodeNumber: n, progress: 100, status, ...extra });

test('a season pack never hides an episode in another state, and tab counts agree with the cards', t => {
  const h = cards(t, { page: true });
  h.P.state.downloads = [ep(1, 'completed'), ep(2, 'completed'), ep(3, 'completed'), ep(4, 'warning'), ep(5, 'warning'), ep(6, 'warning'),
    { source: 'Radarr', title: 'Film', status: 'paused', progress: 5 }];
  h.P.renderPage();
  const tabs = [...h.document.querySelectorAll('.je-downloads-tab')].map(b => [b.dataset.tab, b.querySelector('.je-downloads-tab-count').textContent]);
  assert.deepEqual(tabs, [['all', '3'], ['paused', '1'], ['completed', '1'], ['warning', '1']]);
  assert.equal(h.document.querySelectorAll('.je-season-pack').length, 2);
});

test('a missing status and an explicit unknown share one tab that shows both rows', t => {
  const h = cards(t, { page: true });
  h.P.state.downloads = [{ source: 'Radarr', title: 'A', status: 'Unknown' }, { source: 'Radarr', title: 'B', status: 'unknown' }, { source: 'Radarr', title: 'C', status: 'downloading' }];
  h.P.renderPage();
  const tabs = [...h.document.querySelectorAll('.je-downloads-tab')].map(b => b.dataset.tab);
  assert.deepEqual(tabs, ['all', 'downloading', 'unknown']);
  h.P.state.downloadsActiveTab = 'unknown'; h.P.renderPage();
  assert.deepEqual([...h.document.querySelectorAll('.je-download-title')].map(e => e.textContent), ['A', 'B']);
});

test('a refresh that empties the selected status keeps the choice and its tab, so All stays one click away', t => {
  const h = cards(t, { page: true });
  h.P.state.downloads = [{ source: 'Radarr', title: 'A', status: 'completed' }, { source: 'Radarr', title: 'B', status: 'downloading' }];
  h.P.state.downloadsActiveTab = 'completed'; h.P.renderPage();
  assert.deepEqual([...h.document.querySelectorAll('.je-download-title')].map(e => e.textContent), ['A']);
  // Rows moved on, or the instance that had them failed this round: never switch the user's filter for them.
  h.P.state.downloads = [{ source: 'Radarr', title: 'A', status: 'warning' }, { source: 'Radarr', title: 'B', status: 'warning' }];
  h.P.renderPage();
  assert.equal(h.P.state.downloadsActiveTab, 'completed');
  const tabs = [...h.document.querySelectorAll('.je-downloads-tab')].map(b => [b.dataset.tab, b.querySelector('.je-downloads-tab-count').textContent, b.classList.contains('active')]);
  assert.deepEqual(tabs, [['all', '2', false], ['warning', '2', false], ['completed', '0', true]]);
  // An empty queue in between changes nothing either, and All stays on screen to clear the choice.
  h.P.state.downloads = []; h.P.renderPage();
  assert.deepEqual([...h.document.querySelectorAll('.je-downloads-tab')].map(b => [b.dataset.tab, b.classList.contains('active')]), [['all', false], ['completed', true]]);
  assert.ok(h.document.querySelector('.je-empty-state'));
  h.P.state.downloads = [{ source: 'Radarr', title: 'C', status: 'completed' }, { source: 'Radarr', title: 'D', status: 'paused' }]; h.P.renderPage();
  assert.deepEqual([...h.document.querySelectorAll('.je-download-title')].map(e => e.textContent), ['C']);
  assert.ok(h.document.querySelector('.je-downloads-tab[data-tab="completed"].active'));
});

test('season-pack episode labels show gaps when a status splits the season', t => {
  const h = cards(t);
  assert.equal(h.P.formatEpisodeRanges([5, 1, 3]), 'E01, E03, E05');
  assert.equal(h.P.formatEpisodeRanges([1, 2, 3, 5, 6, 9]), 'E01-E03, E05-E06, E09');
  const groups = h.P.groupDownloads([ep(1, 'completed'), ep(2, 'warning'), ep(3, 'completed'), ep(4, 'warning'), ep(5, 'completed')]);
  assert.deepEqual([...groups].filter(g => g.type === 'seasonPack').map(g => String(g.episodeRange)), ['E01, E03, E05']);
});

test('tab counts use the same Hidden Content-filtered queue as the cards', t => {
  const h = cards(t, { page: true });
  h.JE.hiddenContent = { filterRequestItems: items => items.filter(i => i.title !== 'Hidden') };
  h.P.state.downloads = [{ source: 'Radarr', title: 'Hidden', status: 'completed' }, { source: 'Radarr', title: 'A', status: 'downloading' }, { source: 'Radarr', title: 'B', status: 'paused' }];
  h.P.renderPage();
  assert.deepEqual([...h.document.querySelectorAll('.je-downloads-tab')].map(b => b.dataset.tab), ['all', 'downloading', 'paused']);
  assert.equal(h.document.querySelector('.je-downloads-tab[data-tab="all"] .je-downloads-tab-count').textContent, '2');
});

test('filtering by a raw camelCase status selects its tab, and an upstream "ALL" never collides with All', t => {
  const h = cards(t, { page: true });
  h.load('arr/requests/requests-page-actions.js');
  h.P.state.downloads = [{ source: 'Radarr', title: 'A', status: 'downloadClientUnavailable' }, { source: 'Radarr', title: 'B', status: 'ALL' }, { source: 'Radarr', title: 'C', status: 'queued' }];
  h.P.filterDownloads('downloadClientUnavailable');
  assert.deepEqual([...h.document.querySelectorAll('.je-download-title')].map(e => e.textContent), ['A']);
  h.P.filterDownloads('all');
  assert.equal(h.document.querySelectorAll('.je-downloads-tab.active').length, 1);
  assert.equal(h.document.querySelector('.je-downloads-tab.active').dataset.tab, 'all');
  h.P.filterDownloads('ALL');
  assert.deepEqual([...h.document.querySelectorAll('.je-download-title')].map(e => e.textContent), ['B']);
  assert.equal(h.document.querySelectorAll('.je-downloads-tab.active').length, 1);
});

test('the search box keeps a query with quotes and markup as typed', t => {
  const h = cards(t, { page: true });
  h.P.state.downloads = [{ source: 'Radarr', title: 'The "Movie"', status: 'downloading' }];
  Object.assign(h.P.state, { downloadsSearchVisible: true, downloadsSearchQuery: 'The "Movie"><b>x' });
  h.P.renderPage();
  assert.equal(h.document.querySelector('.je-downloads-search-input').value, 'The "Movie"><b>x');
  assert.equal(h.document.querySelector('#je-downloads-container b'), null);
});

test('when only the picked status remains, or Hidden Content hides every row, All is still on screen', t => {
  const h = cards(t, { page: true });
  h.P.state.downloads = [{ source: 'Radarr', title: 'A', status: 'completed' }];
  h.P.state.downloadsActiveTab = 'completed'; h.P.renderPage();
  assert.ok(h.document.querySelector('.je-downloads-tab[data-tab="all"]'));
  h.JE.hiddenContent = { filterRequestItems: () => [] };
  h.P.state.downloads = [{ source: 'Radarr', title: 'Hidden', status: 'paused' }]; h.P.renderPage();
  assert.ok(h.document.querySelector('.je-downloads-tab[data-tab="all"]'));
  assert.ok(h.document.querySelector('.je-downloads-tab[data-tab="completed"].active'));
});

test('a season pack counts distinct episodes, matching its label', t => {
  const h = cards(t);
  const groups = h.P.groupDownloads([ep(1, 'queued'), ep(1, 'queued'), ep(3, 'queued')]);
  const pack = [...groups].find(g => g.type === 'seasonPack');
  assert.equal(pack.episodeCount, 2);
  assert.equal(String(pack.episodeRange), 'E01, E03');
});

test('a refresh of an empty queue keeps All and the picked tab on screen while it loads', t => {
  const h = cards(t, { page: true });
  Object.assign(h.P.state, { downloads: [], downloadsActiveTab: 'completed', isLoading: true });
  h.P.renderPage();
  assert.equal(h.document.querySelector('.je-empty-state'), null); // still loading, not "no downloads"
  assert.deepEqual([...h.document.querySelectorAll('.je-downloads-tab')].map(b => [b.dataset.tab, b.classList.contains('active')]), [['all', false], ['completed', true]]);
});

test('an open search keeps the toggle that closes it after All is picked with a single status left', t => {
  const h = cards(t, { page: true });
  h.load('arr/requests/requests-page-actions.js');
  Object.assign(h.P.state, { downloads: [{ source: 'Radarr', title: 'A', status: 'completed' }], downloadsActiveTab: 'completed', downloadsSearchVisible: true, downloadsSearchQuery: 'A' });
  h.P.renderPage();
  h.document.querySelector('.je-downloads-tab[data-tab="all"]').click();
  assert.equal(h.P.state.downloadsActiveTab, 'all');
  const toggle = h.document.querySelector('.je-downloads-search-toggle');
  assert.ok(toggle, 'search toggle still rendered');
  assert.ok(h.document.querySelector('.je-downloads-search-input'));
  toggle.click();
  assert.equal(h.P.state.downloadsSearchVisible, false);
  assert.equal(h.document.querySelector('.je-downloads-search-input'), null);
});
