import { readFileSync } from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { createHarness, deferred } from '../../helpers/harness.mjs';

const SERIES = 'a'.repeat(32), EPISODE = 'b'.repeat(32), SEASON = 'c'.repeat(32);
const DAY = 86400000, NOW = Date.UTC(2026, 9, 30), OLD = NOW - 400 * DAY;
const en = JSON.parse(readFileSync(new URL('../../../../Jellyfin.Plugin.JellyfinEnhanced/js/locales/en.json', import.meta.url)));
const aggregate = { Id: SERIES, Type: 'Series', TmdbId: '100', ProviderIds: { Tmdb: '100' }, DateCreated: OLD,
  LatestEpisodeIndex: { Season: 1, Episode: 10 }, LatestEpisodeAired: NOW - 2 * DAY, LatestEpisodeAdded: NOW - DAY };
const finale = { Id: EPISODE, Type: 'Episode', SeriesId: SERIES, SeriesTmdbId: '100', ParentIndexNumber: 1,
  IndexNumber: 10, SeasonNumber: 1, EpisodeNumber: 10, PremiereDate: NOW - 2 * DAY, DateCreated: NOW - DAY };
// TMDB names no regular finale (its last aired is a special), but its counts show S1E10 ends the show.
const schedule = { status: 'Ended', lastAired: { date: '2026-10-29', season: 0, episode: 8 }, seasonEpisodes: { 1: 10 } };
const card = (id, type, played) => `<div class="card" data-id="${id}" data-type="${type}"><div class="cardScalable">${played ? '<div class="cardIndicators"><div class="playedIndicator"></div></div>' : ''}<div class="cardImageContainer"></div><div class="cardOverlayContainer"></div></div></div>`;

/** Real pipeline + renderer, with only the HTTP boundaries replaced by caller-filtered fixtures. */
async function setup(t, { cache = false, cards = [aggregate, finale], parent = aggregate, parents = [], facts = schedule, parentResponse = null, scanCost = 0, batchDelay = 0, played = false, listeners = null } = {}) {
  const changes = new Map(), calls = [], idle = [], timers = new Map();
  let clock = 0, timerId = 0;
  /** Drive idle slices and their debounce timers in order, independent of CPU load. */
  const flush = async (ms = 0) => {
    const until = clock + ms;
    for (let steps = 0; steps < 10000; steps++) {
      // Let async fixture responses enqueue their continuation before deciding we are idle.
      await delay(0);
      if (idle.length) {
        idle.shift()({ timeRemaining: () => 50 });
        continue;
      }
      const next = [...timers].filter(([, timer]) => timer.at <= until).sort((a, b) => a[1].at - b[1].at)[0];
      if (!next) { clock = until; return; }
      const [id, timer] = next;
      timers.delete(id);
      clock = timer.at;
      timer.run();
    }
    assert.fail('tag scheduler did not settle');
  };
  const items = new Map(cards.map(item => [item.Id, item]));
  if (parent) items.set(SERIES, parent);
  for (const item of parents) items.set(item.Id, item);
  let epoch = 0;
  const h = createHarness({
    html: cards.map(item => card(item.Id, item.Type, played === true || played === item.Id)).join(''),
    globals: {
      setTimeout: (fn, ms = 0, ...args) => { const id = ++timerId; timers.set(id, { at: clock + ms, run: () => fn(...args) }); return id; },
      clearTimeout: id => timers.delete(id),
      requestIdleCallback: fn => idle.push(fn), IntersectionObserver: class {
      constructor(fn) { this.fn = fn; } observe(target) { queueMicrotask(() => this.fn([{ target, isIntersecting: true, boundingClientRect: target.getBoundingClientRect() }])); }
      unobserve() {} disconnect() {}
    } },
    JE: {
      currentSettings: { statusTagsEnabled: true, statusTagsTrending: false },
      pluginConfig: { StatusTagsEnabled: true, TmdbEnabled: true, TagCacheServerMode: cache },
      t: key => en[key] || key,
      _cacheManager: { register() {}, markDirty() {} },
      helpers: { onBodyMutation() {}, onNavigate() {}, addCSS() {} },
      session: { getUserId: () => 'user-a', getServerId: () => 'server-a', getEpoch: () => epoch,
        isCurrent: e => e === epoch, onUserChange: (key, fn) => changes.set(key, fn) }
    },
    apiClient: {
      getUrl: (path, params) => `${path}${params ? '?' + new URLSearchParams(params) : ''}`,
      getItem: async (_, id) => items.get(id) || null,
      ajax: async options => {
        calls.push(options);
        if (options.url.includes('/tag-cache/')) return { items: Object.fromEntries(items), count: items.size, version: 1, timestamp: 1, filterRevision: 'caller' };
        if (options.url.includes('/tag-data/')) {
          if (batchDelay) await new Promise(resolve => h.window.setTimeout(resolve, batchDelay));
          const ids = JSON.parse(options.data);
          if (parentResponse && ids.length === 1 && ids[0] === SERIES) return parentResponse.promise;
          return { StripRevision: 'none', Items: ids.map(id => items.get(id)).filter(Boolean) };
        }
        if (options.url.includes('/status-tags/series')) {
          const ids = new URL(options.url, 'http://jellyfin.test').searchParams.get('ids').split(',');
          return Object.fromEntries(ids.map(id => [id, facts]));
        }
        throw new Error(`Unexpected URL: ${options.url}`);
      }
    }
  });
  t.after(() => h.close());
  h.window.Date.now = () => NOW;
  if (scanCost) { let elapsed = 0; h.window.performance.now = () => (elapsed += scanCost); }
  if (listeners) {
    // The page's one watcher itself, and who listens to it or to a single thing on the page.
    h.load('core/dom-observer.js');
    const { onBodyMutation, createObserver } = h.JE.core.dom;
    h.JE.helpers.onBodyMutation = h.JE.core.dom.onBodyMutation = (id, ...rest) => {
      const handle = onBodyMutation(id, ...rest);
      listeners.add(id);
      return { unsubscribe() { listeners.delete(id); handle.unsubscribe(); } };
    };
    h.JE.core.dom.createObserver = (id, ...rest) => {
      const observer = createObserver(id, ...rest), disconnect = observer.disconnect.bind(observer);
      listeners.add(id);
      return Object.assign(observer, { disconnect() { listeners.delete(id); disconnect(); } });
    };
  }
  for (const file of ['core/ui-kit.js', 'core/tag-renderer-base.js', 'tags/tag-pipeline.js', 'tags/status-vocabulary.js', 'tags/statustags.js']) h.load(file);
  h.JE.initializeStatusTags();
  h.JE.tagPipeline.initialize();
  await flush(500);
  return Object.assign(h, { calls, changes, idle, items, flush, key(id) { return h.document.querySelector(`[data-id="${id}"] .status-tag`)?.dataset.jeStatus ?? null; },
    switchUser() { epoch++; for (const fn of changes.values()) fn({ userId: 'user-b' }); } });
}

for (const cache of [false, true]) {
  test(`series and final regular episode agree with server cache ${cache ? 'on' : 'off'}`, async t => {
    // Episode first proves the batch preloads parent facts before any renderer runs.
    const h = await setup(t, { cache, cards: [finale, aggregate] });
    assert.equal(h.key(SERIES), 'series_finale');
    assert.equal(h.key(EPISODE), 'series_finale');
    const batches = h.calls.filter(c => c.url.includes('/tag-data/'));
    assert.equal(batches.length, cache ? 0 : 1, 'an already fetched parent needs no extra request');
    if (!cache) assert.match(batches[0].url, /latestEpisode=true/);
  });
  test(`episode-only page resolves caller-filtered parent with cache ${cache ? 'on' : 'off'}`, async t => {
    const h = await setup(t, { cache, cards: [finale] });
    assert.equal(h.key(EPISODE), 'series_finale');
    if (!cache) assert.ok(h.calls.some(c => c.url.includes('/tag-data/') && JSON.parse(c.data).includes(SERIES)));
  });
}

test('an episode whose file says it ends at 0 is the finale too when Jellyfin itself has to be asked', async t => {
  const h = await setup(t, { cards: [{ ...finale, IndexNumberEnd: 0 }] });
  assert.equal(h.key(EPISODE), 'series_finale');
});

for (const parent of [null, { ...aggregate, LatestEpisodeAired: null, LatestEpisodeIndex: null }]) {
  test(`batch finale cannot use an ${parent ? 'aggregate-stripped' : 'inaccessible'} parent`, async t => {
    const h = await setup(t, { cards: [finale], parent });
    assert.equal(h.key(EPISODE), 'newEpisode');
  });
}

test('TMDB\'s later final episode is not reached by the library\'s latest episode', async t => {
  const h = await setup(t, { facts: { status: 'Ended', lastAired: { date: '2026-10-29', season: 1, episode: 11 } } });
  assert.notEqual(h.key(SERIES), 'series_finale');
  assert.notEqual(h.key(EPISODE), 'series_finale');
});

test('without TMDB counts proving it, the library\'s latest episode is no series finale', async t => {
  const h = await setup(t, { facts: { status: 'Ended', lastAired: { date: '2026-10-29', season: 0, episode: 8 } } });
  assert.notEqual(h.key(SERIES), 'series_finale');
  assert.notEqual(h.key(EPISODE), 'series_finale');
});

test('a library episode short of the last season\'s count is no series finale', async t => {
  const h = await setup(t, { facts: { ...schedule, seasonEpisodes: { 1: 12 } } });
  assert.notEqual(h.key(SERIES), 'series_finale');
  assert.notEqual(h.key(EPISODE), 'series_finale');
});

test('season enrichment precedes the local season aggregate when the series aggregate is absent', async t => {
  const season = { ...aggregate, Id: SEASON, Type: 'Season', SeriesId: SERIES, IndexNumber: 1,
    LatestEpisodeIndex: { Season: 1, Episode: 9 } };
  const h = await setup(t, { cards: [finale, season], parent: null,
    facts: { ...schedule, lastRegularAired: { date: '2026-10-28', season: 1, episode: 10 } } });
  assert.equal(h.key(EPISODE), 'series_finale');
});

test('a fetched local season aggregate is the final fallback', async t => {
  const season = { ...aggregate, Id: SEASON, Type: 'Season', SeriesId: SERIES, IndexNumber: 1 };
  const h = await setup(t, { cards: [finale, season], parent: null });
  assert.equal(h.key(EPISODE), 'series_finale');
});

test('a parent response arriving after user change cannot populate the facts store', async t => {
  const response = deferred();
  const h = await setup(t, { cards: [finale], parentResponse: response });
  h.switchUser();
  response.resolve({ Items: [aggregate] });
  await h.flush(10);
  assert.equal(h.JE.tagPipeline.peekItemFacts?.(SERIES) ?? null, null);
});


test('an episode hot-cache hit refreshes expired parent facts while its schedule is still fresh', async t => {
  const h = await setup(t, { cards: [finale] });
  assert.equal(h.key(EPISODE), 'series_finale');
  h.window.Date.now = () => NOW + 11 * 60 * 1000;
  h.JE.reinitializeStatusTags();
  while (h.idle.length) h.idle.shift()({ timeRemaining: () => 50 });
  await h.flush(60);
  assert.equal(h.key(EPISODE), 'series_finale');
  assert.equal(h.calls.filter(c => c.url.includes('/status-tags/series')).length, 1, 'schedule remains fresh');
});

/** Drain idle slices until async schedule/parent facts have actually re-badged every episode. */
async function waitForFinales(h, episodes) {
  const deadline = performance.now() + 10000;
  while (!episodes.every(item => h.key(item.Id) === 'series_finale')) {
    if (performance.now() >= deadline) assert.fail('schedule/parent facts did not settle');
    while (h.idle.length) h.idle.shift()({ timeRemaining: () => 50 });
    await h.flush(1000);
  }
}

test('initial finale assertions wait for a delayed batch and the subsequent schedule timer', async t => {
  const h = await setup(t, { cards: [finale], batchDelay: 350 });
  await waitForFinales(h, [finale]);
  assert.equal(h.key(EPISODE), 'series_finale');
  assert.equal(h.calls.filter(c => c.url.includes('/tag-data/')).length, 2);
});

for (const count of [30, 230]) {
  test(`expired parents on a ${count}-series episode-only page use bounded batches and one live pass per batch`, async t => {
    const parents = Array.from({ length: count }, (_, i) => ({ ...aggregate, Id: (i + 1).toString(16).padStart(32, '0') }));
    const episodes = parents.map((parent, i) => ({ ...finale, Id: (i + 1001).toString(16).padStart(32, '0'), SeriesId: parent.Id }));
    // Two cards for one episode also exercise parent-id deduplication.
    const h = await setup(t, { parent: null, parents, cards: [...episodes, episodes[0]], scanCost: 100 });
    assert.ok(episodes.every(item => h.key(item.Id) === 'series_finale'));
    if (count === 30) assert.equal(h.calls.filter(c => c.url.includes('/tag-data/')).length, 2, 'initial episodes and parent facts each use one batch');
    const initialRequests = h.calls.length;
    const ajax = h.window.ApiClient.ajax;
    let inFlight = 0, maxInFlight = 0;
    h.window.ApiClient.ajax = async options => {
      if (!options.url.includes('/tag-data/')) return ajax(options);
      maxInFlight = Math.max(maxInFlight, ++inFlight);
      try {
        await Promise.resolve();
        return await ajax(options);
      } finally { inFlight--; }
    };
    h.window.Date.now = () => NOW + 11 * 60 * 1000;
    h.JE.reinitializeStatusTags();
    while (h.idle.length) h.idle.shift()({ timeRemaining: () => 50 });
    let passes = 0;
    const querySelectorAll = h.document.querySelectorAll.bind(h.document);
    h.document.querySelectorAll = selector => {
      const nodes = querySelectorAll(selector);
      // Visibility checks iterate the list; a live recomputation walks it with forEach.
      if (selector === '[data-je-status-live]') {
        const forEach = nodes.forEach.bind(nodes);
        nodes.forEach = callback => { passes++; return forEach(callback); };
      }
      return nodes;
    };
    await h.flush(500);
    while (h.idle.length) {
      while (h.idle.length) h.idle.shift()({ timeRemaining: () => 50 });
      await h.flush(60);
    }
    const refreshed = h.calls.slice(initialRequests).filter(c => c.url.includes('/tag-data/'));
    assert.equal(refreshed.length, Math.ceil(count / 200), 'expired parents share the existing 200-id lookup batches');
    assert.ok(refreshed.every(c => JSON.parse(c.data).length <= 200), 'no request exceeds the pipeline limit');
    assert.equal(maxInFlight, 1, 'parent batches drain serially');
    const ids = refreshed.flatMap(c => JSON.parse(c.data));
    assert.equal(ids.length, parents.length, 'each parent is fetched exactly once');
    assert.deepEqual(new Set(ids), new Set(parents.map(item => item.Id)));
    assert.equal(passes, refreshed.length, 'one live recomputation per completed batch');
    assert.equal(h.calls.slice(initialRequests).filter(c => c.url.includes('/status-tags/series')).length, 0, 'schedules remain fresh');
    assert.ok(episodes.every(item => h.key(item.Id) === 'series_finale'));
  });
}

test('reinitialising during a parent refresh keeps one drain and recomputes the new cards', async t => {
  const h = await setup(t, { cards: [finale] });
  const response = deferred(), ajax = h.window.ApiClient.ajax;
  let requests = 0;
  h.window.ApiClient.ajax = async options => {
    if (options.url.includes('/tag-data/')) {
      requests++;
      await response.promise;
    }
    return ajax(options);
  };
  h.window.Date.now = () => NOW + 11 * 60 * 1000;
  h.JE.reinitializeStatusTags();
  while (h.idle.length) h.idle.shift()({ timeRemaining: () => 50 });
  await h.flush(50);
  assert.equal(requests, 1);
  h.JE.reinitializeStatusTags();
  while (h.idle.length) h.idle.shift()({ timeRemaining: () => 50 });
  await h.flush(50);
  assert.equal(requests, 1, 'cleanup must not open a second drain while the old one is in flight');
  response.resolve();
  await h.flush(100);
  assert.equal(requests, 1, 'the new drain reuses facts completed by the previous lifetime');
  assert.equal(h.key(EPISODE), 'series_finale', 'the current cards are recomputed after the stale completion');
});

test('cache invalidation cannot reuse the previous parent aggregate', async t => {
  const h = await setup(t, { cards: [finale] });
  assert.equal(h.JE.tagPipeline.peekItemFacts(SERIES)?.LatestEpisodeIndex.Episode, 10);
  h.JE.currentSettings.statusTagsEnabled = false;
  await h.JE.tagPipeline.invalidateServerCache();
  assert.equal(h.JE.tagPipeline.peekItemFacts(SERIES), null);
});


test('live recomputation refreshes the series snapshot from authoritative parent facts', async t => {
  const h = await setup(t);
  assert.equal(h.key(SERIES), 'series_finale');
  assert.equal(h.key(EPISODE), 'series_finale');
  // A corrected library aggregate identifies E11, outside the finale window.
  // E10 remains newly added; the series must use the same corrected aggregate.
  h.JE.tagPipeline.rememberItemFacts({ ...aggregate,
    LatestEpisodeIndex: { Season: 1, Episode: 11 }, LatestEpisodeAired: NOW - 40 * DAY });
  h.window.dispatchEvent(new h.window.Event('focus'));
  assert.equal(h.key(EPISODE), 'newEpisode');
  assert.equal(h.key(SERIES), 'newEpisode');
  // Stripped/replaced facts must also clear the matching snapshot fields.
  h.JE.tagPipeline.rememberItemFacts({ Id: SERIES, Type: 'Series' });
  h.window.dispatchEvent(new h.window.Event('focus'));
  assert.equal(h.key(SERIES), null);
});


test('a series hot-cache redraw fetches expired facts in the existing card batch', async t => {
  const h = await setup(t, { facts: {} });
  const batches = () => h.calls.filter(c => c.url.includes('/tag-data/'));
  assert.equal(batches().length, 1);
  h.window.Date.now = () => NOW + 5 * 60 * 1000;
  h.JE.reinitializeStatusTags();
  while (h.idle.length) h.idle.shift()({ timeRemaining: () => 50 });
  await h.flush(200);
  assert.equal(batches().length, 1, 'a fresh snapshot needs no request and retains its age');
  h.window.Date.now = () => NOW + 11 * 60 * 1000;
  h.items.set(SERIES, { ...aggregate, LatestEpisodeIndex: { Season: 1, Episode: 11 } });
  h.JE.reinitializeStatusTags();
  while (h.idle.length) h.idle.shift()({ timeRemaining: () => 50 });
  assert.equal(h.JE.tagPipeline.peekItemFacts(SERIES), null, 'the old snapshot cannot renew expired facts');
  await h.flush(200);
  assert.equal(batches().length, 2, 'expiry queues one normal /tag-data batch without a schedule lookup');
  assert.deepEqual(JSON.parse(batches()[1].data), [SERIES], 'fresh episode snapshots need no refetch');
  assert.equal(h.JE.tagPipeline.peekItemFacts(SERIES).LatestEpisodeIndex.Episode, 11);
});


test('a cached projection retains its original fetch timestamp when restoring parent facts', async t => {
  const h = await setup(t, { cards: [] });
  const pipeline = h.JE.tagPipeline;
  h.window.Date.now = () => NOW + 5 * 60 * 1000;
  pipeline.rememberItemFacts(aggregate, SERIES, NOW);
  assert.equal(pipeline.peekItemFacts(SERIES).LatestEpisodeIndex.Episode, 10);
  pipeline.rememberItemFacts({ ...aggregate, LatestEpisodeIndex: { Season: 1, Episode: 11 } }, SERIES, NOW - 1000);
  assert.equal(pipeline.peekItemFacts(SERIES).LatestEpisodeIndex.Episode, 10, 'older cached facts cannot replace newer facts');
  h.window.Date.now = () => NOW + 11 * 60 * 1000;
  pipeline.rememberItemFacts(aggregate, SERIES, NOW);
  assert.equal(pipeline.peekItemFacts(SERIES), null, 'restoring the snapshot never extends the fetch TTL');
});


test('a parent response completing after the old fixed wait still updates an episode card', async t => {
  const response = deferred();
  const h = await setup(t, { cards: [finale], parentResponse: response });
  assert.notEqual(h.key(EPISODE), 'series_finale', 'the unresolved parent cannot establish the finale');
  await h.flush(650);
  response.resolve({ Items: [aggregate] });
  await h.flush(100);
  assert.equal(h.key(EPISODE), 'series_finale');
  assert.equal(h.calls.filter(c => c.url.includes('/tag-data/') && JSON.parse(c.data).includes(SERIES)).length, 1);
});

test('an ended show released in one drop is binge ready, a weekly one has a series finale', async t => {
  const drop = await setup(t, (() => { const show = { ...aggregate, PremiereDate: NOW - 3 * DAY }; return { cards: [show], parent: show }; })());
  assert.equal(drop.key(SERIES), 'binge_ready');
  const weekly = await setup(t, (() => { const show = { ...aggregate, PremiereDate: NOW - 60 * DAY }; return { cards: [show], parent: show }; })());
  assert.equal(weekly.key(SERIES), 'series_finale');
});

test('New Episode is not shown on a series the viewer has watched in full', async t => {
  const show = { ...aggregate, DateCreated: OLD, LatestEpisodeAdded: NOW - DAY, LatestEpisodeAired: NOW - DAY };
  const open = await setup(t, { cards: [show], parent: show, facts: { status: 'Returning Series' } });
  assert.equal(open.key(SERIES), 'newEpisode');
  const done = await setup(t, { cards: [show], parent: show, facts: { status: 'Returning Series' }, played: true });
  assert.notEqual(done.key(SERIES), 'newEpisode');
});

// The played check belongs to the card: a season is treated the same way, and another card's check says nothing.
test('a fully watched season hides New Episode too, and only the card\'s own played check counts', async t => {
  const season = { Id: SEASON, Type: 'Season', SeriesId: SERIES, SeriesTmdbId: '100', IndexNumber: 1, SeasonNumber: 1, DateCreated: OLD, LatestEpisodeAdded: NOW - DAY };
  const open = await setup(t, { cards: [season], facts: { status: 'Returning Series' } });
  assert.equal(open.key(SEASON), 'newEpisode');
  const done = await setup(t, { cards: [season], facts: { status: 'Returning Series' }, played: true });
  assert.notEqual(done.key(SEASON), 'newEpisode');
  // Two cards, only the season's is checked: the series card keeps its badge.
  const show = { ...aggregate, DateCreated: OLD, LatestEpisodeAdded: NOW - DAY, LatestEpisodeAired: NOW - DAY };
  const mixed = await setup(t, { cards: [show, season], parent: show, facts: { status: 'Returning Series' }, played: SEASON });
  assert.equal(mixed.key(SERIES), 'newEpisode');
  assert.notEqual(mixed.key(SEASON), 'newEpisode');
});

/** A show and its season, each with an episode added yesterday: "New Episode" until they are watched in full. */
const newShow = { ...aggregate, LatestEpisodeAired: NOW - DAY, Status: 'Ended' };
const newSeason = { Id: SEASON, Type: 'Season', SeriesId: SERIES, SeriesTmdbId: '100', IndexNumber: 1, SeasonNumber: 1, DateCreated: OLD, LatestEpisodeAdded: NOW - DAY };
/** The tag of each card of an item, in the order of the page. */
const tagsOf = (h, id) => [...h.document.querySelectorAll(`.card[data-id="${id}"]`)].map(el => el.querySelector('.status-tag')?.dataset.jeStatus ?? null);
/** How Jellyfin puts the check on a card that is on the page, and takes it off again. */
const CHECKS = {
  'an older card gets the check and loses it': (el, on) => {
    if (!on) return el.querySelector('.playedIndicator').remove();
    const check = el.ownerDocument.createElement('div');
    check.className = 'playedIndicator indicator';
    el.querySelector('.cardScalable').append(check);
  },
  'on a React card the count becomes the check': (el, on) => {
    const mark = el.querySelector('.indicator') ?? el.querySelector('.cardScalable').appendChild(Object.assign(el.ownerDocument.createElement('div'), { className: 'countIndicator indicator', textContent: '49' }));
    mark.className = on ? 'playedIndicator indicator' : 'countIndicator indicator';
    mark.replaceChildren(on ? el.ownerDocument.createElementNS('http://www.w3.org/2000/svg', 'svg') : '49');
  },
};
for (const [how, check] of Object.entries(CHECKS)) {
  test(`New Episode goes and comes back with the played check of a card on the page: ${how}`, async t => {
    const h = await setup(t, { cards: [newShow, newShow, newSeason], parent: newShow, facts: { status: 'Ended' }, listeners: new Set() });
    h.JE.currentSettings.statusTagsSeriesStatus = true;
    const [first, second] = h.document.querySelectorAll(`.card[data-id="${SERIES}"]`), season = h.document.querySelector(`.card[data-id="${SEASON}"]`);
    assert.deepEqual([tagsOf(h, SERIES), tagsOf(h, SEASON)], [['newEpisode', 'newEpisode'], ['newEpisode']]);
    const asked = h.calls.length;
    const told = async (on, ...cards) => { for (const el of cards) check(el, on); await h.flush(); };
    // Twice: a card stays followed.
    for (const round of ['first', 'second']) {
      await told(true, season);
      assert.deepEqual([tagsOf(h, SERIES), tagsOf(h, SEASON)], [['newEpisode', 'newEpisode'], [null]], `${round} time: only the season is watched`);
      await told(true, first, second);
      assert.deepEqual([tagsOf(h, SERIES), tagsOf(h, SEASON)], [['ended', 'ended'], [null]], `${round} time: every card of the show follows`);
      await told(false, first, second, season);
      assert.deepEqual([tagsOf(h, SERIES), tagsOf(h, SEASON)], [['newEpisode', 'newEpisode'], ['newEpisode']], `${round} time: marked not watched again`);
    }
    assert.equal(h.calls.length, asked, 'the server is not asked for it');
  });
}

test('a card drawn as watched says New Episode once its check is taken off', async t => {
  const h = await setup(t, { cards: [newShow], parent: newShow, facts: { status: 'Ended' }, played: true, listeners: new Set() });
  assert.deepEqual(tagsOf(h, SERIES), [null]);
  h.document.querySelector('.playedIndicator').remove();
  await h.flush();
  assert.deepEqual(tagsOf(h, SERIES), ['newEpisode']);
});

/**
 * Open a title's own page as Jellyfin draws it: a poster that has no check and names its title only in the picture's address,
 * and in the same go the button beside the title.
 */
async function openOwnPage(h, item, { played, buttonFor = item.Id }) {
  const page = h.document.createElement('div');
  page.id = 'itemDetailPage';
  page.innerHTML = `<div class="detailImageContainer"><div class="card portraitCard"><div class="cardBox"><div class="cardScalable"><div class="cardPadder"></div><div class="cardImageContainer" style="background-image: url('http://jellyfin.test/Items/${item.Id}/Images/Primary')"></div></div></div></div></div>
    <div class="mainDetailButtons"><button class="btnPlaystate" data-id="${buttonFor}" data-type="${item.Type}" data-played="${played}"></button></div>`;
  const tag = () => page.querySelector('.detailImageContainer .status-tag')?.dataset.jeStatus ?? null, said = [];
  new h.window.MutationObserver(() => { if (tag() !== said.at(-1)) said.push(tag()); }).observe(page, { subtree: true, childList: true });
  h.document.body.append(page);
  await h.flush(500);
  return { page, tag, said, press: async on => { page.querySelector('.btnPlaystate').setAttribute('data-played', String(on)); await h.flush(); } };
}
for (const item of [newShow, newSeason]) {
  test(`the poster on the own page of a ${item.Type} goes by the page's own played button`, async t => {
    const h = await setup(t, { cards: [], parent: newShow, parents: [newSeason], facts: { status: 'Ended' }, listeners: new Set() });
    h.JE.currentSettings.statusTagsSeriesStatus = true;
    const done = item === newShow ? 'ended' : null;
    const own = await openOwnPage(h, item, { played: true });
    assert.equal(own.tag(), done, 'opened watched');
    assert.ok(!own.said.includes('newEpisode'), `nothing else was said while the page opened: ${own.said}`);
    const asked = h.calls.length;
    for (const on of [false, true, false]) {
      await own.press(on);
      assert.equal(own.tag(), on ? done : 'newEpisode', on ? 'marked watched' : 'marked not watched');
    }
    assert.equal(h.calls.length, asked, 'the server is not asked for it');
  });
}

test('the played button of another title says nothing about a poster', async t => {
  const h = await setup(t, { cards: [], parent: newShow, facts: { status: 'Ended' }, listeners: new Set() });
  const own = await openOwnPage(h, newShow, { played: true, buttonFor: SEASON });
  assert.equal(own.tag(), 'newEpisode');
});

test('the page is listened to for the played check only while a tag on it goes by that check', async t => {
  // This show says "New Episode" until its schedule is there, "Series Finale" from then on.
  const others = new Set();
  const plain = await setup(t, { cards: [aggregate, finale], listeners: others });
  plain.document.body.append(plain.document.createElement('p'));
  await plain.flush();
  const listeners = new Set();
  const h = await setup(t, { cards: [newShow, finale], parent: newShow, facts: { status: 'Ended' }, listeners });
  assert.equal(listeners.size, others.size + 1, 'one more listener, for the show with a new episode');
  h.document.querySelector(`.card[data-id="${SERIES}"]`).remove();
  await h.flush();
  assert.deepEqual(listeners, others, 'gone with the last such card');
  const { page } = await openOwnPage(h, newShow, { played: false });
  assert.equal(listeners.size, others.size + 2, 'a poster on its own page: its button, too');
  page.remove();
  await h.flush();
  assert.deepEqual(listeners, others, 'gone with that page');
});

test('Binge Ready is the series card only, up to the three-day limit, and needs a premiere date', async t => {
  // The final episode aired two days ago: a premiere five days ago is three days before it, six is four.
  const show = days => ({ ...aggregate, PremiereDate: NOW - days * DAY });
  const edge = await setup(t, { cards: [show(5), finale], parent: show(5) });
  assert.equal(edge.key(SERIES), 'binge_ready');
  assert.equal(edge.document.querySelector(`[data-id="${SERIES}"] .status-tag`).textContent.trim(), 'Binge Ready');
  assert.equal(edge.key(EPISODE), 'series_finale', 'the final episode\'s own card is still the finale');
  const past = await setup(t, { cards: [show(6)], parent: show(6) });
  assert.equal(past.key(SERIES), 'series_finale');
  const undated = await setup(t, { cards: [aggregate], parent: aggregate });
  assert.equal(undated.key(SERIES), 'series_finale', 'nothing says it was one drop');
});
