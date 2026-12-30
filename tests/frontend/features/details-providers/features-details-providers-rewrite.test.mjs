// Details-providers TypeScript replacement: boundary, lifecycle and mutation
// regressions against the production emitted scripts (DETAILS-PROVIDERS-*).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import vm from 'node:vm';
import { setImmediate as nextTurn } from 'node:timers/promises';
import { createHarness, deferred, englishT, jsRoot, jsonResponse, plain } from '../../helpers/harness.mjs';
import { checkPhoneBack, checkWindow, pressEnter } from '../../helpers/window-keys.mjs';
import { countingServer } from '../../helpers/counting-server.mjs';
import { liveFixture } from '../../helpers/live.mjs';
import { ignoredProviders } from '../../../../client/src/features/shared/ignored-providers.ts';
import { everyPageCore } from '../../helpers/every-page-core.mjs';
import { withoutIs } from '../../helpers/old-selectors.mjs';
import sharedRuntime from '../../helpers/feature-context.cjs';
const { provideSharedRuntime } = sharedRuntime;

const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const flush = async () => { for (let i = 0; i < 6; i++) await nextTurn(); };
function sessionStub() {
  let epoch = 0; const handlers = [];
  return { session: { getEpoch: () => epoch, isCurrent: e => e === epoch, onUserChange: (_name, fn) => handlers.push(fn) },
    switchUser() { epoch++; for (const fn of handlers) fn(); } };
}

// ── Shared details sections (reviews, awards, MDBList, DoesTheDogDie) ────────
function detailsHarness(t, { html = '<div class="tagline"></div>', url = 'http://jellyfin.test/web/index.html#!/details?id=one', getItem, JE = {}, apiClient = {} } = {}) {
  let hook;
  const h = createHarness({ html: `<div id="itemDetailPage">${html}</div>`, url, apiClient: { getItem, getCurrentUser: async () => ({ Id: 'user-a', Policy: { IsAdministrator: false } }), ...apiClient },
    JE: { escapeHtml, t: (key, params) => params ? `${key}:${JSON.stringify(params)}` : key, icon: () => '<span>star</span>', IconName: { STAR: 'star' },
      cdn: { url: (source, file) => `https://cdn.test/${source}/${file}` },
      helpers: { onViewPage: fn => { hook = fn; return () => {}; }, createExternalLink: (href, options = {}) => {
        // The shared helper's contract: class, title and the setup callback.
        const anchor = Object.assign(h.document.createElement('a'), { href, className: options.className || '', title: options.title || '' });
        options.setup?.(anchor);
        return anchor;
      } },
      ...JE, ...(JE.core?.ui ? { core: { ...JE.core, ui: { ...JE.core.ui } } } : {}) } }); // (its own: the harness adds to it what needs its window)
  t.after(() => h.close());
  // The page-visibility delay runs without sleeping.
  h.window.setTimeout = fn => { queueMicrotask(fn); return 1; };
  return { ...h, page: () => h.document.querySelector('#itemDetailPage'),
    async show() { await hook(null, h.document.querySelector('#itemDetailPage'), h.window.location.hash); },
    route(id) { h.window.history.replaceState({}, '', `#!/details?id=${id}`); } };
}
const movie = (id, tmdb = '7') => ({ Id: id, Type: 'Movie', ProviderIds: { Tmdb: tmdb } });
const sectionCases = [
  ['reviews', 'elsewhere/reviews.js', 'initializeReviewsScript', '.tmdb-reviews-section',
    { pluginConfig: { ShowUserReviews: true }, core: { api: { fetch: async () => ({ results: [] }), plugin: async () => ({ reviews: [{ userId: 'x', userName: 'Old', content: 'about item one' }] }) } } }],
  ['awards', 'awards/awards.js', 'initializeAwardsScript', '.je-awards-section',
    { pluginConfig: { ShowAwards: true }, core: { api: { plugin: async () => ({ Found: true, Confirmed: true, Wins: 1, Nominations: 0, Awards: [{ Name: 'Academy Award for X', Result: 'Won', Year: 2020 }] }), manager: { clearCacheMatching() {} } } } }],
  ['MDBList', 'others/mdblist-ratings.js', 'initializeMdblistRatingsScript', '.je-mdblist-ratings-section',
    { pluginConfig: { MdblistRatingsEnabled: true, MdblistRatingsShowOnItemDetails: true }, core: { api: { plugin: async () => ({ Found: true, Confirmed: true, Ratings: [{ Source: 'imdb', Score: 72 }], Ids: { imdb: 'tt1' } }), manager: { clearCacheMatching() {} } } } }],
  ['DoesTheDogDie', 'others/doesthedogdie.js', 'initializeDoesTheDogDieScript', '.je-ddd-section',
    { pluginConfig: { DoesTheDogDieEnabled: true }, saveUserSettings: async () => {}, core: { ui: { skeletonGridHtml: () => '' }, api: { plugin: async () => ({ Found: true, Confirmed: true, ItemId: 3, Topics: [{ Id: 1, Name: 'dog dies', Yes: 9, No: 1 }] }), manager: { clearCacheMatching() {} } } } }],
];
for (const [name, file, init, selector, JE] of sectionCases) {
  test(`DETAILS-PROVIDERS-007 ${name}: a result for the previous item never decorates the reused page`, async t => {
    const first = deferred();
    const h = detailsHarness(t, { JE, getItem: async (_user, id) => id === 'one' ? first.promise : movie(id, '8'),
      apiClient: { ajax: async () => ({ Triggers: [] }) } });
    h.load(file); h.JE[init]();
    const requests = [];
    for (const method of ['plugin', 'fetch']) {
      const original = h.JE.core.api[method];
      if (original) h.JE.core.api[method] = (path, ...rest) => { requests.push(path); return original(path, ...rest); };
    }
    await h.show();
    // Jellyfin reuses the same detail view for the next item before the lookup returns.
    h.route('two');
    first.resolve(movie('one'));
    await flush();
    assert.equal(h.document.querySelector(selector), null);
    assert.deepEqual(requests, [], 'the superseded visit made no provider request');
    // The current item still renders on its own visit.
    await h.show(); await flush();
    assert.ok(h.document.querySelector(selector));
  });
  test(`DETAILS-PROVIDERS-007 ${name}: an account switch during the lookup drops the result`, async t => {
    const first = deferred(); const { session, switchUser } = sessionStub();
    const h = detailsHarness(t, { JE: { ...JE, session }, getItem: async () => first.promise, apiClient: { ajax: async () => ({ Triggers: [] }) } });
    h.load(file); h.JE[init]();
    await h.show();
    switchUser();
    first.resolve(movie('one'));
    await flush();
    assert.equal(h.document.querySelector(selector), null);
    // The next account's own visit still renders, once.
    await h.show(); await flush();
    assert.equal(h.document.querySelectorAll(selector).length, 1);
  });
}

test('awards and MDBList escape every HTML character of provider text, also before the bridge has an escaper', async t => {
  const text = `<img src=x onerror=bad> & "a" 'b'`;
  const escaped = '&lt;img src=x onerror=bad&gt; &amp; &quot;a&quot; &#039;b&#039;';
  for (const [file, init, selector, JE] of [
    ['awards/awards.js', 'initializeAwardsScript', '.je-awards-section', { pluginConfig: { ShowAwards: true },
      core: { api: { plugin: async () => ({ Found: true, Confirmed: true, Wins: 1, Nominations: 0, Awards: [{ Name: text, Result: 'Won', Year: 2020 }] }), manager: { clearCacheMatching() {} } } } }],
    ['others/mdblist-ratings.js', 'initializeMdblistRatingsScript', '.je-mdblist-ratings-section', { pluginConfig: { MdblistRatingsEnabled: true, MdblistRatingsShowOnItemDetails: true },
      cdn: { url: () => text },
      core: { api: { plugin: async () => ({ Found: true, Confirmed: true, Ratings: [{ Source: 'imdb', Score: 72 }], Ids: { imdb: 'tt1' } }), manager: { clearCacheMatching() {} } } } }],
  ]) {
    const h = detailsHarness(t, { JE: { ...JE, escapeHtml: undefined }, getItem: async (_user, id) => movie(id) });
    const written = [];
    const { set, get } = Object.getOwnPropertyDescriptor(h.window.Element.prototype, 'innerHTML');
    Object.defineProperty(h.window.Element.prototype, 'innerHTML', { configurable: true, get, set(html) { written.push(html); set.call(this, html); } });
    h.load(file); h.JE[init]();
    await h.show(); await flush();
    assert.ok(h.document.querySelector(selector), `${file} drew its section`);
    assert.equal(h.document.querySelector('[onerror]'), null, `${file} wrote no markup of the provider`);
    assert.ok(written.some(html => html.includes(escaped)), `${file} escapes all five characters`);
  }
});

test('DETAILS-PROVIDERS-012 provider ids are encoded into plugin request paths, cache keys keep the raw id', async t => {
  const paths = [];
  const h = detailsHarness(t, { getItem: async () => movie('one', '../../user-settings/victim/settings.json'),
    JE: { pluginConfig: { ShowAwards: true }, core: { api: { plugin: async (path, options) => { paths.push([path, options?.cacheKey]); return { Found: false }; }, manager: { clearCacheMatching() {} } } } } });
  h.load('awards/awards.js'); h.JE.initializeAwardsScript(); await h.show(); await flush();
  assert.deepEqual(paths, [['/awards/movie/..%2F..%2Fuser-settings%2Fvictim%2Fsettings.json', 'awards:/movie/../../user-settings/victim/settings.json']]);
});

test('DETAILS-PROVIDERS-008 TMDB review ratings are numbers, never markup', async t => {
  const h = detailsHarness(t, { getItem: async () => movie('one'),
    JE: { pluginConfig: { ShowReviews: true, TmdbEnabled: true }, core: { api: { plugin: async () => ({ reviews: [] }),
      fetch: async () => ({ results: [{ author: 'A', content: 'Fine', author_details: { rating: '<img src=x onerror=alert(1)>' } }, { author: 'B', content: 'Good', author_details: { rating: 8 } }] }) } } } });
  h.load('elsewhere/reviews.js'); h.JE.initializeReviewsScript(); await h.show(); await flush();
  assert.equal(h.document.querySelectorAll('.tmdb-review-card').length, 2);
  assert.equal(h.document.querySelector('img[src="x"]'), null);
  assert.deepEqual([...h.document.querySelectorAll('.tmdb-review-rating')].map(node => node.textContent.trim()), ['star 8']);
});

test('a web address in a review ends before its closing quote, and one in angle brackets is a link', async t => {
  const written = {
    '"https://a.test/x"': ['https://a.test/x', '"https://a.test/x"'],
    "'https://a.test/x'.": ['https://a.test/x', "'https://a.test/x'."],
    "see https://a.test/Ender's_Game.": ["https://a.test/Ender's_Game", "see https://a.test/Ender's_Game."],
    'https://a.test/?a=1&b=2, yes': ['https://a.test/?a=1&b=2', 'https://a.test/?a=1&b=2, yes'],
    '(<https://a.test/x>)': ['https://a.test/x', '(https://a.test/x)'],
    'https://a.test/x>y': ['https://a.test/x', 'https://a.test/x>y']
  };
  const h = detailsHarness(t, { getItem: async () => movie('one'),
    JE: { pluginConfig: { ShowReviews: true, TmdbEnabled: true }, core: { api: { plugin: async () => ({ reviews: [] }),
      fetch: async () => ({ results: Object.keys(written).map(content => ({ author: 'A', content })) }) } } } });
  h.load('elsewhere/reviews.js'); h.JE.initializeReviewsScript(); await h.show(); await flush();
  const texts = [...h.document.querySelectorAll('.tmdb-review-text')];
  assert.deepEqual(texts.map(text => [text.querySelector('a')?.getAttribute('href'), text.textContent.trim()]), Object.values(written));
});

test('DETAILS-PROVIDERS-014 read more expands each TMDB card to its own review, even with the same author', async t => {
  const long = label => `${label} `.repeat(120);
  const h = detailsHarness(t, { getItem: async () => movie('one'),
    JE: { pluginConfig: { ShowReviews: true, TmdbEnabled: true }, core: { api: { plugin: async () => ({ reviews: [] }),
      fetch: async () => ({ results: [{ author: 'Tom & Jerry', content: long('first') }, { author: 'Tom & Jerry', content: long('second') }] }) } } } });
  h.load('elsewhere/reviews.js'); h.JE.initializeReviewsScript(); await h.show(); await flush();
  const cards = [...h.document.querySelectorAll('.tmdb-review-card')];
  cards[1].querySelector('.tmdb-review-toggle').click();
  const text = cards[1].querySelector('.tmdb-review-text');
  assert.ok(text.classList.contains('expanded'));
  assert.match(text.textContent, /second second/);
  assert.doesNotMatch(text.textContent, /first/);
  assert.ok(text.textContent.length > 600);
});

test('DETAILS-PROVIDERS-013 MDBList scores render as text: a non-numeric upstream value is dropped', async t => {
  const h = detailsHarness(t, { html: '<div class="itemMiscInfo"><div class="mediaInfoItem mediaInfoOfficialRating">PG</div></div><div class="itemExternalLinks"></div>', getItem: async () => movie('one'),
    JE: { pluginConfig: { MdblistRatingsEnabled: true, MdblistRatingsShowOnItemDetails: true, MdblistRatingsShowPercentSymbol: true }, t: key => key,
      core: { api: { plugin: async () => ({ Found: true, Confirmed: true, Ids: { imdb: 'tt42' },
        Ratings: [{ Source: 'rogerebert', Value: '<img src=x onerror=alert(1)>', Score: null }, { Source: 'imdb', Score: 71.6, Votes: 10 }, { Source: 'tomatoes', Score: 55, Fresh: 1, Url: 'https://elsewhere.test/m/film' }, { Source: 'letterboxd', Score: 80, Url: 'https://short.test/abc' }] }), manager: { clearCacheMatching() {} } } } } });
  h.load('others/mdblist-ratings.js'); h.JE.initializeMdblistRatingsScript(); await h.show(); await flush();
  const section = h.document.querySelector('.je-mdblist-ratings-section');
  assert.equal(section.nextElementSibling.className, 'itemExternalLinks');
  assert.equal(section.querySelector('img[src="x"]'), null);
  const badges = [...section.querySelectorAll('.je-mdblist-badge')];
  assert.deepEqual(badges.map(b => b.textContent), ['55%', '72%', '80%']);
  // RT rule: a score below 60 is Rotten whatever the fresh flag says.
  assert.match(badges[0].querySelector('img').src, /rottentomatoes_rotten\.png$/);
  assert.doesNotMatch(String(badges[0].href), /elsewhere/, 'under the name of a site a link leads there and nowhere else');
  assert.equal(badges[1].href, 'https://www.imdb.com/title/tt42/');
  assert.equal(badges[2].href, 'https://letterboxd.com/imdb/tt42', 'an address of another host gives way to the page of the same film');
  assert.equal(badges[1].title, 'IMDb: 71.6 (mdblist_ratings_votes)');
});

test('MDBList unconfirmed failure placeholders are dropped from the response cache', async t => {
  const cleared = [];
  const h = detailsHarness(t, { getItem: async (_user, id) => id === 'one' ? { Id: 'one', Type: 'Episode', SeriesId: 'series', SeriesName: 'Show' } : { Id: 'series', Type: 'Series', ProviderIds: { Tmdb: '9' } },
    JE: { pluginConfig: { MdblistRatingsEnabled: true, MdblistRatingsShowOnItemDetails: true }, core: { api: { plugin: async path => { assert.equal(path, '/mdblist-ratings/tv/9'); return { Found: false, Confirmed: false }; }, manager: { clearCacheMatching: key => cleared.push(key) } } } } });
  h.load('others/mdblist-ratings.js'); h.JE.initializeMdblistRatingsScript(); await h.show(); await flush();
  assert.deepEqual(cleared, ['mdblist-ratings:/tv/9']);
  assert.equal(h.document.querySelector('.je-mdblist-ratings-section'), null);
});

// ── DoesTheDogDie trigger picks ─────────────────────────────────────────────
function dddHarness(t, { triggers, withSession = true, live }) {
  const stub = sessionStub(); const session = withSession ? stub.session : undefined; const switchUser = stub.switchUser; const saved = []; let user = 'user-a';
  const h = detailsHarness(t, { getItem: async () => movie('one'),
    apiClient: { getCurrentUserId: () => user, ajax: async ({ url }) => triggers(url) },
    JE: { session, live, pluginConfig: { DoesTheDogDieEnabled: true }, saveUserSettings: async (file, doc) => { saved.push([file, doc]); },
      core: { ui: { skeletonGridHtml: () => '<div class="je-skeleton-grid"></div>' }, api: { manager: { clearCacheMatching() {} },
        plugin: async path => path === '/ddd/topics'
          ? { Topics: [{ Id: 1, Name: 'dog dies', Category: 'Animals', Group: 'Violence' }, { Id: 2, Name: 'spiders', Category: 'Animals', Group: 'Phobia' }] }
          : { Found: true, Confirmed: true, ItemId: 3, Topics: [{ Id: 1, Name: 'dog dies', Yes: 9, No: 1 }, { Id: 2, Name: 'spiders', Yes: 8, No: 2 }] } } } } });
  h.load('others/doesthedogdie.js'); h.JE.initializeDoesTheDogDieScript();
  return { ...h, saved, switchUser(next) { user = next; switchUser(); },
    async openPicker() { h.document.querySelector('.je-ddd-gear').click(); await flush(); },
    pick(id) { const box = h.document.querySelectorAll('.je-ddd-row input')[id === 2 ? 0 : 1]; box.checked = !box.checked; box.dispatchEvent(new h.window.Event('change')); },
    async save() { h.document.querySelector('.je-ddd-save').click(); await flush(); await flush(); },
    checked: () => [...h.document.querySelectorAll('.je-ddd-row input')].map(box => box.checked) };
}
test('DETAILS-PROVIDERS-009 trigger picks follow the signed-in account and are saved for that account only', async t => {
  const h = dddHarness(t, { triggers: url => url.includes('/user-a/') ? { Triggers: [1] } : { Triggers: [2] } });
  await h.show(); await flush();
  assert.equal(h.document.querySelector('.je-ddd-sum').textContent, 'ddd_summary_mine:{"hits":1,"total":1}');
  h.switchUser('user-b');
  await h.show(); await flush();
  await h.openPicker();
  assert.deepEqual(h.checked(), [true, false], 'Phobia/spiders checked for user B only (groups sort Phobia first)');
  assert.equal(h.document.querySelector('.je-ddd-row span').textContent, 'Spiders');
  h.document.querySelector('.je-ddd-save').click(); await flush();
  assert.deepEqual(plain(h.saved), [['ddd-triggers.json', { Triggers: [2] }]]);
});
test('DETAILS-PROVIDERS-009 picks are re-read when the signed-in user changes even without a session reset', async t => {
  const h = dddHarness(t, { withSession: false, triggers: url => url.includes('/user-a/') ? { Triggers: [1] } : { Triggers: [2] } });
  await h.show(); await flush();
  h.switchUser('user-b');
  await h.openPicker();
  assert.deepEqual(h.checked(), [true, false]);
});
test('DETAILS-PROVIDERS-009 picks that failed to load are retried and never overwritten from an empty draft', async t => {
  let fail = true;
  const h = dddHarness(t, { triggers: async () => { if (fail) throw new Error('offline'); return { Triggers: [1] }; } });
  await h.show(); await flush();
  assert.equal(h.document.querySelector('.je-ddd-sum').textContent, 'ddd_summary_all:{"count":2}');
  await h.openPicker();
  assert.equal(h.document.querySelector('.je-ddd-list').textContent, 'ddd_picker_failed');
  h.document.querySelector('.je-ddd-save').click(); await flush();
  assert.deepEqual(h.saved, []);
  h.document.querySelector('.je-ddd-modal')?.remove();
  fail = false;
  await h.openPicker();
  assert.deepEqual(h.checked(), [false, true]);
});

// ── Elsewhere ─────────────────────────────────────────────────────────────
function elsewhereHarness(t, { html, watch = { results: { GB: { link: 'https://www.justwatch.com/gb', flatrate: [{ provider_id: 8, provider_name: 'Netflix', logo_path: '/n.png' }] } } }, getItem = async () => null,
  config = {}, elsewhere = { Region: 'GB', Regions: ['DE'], Services: ['Netflix'], SeasonProviders: true }, apiFetch, apiClient = {} } = {}) {
  const idle = []; const saved = []; const toasts = []; const { session, switchUser } = sessionStub(); let placeAgain;
  const h = createHarness({ url: 'http://jellyfin.test/web/index.html#!/details?id=one',
    html: html ?? '<div id="itemDetailPage"><div class="detailSectionContent"><div class="itemExternalLinks"><a href="https://www.themoviedb.org/movie/7">TMDB</a></div></div></div>',
    apiClient: { getItem, ajax: async () => h.JE.userConfig.elsewhere, ...apiClient },
    fetch: async url => String(url).endsWith('regions.txt')
      ? new Response('US\tUnited States\nGB\t<img src=x onerror=alert(1)>\nDE\tGermany')
      : new Response('Netflix\nHulu'),
    globals: { requestIdleCallback: fn => idle.push(fn) },
    JE: { session, pluginConfig: { ElsewhereEnabled: true, TmdbEnabled: true, DEFAULT_REGION: 'US', ...config },
      userConfig: { elsewhere },
      saveUserSettings: async (file, doc) => { saved.push([file, doc]); }, toast: words => { toasts.push(words); },
      t: (key, params) => params ? `${key}:${Object.values(params).join(',')}` : key, cdn: { url: (source, file) => `/cdn/${source}/${file}` },
      helpers: { onBodyMutation(_name, fn) { placeAgain = fn; }, onViewPage(fn, options) { if (options?.immediate) fn(); }, getItemCached: id => getItem('user-a', id) },
      core: { api: { fetch: apiFetch ?? (async url => { if (String(url).includes('/watch/providers')) return watch; throw new Error(`HTTP 404 ${url}`); }) } } } });
  t.after(() => h.close());
  h.load('elsewhere/elsewhere.js'); h.JE.initializeElsewhereScript();
  return { ...h, saved, toasts, switchUser, placeAgain: () => placeAgain(), async runIdle() { await flush(); while (idle.length) { idle.shift()(); await flush(); } } };
}
test('DETAILS-PROVIDERS-005 an upstream JustWatch link that is not navigable is neutralised', async t => {
  const h = elsewhereHarness(t, { watch: { results: { GB: { link: 'javascript:alert(1)', flatrate: [{ provider_id: 8, provider_name: 'Netflix', logo_path: '/n.png' }] } } } });
  await h.runIdle();
  const title = h.document.querySelector('.streaming-lookup-container a');
  assert.equal(title.textContent, 'elsewhere_panel_available_in:<img src=x onerror=alert(1)>');
  assert.equal(title.getAttribute('href'), '#');
  assert.equal(h.document.querySelector('img[src="x"]'), null);
  assert.equal(h.document.querySelector('.streaming-lookup-container img').getAttribute('src'), 'https://image.tmdb.org/t/p/w92/n.png');
});
// ── Elsewhere custom branding icon (upstream c8625921) ───────────────────────
// A Jellyfin under the base path /jellyfin: ApiClient.getUrl prefixes it and serializes the query, as the real one does.
const basePathUrl = (path, query) => `http://jellyfin.test/jellyfin/${String(path).replace(/^\//, '')}${query ? '?' + new URLSearchParams(query) : ''}`;
const nothingStreams = { results: { GB: { link: 'https://www.justwatch.com/gb', flatrate: [] } } };
async function brandingIcon(t, pluginConfig) {
  const h = elsewhereHarness(t, { watch: nothingStreams, apiClient: { getUrl: basePathUrl },
    config: { ElsewhereCustomBrandingText: 'Only on My Server', ...pluginConfig } });
  await h.runIdle();
  const title = h.document.querySelector('.elsewhere-custom-branding');
  assert.ok(title, 'the custom branding message is shown when nothing streams');
  return { h, title, icon: title.querySelector('img.elsewhere-custom-branding-icon') };
}
test('Elsewhere branding: an uploaded icon is used in place of the URL, from the plugin route with its version', async t => {
  const { icon } = await brandingIcon(t, { ElsewhereCustomBrandingImageUrl: 'https://example.com/logo.png', ElsewhereCustomBrandingIconVersion: '638700000000000000-1234' });
  assert.equal(icon.getAttribute('src'), 'http://jellyfin.test/jellyfin/JellyfinEnhanced/ElsewhereBrandingIcon?v=638700000000000000-1234');
});
test('Elsewhere branding: a path to Jellyfin\'s own routes resolves under the base path; other URLs are left alone', async t => {
  for (const [configured, expected] of [
    ['/web/favicons/touchicon.png', 'http://jellyfin.test/jellyfin/web/favicons/touchicon.png'],
    ['  /JellyfinEnhanced/ElsewhereBrandingIcon  ', 'http://jellyfin.test/jellyfin/JellyfinEnhanced/ElsewhereBrandingIcon'],
    ['https://example.com/logo.png', 'https://example.com/logo.png'],
    ['/config/data/logo.png', '/config/data/logo.png'],
  ]) {
    const { icon } = await brandingIcon(t, { ElsewhereCustomBrandingImageUrl: configured, ElsewhereCustomBrandingIconVersion: '' });
    assert.equal(icon.getAttribute('src'), expected, configured);
    assert.equal(icon.referrerPolicy, 'no-referrer', 'its host does not learn the address of this server');
  }
  const { title } = await brandingIcon(t, { ElsewhereCustomBrandingImageUrl: '', ElsewhereCustomBrandingIconVersion: '' });
  assert.equal(title.querySelector('img'), null, 'no URL and no upload: no icon');
});
test('Elsewhere branding: the icon is centred against the message', async t => {
  const { title } = await brandingIcon(t, { ElsewhereCustomBrandingImageUrl: 'https://example.com/logo.png' });
  assert.equal(title.style.display, 'flex');
  assert.equal(title.style.alignItems, 'center');
  assert.equal(title.style.gap, '8px');
  const { title: plainTitle } = await brandingIcon(t, { ElsewhereCustomBrandingImageUrl: '' });
  assert.equal(plainTitle.style.alignItems, 'flex-end', 'a message without an icon keeps its alignment');
});
test('Elsewhere branding: an icon that cannot load is hidden and says why in the console', async t => {
  for (const [version, pattern] of [['', /failed to load from "\/config\/data\/logo\.png"\. It must be a web address the browser can open, not a server file path/],
    ['1-2', /the uploaded Elsewhere custom branding icon failed to load from "http:\/\/jellyfin\.test\/jellyfin\/JellyfinEnhanced\/ElsewhereBrandingIcon\?v=1-2"\. Re-upload it/]]) {
    const { h, icon } = await brandingIcon(t, { ElsewhereCustomBrandingImageUrl: '/config/data/logo.png', ElsewhereCustomBrandingIconVersion: version });
    const warnings = [];
    h.window.console.warn = (...args) => warnings.push(args.map(String).join(' '));
    icon.dispatchEvent(new h.window.Event('error'));
    assert.equal(icon.style.display, 'none');
    assert.equal(warnings.length, 1);
    assert.match(warnings[0], pattern);
  }
});
test('DETAILS-PROVIDERS-002/003 the settings form shows remote names as text and the signed-in user\'s saved choices', async t => {
  const h = elsewhereHarness(t);
  await h.runIdle();
  h.document.querySelector('.elsewhere-settings-button').click(); await flush();
  const modal = h.document.getElementById('streaming-settings-modal');
  assert.equal(modal.style.display, 'flex');
  assert.equal(modal.querySelector('img[src="x"]'), null);
  assert.equal(modal.querySelector('#region-select').value, 'GB');
  assert.equal(modal.querySelector('#region-select option[value="GB"]').textContent, '<img src=x onerror=alert(1)>');
  assert.deepEqual([...modal.querySelectorAll('.selected-tag')].map(tag => tag.dataset.value), ['Germany (DE)', 'Netflix']);
  // Another account signs in; its saved choices replace the previous user's.
  h.switchUser();
  assert.equal(modal.style.display, 'none');
  h.JE.userConfig.elsewhere = { Region: 'DE', Regions: [], Services: ['Hulu'], SeasonProviders: false };
  h.document.dispatchEvent(new h.window.CustomEvent('je:user-data-loaded')); await flush();
  h.document.querySelector('.elsewhere-settings-button').click(); await flush();
  assert.equal(modal.querySelector('#region-select').value, 'DE');
  assert.deepEqual([...modal.querySelectorAll('.selected-tag')].map(tag => tag.dataset.value), ['Hulu']);
  assert.equal(modal.querySelector('#season-providers-checkbox').checked, false);
  modal.querySelector('#save-settings').click(); await flush();
  assert.deepEqual(plain(h.saved), [['elsewhere.json', { Region: 'DE', Regions: [], Services: ['Hulu'], SeasonProviders: false }]]);
});
test('DETAILS-PROVIDERS-004 a failed lookup is said in the user\'s language, and administrators get its status', async t => {
  const said = async (error, isAdmin = false) => {
    const h = elsewhereHarness(t, { apiFetch: async () => { throw typeof error === 'function' ? error(h) : error; } });
    h.JE.helpers.isAdmin = () => isAdmin;
    await h.runIdle();
    assert.equal(h.document.querySelector('img[src="x"]'), null);
    return h.document.querySelector('.streaming-lookup-container div').textContent;
  };
  assert.equal(await said(new Error('<img src=x onerror=alert(1)>')), 'elsewhere_panel_error:elsewhere_error_no_answer');
  // Browser fetch rejects with the page realm's TypeError.
  assert.equal(await said(h => new h.window.TypeError('Failed to fetch')), 'elsewhere_panel_error:elsewhere_error_no_answer');
  for (const [status, isAdmin, words] of [
    [502, false, 'elsewhere_error_no_answer'], [502, true, 'elsewhere_error_no_answer (HTTP 502)'], [401, false, 'elsewhere_error_no_answer'],
    [401, true, 'elsewhere_error_key'], [404, true, 'elsewhere_error_not_found'], [429, false, 'elsewhere_error_busy'],
  ]) assert.equal(await said(Object.assign(new Error(`HTTP ${status}`), { status }), isAdmin), `elsewhere_panel_error:${words}`);
});
test('Elsewhere manual search lists the chosen regions, unavailable ones first, filtered by the chosen services', async t => {
  const h = elsewhereHarness(t, { watch: { results: {
    GB: { link: 'https://www.justwatch.com/gb', flatrate: [{ provider_id: 8, provider_name: 'Netflix', logo_path: '/n.png' }] },
    DE: { link: 'https://www.justwatch.com/de', flatrate: [{ provider_id: 9, provider_name: 'Hulu', logo_path: '/h.png' }] } } } });
  await h.runIdle();
  h.JE.userConfig.elsewhere = { Region: 'GB', Regions: ['DE', 'GB'], Services: ['Netflix'] };
  h.document.dispatchEvent(new h.window.CustomEvent('je:user-data-loaded')); await flush();
  h.document.querySelector('.elsewhere-search-button').click(); await flush();
  const results = h.document.querySelector('#streaming-result-container');
  assert.deepEqual([...results.children].map(child => child.textContent.trim()), ['elsewhere_panel_not_available_in_regions:Germanyclose', 'elsewhere_panel_available_in_region:<img src=x onerror=alert(1)>closeNetflix']);
});
test('several regions where a title is not to be had are listed as the language writes a list', async t => {
  const h = elsewhereHarness(t, { watch: { results: {} }, elsewhere: { Region: 'US', Regions: ['US', 'DE', 'FR'], Services: [], SeasonProviders: true } });
  await h.runIdle();
  const search = async language => {
    h.JE.core.mediaLanguage = { dateLocale: () => language };
    h.document.querySelector('.elsewhere-search-button').click(); await flush();
    return h.document.querySelector('#streaming-result-container').textContent;
  };
  assert.match(await search('en-US'), /United States, Germany and France/);
  assert.match(await search('de'), /United States, Germany und France/);
  assert.match(await search('not a language'), /United States, Germany, France/);
});
// Upstream 79a90422 (#1058): Seerr's own watch-provider data stands in for TMDB, and an admin
// option makes the country each user's Seerr streaming region.
const seerrDetail = { watchProviders: [
  { iso_3166_1: 'GB', link: 'https://www.themoviedb.org/movie/7/watch?locale=GB',
    flatrate: [{ id: 8, name: 'Netflix', logoPath: '/n.png' }], buy: [{ id: 2, name: 'Store', logoPath: '/s.png' }] },
  { iso_3166_1: 'DE', link: 'https://www.themoviedb.org/movie/7/watch?locale=DE', flatrate: [{ id: 9, name: 'Hulu', logoPath: '/h.png' }] }] };
const regionWatch = { results: {
  GB: { link: 'https://www.justwatch.com/gb', flatrate: [{ provider_id: 8, provider_name: 'Netflix', logo_path: '/n.png' }] },
  DE: { link: 'https://www.justwatch.com/de', flatrate: [{ provider_id: 9, provider_name: 'Hulu', logo_path: '/h.png' }] } } };
function answering(asked, routes) {
  return async url => {
    asked.push(String(url));
    for (const [part, answer] of Object.entries(routes)) {
      if (String(url).includes(part)) { if (answer instanceof Error) throw answer; return typeof answer === 'function' ? answer() : answer; }
    }
    throw new Error(`HTTP 404 ${url}`);
  };
}
test('Elsewhere without a TMDB key reads the providers from Seerr\'s title detail, and offers no per-season lookup', async t => {
  const asked = [];
  const h = elsewhereHarness(t, { config: { TmdbEnabled: false, JellyseerrEnabled: true, ElsewhereSeasonProviders: true },
    apiFetch: answering(asked, { '/JellyfinEnhanced/jellyseerr/movie/7': seerrDetail }) });
  await h.runIdle();
  const panel = h.document.querySelector('.streaming-lookup-container');
  assert.ok(panel, 'the panel is shown without a TMDB key');
  assert.equal(panel.querySelector('a').textContent, 'elsewhere_panel_available_in:<img src=x onerror=alert(1)>');
  assert.match(panel.textContent, /Netflix/);
  assert.doesNotMatch(panel.textContent, /Store/, 'only subscription providers');
  assert.equal(panel.querySelector('img').getAttribute('src'), 'https://image.tmdb.org/t/p/w92/n.png');
  assert.ok(asked.some(url => url.includes('/JellyfinEnhanced/jellyseerr/movie/7')));
  assert.ok(asked.every(url => !url.includes('/JellyfinEnhanced/tmdb/')), 'nothing asks TMDB');
  // The manual search reads the other regions from the same detail.
  h.document.querySelector('.elsewhere-search-button').click(); await flush();
  assert.match(h.document.querySelector('#streaming-result-container').textContent, /elsewhere_panel_not_available_in_regions:Germany/);
  h.document.querySelector('.elsewhere-settings-button').click(); await flush();
  assert.ok(h.document.querySelector('#region-select'));
  assert.equal(h.document.querySelector('#season-providers-checkbox'), null, 'Seerr has no per-season providers');
});
// The server's answer to somebody without a Seerr account of their own (JeSeerrController.ProxyJellyseerrRequest).
const refused = (status, code, message) => Object.assign(new Error(`HTTP ${status}`), { status, responseJSON: { error: true, code, message } });
test('Elsewhere from Seerr leaves the title page alone for somebody without a Seerr account', async t => {
  for (const [status, code] of [[404, 'unlinked'], [403, 'blocked']]) {
    const asked = [];
    const h = elsewhereHarness(t, { config: { TmdbEnabled: false, JellyseerrEnabled: true },
      apiFetch: answering(asked, { '/JellyfinEnhanced/jellyseerr/movie/7': refused(status, code, 'Not for you.') }) });
    await h.runIdle();
    const panel = h.document.querySelector('.streaming-lookup-container');
    assert.equal(panel.textContent, '', `${code}: nothing is said`);
    assert.equal(panel.style.display, 'none', `${code}: and no gap is left`);
    // Jellyfin draws the page's links again: that is no reason to ask again.
    h.placeAgain(); await h.runIdle();
    assert.equal(asked.filter(url => url.includes('/jellyseerr/movie/7')).length, 1);
  }
});
test('Elsewhere says in words why Seerr did not answer, not with a number', async t => {
  const said = async failure => {
    const h = elsewhereHarness(t, { config: { TmdbEnabled: false, JellyseerrEnabled: true },
      apiFetch: answering([], { '/JellyfinEnhanced/jellyseerr/movie/7': failure }) });
    await h.runIdle();
    return h.document.querySelector('.streaming-lookup-container').textContent;
  };
  assert.equal(await said(refused(502, 'unreachable', "Can't reach Seerr right now.")), "elsewhere_panel_error:Can't reach Seerr right now.");
  assert.equal(await said(Object.assign(new Error('HTTP 500'), { status: 500 })), 'elsewhere_panel_error:elsewhere_error_seerr');
});
test('Elsewhere stays off with neither a TMDB key nor Seerr, and never asks for a Seerr region without Seerr', async t => {
  const asked = [];
  const h = elsewhereHarness(t, { config: { TmdbEnabled: false, JellyseerrEnabled: false, ElsewhereUseSeerrRegion: true },
    apiFetch: answering(asked, { '/jellyseerr/': seerrDetail }) });
  await h.runIdle();
  assert.equal(h.document.querySelector('.streaming-lookup-container'), null);
  assert.deepEqual(asked, []);
  const tmdbOnly = [];
  const k = elsewhereHarness(t, { config: { ElsewhereUseSeerrRegion: true, JellyseerrEnabled: false },
    apiFetch: answering(tmdbOnly, { '/watch/providers': regionWatch }) });
  await k.runIdle();
  assert.ok(tmdbOnly.every(url => !url.includes('streaming-region')));
  assert.equal(k.document.querySelector('.streaming-lookup-container a').textContent, 'elsewhere_panel_available_in:<img src=x onerror=alert(1)>');
});
test('Elsewhere follows the user\'s Seerr streaming region when the admin option is on, and keeps the saved country', async t => {
  const asked = [];
  const region = deferred();
  const h = elsewhereHarness(t, { config: { JellyseerrEnabled: true, ElsewhereUseSeerrRegion: true },
    elsewhere: { Region: 'GB', Regions: ['GB'], Services: [], SeasonProviders: true },
    apiFetch: answering(asked, { '/JellyfinEnhanced/jellyseerr/streaming-region': () => region.promise, '/watch/providers': regionWatch }) });
  // Seerr answers after the country names have loaded; the panel then moves to its region.
  await h.runIdle();
  assert.equal(h.document.querySelector('.streaming-lookup-container a').textContent, 'elsewhere_panel_available_in:<img src=x onerror=alert(1)>');
  region.resolve({ region: 'DE', source: 'user' }); await h.runIdle();
  assert.equal(asked.filter(url => url.includes('streaming-region')).length, 1);
  const panel = h.document.querySelector('.streaming-lookup-container');
  assert.equal(panel.querySelector('a').textContent, 'elsewhere_panel_available_in:Germany');
  assert.match(panel.textContent, /Hulu/);
  // The manual search shows the Seerr region only; "Other Countries" does not apply.
  h.document.querySelector('.elsewhere-search-button').click(); await flush();
  const results = h.document.querySelector('#streaming-result-container');
  assert.equal(results.children.length, 1);
  assert.match(results.textContent, /elsewhere_panel_available_in_region:Germany/);
  // The form says where the country comes from and leaves the saved one alone.
  h.document.querySelector('.elsewhere-settings-button').click(); await flush();
  const modal = h.document.getElementById('streaming-settings-modal');
  const select = modal.querySelector('#region-select');
  assert.equal(select.disabled, true);
  assert.equal(select.value, 'DE');
  const note = modal.querySelector('#seerr-region-note');
  assert.equal(note.textContent, 'elsewhere_settings_seerr_region:Germany');
  assert.notEqual(note.style.display, 'none');
  assert.equal(modal.querySelector('#regions-autocomplete').parentElement.style.display, 'none');
  modal.querySelector('#save-settings').click(); await flush();
  assert.deepEqual(plain(h.saved), [['elsewhere.json', { Region: 'GB', Regions: ['GB'], Services: [], SeasonProviders: true }]]);
});
test('Elsewhere keeps the saved country when Seerr gives no region, and asks again for the next user', async t => {
  const asked = [];
  let answer = new Error('HTTP 503');
  const h = elsewhereHarness(t, { config: { JellyseerrEnabled: true, ElsewhereUseSeerrRegion: true },
    apiFetch: answering(asked, { '/jellyseerr/streaming-region': () => { if (answer instanceof Error) throw answer; return answer; }, '/watch/providers': regionWatch }) });
  await h.runIdle();
  assert.equal(h.document.querySelector('.streaming-lookup-container a').textContent, 'elsewhere_panel_available_in:<img src=x onerror=alert(1)>');
  h.document.querySelector('.elsewhere-settings-button').click(); await flush();
  let modal = h.document.getElementById('streaming-settings-modal');
  assert.equal(modal.querySelector('#region-select').disabled, false);
  assert.equal(modal.querySelector('#region-select').value, 'GB');
  assert.equal(modal.querySelector('#seerr-region-note').style.display, 'none');
  // A null region (Seerr unreadable) is not a country either.
  answer = { region: null, source: null };
  h.switchUser();
  h.JE.userConfig.elsewhere = { Region: 'GB', Regions: [], Services: [], SeasonProviders: true };
  h.document.dispatchEvent(new h.window.CustomEvent('je:user-data-loaded')); await h.runIdle();
  assert.equal(asked.filter(url => url.includes('streaming-region')).length, 2);
  assert.equal(h.document.querySelector('.streaming-lookup-container a').textContent, 'elsewhere_panel_available_in:<img src=x onerror=alert(1)>');
  answer = { region: 'DE', source: 'seerr' };
  h.switchUser();
  h.document.dispatchEvent(new h.window.CustomEvent('je:user-data-loaded')); await h.runIdle();
  assert.equal(asked.filter(url => url.includes('streaming-region')).length, 3);
  assert.equal(h.document.querySelector('.streaming-lookup-container a').textContent, 'elsewhere_panel_available_in:Germany');
});
test('DETAILS-PROVIDERS-006 the season-page fallback mounts on the visible page despite a hidden cached view', async t => {
  const html = '<div id="itemDetailPage" class="hide"><div class="detailSectionContent"><div class="streaming-lookup-container"></div></div></div>'
    + '<div id="itemDetailPage"><div class="detailSectionContent"><div class="itemExternalLinks"></div></div></div>';
  const items = { one: { Id: 'one', Type: 'Season', SeriesId: 'series', IndexNumber: 1 }, series: { Id: 'series', Type: 'Series', ProviderIds: { Tmdb: '9' } } };
  const h = elsewhereHarness(t, { html, getItem: async (_user, id) => items[id] ?? null,
    watch: { results: { GB: { link: 'https://www.justwatch.com/gb/s1', flatrate: [{ provider_id: 337, provider_name: 'Disney Plus', logo_path: '/d.png' }] } } } });
  await h.runIdle();
  const visible = h.document.querySelector('#itemDetailPage:not(.hide)');
  const panel = visible.querySelector('.streaming-lookup-container');
  assert.ok(panel, 'mounted on the visible season page');
  assert.match(panel.textContent, /Disney Plus/);
  assert.equal(h.document.querySelectorAll('.streaming-lookup-container').length, 2);
});

test('DETAILS-PROVIDERS-006 a hidden cached season view never receives the visible page\'s fallback panel', async t => {
  const html = '<div id="itemDetailPage" class="hide"><div class="detailSectionContent"></div></div>'
    + '<div id="itemDetailPage"><div class="detailSectionContent"><div class="itemExternalLinks"></div></div></div>';
  const items = { one: { Id: 'one', Type: 'Season', SeriesId: 'series', IndexNumber: 1 }, series: { Id: 'series', Type: 'Series', ProviderIds: { Tmdb: '9' } } };
  const h = elsewhereHarness(t, { html, getItem: async (_user, id) => items[id] ?? null });
  await h.runIdle();
  const [hidden, visible] = h.document.querySelectorAll('#itemDetailPage');
  assert.equal(hidden.querySelector('.streaming-lookup-container'), null);
  assert.ok(visible.querySelector('.streaming-lookup-container'));
});

test('Elsewhere asks Jellyfin once what a page without a TMDB link shows, however often the page changes', async t => {
  let answers = false, asked = 0;
  const h = elsewhereHarness(t, { html: '<div id="itemDetailPage"><div class="detailSectionContent"></div></div>',
    getItem: async (_user, id) => { asked++; return answers ? { Id: id, Type: 'MusicAlbum' } : null; } });
  const changed = async () => { h.placeAgain(); await h.runIdle(); };
  await h.runIdle();
  const before = asked;
  answers = true;
  await changed();
  assert.equal(asked, before + 1, 'one that could not be read is asked for again');
  for (let i = 0; i < 5; i++) await changed();
  assert.equal(asked, before + 1, 'an album stays an album');
  h.window.location.hash = '#!/details?id=two';
  await changed();
  assert.equal(asked, before + 2, 'the next page is another item');
});

// ── Elsewhere per season ──────────────────────────────────────────────────
const NETFLIX = { provider_id: 8, provider_name: 'Netflix', logo_path: '/n.png' }, HULU = { provider_id: 15, provider_name: 'Hulu', logo_path: '/h.png' };
/** A show with TMDB id 9: `show` is what TMDB lists for it as a whole, `seasons` for each season Jellyfin has (undefined: nothing in this country). */
function seasonHarness(t, { page = 'series', show = [NETFLIX, HULU], seasons, ...options }) {
  const asked = [], offers = flatrate => ({ results: flatrate ? { GB: { flatrate } } : {} });
  const items = { series: { Id: 'series', Type: 'Series', ProviderIds: { Tmdb: '9' } }, season: { Id: 'season', Type: 'Season', SeriesId: 'series', IndexNumber: 2 } };
  const answer = path => {
    const season = path.match(/\/season\/(\d+)\/watch/)?.[1];
    if (season) return offers(seasons[season]);
    if (path.endsWith('/watch/providers')) return offers(show);
    if (path.includes('/Seasons')) return { Items: Object.keys(seasons).map(IndexNumber => ({ IndexNumber: Number(IndexNumber) })) };
    return { seasons: Object.keys(seasons).map(season_number => ({ season_number: Number(season_number) })) };
  };
  const h = elsewhereHarness(t, { html: '<div id="itemDetailPage"><div class="detailSectionContent"><div class="itemExternalLinks"><a href="https://www.themoviedb.org/tv/9">TMDB</a></div></div></div>',
    getItem: async (_user, id) => { asked.push(`item ${id}`); await options.item?.promise; return items[id === 'one' ? page : id]; }, config: { DEFAULT_PROVIDERS: 'Netflix' },
    apiFetch: async url => { const path = String(url).replace(/^.*?(?=\/(?:tmdb|Shows)\/)/, ''); asked.push(path); return (options.answer ?? answer)(path, answer); } });
  const panel = () => h.document.querySelector('.streaming-lookup-container');
  return { ...h, asked, seasonsAsked: () => asked.filter(path => path.includes('/season/')).map(path => Number(path.match(/season\/(\d+)/)[1])),
    services: () => [...panel().querySelectorAll('img')].map(logo => logo.alt), text: () => panel().textContent };
}
test('Elsewhere never names a provider for a season that the season is not on: what the filter leaves is nothing, not the series\' list', async t => {
  const season = seasonHarness(t, { page: 'season', seasons: { 1: [NETFLIX], 2: [HULU] } });
  await season.runIdle();
  assert.deepEqual(season.services(), []); assert.match(season.text(), /elsewhere_panel_not_available_in/); assert.match(season.text(), /elsewhere_panel_no_configured_services/);
  const only = seasonHarness(t, { seasons: { 2: [HULU], 3: [HULU] } });
  await only.runIdle();
  assert.deepEqual(only.services(), [], 'a library with only such seasons');
  const some = seasonHarness(t, { seasons: { 0: [HULU], 1: [NETFLIX], 2: [HULU] } });
  await some.runIdle();
  assert.deepEqual(some.services(), ['Netflix']); assert.match(some.text(), /elsewhere_season_label:1/);
});
test('Elsewhere shows the series\' providers for a season TMDB has nothing for, and leaves specials without any out of the groups', async t => {
  for (const options of [{ page: 'season', seasons: { 2: undefined } }, { seasons: { 1: undefined, 2: undefined } }, { seasons: { 0: [HULU], 1: [NETFLIX], 2: [NETFLIX] } }]) {
    const h = seasonHarness(t, options); await h.runIdle();
    assert.deepEqual(h.services(), ['Netflix']); assert.doesNotMatch(h.text(), /season/);
  }
});

test('Elsewhere asks about no further season once another user has signed in', async t => {
  const seasons = Object.fromEntries([1, 2, 3, 4, 5, 6].map(number => [number, [NETFLIX]])), old = deferred();
  let held = true;
  const h = seasonHarness(t, { seasons, answer: (path, answer) => held && path.includes('/season/') ? old.promise : answer(path) });
  await h.runIdle(); assert.deepEqual(h.seasonsAsked(), [1, 2, 3, 4]);
  h.switchUser(); old.reject(new Error('another user signed in')); await h.runIdle();
  assert.deepEqual(h.seasonsAsked(), [1, 2, 3, 4], 'seasons 5 and 6 of the user before');
  held = false; h.document.dispatchEvent(new h.window.CustomEvent('je:user-data-loaded')); await h.runIdle();
  assert.deepEqual(h.seasonsAsked().slice(4), [1, 2, 3, 4, 5, 6]); assert.deepEqual(h.services(), ['Netflix'], 'the next user asks on their own');

  for (const [waits, name] of [[path => path.endsWith('/tmdb/tv/9'), 'TMDB\'s list of seasons'], [path => path.includes('/Seasons'), 'Jellyfin\'s list of seasons']]) {
    const list = deferred(), k = seasonHarness(t, { seasons, answer: async (path, answer) => { if (waits(path)) await list.promise; return answer(path); } });
    await k.runIdle(); const before = k.asked.length; assert.ok(k.asked.some(waits), name); assert.deepEqual(k.seasonsAsked(), []);
    k.switchUser(); list.resolve(); await k.runIdle();
    assert.equal(k.asked.length, before, `nothing after ${name}`);
  }
  const item = deferred(), page = seasonHarness(t, { page: 'season', seasons, item });
  await page.runIdle(); page.switchUser(); item.resolve(); await page.runIdle();
  assert.deepEqual(page.asked.filter(path => path.startsWith('item ')), ['item one'], 'nor for the series of the season');
});
test('Elsewhere: a late failure of the user before does not throw away what the next user is waiting for', async t => {
  const seasons = { 1: [NETFLIX], 2: [NETFLIX] }, answers = [];
  const h = seasonHarness(t, { seasons, answer: (path, answer) => { if (!path.includes('/season/') && !path.endsWith('/tmdb/tv/9')) return answer(path); const reply = deferred(); answers.push([reply, () => answer(path)]); return reply.promise; } });
  await h.runIdle(); assert.equal(answers.length, 1); const [[old]] = answers;
  h.switchUser(); h.placeAgain(); await h.runIdle(); assert.equal(answers.length, 2, 'the next user\'s own');
  old.reject(new Error('another user signed in')); await h.runIdle();
  h.document.querySelector('.streaming-lookup-container').remove(); h.placeAgain(); await h.runIdle();
  assert.equal(answers.length, 2, 'still the one on its way');
});
test('Elsewhere shows the series\' providers when TMDB cannot be asked about its seasons', async t => {
  const h = seasonHarness(t, { seasons: { 1: [HULU], 2: [HULU] }, answer: (path, answer) => path.includes('/season/') || path.endsWith('/tmdb/tv/9') ? Promise.reject(new Error('HTTP 503')) : answer(path) });
  await h.runIdle(); assert.deepEqual(h.services(), ['Netflix']);
});

// ── Media info chips ──────────────────────────────────────────────────────
test('DETAILS-PROVIDERS-001 the watch-progress toggle changes the clicked chip, not another view\'s', async t => {
  const h = createHarness({ html: '<div id="hidden" class="hide"></div><div id="visible"></div>', globals: { requestAnimationFrame: fn => { fn(); return 1; } },
    JE: { currentSettings: {}, t: key => key, saveUserSettings: async () => {}, core: { api: { plugin: async () => ({ progress: 50, totalPlaybackTicks: 600000000, totalRuntimeTicks: 1200000000 }) } } } });
  t.after(() => h.close());
  h.load('enhanced/itemdetails/features-details-media-info.js');
  const api = h.JE.internals.features;
  const crafted = 'id"] , body [x="';
  for (const id of ['hidden', 'visible']) api.displayWatchProgress(crafted, h.document.getElementById(id));
  await flush();
  const [hiddenChip, visibleChip] = h.document.querySelectorAll('.mediaInfoItem-watchProgress');
  visibleChip.click();
  assert.equal(visibleChip.querySelector('.mediaInfoItem-watchProgress-value').dataset.type, 'time');
  assert.equal(hiddenChip.querySelector('.mediaInfoItem-watchProgress-value').dataset.type, 'percentage');
});
test('media info: a non-numeric upstream progress or size is never markup', async t => {
  const h = createHarness({ html: '<div id="info"></div>', globals: { requestAnimationFrame: fn => { fn(); return 1; } },
    JE: { currentSettings: {}, t: key => key, core: { api: { plugin: async () => ({ progress: '<img src=x onerror=alert(1)>', size: '<b>9</b>' }) } } } });
  t.after(() => h.close());
  h.load('enhanced/itemdetails/features-details-media-info.js');
  const info = h.document.getElementById('info');
  h.JE.internals.features.displayWatchProgress('item', info);
  h.JE.internals.features.displayItemSize('item', info);
  await flush();
  assert.equal(info.querySelector('img[src="x"], b'), null);
  assert.match(info.textContent, /0%/);
  assert.match(info.textContent, /save -/);
});

// ── Details page dispatcher: hide button ─────────────────────────────────
test('details page: the Hide button offers hiding the whole show on an episode, with the item metadata', async t => {
  const views = [], debounced = {}, hidden = [], confirms = [];
  const items = { ep: { Id: 'ep', Type: 'Episode', SeriesId: 'show', SeriesName: 'Show', ParentIndexNumber: 2, IndexNumber: 5, ProviderIds: { Tmdb: '55' } },
    show: { Id: 'show', Type: 'Series', ProviderIds: { Tmdb: '99' } } };
  const h = createHarness({ url: 'http://jellyfin.test/web/index.html#!/details?id=ep',
    html: '<div id="itemDetailPage"><h1 class="itemName">Pilot</h1><div class="itemMiscInfo itemMiscInfo-primary"><div class="mediaInfoItem">2020</div></div><div class="detailButtons"><button class="btnMoreCommands"></button></div></div>',
    apiClient: { getItem: async (_user, id) => items[id] },
    JE: { t: key => key, currentSettings: {}, pluginConfig: {},
      hiddenContent: { getSettings: () => ({ enabled: true, showHideButtons: true }), isHidden: () => false, unhideItem() {},
        hideItem: item => hidden.push(item), confirmAndHide: (item, done, options) => confirms.push({ item, done, options }) },
      helpers: { debounce: (fn, wait) => { debounced[wait] = fn; return () => {}; }, onBodyMutation() {}, onViewPage() {} },
      core: { navigation: { onViewPage: fn => views.push(fn), onNavigate() {} } } } });
  t.after(() => h.close());
  h.load('enhanced/itemdetails/features-details-page.js');
  debounced[100](); await flush(); // type lookup, then the re-run places the button
  const button = h.document.querySelector('.je-detail-hide-btn');
  assert.ok(button);
  assert.equal(button.nextElementSibling.className, 'btnMoreCommands', 'the overflow menu stays last');
  button.click(); await flush();
  assert.deepEqual(plain(confirms[0].item), { itemId: 'ep', name: 'Pilot', type: 'Episode', tmdbId: '55', seriesId: 'show', seriesName: 'Show', seasonNumber: 2, episodeNumber: 5 });
  assert.equal(confirms[0].options.showEpisodeChoice, true);
  await confirms[0].options.onChooseShow();
  assert.deepEqual(plain(hidden), [{ itemId: 'show', name: 'Show', type: 'Series', tmdbId: '99', posterPath: '' }]);
  assert.ok(button.classList.contains('je-already-hidden'));
});

// ── Arr links ─────────────────────────────────────────────────────────────
function arrHarness(t, { admin = true, plugin, config = {}, session, links = ['https://www.themoviedb.org/movie/603'], item = { Id: 'film', Type: 'Movie', Name: 'Film', ProviderIds: { Tmdb: '603' } } } = {}) {
  let observe; const items = [];
  const h = createHarness({ url: 'http://jellyfin.test/web/index.html#!/details?id=film',
    html: `<div id="itemDetailPage"><div class="itemExternalLinks">${links.map(link => `<a href="${link}">Link</a>`).join(', ')}</div></div>`,
    apiClient: { getItem: async (_user, id) => { items.push(id); return item; }, serverAddress: () => 'http://jellyfin.test' },
    JE: { session, t: englishT, pluginConfig: { ArrLinksEnabled: true, ShowArrLinksAsText: true, ...config }, toast() {},
      cdn: { selfhst: path => `/cdn/${path}` }, core: { api: { plugin } },
      helpers: { isAdmin: () => admin, onViewPage(fn, options) { if (options?.immediate) fn(); return () => {}; },
        onBodyMutation: (_name, fn) => { observe = fn; return { unsubscribe() {} }; } } } });
  t.after(() => h.close());
  h.load('arr/arr-links.js');
  return { ...h, items, async scan() { observe?.(); /* nothing looks on for people who are no administrators */ await new Promise(done => h.window.setTimeout(done, 120)); await flush(); } };
}
test('arr links: one Radarr match is a plain link, several are a dropdown; non-admins get nothing', async t => {
  const one = arrHarness(t, { config: { RadarrInstances: [{ Name: 'Main', Url: 'http://radarr.lan/', Enabled: true }] },
    plugin: async path => { assert.equal(path, '/arr/movie-instances?tmdbId=603'); return { matches: [{ instanceName: 'Main', instanceUrl: 'http://radarr.lan/', hasFile: true, sizeOnDisk: 2147483648 }], errors: [] }; } });
  await one.JE.initializeArrLinksScript(); await one.scan();
  const link = one.document.querySelector('.arr-link');
  assert.equal(link.href, 'http://radarr.lan/movie/603');
  assert.equal(link.title, 'Main\nDownloaded\n2.0 GB');
  const many = arrHarness(t, { config: { RadarrInstances: [{ Name: 'A', Url: 'http://a/' }, { Name: 'B', Url: 'http://b/' }] },
    plugin: async () => ({ matches: [{ instanceName: 'A', instanceUrl: 'http://a', hasFile: true }, { instanceName: 'B', instanceUrl: 'http://b', hasFile: false }] }) });
  await many.JE.initializeArrLinksScript(); await many.scan();
  assert.deepEqual([...many.document.querySelectorAll('.arr-dropdown-item')].map(a => [a.href, a.textContent]), [['http://a/movie/603', 'ADownloaded'], ['http://b/movie/603', 'BMissing']]);
  const glyph = [...many.document.querySelectorAll('span')].find(node => node.textContent === '▾');
  assert.equal(glyph.style.fontFamily, 'sans-serif', 'not in Jellyfin\'s web fonts: it names a family of its own');
  const user = arrHarness(t, { admin: false, config: { RadarrUrl: 'http://radarr' }, plugin: async () => { throw new Error('not admin'); } });
  await user.JE.initializeArrLinksScript();
  assert.equal(user.document.querySelector('.arr-link'), null);
});
const title = (Type, ProviderIds) => ({ Id: 'film', Type, Name: 'Title', ProviderIds });
const everyArr = { SonarrInstances: [{ Name: 'Shows', Url: 'http://sonarr' }], RadarrInstances: [{ Name: 'Films', Url: 'http://radarr' }], BazarrUrl: 'http://bazarr' };
for (const [what, item, links, wanted, asked] of [
  ['a series with a TheTVDB link', title('Series', { Tvdb: '81189' }), ['https://thetvdb.com/?tab=series&id=81189'], ['http://sonarr/series/title', 'http://bazarr/series/'], ['/arr/series-slugs?tvdbId=81189']],
  ['a series with an IMDb link', title('Series', { Imdb: 'tt1' }), ['https://www.imdb.com/title/tt1'], ['http://bazarr/series/'], []],
  ['a film with an IMDb link', title('Movie', { Imdb: 'tt2' }), ['https://www.imdb.com/title/tt2'], ['http://bazarr/movies/'], []],
  ['a film with a TMDB number, an IMDb link', title('Movie', { Imdb: 'tt2', Tmdb: '603' }), ['https://www.imdb.com/title/tt2'], ['http://radarr/movie/603', 'http://bazarr/movies/'], ['/arr/movie-instances?tmdbId=603']],
  // The server refuses to look for such a number, which was shown as a failure of Radarr or Sonarr.
  ['a film with an IMDb link, its IMDb number typed in as TMDB\'s,', title('Movie', { Imdb: 'tt2', Tmdb: 'tt2' }), ['https://www.imdb.com/title/tt2'], ['http://bazarr/movies/'], []],
  ['a series with an IMDb link, its IMDb number typed in as TheTVDB\'s,', title('Series', { Imdb: 'tt1', Tvdb: 'tt1' }), ['https://www.imdb.com/title/tt1'], ['http://bazarr/series/'], []]
]) test(`arr links: ${what} and none to TMDB has those that need no TMDB number`, async t => {
  const paths = [], h = arrHarness(t, { config: everyArr, item, links, plugin: async path => {
    paths.push(path);
    return { matches: [path.includes('tvdbId') ? { instanceName: 'Shows', instanceUrl: 'http://sonarr', titleSlug: 'title' } : { instanceName: 'Films', instanceUrl: 'http://radarr', hasFile: true }] };
  } });
  await h.JE.initializeArrLinksScript(); await h.scan(); await h.scan();
  assert.deepEqual([...h.document.querySelectorAll('.arr-link')].map(link => link.href), wanted);
  assert.deepEqual(paths, asked);
});
test('arr links: nothing is asked for a title without any link, for one with tag links alone, or for people who are no administrators', async t => {
  for (const [admin, links] of [[true, []], [false, ['https://thetvdb.com/?tab=series&id=81189']]]) {
    const h = arrHarness(t, { admin, links, config: everyArr, item: title('Series', { Tvdb: '81189' }), plugin: async path => assert.fail(path) });
    if (!links.length) h.document.querySelector('.itemExternalLinks').innerHTML = '<a class="arr-tag-link" href="#/list?tag=anime">anime</a>';
    await h.JE.initializeArrLinksScript(); await h.scan();
    if (!links.length) { h.document.querySelector('.itemExternalLinks').replaceChildren(); await h.scan(); }
    assert.deepEqual(h.items, []);
    assert.equal(h.document.querySelector('.arr-link'), null);
  }
});
test('arr links: a browser before Chrome 88 has them too, once', async t => {
  const h = arrHarness(t, { config: { RadarrInstances: [{ Name: 'Main', Url: 'http://radarr.lan/', Enabled: true }] }, plugin: async () => ({ matches: [{ instanceName: 'Main', instanceUrl: 'http://radarr.lan/', hasFile: true }] }) });
  withoutIs(t, h);
  await h.JE.initializeArrLinksScript(); await h.scan(); await h.scan();
  assert.deepEqual([...h.document.querySelectorAll('.arr-link')].map(link => link.href), ['http://radarr.lan/movie/603']);
});
test('DETAILS-PROVIDERS-016 an admin lookup in flight across an account switch appends no links', async t => {
  const pending = deferred(); const { session, switchUser } = sessionStub();
  const h = arrHarness(t, { session, config: { RadarrInstances: [{ Name: 'Main', Url: 'http://radarr.lan' }] }, plugin: () => pending.promise });
  await h.JE.initializeArrLinksScript(); await h.scan();
  switchUser();
  pending.resolve({ matches: [{ instanceName: 'Main', instanceUrl: 'http://radarr.lan', hasFile: true }] });
  await flush();
  assert.equal(h.document.querySelector('.arr-link'), null);
});
test('arr links: the tooltips and badges are in another language at once', async t => {
  const { live, change } = liveFixture(); let language = 'en';
  const h = arrHarness(t, { config: { RadarrInstances: [{ Name: 'A', Url: 'http://a/' }, { Name: 'B', Url: 'http://b/' }] },
    plugin: async () => ({ matches: [{ instanceName: 'A', instanceUrl: 'http://a', hasFile: true }, { instanceName: 'B', instanceUrl: 'http://b', hasFile: false }] }) });
  h.JE.live = live; h.JE.t = (key, params) => `${language}:${key}${params ? `:${Object.values(params)}` : ''}`;
  h.load('arr/arr-links.js');
  await h.JE.initializeArrLinksScript(); await h.scan();
  const shown = () => [h.document.querySelector('.arr-dropdown > .arr-link').title, ...[...h.document.querySelectorAll('.arr-badge')].map(badge => badge.textContent)];
  assert.deepEqual(shown(), ['en:arr_links_instances:Radarr,2', 'en:arr_search_has_file', 'en:arr_links_missing']);
  language = 'de'; change({ words: true }); await flush();
  assert.deepEqual(shown(), ['de:arr_links_instances:Radarr,2', 'de:arr_search_has_file', 'de:arr_links_missing']);
  assert.equal(h.document.querySelectorAll('.arr-dropdown').length, 1);
});
test('arr links: instance errors toast once, escaped', async t => {
  const toasts = [];
  const h = arrHarness(t, { config: { RadarrInstances: [{ Name: 'Main', Url: 'http://radarr.lan' }] },
    plugin: async () => ({ matches: [], errors: [{ instanceName: '<b>Main</b>', reason: 'HTTP 401' }] }) });
  h.JE.toast = message => toasts.push(message);
  await h.JE.initializeArrLinksScript(); await h.scan();
  assert.deepEqual(toasts, ['⚠ Radarr instance "&lt;b&gt;Main&lt;/b&gt;" failed: HTTP 401']);
});

test('arr links: the address mapped to the Jellyfin address in use replaces the configured one', async t => {
  const linkFor = async urlMappings => {
    const h = arrHarness(t, { config: { RadarrInstances: [{ Name: 'Main', Url: 'http://radarr.lan/' }] },
      plugin: async () => ({ matches: [{ instanceName: 'Main', instanceUrl: 'http://radarr.lan/', urlMappings, hasFile: true }] }) });
    await h.JE.initializeArrLinksScript(); await h.scan();
    return h.document.querySelector('.arr-link').href;
  };
  assert.equal(await linkFor('http://other.test|https://other.example\n  HTTP://Jellyfin.test// | https://public.example/radarr/ '), 'https://public.example/radarr/movie/603');
  assert.equal(await linkFor('http://other.test|https://other.example'), 'http://radarr.lan/movie/603', 'no line for this address');
  assert.equal(await linkFor('http://jellyfin.test|https://a.example|https://b.example\nhttp://jellyfin.test|'), 'http://radarr.lan/movie/603', 'a line that is not a pair is no mapping');
});

// ── Arr tag links ─────────────────────────────────────────────────────────
function tagHarness(t, getItem) {
  let view;
  const h = createHarness({ url: 'http://jellyfin.test/web/index.html#!/details?id=a', html: '<div id="itemDetailPage"><div class="itemExternalLinks"></div></div>',
    JE: { pluginConfig: { ArrTagsShowAsLinks: true, ArrTagsLinksHideFilter: 'hidden' }, t: key => key, icon: () => '<i></i>', IconName: { TAG: 'tag' },
      helpers: { getItemCached: getItem, debounce: fn => fn, onBodyMutation() {} },
      core: { lifecycle: { register: () => ({ track: value => value }) }, navigation: { onNavigate() {}, onViewPage: fn => { view = fn; } } } } });
  t.after(() => h.close());
  h.load('arr/arr-tag-links.js');
  return { ...h, async check() { view(); await flush(); }, links: () => [...h.document.querySelectorAll('.arr-tag-link')].map(a => [a.dataset.itemId, a.textContent]) };
}
test('DETAILS-PROVIDERS-010 tag links return when Jellyfin re-renders the row for the same item', async t => {
  let lookups = 0;
  const h = tagHarness(t, async () => { lookups++; return { Tags: ['JE Arr Tag: anime', 'JE Arr Tag: hidden', 'Other'] }; });
  await h.JE.initializeArrTagLinksScript(); await h.check();
  assert.deepEqual(h.links(), [['a', 'JE Arr Tag: anime']]);
  assert.match(h.document.querySelector('.arr-tag-link').getAttribute('href'), /^#!\/list\.html\?type=tag&tag=JE%20Arr%20Tag%3A%20anime&serverId=server-a$/);
  await h.check();
  assert.equal(h.links().length, 1, 'no duplicate on a repeat scan');
  h.document.querySelector('.itemExternalLinks').replaceChildren();
  await h.check();
  assert.deepEqual(h.links(), [['a', 'JE Arr Tag: anime']]);
  assert.equal(lookups, 2);
});
test('DETAILS-PROVIDERS-010 a pending tag lookup cannot decorate the next item; the dropped scan runs after it', async t => {
  const first = deferred();
  const h = tagHarness(t, id => id === 'a' ? first.promise : Promise.resolve({ Tags: ['JE Arr Tag: b-tag'] }));
  await h.JE.initializeArrTagLinksScript(); await h.check();
  h.window.history.replaceState({}, '', '#!/details?id=b');
  await h.check(); // dropped while a's lookup runs
  first.resolve({ Tags: ['JE Arr Tag: a-tag'] }); await flush();
  assert.deepEqual(h.links(), [['b', 'JE Arr Tag: b-tag']]);
});

// ── Letterboxd ────────────────────────────────────────────────────────────
test('DETAILS-PROVIDERS-011 a Letterboxd scan dropped while a stale lookup ran is retried for the current item', async t => {
  const idle = [], first = deferred();
  let show;
  const h = createHarness({ url: 'http://jellyfin.test/web/#!/details?id=one', html: '<div id="itemDetailPage"><div class="itemExternalLinks"></div></div>', globals: { requestIdleCallback: fn => idle.push(fn) },
    JE: { pluginConfig: { LetterboxdEnabled: true, ShowLetterboxdLinkAsText: true }, cdn: { selfhst: path => `/cdn/${path}` },
      helpers: { getItemCached: id => id === 'one' ? first.promise : Promise.resolve({ Type: 'Movie', ProviderIds: { Imdb: 'tt2' } }),
        onBodyMutation: () => ({ unsubscribe() {} }), onViewPage: fn => { show = fn; fn(); } } } });
  t.after(() => h.close());
  h.load('others/letterboxd-links.js'); await h.JE.initializeLetterboxdLinksScript(); await flush(); // item one's lookup is now pending
  // Jellyfin shows item two in the same view; its scan arrives while one's lookup runs.
  h.window.history.replaceState({}, '', '#!/details?id=two');
  show(); await flush();
  first.resolve({ Type: 'Movie', ProviderIds: { Imdb: 'tt1' } }); await flush();
  assert.equal(h.document.querySelector('.letterboxd-link'), null, 'the stale answer adds nothing');
  assert.equal(idle.length, 1, 'the dropped scan is scheduled again');
  idle.shift()(); await flush();
  assert.equal(h.document.querySelector('.letterboxd-link').href, 'https://letterboxd.com/imdb/tt2');
});

// ── Colored ratings ───────────────────────────────────────────────────────
test('colored ratings normalize official ratings and decorate the details rating box', async t => {
  const h = createHarness({ html: '<div class="mediaInfoOfficialRating">DE-12</div><div class="mediaInfoOfficialRating" title="kept">Not Rated</div>',
    JE: { t: englishT, pluginConfig: { ColoredRatingsEnabled: true }, cdn: { url: (source, file) => `/cdn/${source}/${file}` }, helpers: { onBodyMutation: () => ({ unsubscribe() {} }) } } });
  t.after(() => h.close());
  h.load('extras/colored-ratings.js');
  const normalize = h.JE.normalizeOfficialRating;
  assert.deepEqual(['fsk 16', ' PG-13 ', 'unrated', 'constructor', ''].map(normalize), ['FSK-16', 'PG-13', 'NR', 'constructor', '']);
  h.JE.initializeColoredRatings();
  const [fsk, nr] = h.document.querySelectorAll('.mediaInfoOfficialRating');
  assert.equal(h.document.getElementById('jellyfin-ratings-style').getAttribute('href'), '/cdn/je-css/ratings.css');
  assert.deepEqual([fsk.getAttribute('rating'), fsk.textContent, fsk.getAttribute('aria-label'), fsk.title], ['FSK-12', 'FSK-12', 'Content rated FSK-12', 'Rating: FSK-12']);
  assert.deepEqual([nr.getAttribute('rating'), nr.textContent, nr.title], ['NR', 'Not Rated', 'kept']);
  assert.equal(typeof h.JE.pauseRatingsPolling, 'function');
  h.JE.resumeRatingsPolling();
});
test('colored ratings keep following the page after an unload the viewer cancelled', async t => {
  const stopped = [];
  const h = createHarness({ html: '<div class="mediaInfoOfficialRating">PG</div>',
    JE: { t: englishT, pluginConfig: { ColoredRatingsEnabled: true }, cdn: { url: (source, file) => `/cdn/${source}/${file}` },
      helpers: { onBodyMutation: () => ({ unsubscribe() { stopped.push('observer'); } }), onNavigate: () => () => stopped.push('navigation') } } });
  t.after(() => h.close());
  h.load('extras/colored-ratings.js');
  h.JE.initializeColoredRatings();
  h.window.dispatchEvent(new h.window.Event('beforeunload', { cancelable: true }));
  assert.deepEqual(stopped, []);
});
test('colored ratings still load in the poster-parity sandbox (minimal VM globals)', () => {
  const JE = { pluginConfig: {}, cdn: { url: (a, b) => `cdn/${a}/${b}` }, helpers: {} };
  const context = { console: { log() {}, warn() {}, error() {} }, JellyfinEnhanced: JE,
    document: { visibilityState: 'visible', addEventListener() {}, getElementById: () => null, querySelectorAll: () => [] },
    MutationObserver: class { observe() {} disconnect() {} }, setTimeout, clearTimeout, WeakSet, Map, Set, Object, String, RegExp, Boolean, addEventListener() {} };
  context.window = context;
  vm.createContext(context);
  const source = readFileSync(resolve(jsRoot, 'extras/colored-ratings.js'), 'utf8');
  // As web-expected.mjs does: the shared modules other scripts publish in the bundle (canopy K1b).
  provideSharedRuntime(code => vm.runInContext(code, context), source, 'extras/colored-ratings.js');
  vm.runInContext(source, context, { filename: 'colored-ratings.js' });
  assert.equal(JE.normalizeOfficialRating('FSK 0'), 'FSK-0');
});

// ── Random button ─────────────────────────────────────────────────────────
test('DETAILS-PROVIDERS-015 a random pick made for the previous account is not opened', async t => {
  const pending = deferred(), toasts = [], { session, switchUser } = sessionStub();
  const h = createHarness({ html: '<div id="tray"></div>', apiClient: { ajax: () => pending.promise },
    JE: { core: everyPageCore(), session, currentSettings: { randomButtonEnabled: true, randomIncludeMovies: true }, t: key => key, toast: text => toasts.push(text), icon: () => '!', IconName: { ERROR: 'e' }, escapeHtml, helpers: {} } });
  t.after(() => h.close());
  h.JE.helpers.getHeaderButtonTray = () => h.document.getElementById('tray');
  h.load('enhanced/features-random-button.js'); h.JE.addRandomButton();
  h.document.getElementById('randomItemButton').click();
  switchUser();
  pending.resolve({ Items: [{ Id: 'old-account-item', Type: 'Movie' }] }); await flush();
  assert.doesNotMatch(h.window.location.hash, /old-account-item/);
  assert.deepEqual(toasts, []);
});
test('DETAILS-PROVIDERS-015 a random pick that fails for the previous account says nothing to the next', async t => {
  const pending = deferred(), toasts = [], { session, switchUser } = sessionStub();
  const h = createHarness({ html: '<div id="tray"></div>', apiClient: { ajax: () => pending.promise },
    JE: { core: everyPageCore(), session, currentSettings: { randomButtonEnabled: true, randomIncludeMovies: true }, t: key => key, toast: text => toasts.push(text), icon: () => '!', IconName: { ERROR: 'e' }, escapeHtml, helpers: {} } });
  t.after(() => h.close());
  h.JE.helpers.getHeaderButtonTray = () => h.document.getElementById('tray');
  h.expectConsoleError(/Error fetching random item/);
  h.load('enhanced/features-random-button.js'); h.JE.addRandomButton();
  h.document.getElementById('randomItemButton').click();
  switchUser();
  pending.reject(new Error('offline')); await flush();
  assert.deepEqual(toasts, []);
});
test('random button: a failure toast shows the error message as text', async t => {
  const toasts = [];
  const h = createHarness({ html: '<div id="tray"></div>', apiClient: { ajax: async () => { throw new Error('<img src=x onerror=alert(1)>'); } },
    JE: { core: everyPageCore(), currentSettings: { randomButtonEnabled: true, randomIncludeShows: true }, t: key => key, toast: text => toasts.push(text), icon: () => '!', IconName: { ERROR: 'e' }, escapeHtml, helpers: {} } });
  t.after(() => h.close());
  h.expectConsoleError(/Error fetching random item/);
  h.JE.helpers.getHeaderButtonTray = () => h.document.getElementById('tray');
  h.load('enhanced/features-random-button.js'); h.JE.addRandomButton();
  h.document.getElementById('randomItemButton').click(); await flush();
  assert.deepEqual(toasts, ['! &lt;img src=x onerror=alert(1)&gt;']);
});



// Independent-review remediation: exercise public controls in emitted scripts.
function dispatcherHarness(t,getItem){
 const debounced={},confirms=[],hidden=[];const stub=sessionStub();
 let user='user-a',token='token-a';
 const h=createHarness({url:'http://jellyfin.test/web/index.html#!/details?id=ep',
 html:'<div id="itemDetailPage"><h1 class="itemName">Pilot</h1><div class="itemMiscInfo itemMiscInfo-primary"><div class="mediaInfoItem">2020</div></div><div class="detailButtons"><button class="btnMoreCommands"></button></div></div>',
 apiClient:{getCurrentUserId:()=>user,accessToken:()=>token,getItem},
 JE:{session:stub.session,t:k=>k,currentSettings:{},pluginConfig:{},
 hiddenContent:{getSettings:()=>({enabled:true,showHideButtons:true}),isHidden:()=>false,unhideItem(){},hideItem:item=>hidden.push(item),confirmAndHide:(item,done,options)=>confirms.push({item,done,options})},
 helpers:{debounce:(fn,wait)=>{debounced[wait]=fn;return()=>{};},onBodyMutation(){},onViewPage(){}},
 core:{navigation:{onViewPage(){},onNavigate(){}}}}});
 t.after(()=>h.close());h.load('enhanced/itemdetails/features-details-page.js');
 return {...h,confirms,hidden,scan:()=>debounced[100](),change(){user='user-b';stub.switchUser();},changeToken(){token='token-b';}};
}
const episode={Id:'ep',Type:'Episode',SeriesId:'show',SeriesName:'Show',ProviderIds:{Tmdb:'55'}};
for(const value of [null,{Id:'ep'}])test('R2 providers: absent item metadata does not self-retry ('+JSON.stringify(value)+')',async t=>{
 let calls=0,reply=value;const cap=deferred();
 const h=dispatcherHarness(t,async()=>++calls>=8?cap.promise:reply);h.scan();await flush();
 assert.equal(calls,1,'one lifecycle trigger makes one lookup');
 reply=episode;h.scan();await flush();assert.equal(calls,2);assert.ok(h.document.querySelector('.je-detail-hide-btn'),'later lifecycle trigger can recover');
});
// Jellyfin's page of a season or an episode has the show, or the show and the season, in the big line above the title's own.
for(const [type,above,own,item,wanted] of [
 ['a season','Show','The Fall',{Type:'Season',Name:'The Fall'},'The Fall'],
 ['an episode','Show - Season 2','5. Pilot',{Type:'Episode',Name:'Pilot'},'Pilot'],
 ['a season that cannot be read','Show','The Fall',null,'The Fall']
])test(`the Hide button on the page of ${type} puts its own name on the list, not that of the show`,async t=>{
 const known={Id:'ep',SeriesId:'show',SeriesName:'Show',ProviderIds:{},...item??{Type:'Season'}};let calls=0;
 const h=dispatcherHarness(t,async()=>{if(++calls>1&&!item)throw new Error('away');return known;});
 h.document.querySelector('h1').outerHTML=`<h1 class="parentName">${above}</h1><h3 class="itemName infoText subtitle">${own}</h3>`;
 h.scan();await flush();h.document.querySelector('.je-detail-hide-btn').click();await flush();
 assert.equal(h.confirms.length,1);assert.equal(h.confirms[0].item.name,wanted);
});
// Undo in the message, or Unhide on the Hidden Content page, while another page is shown; then Back: Jellyfin shows the page it kept.
test('the Hide button of a kept page says what the list says now, after a change on another page',async t=>{
 const h=dispatcherHarness(t,async()=>episode);let hidden=true;h.JE.hiddenContent.isHidden=()=>hidden;h.scan();await flush();
 const button=h.document.querySelector('.je-detail-hide-btn'),page=h.document.getElementById('itemDetailPage'),says=()=>button.classList.contains('je-already-hidden');
 assert.equal(says(),true);
 for(const now of [false,true]){
  page.classList.add('hide');h.window.location.hash='#!/home';hidden=now;h.window.dispatchEvent(new h.window.Event('je-hidden-content-changed'));await flush();
  page.classList.remove('hide');h.window.location.hash='#!/details?id=ep';h.scan();await flush();
  assert.equal(h.document.querySelector('.je-detail-hide-btn'),button);assert.equal(says(),now);
 }
});
test('R2 providers: a Hide click awaiting metadata cannot open a dialog under the incoming account',async t=>{
 const pending=deferred();let calls=0;const h=dispatcherHarness(t,async()=>++calls===1?episode:pending.promise);
 h.scan();await flush();h.document.querySelector('.je-detail-hide-btn').click();await flush();h.change();pending.resolve(episode);await flush();
 assert.deepEqual(h.confirms,[]);assert.deepEqual(h.hidden,[]);
});
test('R2 providers: delayed episode choice cannot hide a show under the incoming account',async t=>{
 const pending=deferred();const h=dispatcherHarness(t,async(_u,id)=>id==='show'?pending.promise:episode);
 h.scan();await flush();h.document.querySelector('.je-detail-hide-btn').click();await flush();assert.equal(h.confirms.length,1);
 const choice=h.confirms[0].options.onChooseShow();await flush();h.change();pending.resolve({Id:'show',Type:'Series',ProviderIds:{Tmdb:'99'}});await choice;
 assert.deepEqual(h.hidden,[]);
});
test('R2 providers: a silently replaced token cannot reuse an old Hide button',async t=>{
 let calls=0;const h=dispatcherHarness(t,async()=>{calls++;return episode;});h.scan();await flush();const before=calls;
 h.changeToken();h.document.querySelector('.je-detail-hide-btn').click();await flush();assert.equal(calls,before);assert.deepEqual(h.confirms,[]);
});
test('R2 providers: DDD failed POST retains its draft and acknowledged picks until retry succeeds',async t=>{
 const h=dddHarness(t,{triggers:()=>({Triggers:[1]})});await h.show();await flush();
 h.load('enhanced/config.js');h.JE.userConfig={settings:{},shortcuts:{Shortcuts:[]}};h.JE.currentSettings=h.JE.loadSettings();
 let fail=true;const stored={Triggers:[1]},posts=[],toasts=[];h.JE.toast=words=>{toasts.push(words);};
 h.window.ApiClient.ajax=async req=>{if(req.type!=='POST')return stored;posts.push(JSON.parse(req.data));if(fail)throw Error('storage error');stored.Triggers=JSON.parse(req.data).Triggers;return {};};
 const swap=()=>{for(const box of h.document.querySelectorAll('.je-ddd-row input')){box.checked=!box.checked;box.dispatchEvent(new h.window.Event('change'));}};
 await h.openPicker();swap();h.document.querySelector('.je-ddd-save').click();await flush();
 assert.equal(h.document.querySelector('.je-ddd-modal'),null);assert.match(toasts.join(),/Could not save/);assert.deepEqual(stored.Triggers,[1]);
 assert.equal(h.document.querySelector('.je-ddd-sum').textContent,'ddd_summary_mine:{"hits":1,"total":1}');assert.match(h.document.querySelector('.je-ddd-chip').textContent,/Dog dies/);
 await h.openPicker();assert.deepEqual(h.checked(),[true,false],'the picks are there still');
 fail=false;h.document.querySelector('.je-ddd-save').click();await flush();
 assert.equal(h.document.querySelector('.je-ddd-modal'),null);assert.deepEqual(stored.Triggers,[2]);assert.equal(posts.length,2);assert.match(h.document.querySelector('.je-ddd-chip').textContent,/Spiders/);
});
test('R2 providers: Elsewhere requires a successful settings read before anything is saved over it',async t=>{
 // {}: what the page has when it could not read the settings.
 const h=elsewhereHarness(t,{elsewhere:{}});await h.runIdle();const load=deferred();h.window.ApiClient.ajax=()=>load.promise;
 h.document.querySelector('.elsewhere-settings-button').click();await flush();const modal=h.document.getElementById('streaming-settings-modal');
 assert.equal(modal.querySelector('#save-settings'),null);load.reject(Error('offline'));await flush();assert.equal(modal.querySelector('#save-settings'),null);assert.match(modal.textContent,/could not be loaded/);
 h.window.ApiClient.ajax=async()=>({Region:'US',Regions:[],Services:['Hulu'],SeasonProviders:false,Future:{keep:'exact'}});
 [...modal.querySelectorAll('button')].find(b=>b.textContent==='Retry').click();await flush();
 assert.equal(modal.querySelector('#region-select').value,'US');modal.querySelector('#save-settings').click();await flush();
 assert.equal(h.saved.length,1);assert.equal(h.saved[0][1].Future.keep,'exact');
});
test('R2 providers: a stale Elsewhere read cannot reopen a form after incoming data',async t=>{
 const h=elsewhereHarness(t);await h.runIdle();const load=deferred();h.window.ApiClient.ajax=()=>load.promise;
 h.document.querySelector('.elsewhere-settings-button').click();await flush();
 h.JE.userConfig.elsewhere={Region:'US',Services:[],Regions:[],SeasonProviders:false};h.document.dispatchEvent(new h.window.CustomEvent('je:user-data-loaded'));
 load.resolve({Region:'GB',Services:['Netflix'],Regions:[],SeasonProviders:true});await flush();
 const modal=h.document.getElementById('streaming-settings-modal');assert.equal(modal.style.display,'none');assert.equal(modal.querySelector('#save-settings'),null);assert.deepEqual(h.saved,[]);
});
test('R2 providers: incoming Elsewhere preferences rebuild the already mounted provider panel',async t=>{
 const provider=name=>({provider_id:1,provider_name:name,logo_path:'/x.png'});
 const h=elsewhereHarness(t,{watch:{results:{GB:{link:'https://example.test/gb',flatrate:[provider('Netflix')]},US:{link:'https://example.test/us',flatrate:[provider('Hulu')]}}}});
 await h.runIdle();assert.match(h.document.querySelector('.streaming-lookup-container').textContent,/Netflix/);
 h.switchUser();assert.equal(h.document.querySelector('.streaming-lookup-container'),null);
 h.JE.userConfig.elsewhere={Region:'US',Services:['Hulu'],Regions:[],SeasonProviders:false};h.document.dispatchEvent(new h.window.CustomEvent('je:user-data-loaded'));await h.runIdle();
 const current=h.document.querySelector('.streaming-lookup-container');assert.match(current.textContent,/Hulu/);assert.doesNotMatch(current.textContent,/Netflix/);
});
test('R2 providers: failed Elsewhere POST preserves saved preferences and allows a retry',async t=>{
 const h=elsewhereHarness(t);await h.runIdle();h.load('enhanced/config.js');h.JE.currentSettings=h.JE.loadSettings();const stored={...h.JE.userConfig.elsewhere};let fail=true;
 h.window.ApiClient.ajax=async req=>{if(req.type!=='POST')return stored;if(fail)throw Error('storage error');Object.assign(stored,JSON.parse(req.data));return {};};
 const modal=h.document.getElementById('streaming-settings-modal'),open=async()=>{h.document.querySelector('.elsewhere-settings-button').click();await flush();};
 await open();modal.querySelector('#region-select').value='US';modal.querySelector('#save-settings').click();await flush();
 assert.equal(modal.style.display,'none');assert.match(h.toasts.join(),/Could not save/);assert.equal(stored.Region,'GB');assert.equal(h.JE.userConfig.elsewhere.Region,'GB');
 await open();assert.equal(modal.querySelector('#region-select').value,'US','the choice is there still');
 fail=false;modal.querySelector('#save-settings').click();await flush();assert.equal(stored.Region,'US');assert.equal(h.JE.userConfig.elsewhere.Region,'US');assert.equal(modal.style.display,'none');
});
function renderedReviewHarness(t,extra={}){
 const stub=sessionStub();let guarded=false;
 const h=detailsHarness(t,{getItem:async(_u,id)=>movie(id,id==='one'?'7':'8'),
 JE:{session:stub.session,pluginConfig:{ShowUserReviews:true,SpoilerBlurEnabled:true},spoilerBlur:{whenLoaded:async()=>{},isLoadOk:()=>true,getUserPrefs:()=>({HideReviews:true}),isMovieInScope:async()=>guarded},
 core:{api:{plugin:async path=>({reviews:[{userId:'x',userName:'Reviewer',content:'Review of '+path}]}),fetch:async()=>({results:[]})}},...extra}});
 h.load('elsewhere/reviews.js');h.JE.initializeReviewsScript();
 return {...h,switchUser:stub.switchUser,guard:()=>{guarded=true;}};
}
test('R2 providers: a reused detail page replaces already-rendered reviews for its new item',async t=>{
 const h=renderedReviewHarness(t);await h.show();await flush();assert.match(h.page().textContent,/reviews\/movie\/7/);
 h.route('two');await h.show();await flush();assert.match(h.page().textContent,/reviews\/movie\/8/);assert.doesNotMatch(h.page().textContent,/reviews\/movie\/7/);
});
test('reviews opened while they are on their way are open, with the focus still on them, when they arrive', async t => {
  let arrive; const reviews = new Promise(resolve => { arrive = resolve; });
  const h = renderedReviewHarness(t, { core: { api: { plugin: () => reviews, fetch: async () => ({ results: [] }) } } });
  await h.show(); await flush();
  const waiting = h.document.querySelector('.tmdb-reviews-section');
  assert.equal(waiting.open, false);
  waiting.open = true; // what a click or Enter on its title does
  waiting.querySelector('summary').tabIndex = 0; // jsdom focuses a title only then; a browser always does
  waiting.querySelector('summary').focus();
  const focused = []; h.window.HTMLElement.prototype.focus = function focus() { focused.push(this); };
  arrive({ reviews: [{ userId: 'x', userName: 'Reviewer', content: 'Worth it' }] }); await flush();
  const section = h.document.querySelector('.tmdb-reviews-section');
  assert.match(section.textContent, /Worth it/);
  assert.equal(section.open, true);
  assert.deepEqual(focused, [section.querySelector('summary')]);
  assert.equal(h.document.querySelectorAll('.tmdb-reviews-section').length, 1);
});
test('reviews nobody opened stay closed when they arrive', async t => {
  const h = renderedReviewHarness(t); await h.show(); await flush();
  assert.match(h.page().textContent, /Review of/);
  assert.equal(h.document.querySelector('.tmdb-reviews-section').open, false);
  assert.equal(h.document.activeElement, h.document.body, 'and the focus is left where it is');
});
test('R2 providers: account reset removes already-rendered review content synchronously',async t=>{
 const h=renderedReviewHarness(t);await h.show();await flush();assert.ok(h.document.querySelector('.tmdb-reviews-section'));h.switchUser();assert.equal(h.document.querySelector('.tmdb-reviews-section'),null);
});
test('R2 providers: a rendered review section cannot bypass newly applied spoiler policy',async t=>{
 const h=renderedReviewHarness(t);await h.show();await flush();assert.ok(h.document.querySelector('.tmdb-reviews-section'));h.guard();await h.show();await flush();assert.equal(h.document.querySelector('.tmdb-reviews-section'),null);
});
test('R2 providers: review URLs preserve underscores while emphasis and safe markup still work',async t=>{
 const text='[**My review**](https://example.test/a_b_c?q=x_y_z) https://example.test/plain_a_b. **bold** _italic_ '+String.fromCharCode(96)+'_code_'+String.fromCharCode(96)+' [bad](javascript:alert(1))';
 const h=detailsHarness(t,{getItem:async()=>movie('one'),JE:{pluginConfig:{ShowReviews:true,TmdbEnabled:true},core:{api:{plugin:async()=>({reviews:[]}),fetch:async()=>({results:[{author:'A',content:text,author_details:{rating:8}}]})}}}});
 h.load('elsewhere/reviews.js');h.JE.initializeReviewsScript();await h.show();await flush();
 const content=h.document.querySelector('.tmdb-review-text');assert.ok(content);
 const links=[...content.querySelectorAll('a')];assert.deepEqual(links.map(a=>a.getAttribute('href')),['https://example.test/a_b_c?q=x_y_z','https://example.test/plain_a_b']);
 assert.equal(links[0].querySelector('strong').textContent,'My review');assert.ok([...content.querySelectorAll('strong')].some(n=>n.textContent==='bold'));assert.ok([...content.querySelectorAll('em')].some(n=>n.textContent==='italic'));assert.equal(content.querySelector('code').textContent,'_code_');assert.equal(content.querySelector('[href^="javascript:"]'),null);
});

for(const change of ['account','navigation'])test('R2 providers: pending review delete confirmation is cancelled on '+change,async t=>{
 const stub=sessionStub(),mutations=[];let confirm,user='user-a';
 const h=detailsHarness(t,{getItem:async()=>movie('one'),apiClient:{getCurrentUserId:()=>user},JE:{session:stub.session,pluginConfig:{ShowUserReviews:true},
 core:{api:{plugin:async(path,options)=>{if(options?.method)mutations.push({path,user,method:options.method});return {reviews:[{userId:'user-a',userName:'Mine',content:'My review'}]};}}}}});
 h.window.Dashboard={confirm:(_body,_title,done)=>{confirm=done;}};
 h.load('elsewhere/reviews.js');h.JE.initializeReviewsScript();await h.show();await flush();
 h.document.querySelector('.je-review-delete-btn').click();await flush();assert.equal(typeof confirm,'function');
 if(change==='account'){user='user-b';stub.switchUser();}else h.route('two');
 confirm(true);await flush();assert.deepEqual(mutations,[],'old confirmation cannot authorize a new-session/item mutation');
});
test('R2 providers: account reset removes the old average review rating as well as the section',async t=>{
 const stub=sessionStub();const h=detailsHarness(t,{html:'<div class="mediaInfoItems"></div><div class="tagline"></div>',getItem:async()=>movie('one'),JE:{session:stub.session,pluginConfig:{ShowUserReviews:true},core:{api:{plugin:async()=>({reviews:[{userId:'x',userName:'Reviewer',content:'A review',rating:5}]})}}}});
 h.load('elsewhere/reviews.js');h.JE.initializeReviewsScript();await h.show();await flush();assert.ok(h.document.querySelector('.je-avg-user-rating-chip'));
 stub.switchUser();assert.equal(h.document.querySelector('.je-avg-user-rating-chip'),null);assert.equal(h.document.querySelector('.tmdb-reviews-section'),null);
});
test('Elsewhere: a choice saved earlier is sent again when another device changed it meanwhile',async t=>{
 const h=elsewhereHarness(t);await h.runIdle();h.load('enhanced/config.js');h.JE.currentSettings=h.JE.loadSettings();
 let stored={...h.JE.userConfig.elsewhere};const posts=[];
 h.window.ApiClient.ajax=async req=>{if(req.type!=='POST')return {...stored};posts.push(JSON.parse(req.data));stored=JSON.parse(req.data);return {};};
 const choose=async region=>{h.document.querySelector('.elsewhere-settings-button').click();await flush();const modal=h.document.getElementById('streaming-settings-modal');
  const shown=modal.querySelector('#region-select').value;modal.querySelector('#region-select').value=region;modal.querySelector('#save-settings').click();await flush();return shown;};
 await choose('US');assert.equal(stored.Region,'US');
 stored={...stored,Region:'DE'};
 assert.equal(await choose('US'),'DE','the form shows what the other device chose');
 assert.equal(posts.length,2);assert.equal(stored.Region,'US');assert.equal(h.JE.userConfig.elsewhere.Region,'US');
});
test('content warnings: picks saved earlier are sent again when another device changed them meanwhile',async t=>{
 const {live,change}=liveFixture(),h=dddHarness(t,{triggers:()=>({Triggers:[1]}),live});await h.show();await flush();
 const server=countingServer(h,{Triggers:[1]}),swap=async()=>{await h.openPicker();h.pick(1);h.pick(2);await h.save();};
 await swap();assert.deepEqual(server.stored.Triggers,[2]);
 server.other(stored=>{stored.Triggers=[1];});await change({answers:true});await flush();
 await swap();assert.deepEqual(server.stored.Triggers,[2],'the same content as in the last save of this page');
});
const DOCUMENT={Region:'GB',Regions:['DE'],Services:['Netflix'],SeasonProviders:true};
async function elsewhereForm(t,document=DOCUMENT){
 const h=elsewhereHarness(t,{elsewhere:{...document}});h.JE.helpers.debounce=fn=>fn;await h.runIdle();
 const server=countingServer(h,{...document}),find=selector=>h.document.querySelector(selector);
 return {...h,server,async open(){find('.elsewhere-settings-button').click();await flush();},async save(){find('#save-settings').click();await flush();await flush();},
  region:()=>find('#region-select').value,choose(region){find('#region-select').value=region;},tags:()=>[...h.document.querySelectorAll('#services-autocomplete .selected-tag')].map(tag=>tag.dataset.value),
  async add(name){const input=find('#services-autocomplete input');input.focus();input.value=name;input.dispatchEvent(new h.window.Event('input'));await flush();[...h.document.querySelectorAll('#services-autocomplete [role=option]')].find(option=>option.textContent===name).click();},
  remove(name){[...h.document.querySelectorAll('#services-autocomplete .selected-tag')].find(tag=>tag.dataset.value===name).querySelector('button').click();}};
}
for(const [when,put] of [['while its settings are open here',(server,change)=>{server.other(change);}],['in the moment they are saved here',(server,change)=>{server.between=change;}]]){
 test(`Elsewhere: what another tab or device chose ${when} is not lost`,async t=>{
  const h=await elsewhereForm(t);await h.open();
  put(h.server,stored=>{stored.Region='US';stored.Services=['Netflix','Disney Plus'];});
  await h.add('Hulu');await h.save();
  assert.deepEqual(h.server.stored,{...DOCUMENT,Region:'US',Services:['Netflix','Hulu','Disney Plus']});
  assert.deepEqual(h.server.kinds,['read','refused','read','saved']);
  assert.deepEqual(plain(h.JE.userConfig.elsewhere),h.server.stored,'and this page shows both');assert.deepEqual(h.toasts,[]);
 });
 test(`content warnings: a trigger picked in another tab or on another device ${when.replace('its settings are','the list is')} is not lost`,async t=>{
  const h=dddHarness(t,{triggers:()=>({Triggers:[]})});await h.show();await flush();const server=countingServer(h,{Triggers:[]});
  await h.openPicker();put(server,stored=>{stored.Triggers=[1];});
  h.pick(2);await h.save();
  assert.deepEqual([...server.stored.Triggers].sort(),[1,2]);
  assert.match(h.document.querySelector('.je-ddd-sum').textContent,/"total":2/,'and this page counts it');
 });
}
test('Elsewhere: a service taken away here goes, and one taken away on another device does not come back',async t=>{
 const h=await elsewhereForm(t);h.server.stored.Services=['Netflix','Disney Plus','Max'];await h.open();
 assert.deepEqual(h.tags(),['Netflix','Disney Plus','Max']);
 h.server.other(stored=>{stored.Services=['Netflix','Disney Plus'];});
 h.remove('Netflix');await h.save();
 assert.deepEqual(h.server.stored.Services,['Disney Plus']);
});
test('Elsewhere: a service added here before the server had said what another device added is saved with it',async t=>{
 const h=await elsewhereForm(t);h.server.other(stored=>{stored.Services=['Netflix','Disney Plus'];});
 const read=deferred(),{ajax}=h.window.ApiClient;let asked=0;h.window.ApiClient.ajax=async req=>{if(!asked++)await read.promise;return ajax(req);};
 await h.open();await h.add('Hulu');read.resolve();await flush();
 assert.deepEqual(h.tags(),['Netflix','Hulu','Disney Plus'],'the form says what will be saved');
 await h.save();assert.deepEqual(h.server.stored.Services,['Netflix','Hulu','Disney Plus']);
});
// What the server answers for somebody who never saved anything: the form shows the administrator's country.
const NOTHING={Region:'',Regions:[],Services:[],SeasonProviders:true};
test('Elsewhere: the country chosen on another device stays when the one shown here is only the default',async t=>{
 const h=await elsewhereForm(t,NOTHING);await h.open();assert.equal(h.region(),'US');
 h.server.other(stored=>{stored.Region='DE';});
 await h.add('Hulu');await h.save();
 assert.deepEqual(h.server.stored,{...NOTHING,Region:'DE',Services:['Hulu']});
 await h.open();assert.equal(h.region(),'DE');
});
test('Elsewhere: who never chose a country has chosen none after saving something else',async t=>{
 const h=await elsewhereForm(t,NOTHING);await h.open();await h.add('Hulu');await h.save();
 assert.deepEqual(h.server.stored,{...NOTHING,Services:['Hulu']});
});
test('Elsewhere: what another device chose after a save here failed is shown and stays when it is saved again',async t=>{
 const h=await elsewhereForm(t);await h.open();h.choose('US');await h.add('Hulu');h.server.down=true;await h.save();
 assert.match(h.toasts.join(),/Could not save/);h.server.down=false;
 h.server.other(stored=>{stored.Regions=['DE','FR'];stored.Services=['Netflix','Disney Plus'];});
 await h.open();assert.deepEqual(h.tags(),['Netflix','Hulu','Disney Plus']);assert.equal(h.region(),'US');
 await h.save();assert.deepEqual(h.server.stored,{...DOCUMENT,Region:'US',Regions:['DE','FR'],Services:['Netflix','Hulu','Disney Plus']});
});
test('Elsewhere: what a save brought along from another device stays when the window was opened again before it had ended',async t=>{
 const h=await elsewhereForm(t);await h.open();h.server.other(stored=>{stored.Services=['Netflix','Disney Plus'];});
 await h.add('Hulu');const held=h.server.held=deferred();await h.save();
 await h.open();held.resolve();await flush();h.choose('US');await h.save();
 assert.deepEqual(h.server.stored,{...DOCUMENT,Region:'US',Services:['Netflix','Hulu','Disney Plus']});
});
// The window was opened while the first save was on its way. That one has ended, and what it said is not said again by the next.
test('Elsewhere: a choice that is saved is not made again by the next save when another device took it back since',async t=>{
 const h=await elsewhereForm(t);await h.open();h.choose('US');const held=h.server.held=deferred();await h.save();
 await h.open();held.resolve();await flush();assert.equal(h.server.stored.Region,'US');
 h.server.other(stored=>{stored.Region='DE';});
 await h.add('Hulu');await h.save();
 assert.deepEqual(h.server.stored,{...DOCUMENT,Region:'DE',Services:['Netflix','Hulu']});
});
test('content warnings: a pick that is saved is not made again by the next save when another device took it back since',async t=>{
 const h=dddHarness(t,{triggers:()=>({Triggers:[]})});await h.show();await flush();const server=countingServer(h,{Triggers:[]});
 await h.openPicker();h.pick(2);const held=server.held=deferred();await h.save();
 await h.openPicker();held.resolve();await flush();assert.deepEqual(server.stored.Triggers,[2]);
 server.other(stored=>{stored.Triggers=[];});
 h.pick(1);await h.save();
 assert.deepEqual(server.stored.Triggers,[1]);
});
test('Elsewhere: what another device chose while the window was open stays also when no answer says how current it is',async t=>{
 const h=await elsewhereForm(t);h.server.stamps=false;await h.open();
 h.server.other(stored=>{stored.Region='US';});
 await h.add('Hulu');await h.save();
 assert.deepEqual(h.server.stored,{...DOCUMENT,Region:'US',Services:['Netflix','Hulu']});
});
for(const [first,then] of [['season','show'],['show','season']])test(`Elsewhere: the ${first} page still shows its own providers when their answer comes after the ${then} was opened`,async t=>{
 const badge=name=>({provider_id:name.length,provider_name:name,logo_path:'/x.png'}),answer=(...names)=>({results:{GB:{link:'https://www.justwatch.com/gb',flatrate:names.map(badge)}}});
 const items={season:{Id:'season',Type:'Season',SeriesId:'show',IndexNumber:3},show:{Id:'show',Type:'Series',ProviderIds:{Tmdb:'9'}}};
 const waiting=[];
 const view=(id,hidden)=>`<div id="itemDetailPage" data-view="${id}"${hidden?' class="hide"':''}><div class="detailSectionContent"><div class="itemExternalLinks">${hidden?'':'<a href="https://www.themoviedb.org/tv/9">TMDB</a>'}</div></div></div>`;
 const h=elsewhereHarness(t,{html:view(first)+view(then,true),elsewhere:{Region:'GB',Regions:[],Services:[],SeasonProviders:true},getItem:async(_user,id)=>items[id]??null,
  apiFetch:url=>{const path=String(url);
   if(path.endsWith('/tv/9/watch/providers')){const pending=deferred();waiting.push(pending);return pending.promise;}
   if(path.endsWith('/season/3/watch/providers'))return Promise.resolve(answer('Disney Plus'));
   if(path.includes('/watch/providers'))return Promise.resolve(answer('Netflix'));
   if(path.includes('/Seasons'))return Promise.resolve({Items:[{IndexNumber:1},{IndexNumber:3}]});
   return Promise.resolve({seasons:[{season_number:1},{season_number:3}]});}});
 const page=id=>h.document.querySelector(`[data-view="${id}"]`),open=(from,to)=>{page(from).classList.add('hide');page(to).classList.remove('hide');h.window.history.replaceState({},'',`#!/details?id=${to}`);};
 h.window.history.replaceState({},'',`#!/details?id=${first}`);await h.runIdle();assert.equal(waiting.length,1,'the page has asked');
 open(first,then);waiting[0].resolve(answer('Netflix','Hulu'));await flush();
 const text=page(first).querySelector('.streaming-lookup-container').textContent;
 if(first==='season'){assert.match(text,/Disney Plus/);assert.doesNotMatch(text,/Netflix|Hulu|elsewhere_season/);}
 else assert.match(text,/elsewhere_season_label:1Netflixelsewhere_season_label:3Disney Plus/);
});
test('the windows of Elsewhere and of the content warnings hold the keyboard and give the focus back', async t => {
  const h = elsewhereHarness(t); await h.runIdle();
  const settings = () => h.document.querySelector('.elsewhere-settings-button');
  const form = await checkWindow(h, { opener: settings(), open: async () => { settings().click(); await flush(); }, find: () => h.document.getElementById('streaming-settings-modal') });
  assert.equal(h.document.activeElement, settings(), 'on the button of the panel drawn anew');
  assert.ok(form);
  const d = dddHarness(t, { triggers: () => ({ Triggers: [1] }) }); await d.show(); await flush();
  const gear = d.document.querySelector('.je-ddd-gear');
  (await checkWindow(d, { opener: gear, open: d.openPicker, find: () => d.document.querySelector('.je-ddd-modal') })).back();
});
test('on a phone Back closes the settings of Elsewhere, and the choice of content warnings, and the page stays', async t => {
  const h = elsewhereHarness(t); await h.runIdle();
  await checkPhoneBack(h, { open: async () => { h.document.querySelector('.elsewhere-settings-button').click(); await flush(); }, find: () => h.document.getElementById('streaming-settings-modal') });
  const d = dddHarness(t, { triggers: () => ({ Triggers: [1] }) }); await d.show(); await flush();
  d.window.setTimeout = setTimeout; // (The fixture's runs everything at once.)
  await checkPhoneBack(d, { open: d.openPicker, find: () => d.document.querySelector('.je-ddd-modal') });
});
test('the focus is on the button for Elsewhere\'s settings after they are saved, and stays when the answers come later', async t => {
  const h = elsewhereHarness(t); await h.runIdle();
  const settings = () => h.document.querySelector('.elsewhere-settings-button'), modal = () => h.document.getElementById('streaming-settings-modal');
  const seen = element => !element.closest('[style*="visibility: hidden"]');
  const open = async () => { settings().focus(); settings().click(); await flush(); };
  await open(); modal().querySelector('#save-settings').focus(); modal().querySelector('#save-settings').click(); await flush();
  assert.equal(modal().style.display, 'none');
  assert.equal(h.document.activeElement, settings(), 'after saving');
  // Opening asks again what is on; the window is closed before the answer is there.
  const ask = h.JE.core.api.fetch, slow = deferred();
  h.JE.core.api.fetch = async (...args) => { await slow.promise; return ask(...args); };
  await open(); modal().querySelector('#cancel-settings').click();
  assert.equal(h.document.activeElement, settings(), 'closed while the answers are on their way');
  assert.ok(seen(settings()), 'the panel with the button is there meanwhile (a browser gives nothing hidden the focus)');
  slow.resolve(); await flush();
  assert.equal(h.document.activeElement, settings(), 'and when they are there');
  // Somebody who has gone on is left alone.
  const elsewhere = h.document.body.appendChild(h.document.createElement('button'));
  await open(); modal().querySelector('#cancel-settings').click(); elsewhere.focus(); await flush();
  assert.equal(h.document.activeElement, elsewhere);
});
test('the suggestions of Elsewhere are a list for a screen reader, take the first Escape or Back of a remote, and a pick can be removed with a key', async t => {
  const h = elsewhereHarness(t); await h.runIdle();
  h.window.ApiClient.ajax = async () => ({ Region: 'GB', Regions: [], Services: ['Netflix', 'Hulu'], SeasonProviders: true });
  h.window.Element.prototype.scrollIntoView = () => {}; // jsdom has none
  h.document.querySelector('.elsewhere-settings-button').click(); await flush();
  const modal = h.document.getElementById('streaming-settings-modal'), input = modal.querySelector('#services-autocomplete input');
  const key = init => input.dispatchEvent(new h.window.KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init }));
  const remove = modal.querySelector('#services-autocomplete .selected-tag button');
  assert.equal(remove.getAttribute('aria-label'), 'remove_button_text: Netflix');
  remove.focus(); pressEnter(h);
  const next = modal.querySelector('#services-autocomplete .selected-tag button');
  assert.equal(next.getAttribute('aria-label'), 'remove_button_text: Hulu');
  assert.equal(h.document.activeElement, next, 'the focus goes to the next pick');
  pressEnter(h, true);
  assert.equal(next.isConnected, true, 'the key of that press, held down, does not remove it too');
  next.click();
  assert.equal(h.document.activeElement, input);
  assert.equal(input.getAttribute('role'), 'combobox');
  input.value = 'l'; input.oninput(); await new Promise(resolve => setTimeout(resolve, 350));
  assert.equal(input.getAttribute('aria-expanded'), 'true');
  key({ key: 'ArrowDown' });
  const option = h.document.getElementById(input.getAttribute('aria-activedescendant'));
  assert.equal(option.getAttribute('role'), 'option');
  // jellyfin-web's keyboardNavigation.js on a TV: an Escape that nobody took is Back, and the page with the form is left.
  let back = 0;
  h.window.addEventListener('keydown', event => { if (!event.defaultPrevented) back++; });
  for (const pressed of [{ key: 'Escape' }, { key: 'GoBack', keyCode: 461 }, { key: 'Unidentified', keyCode: 10009 }]) {
    input.value = 'l'; input.oninput(); await new Promise(resolve => setTimeout(resolve, 350));
    assert.equal(input.getAttribute('aria-expanded'), 'true');
    key(pressed);
    assert.notEqual(modal.style.display, 'none', `the form stays: ${pressed.key}`);
    assert.equal(input.getAttribute('aria-expanded'), 'false');
    assert.equal(back, 0, 'Jellyfin goes back a page as well');
  }
});

test('a service to ignore is left out by its exact name too, whatever its signs mean in an expression', () => {
  const ignored = ignoredProviders(['Disney+ Hotstar', '.*with Ads', 'hulu', '(broken']);
  assert.deepEqual(['Disney+ Hotstar', 'Disney Plus', 'Netflix Standard with Ads', 'Hulu', 'Max (Broken)', 'Max'].filter(ignored), ['Disney+ Hotstar', 'Netflix Standard with Ads', 'Hulu', 'Max (Broken)']);
});
