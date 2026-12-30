import test from 'node:test';
import assert from 'node:assert/strict';
import { createHarness, plain } from '../helpers/harness.mjs';

/** Real issue loading, card rendering and click wiring; the issue modal is recorded. */
async function openIssue(t, details) {
  const opened = [];
  const h = createHarness({ html: '<main id="je-downloads-container"></main>',
    JE: { pluginConfig: { JellyseerrEnabled: true, DownloadsPageShowIssues: true, ShowDownloadsInRequests: false },
      helpers: { clearAvatarObjectUrlCache() {}, hydrateAvatarImages() {} },
      jellyseerrIssueReporter: { showReportModal: (...args) => opened.push(args) },
      cdn: { selfhst: p => '/fixtures/' + p } },
    apiClient: { getUrl: path => 'http://jellyfin.test' + path,
      ajax: async ({ url }) => url.endsWith('/issue')
        ? { results: [{ id: 2, issueType: 1, status: 2, media: { mediaType: 'movie', tmdbId: 42 } }] }
        : { id: 42, title: 'Film', ...details } } });
  t.after(() => h.close());
  h.load('core/ui-kit.js'); h.load('core/page-chrome.js');
  h.JE.escapeHtml = h.JE.core.ui.escapeHtml;
  h.load('arr/requests/requests-page-data.js');
  h.load('arr/requests/requests-page-render-helpers.js');
  h.load('arr/requests/requests-page-render-cards.js');
  h.load('arr/requests/requests-page-render.js');
  const P = h.JE.internals.requestsPage;
  await P.fetchIssues();
  P.state.isLoading = false;
  P.renderPage();
  h.document.querySelector('.je-issue-view-btn').click();
  return plain(opened);
}

test('the issue modal opened from the Requests page gets the title\'s backdrop', async t => {
  assert.deepEqual(await openIssue(t, { backdropPath: '/back.jpg' }),
    [['42', 'Film', 'movie', 'https://image.tmdb.org/t/p/w1280/back.jpg', null]]);
});

test('a title without a backdrop (or one Spoiler Guard removed) opens with none', async t => {
  assert.deepEqual(await openIssue(t, {}), [['42', 'Film', 'movie', null, null]]);
});
