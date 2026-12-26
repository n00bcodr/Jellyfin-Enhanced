import test from 'node:test';
import assert from 'node:assert/strict';
import { createHarness } from '../../helpers/harness.mjs';

// Regressions for the defects found while moving the tag runtime to TypeScript. Each drives the
// emitted production scripts, so a mistaken source edit or a stale build fails here.

const DAY = 24 * 60 * 60 * 1000;
const OLD = Date.now() - 400 * DAY;
const settle = async () => { for (let i = 0; i < 12; i++) await new Promise(resolve => setImmediate(resolve)); };
const card = id => `<div class="card" data-id="${id}" data-type="Movie"><div class="cardBox"><div class="cardScalable"><div class="cardImageContainer"></div><div class="cardOverlayContainer"></div></div></div></div>`;

/** Status + direct play over a stub pipeline, with idle slices and timers driven by hand. */
function statusPage(t, { settings = {}, plugin = {}, store, cards = 2, stored } = {}) {
  const renderers = new Map();
  const requests = [];
  const idle = [];
  const timers = new Map();
  let timerId = 0;
  class Observer {
    constructor(callback) { this.callback = callback; }
    observe(target) { this.callback([{ target, isIntersecting: true }]); }
    unobserve() {}
    disconnect() {}
  }
  const h = createHarness({
    html: Array.from({ length: cards }, (_, i) => card(`c${i}`)).join(''),
    globals: {
      IntersectionObserver: Observer,
      requestIdleCallback: fn => { idle.push(fn); return idle.length; },
      setTimeout: (fn, delay) => { timers.set(++timerId, { fn, delay }); return timerId; },
      clearTimeout: id => { timers.delete(id); },
    },
    JE: {
      currentSettings: { statusTagsEnabled: true, statusTagsTrending: false, statusTagsDirectPlay: true, ...settings },
      pluginConfig: { StatusTagsEnabled: true, TmdbEnabled: false, TagCacheServerMode: true, ...plugin },
      t: key => key,
      session: { getUserId: () => 'user-a', getServerId: () => 'server-a', getEpoch: () => 0, isCurrent: () => true, onUserChange() {} },
      _cacheManager: { register() {}, markDirty() {} },
      tagCacheStore: store,
      tagPipeline: { tagStripRevision: () => 'none', registerRenderer: (name, r) => renderers.set(name, r), getRenderer: name => renderers.get(name), clearProcessed() {}, scheduleScan() {} },
      core: { ui: { injectCss() {}, removeCss() {} } },
    },
    apiClient: { getUrl: (path, params) => (params ? `${path}?${new URLSearchParams(params)}` : path) },
    fetch: async (url, init) => {
      requests.push({ url: String(url), body: JSON.parse(init.body) });
      return { ok: true, status: 200, json: async () => ({ MediaSources: [{ Id: 's', SupportsDirectPlay: false, TranscodeReasons: ['VideoCodecNotSupported'] }] }) };
    },
  });
  t.after(() => h.close());
  if (stored) {
    h.window.localStorage.setItem('JellyfinEnhanced-statusTagsCache', JSON.stringify(stored));
    h.window.localStorage.setItem('JellyfinEnhanced-statusTagsCache:identity-owner', 'server-a:user-a');
  }
  for (const file of ['core/tag-renderer-base.js', 'tags/status-vocabulary.js', 'tags/tag-direct-play.js', 'tags/statustags.js']) h.load(file);
  h.JE.initializeStatusTags();
  const slices = async () => {
    for (let i = 0; i < 8; i++) {
      await settle();
      for (const fn of idle.splice(0)) fn({ timeRemaining: () => 50, didTimeout: false });
    }
    await settle();
  };
  const fire = delay => {
    for (const [id, timer] of [...timers]) if (timer.delay === delay) { timers.delete(id); timer.fn(); }
  };
  const hosts = [...h.document.querySelectorAll('.cardScalable')];
  return { ...h, renderer: () => renderers.get('status'), requests, slices, fire, hosts };
}

test('TAG-RUNTIME-003: a cached redraw never asks PlaybackInfo about a .strm item or an unprobed one', async t => {
  const h = statusPage(t);
  const items = [
    { Id: 'strm', Type: 'Movie', Path: 'Film.strm', DateCreated: OLD, PremiereDate: OLD, MediaStreams: [{ Type: 'Video' }] },
    { Id: 'bare', Type: 'Movie', Path: 'Film.mkv', DateCreated: OLD, PremiereDate: OLD, MediaStreams: [{ Type: 'Audio' }] },
  ];
  for (const item of items) h.renderer().render(h.hosts[0], item, { stripRevision: 'none' });
  await h.slices();
  assert.deepEqual(h.requests, [], 'the fetched item is not probed');
  for (const item of items) {
    assert.equal(h.renderer().renderFromCache(h.hosts[1], item.Id), true, `${item.Id} is a fallback hit`);
    await h.slices();
    h.JE.tagDirectPlay.untrack(h.hosts[1]);
  }
  assert.deepEqual(h.requests, [], 'neither is probed from the cached copy');
});

test('TAG-RUNTIME-003: a status entry stored in an older shape is a miss, so it cannot skip the checks that shape lacks', async t => {
  const entry = version => ({ older: { v: 1, stripRevision: 'none', timestamp: Date.now(),
    payload: { v: version, t: 'Movie', timestamp: Date.now(), c: OLD, p: OLD } } });
  const plugin = { TagCacheServerMode: false };
  const current = statusPage(t, { plugin, stored: entry(7) });
  assert.equal(current.renderer().renderFromCache(current.hosts[0], 'older'), true, 'the current shape is a hit');
  // 6 lacks a collection's newest member's added date (upstream 324b5c92); 5 lacks the direct-play facts too.
  for (const version of [6, 5]) {
    const previous = statusPage(t, { plugin, stored: entry(version) });
    assert.equal(previous.renderer().renderFromCache(previous.hosts[0], 'older'), false, `version ${version} is read as unknown`);
  }
});

test('TAG-RUNTIME-003: a cached redraw keeps the version the user picked', async t => {
  const h = statusPage(t);
  h.JE.selectedMediaSource = () => 'version-b';
  const item = { Id: 'multi', Type: 'Movie', Path: 'a.mkv', DateCreated: OLD, PremiereDate: OLD,
    MediaStreams: [{ Type: 'Video', SourceId: 'version-a' }, { Type: 'Video', SourceId: 'version-b' }], MediaSources: [{ Id: 'version-a', Path: 'a.mkv' }, { Id: 'version-b', Path: 'b.mkv' }] };
  h.renderer().render(h.hosts[0], item, { stripRevision: 'none' });
  h.JE.tagDirectPlay.untrack(h.hosts[0]);
  assert.equal(h.renderer().renderFromCache(h.hosts[1], 'multi'), true);
  await h.slices();
  assert.equal(h.requests.length, 1);
  assert.equal(h.requests[0].body.MediaSourceId, 'version-b', 'asks about the picked version, not the default');
});

test('a null source stays part of the media key that stored verdicts are filed under', async t => {
  const puts = [];
  const store = { available: () => true, getDirectPlay: async () => new Map(), putDirectPlay: async (scope, hash, values) => { puts.push(...values); } };
  const h = statusPage(t, { store, cards: 2 });
  const source = { Id: 'one', Path: 'one.mkv', Revision: 'r1' };
  const movie = (id, MediaSources) => ({ Id: id, Type: 'Movie', Path: `${id}.mkv`, DateCreated: OLD, PremiereDate: OLD, MediaStreams: [{ Type: 'Video' }], MediaSources });
  h.renderer().render(h.hosts[0], movie('clean', [source]), { stripRevision: 'none' });
  h.renderer().render(h.hosts[1], movie('holed', [null, source]), { stripRevision: 'none' });
  await h.slices();
  h.fire(2000);
  await h.slices();
  const media = name => puts.find(([id]) => id.endsWith(name))?.[1].m;
  assert.equal(typeof media('clean'), 'string', `stored ${JSON.stringify(puts)}`);
  assert.equal(typeof media('holed'), 'string', `stored ${JSON.stringify(puts)}`);
  assert.notEqual(media('holed'), media('clean'));
});

test('TAG-RUNTIME-004: answers landing after a reset survive the retired persist timer', async t => {
  const puts = [];
  const store = {
    available: () => true,
    getDirectPlay: async () => new Map(),
    putDirectPlay: async (scope, hash, values) => { puts.push([...values.keys()]); },
  };
  const h = statusPage(t, { store });
  const movie = id => ({ Id: id, Type: 'Movie', Path: `${id}.mkv`, DateCreated: OLD, PremiereDate: OLD, MediaStreams: [{ Type: 'Video' }] });
  h.renderer().render(h.hosts[0], movie('first'), { stripRevision: 'none' });
  await h.slices();
  assert.equal(h.requests.length, 1);
  h.JE.tagDirectPlay.reset();
  h.renderer().render(h.hosts[1], movie('second'), { stripRevision: 'none' });
  await h.slices();
  assert.equal(h.requests.length, 2);
  h.fire(2000); // The timer armed before the reset.
  h.fire(2000); // Its replacement, for this session's answers.
  await h.slices();
  assert.ok(puts.flat().some(id => id.endsWith('second')), `stored ${JSON.stringify(puts)}`);
});

test('TAG-RUNTIME-005: a review batch settling after a user switch draws nothing', async t => {
  let epoch = 1;
  let answer;
  const h = createHarness({
    html: card('reviewed'),
    JE: {
      currentSettings: { ratingTagsEnabled: true },
      pluginConfig: { ShowUserReviews: true, ShowUserRatingOnPosters: true },
      session: { getEpoch: () => epoch, isCurrent: value => value === epoch, onUserChange() {} },
      core: {
        ui: { injectCss() {} },
        api: { plugin: () => new Promise(resolve => { answer = resolve; }) },
      },
    },
  });
  t.after(() => h.close());
  h.load('tags/userreviewtags.js');
  const host = h.document.querySelector('.cardScalable');
  h.JE.appendUserRatingToContainer(host, { Type: 'Movie', ProviderIds: { Tmdb: '7' } });
  await new Promise(resolve => setTimeout(resolve, 60));
  assert.equal(typeof answer, 'function', 'the batch went out');
  epoch = 2; // The transport ignored the abort: its answer still arrives.
  answer({ ratings: { 'movie:7': { average: 4 } } });
  await settle();
  assert.equal(h.document.querySelector('.je-userreview-tag'), null, "the previous viewer's rating is not drawn");
});

test('TAG-RUNTIME-007: a cached card under pending Spoiler Guard state still gets its rating after the rescan', async t => {
  let loaded = true;
  const renderers = new Map();
  const h = createHarness({
    html: card('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'),
    JE: {
      currentSettings: { ratingTagsEnabled: true },
      pluginConfig: { SpoilerBlurEnabled: true, ShowUserReviews: true, ShowUserRatingOnPosters: true, TagCacheServerMode: true },
      t: key => key,
      cdn: { url: (bucket, file) => `/${bucket}/${file}`, flagSvg: code => `/flags/${code}.svg` },
      spoilerBlur: { isLoaded: () => loaded, isLoadOk: () => loaded, isEnabledFor: () => false, getUserPrefs: () => ({}) },
      session: { getUserId: () => 'user-a', getServerId: () => 'server-a', getEpoch: () => 0, isCurrent: () => true, onUserChange() {} },
      tagPipeline: { tagStripRevision: () => 'none', registerRenderer: (name, r) => renderers.set(name, r), getRenderer: name => renderers.get(name),
        peekReviewRatings: () => new Map(), getReviewRatingsRequestedAt: () => 1, clearProcessed() {}, scheduleScan() {} },
      core: { ui: { injectCss() {}, removeCss() {} } },
    },
  });
  t.after(() => h.close());
  for (const file of ['core/tag-renderer-base.js', 'core/media-language.js', 'tags/rating-sources.js', 'tags/ratingtags.js', 'tags/userreviewtags.js']) h.load(file);
  h.JE.initializeRatingTags();
  h.JE.initializeUserReviewTags();
  const renderer = renderers.get('rating');
  const id = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
  const scratch = h.document.createElement('div');
  h.document.body.append(scratch);
  renderer.render(scratch, { Id: id, Type: 'Series', CommunityRating: 8.1, ProviderIds: { Tmdb: '9' } }, { stripRevision: 'none' });
  const host = h.document.querySelector('.card .cardScalable');
  loaded = false;
  assert.equal(renderer.renderFromCache(host, id), true);
  assert.equal(host.querySelector('.rating-overlay-container'), null, 'nothing is drawn while the state loads');
  loaded = true;
  assert.equal(renderer.renderFromCache(host, id), true);
  assert.ok(host.querySelector('.rating-tag:not(.je-userreview-tag)'), 'the rescan draws the rating');
});

test('a stored copy is only reused while nothing is stripped for this user', t => {
  const id = 'c0000000000000000000000000000000';
  const stored = new Map([['JellyfinEnhanced-testTagsCache:identity-owner', 'server-a:user-a'],
    ['JellyfinEnhanced-testTagsCache', JSON.stringify({ [id]: { v: 1, stripRevision: 'guard-1', payload: { genres: ['Plot'] }, timestamp: Date.now() } })]]);
  const storage = { getItem: key => stored.get(key) ?? null, setItem: (key, value) => stored.set(key, String(value)), removeItem: key => stored.delete(key), key: index => [...stored.keys()][index] ?? null, get length() { return stored.size; } };
  const renderers = new Map();
  const h = createHarness({
    globals: {},
    JE: {
      currentSettings: { testEnabled: true }, pluginConfig: { TagCacheServerMode: false },
      session: { getUserId: () => 'user-a', getServerId: () => 'server-a', getEpoch: () => 0, isCurrent: () => true, onUserChange() {} },
      _cacheManager: { register() {}, markDirty() {} },
      tagPipeline: { tagStripRevision: () => 'guard-1', registerRenderer: (name, r) => renderers.set(name, r), getRenderer: name => renderers.get(name) },
      core: { ui: { injectCss() {} } },
    },
  });
  t.after(() => h.close());
  Object.defineProperty(h.window, 'localStorage', { configurable: true, value: storage });
  h.load('core/tag-renderer-base.js');
  const ctx = h.JE.core.tagRenderer.register('test', {
    logPrefix: 'test', settingKey: 'testEnabled', containerClass: 'test-container', taggedAttr: 'jeTestTagged',
    cache: { key: 'JellyfinEnhanced-testTagsCache', legacyPrefix: 'testTagsCache', hotBucket: 'test' },
    pipeline: { render() {} },
  });
  assert.equal(ctx.getPersistent(id), undefined, 'a page load under a strip fetches again');
  ctx.deletePersistent('other');
});

test('a card recycled for another item while its answer was on the way never shows that answer', async t => {
  const A = 'a0000000000000000000000000000000';
  const B = 'b0000000000000000000000000000000';
  const drawn = [];
  let observe;
  let answerEpisode;
  const h = createHarness({
    html: card(A),
    globals: { requestIdleCallback: fn => { fn({ timeRemaining: () => 50, didTimeout: true }); return 1; } },
    apiClient: {
      getCurrentUserId: () => 'user-a',
      ajax: ({ url, data }) => {
        if (url.includes('/tag-cache/')) return Promise.resolve({ items: {}, count: 0, version: 1, timestamp: 1 });
        if (JSON.parse(data).includes(A)) return Promise.resolve({ Items: [{ Id: A, Type: 'Series', FirstEpisode: { Id: 'e', NeedsStreamFetch: true } }], StripRevision: 'none' });
        return new Promise(resolve => { answerEpisode = resolve; });
      },
    },
    JE: {
      pluginConfig: { TagCacheServerMode: false }, currentSettings: { genreTagsEnabled: true },
      helpers: { onBodyMutation() {}, onNavigate() {}, addCSS() {} },
      session: { getUserId: () => 'user-a', getServerId: () => 'server-a', getEpoch: () => 0, isCurrent: () => true, onUserChange() {} },
      core: { tagRenderer: { applyCornerStacking() {}, scheduleCornerStacking() {} }, dom: { createObserver: (name, callback) => { observe = callback; } } },
    },
  });
  t.after(() => h.close());
  h.load('tags/tag-pipeline.js');
  h.JE.tagPipeline.registerRenderer('genre', { render: (el, item) => drawn.push(item.Id), renderFromCache: () => false, isEnabled: () => true, needsFirstEpisode: true });
  h.JE.tagPipeline.initialize();
  await new Promise(resolve => setTimeout(resolve, 200));
  assert.equal(typeof answerEpisode, 'function', 'the first episode is being looked up');
  const element = h.document.querySelector('.card');
  element.setAttribute('data-id', B);
  observe([{ target: element, attributeName: 'data-id', oldValue: A }]);
  answerEpisode({ Items: [{ Id: 'e', Type: 'Episode' }] });
  await settle();
  assert.deepEqual(drawn, [], "the old item's tags stay off the recycled card");
});

test('TAG-RUNTIME-008: a native shell profile without codec rules still takes the width limit', async t => {
  const h = statusPage(t, { cards: 1 });
  h.window.localStorage.setItem('maxVideoWidth', '1920');
  h.window.localStorage.setItem('limitSupportedVideoResolution', 'true');
  h.window.NativeShell = { AppHost: { getDeviceProfile: () => Promise.resolve({ DirectPlayProfiles: [] }) } };
  h.JE.tagDirectPlay.setProfile(null);
  h.JE.tagDirectPlay.profile();
  await settle();
  const limits = (h.JE.tagDirectPlay.profile().CodecProfiles || []).flatMap(profile => profile.Conditions.map(condition => `${condition.Property}:${condition.Value}`));
  assert.ok(limits.includes('Width:1920'), `limits ${JSON.stringify(limits)}`);
});

test('switching Rating tags on after boot starts the user-review chips with them: their style, and their live updates', t => {
  const styles = [], listeners = [];
  let look = '';
  const h = createHarness({ JE: {
    currentSettings: { ratingTagsEnabled: true }, pluginConfig: { ShowUserReviews: true, ShowUserRatingOnPosters: true },
    session: { getUserId: () => 'user-a', getServerId: () => 'server-a', getEpoch: () => 0, isCurrent: () => true, onUserChange() {} },
    tagPipeline: { tagStripRevision: () => 'none', registerRenderer() {}, getRenderer() {}, peekReviewRatings: () => new Map(), onReviewRatingsChanged: fn => listeners.push(fn) },
    core: { ui: { injectCss: (id, css) => { styles.push(id); if (id === 'je-userreview-tags-css') look = css; }, removeCss() {} } } } });
  t.after(() => h.close());
  for (const file of ['core/tag-renderer-base.js', 'core/media-language.js', 'tags/rating-sources.js', 'tags/ratingtags.js', 'tags/userreviewtags.js']) h.load(file);
  // What a user switch, the settings panel's toggle and an import all call.
  h.JE.initializeRatingTags();
  assert.ok(styles.includes('je-userreview-tags-css'));
  assert.equal(listeners.length, 1);
  // Their icon is clipped to its width only until its font is there, as a genre's.
  h.document.head.insertAdjacentHTML('beforeend', `<style>${look}</style>`);
  h.document.body.insertAdjacentHTML('beforeend', ['host', 'caption'].map(where => `<div class="je-tag-${where}"><span class="je-userreview-icon">person_heart</span></div>`).join(''));
  const clips = () => Array.from(h.document.querySelectorAll('.je-userreview-icon'), icon => h.window.getComputedStyle(icon).overflow);
  assert.deepEqual(clips(), ['hidden', 'hidden']);
  h.document.documentElement.dataset.jeGlyphs = 'rounded';
  assert.deepEqual(clips(), ['visible', 'visible'], 'on the poster and in the strip under it');
  h.JE.initializeRatingTags();
  assert.equal(listeners.length, 1, 'once, however often the tags start again');
});

// After a restart, a change of the library or another title's first review, the server's next answer has no averages yet.
for (const failed of [false, true]) test(`when an answer comes without averages, the posters on the page ${failed ? 'keep theirs if their own cannot be looked up' : 'look their own up, in one request'}`, async t => {
  let list = new Map([['movie:7', 4.5]]), changed;
  const asked = [];
  const h = createHarness({
    html: card('a') + card('b'),
    JE: {
      currentSettings: { ratingTagsEnabled: true }, pluginConfig: { ShowUserReviews: true, ShowUserRatingOnPosters: true },
      session: { getEpoch: () => 0, isCurrent: () => true, onUserChange() {} },
      tagPipeline: { peekReviewRatings: () => list, getReviewRatings: async () => list, getReviewRatingsRequestedAt: () => 1, onReviewRatingsChanged: fn => { changed = fn; } },
      core: { ui: { injectCss() {} }, api: { plugin: async url => {
        asked.push(new URLSearchParams(url.split('?')[1]).get('keys'));
        if (failed) throw new Error('HTTP 500');
        return { ratings: { 'movie:7': { average: 3 }, 'movie:8': { average: 5 } } };
      } } },
    },
  });
  t.after(() => h.close());
  h.load('tags/userreviewtags.js');
  h.JE.initializeUserReviewTags();
  const hosts = [...h.document.querySelectorAll('.cardScalable')];
  hosts.forEach((host, i) => h.JE.appendUserRatingToContainer(host, { Type: 'Movie', ProviderIds: { Tmdb: String(7 + i) } }));
  const shown = () => hosts.map(host => host.querySelector('.je-userreview-tag .rating-text')?.textContent);
  assert.deepEqual(shown(), ['9', '—']);
  list = null;
  changed(null);
  await new Promise(resolve => setTimeout(resolve, 60));
  await settle();
  assert.deepEqual(asked, ['movie:7,movie:8']);
  assert.deepEqual(shown(), failed ? ['9', '—'] : ['6', '10']);
});
