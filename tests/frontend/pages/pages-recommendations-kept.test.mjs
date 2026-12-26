// Recommendations opens with the rows of the last page load (JE.live.kept), before anything has been answered. Through the
// shipped scripts; Seerr's card renderer is a fixture. Counted, not timed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createHarness, deferred, englishT, jsonResponse, jsRoot } from '../helpers/harness.mjs';
import { keptFixture, liveFixture, unreadYet } from '../helpers/live.mjs';
import { settle } from '../helpers/runtime/clock.mjs';

const ROWS = JSON.parse(readFileSync(resolve(jsRoot, 'component-scripts.json'), 'utf8')).filter(path => path.startsWith('jellyseerr/recommendations/'));
const RUNTIME = ['core/navigation.js', 'core/session.js', 'core/lifecycle.js', 'core/dom-observer.js', 'core/ui-kit.js', 'core/api-client.js', 'enhanced/helpers.js',
  'jellyseerr/seerr-status.js', 'jellyseerr/request-manager.js', 'jellyseerr/seamless-scroll.js', 'jellyseerr/discovery/discovery-entry.js',
  'jellyseerr/discovery/discovery-filter-utils.js', 'jellyseerr/discovery/discovery-base.js'];
const ORIGIN = 'http://jellyfin.test', SEERR = '/JellyfinEnhanced/jellyseerr/discover';
const PATHS = ['trending', 'movies', 'tv', 'movies/upcoming', 'tv/upcoming'].map(path => `${SEERR}/${path}?page=1`);
const film = (id, more = {}) => ({ id, mediaType: 'movie', title: `Film ${id}`, ...more });
const page = (...results) => ({ results, totalPages: 1 });

/** One page load of the tab. `answer(path)`: what the server says; nothing: it never answers. */
async function load(t, browser, answer, { hidden, expectedConsoleErrors } = {}) {
  const asked = [];
  const h = createHarness({
    html: '<div class="mainAnimatedPages"><div class="page mainAnimatedPage" id="indexPage"><div class="tabContent is-active" id="tab"></div></div></div>', url: `${ORIGIN}/web/index.html#/home`,
    expectedConsoleErrors, JE: { internals: {}, loader: { state: () => ({ recommendations: 'loading' }) }, pluginConfig: {}, t: englishT },
    globals: { ResizeObserver: class { observe() {} disconnect() {} } },
    apiClient: { getCurrentUserId: () => 'user-a', serverId: () => 'server-a', accessToken: () => 'token' },
    fetch: async (url, options) => {
      const path = url.replace(ORIGIN, '');
      asked.push([path, new Headers(options.headers).has('X-JE-Accept-Past')]);
      return await (answer(path) ?? deferred().promise);
    }
  });
  t.after(() => h.close());
  h.JE.nativeTabs = { register() {} };
  h.JE.live = { ...liveFixture().live, kept: browser };
  if (hidden) h.JE.hiddenContent = { filterJellyseerrResults: results => results.filter(item => !hidden.includes(item.id)) };
  for (const file of RUNTIME) h.load(file);
  h.JE.requestManager.CONFIG.retry.maxAttempts = 1;
  h.JE.jellyseerrAPI = { checkUserStatus: async () => ({ active: true }), fetchGenreSlider: async () => [] };
  h.JE.jellyseerrUI = { releasePosters() {}, createJellyseerrCard(item) {
    const card = h.document.createElement('div');
    card.className = 'card portraitCard';
    card.dataset.id = String(item.id);
    card.textContent = `${item.title} ${item.mediaInfo?.status ?? ''}`.trim();
    return card;
  } };
  for (const file of ROWS) h.load(file);
  const tab = h.document.getElementById('tab');
  h.JE.recommendationsPage.renderForCustomTab(tab);
  await settle();
  return { h, tab, asked, titles: () => [...tab.querySelectorAll('.card[data-id]')].map(card => card.textContent) };
}
const good = titles => path => PATHS.includes(path) ? jsonResponse(page(...titles)) : undefined;
const refusal = (status, body) => () => jsonResponse(body, status);

test('the rows of the last page load are drawn before Seerr has said anything, and corrected where they are', async t => {
  const browser = keptFixture();
  await load(t, browser, good([film(1), film(2)]));
  const silent = await load(t, browser, () => undefined);
  assert.deepEqual([silent.titles().length, silent.titles()[0]], [PATHS.length * 2, 'Film 1']);
  // (Seerr's own, a few at a time, behind everything else the page asks for.)
  assert.ok(silent.asked.length > 0 && silent.asked.every(([, past]) => !past), 'and what is true now is asked for');
  assert.equal(new Set(silent.asked.map(([path]) => path)).size, silent.asked.length, 'once');
  const now = await load(t, browser, good([film(1), film(2, { mediaInfo: { status: 5 } })]));
  assert.deepEqual(now.titles().slice(0, 2), ['Film 1', 'Film 2 5']);
});

test('the page draws itself before the browser has been read: the rows of the last page load follow as soon as it has', async t => {
  const browser = keptFixture();
  await load(t, browser, good([film(1)]));
  const opened = unreadYet(browser), silent = await load(t, opened, () => undefined);
  assert.deepEqual([silent.titles(), silent.asked], [[], []]);
  opened.read(); await settle();
  assert.equal(silent.titles().length, PATHS.length);
  assert.equal(new Set(silent.asked.map(([path]) => path)).size, silent.asked.length, 'and each is asked for once');
});

test('a title hidden since is not drawn from the last page load', async t => {
  const browser = keptFixture();
  await load(t, browser, good([film(1), film(2)]));
  const { titles } = await load(t, browser, () => undefined, { hidden: [1] });
  assert.deepEqual([...new Set(titles())], ['Film 2']);
});

test('Seerr is away: the rows stay under a line that says so, and Try again asks for all of them', async t => {
  const browser = keptFixture();
  await load(t, browser, good([film(1)]));
  let answer = refusal(502, { code: 'unreachable' });
  const { h, tab, titles, asked } = await load(t, browser, path => answer(path));
  const line = () => tab.querySelector('.je-not-updated:not([hidden])');
  assert.equal(titles().length, PATHS.length);
  assert.match(line().textContent, /^Seerr didn't answer\.\s*Try again$/);
  answer = good([film(2)]);
  const before = asked.length;
  line().querySelector('button').focus(); line().querySelector('button').click(); await settle();
  assert.equal(asked.length - before, PATHS.length);
  assert.deepEqual([[...new Set(titles())], line()], [['Film 2'], null]);
  assert.ok(tab.contains(h.document.activeElement), 'the keys are on the page still');
});

for (const [what, status, code, since] of [['The account is not linked any more', 404, 'unlinked', 0], ['A setting changed since, and Seerr is away', 502, 'unreachable', Infinity]]) {
  test(`${what}: the rows go, here and for the next page load`, async t => {
    const browser = keptFixture();
    await load(t, browser, good([film(1)]));
    const seerr = deferred(), { tab, titles } = await load(t, browser, () => seerr.promise.then(refusal(status, { code })));
    assert.equal(titles().length, PATHS.length);
    browser.since = since;
    seerr.resolve(); await settle();
    assert.equal(titles().length, 0);
    assert.match(tab.textContent, since ? /Seerr didn't answer/ : /User not found on Seerr/);
    assert.equal([...browser.rows.keys()].filter(question => question.startsWith('seerr ')).length, 0);
  });
}
