import { spoilerState as stateFixture } from '../../helpers/spoiler-state.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHarness, jsonResponse } from '../../helpers/harness.mjs';

// What the server sends for a protected movie: see SpoilerSeerrRedactor.
const redactedMovie = () => ({
  id: 603, title: 'Film', overview: 'Spoiler Guard activated', runtime: 136, jeSpoilerGuard: true, jeYear: '1999',
  genres: [{ id: 1, name: 'Action' }], jeRuleKeywords: [{ id: 9, name: 'secret keyword' }],
  credits: { cast: [{ id: 1, name: 'Actor' }], crew: [] },
  mediaInfo: { status: 5 },
});
const fullMovie = () => ({
  id: 603, title: 'Film', overview: 'Secret plot', tagline: 'Secret tagline', runtime: 136, releaseDate: '1999-03-31',
  genres: [{ id: 1, name: 'Action' }], keywords: [{ id: 9, name: 'secret keyword' }],
  credits: { cast: [{ id: 1, name: 'Actor', character: 'Secret role' }], crew: [] },
  relatedVideos: [{ site: 'YouTube', key: 'abc', type: 'Trailer', name: 'Secret trailer', url: 'https://youtube.test/abc' }],
  mediaInfo: { status: 5 },
});

function moreInfo(t, JE = {}) {
  const h = createHarness({ JE: {
    pluginConfig: {}, escapeHtml: value => String(value ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'),
    t: key => key, cdn: { flagPng: code => `/flag/${code}.png`, selfhst: path => `/cdn/${path}` }, ...JE,
  } });
  t.after(() => h.close());
  h.window.CSS = { escape: value => value };
  h.load('jellyseerr/seerr-status.js');
  for (const part of ['data', 'badges', 'seasons', 'render']) h.load(`jellyseerr/moreinfo/more-info-modal-${part}.js`);
  const internal = h.JE.internals.moreInfoModal;
  const render = (data, mediaType = 'movie') => {
    const host = h.document.createElement('div');
    host.innerHTML = internal.buildModalContent(data, mediaType);
    return host;
  };
  return { ...h, internal, render };
}

test('More Info renders the redacted body without the fields the server removed', t => {
  const { render } = moreInfo(t);
  const modal = render(redactedMovie());
  assert.equal(modal.querySelector('.overview-section p').textContent, 'Spoiler Guard activated');
  assert.equal(modal.querySelector('.tagline'), null);
  assert.equal(modal.querySelector('.keywords-section'), null);
  assert.doesNotMatch(modal.textContent, /secret/i);
  assert.equal(modal.querySelector('.person-character').textContent, '');
  assert.equal(modal.querySelector('.year').textContent, '(1999)');
});

test('More Info still renders those fields, and the year from the date, on an unprotected title', t => {
  const { render } = moreInfo(t);
  const modal = render(fullMovie());
  assert.equal(modal.querySelector('.overview-section p').textContent, 'Secret plot');
  assert.equal(modal.querySelector('.tagline').textContent, 'Secret tagline');
  assert.ok(modal.querySelector('.keywords-section'));
  assert.equal(modal.querySelector('.person-character').textContent, 'Secret role');
  assert.equal(modal.querySelector('.year').textContent, '(1999)');
});

test('backfill fills what the server left in and nothing it took out', async t => {
  // Season 1 stayed visible and is missing upstream, so TMDB supplies it. Season 2 is
  // protected, so the same passthrough sends nothing for it.
  const lookup = async () => ({ seasons: [{ season_number: 1, overview: 'First plot' }, { season_number: 2 }] });
  const { internal, document } = moreInfo(t, { pluginConfig: { TmdbEnabled: true }, jellyseerrAPI: { fetchTmdbTvDetails: lookup, fetchTvSeasonDetails: async () => ({}) } });
  const modal = document.createElement('div');
  modal.dataset.tmdbId = '7';
  modal.innerHTML = [1, 2].map(n => `<div class="season-card" data-season-number="${n}"><div class="season-poster"></div><div class="season-info"></div><div class="season-meta"></div></div>`).join('');
  internal.state.currentModal = modal;
  await internal.backfillSeasonMetadata(7, { id: 7, jeSpoilerGuard: true, seasons: [{ seasonNumber: 1, episodeCount: 7 }, { seasonNumber: 2, episodeCount: 8 }] });
  assert.equal(modal.querySelector('[data-season-number="1"] .season-overview').textContent, 'First plot');
  assert.equal(modal.querySelector('[data-season-number="2"] .season-overview'), null);
});

test('a protected season keeps its year on its card, from each source that has it', async t => {
  const { internal, render, document } = moreInfo(t, { pluginConfig: { TmdbEnabled: true }, jellyseerrAPI: {
    fetchTmdbTvDetails: async () => ({ seasons: [{ season_number: 3, jeYear: '2022' }] }),
    // Seerr's TVDB mode sends seasons with no date, so this year is the first episode's.
    fetchTvSeasonDetails: async (_id, number) => (number === 4 ? { episodes: [{ jeYear: '2023' }] } : {}),
    resolveJellyseerrBaseUrl: () => '',
  } });
  const details = { id: 7, jeSpoilerGuard: true, seasons: [
    { seasonNumber: 2, episodeCount: 8, jeYear: '2021' }, { seasonNumber: 3, episodeCount: 8 }, { seasonNumber: 4, episodeCount: 8 },
  ] };
  const modal = render(details, 'tv');
  assert.match(modal.querySelector('[data-season-number="2"] .season-meta').textContent, /2021/);
  modal.dataset.tmdbId = '7';
  document.body.appendChild(modal);
  internal.state.currentModal = modal;
  await internal.backfillSeasonMetadata(7, details);
  for (const [number, year] of [[2, '2021'], [3, '2022'], [4, '2023']]) {
    assert.match(modal.querySelector(`[data-season-number="${number}"] .season-meta`).textContent, new RegExp(year));
  }
});

function seasonCards(document, numbers) {
  const modal = document.createElement('div');
  modal.dataset.tmdbId = '7';
  modal.innerHTML = numbers.map(n => `<div class="season-card" data-season-number="${n}"><div class="season-poster"></div><div class="season-info"><div class="season-name">Season ${n}</div></div><div class="season-meta"></div></div>`).join('');
  return modal;
}

test('a started season the server sends whole fills its card on a protected title', async t => {
  // Season 2 was proven by an id the details don't have. Season 3 wasn't, so it stays as sent.
  const own = { 2: { name: 'The Real Name', overview: 'Allowed plot', posterPath: '/own.jpg' }, 3: { name: 'Season 3' } };
  const { internal, document } = moreInfo(t, { jellyseerrAPI: { fetchTvSeasonDetails: async (_id, number) => own[number] } });
  const modal = seasonCards(document, [2, 3]);
  internal.state.currentModal = modal;
  await internal.backfillSeasonMetadata(7, { id: 7, jeSpoilerGuard: true, posterPath: '/show.jpg', seasons: [{ seasonNumber: 2, name: 'Season 2', episodeCount: 8 }, { seasonNumber: 3, name: 'Season 3', episodeCount: 8 }] });
  const card = number => modal.querySelector(`[data-season-number="${number}"]`);
  assert.equal(card(2).querySelector('.season-name').textContent, 'The Real Name');
  assert.equal(card(2).querySelector('.season-overview').textContent, 'Allowed plot');
  assert.match(card(2).querySelector('img').src, /\/own\.jpg$/);
  assert.equal(card(3).querySelector('.season-overview'), null);
  assert.match(card(3).querySelector('img').src, /\/show\.jpg$/);
});

test('an unprotected title keeps filling its cards the way it always has', async t => {
  const { internal, document } = moreInfo(t, { jellyseerrAPI: { fetchTvSeasonDetails: async () => ({ name: 'Other Name', overview: 'Other plot' }) } });
  const modal = seasonCards(document, [2]);
  internal.state.currentModal = modal;
  await internal.backfillSeasonMetadata(7, { id: 7, seasons: [{ seasonNumber: 2, name: 'Season 2', episodeCount: 8 }] });
  assert.equal(modal.querySelector('.season-name').textContent, 'Season 2');
  assert.equal(modal.querySelector('.season-overview'), null);
});

test('a backfill for one modal never writes into the one that replaced it', async t => {
  let release;
  const lookup = () => new Promise(resolve => { release = resolve; });
  const { internal, document } = moreInfo(t, { pluginConfig: { TmdbEnabled: true }, jellyseerrAPI: { fetchTmdbTvDetails: lookup } });
  const card = () => {
    const modal = document.createElement('div');
    modal.dataset.tmdbId = '7';
    modal.innerHTML = '<div class="season-card" data-season-number="2"><div class="season-poster"></div><div class="season-info"></div><div class="season-meta"></div></div>';
    return modal;
  };
  internal.state.currentModal = card();
  const running = internal.backfillSeasonMetadata(7, { id: 7, seasons: [{ seasonNumber: 2, episodeCount: 8 }] });
  // Same title, reopened with the guard on, while the old lookup is still out.
  const reopened = card();
  internal.state.currentModal = reopened;
  release({ seasons: [{ season_number: 2, overview: 'Secret season plot' }] });
  await running;
  assert.equal(reopened.querySelector('.season-overview'), null);
});

test('backfill after protected details carries the verdict on both lookups', async t => {
  const sent = [];
  const record = async (...args) => { sent.push(args.at(-1)); return {}; };
  const { internal } = moreInfo(t, { pluginConfig: { TmdbEnabled: true }, jellyseerrAPI: {
    followUpOptions: details => (details?.jeSpoilerGuard ? { marker: true } : undefined),
    fetchTmdbTvDetails: record, fetchTvSeasonDetails: record,
  } });
  internal.state.currentModal = { dataset: { tmdbId: '7' }, querySelector: () => null };
  await internal.backfillSeasonMetadata(7, { id: 7, jeSpoilerGuard: true, seasons: [{ seasonNumber: 2, episodeCount: 8 }] });
  assert.deepEqual(sent, [{ marker: true }, { marker: true }]);
});

test('follow-ups to protected details say so, and others send nothing extra', async t => {
  const api = requestRules(t, []);
  assert.equal(api.followUpOptions({ jeSpoilerGuard: true }).headers['X-JE-Spoiler-Guarded'], '1');
  assert.equal(api.followUpOptions({ jeSpoilerGuard: true }).skipCache, true);
  // Naming the items lets the server reach the caller's progress with no id in common.
  assert.equal(api.followUpOptions({ jeSpoilerGuard: true, jeSpoilerGuardItems: ['aa', 'bb'] }).headers['X-JE-Spoiler-Guarded'], 'aa,bb');
  assert.equal(api.followUpOptions({ jeSpoilerGuard: true, jeSpoilerGuardItems: [] }).headers['X-JE-Spoiler-Guarded'], '1');
  assert.equal(api.followUpOptions({ id: 1 }), undefined);
  assert.equal(api.followUpOptions(null), undefined);
});

test('the ratings request after protected details carries the verdict', async t => {
  const sent = [];
  const { internal } = moreInfo(t, {
    requestManager: { fetchWithRetry: async (_url, options) => { sent.push(options.headers); return { json: async () => ({}) }; } },
    jellyseerrAPI: { followUpOptions: details => (details?.jeSpoilerGuard ? { headers: { 'X-JE-Spoiler-Guarded': '1' } } : undefined) },
  });
  await internal.fetchRatings(1, 'movie', { jeSpoilerGuard: true });
  await internal.fetchRatings(2, 'movie', { id: 2 });
  assert.equal(sent[0]['X-JE-Spoiler-Guarded'], '1');
  assert.equal(sent[1]['X-JE-Spoiler-Guarded'], undefined);
});

test('More Info always asks the server, whose answer depends on the current guards', async t => {
  const calls = [];
  const { internal } = moreInfo(t, { jellyseerrAPI: {
    fetchMovieDetails: async (...args) => { calls.push(args); return { id: 1 }; },
    fetchTvShowDetails: async (...args) => { calls.push(args); return { id: 2 }; },
  } });
  await internal.fetchMediaDetails(1, 'movie');
  await internal.fetchMediaDetails(2, 'tv');
  assert.deepEqual(calls.map(args => args[1]?.skipCache), [true, true]);
});

function spoilerState(t, plugin = async () => stateFixture(), JE = {}) {
  const cleared = [], events = [];
  const h = createHarness({ JE: {
    pluginConfig: { SpoilerBlurEnabled: true },
    core: { api: { plugin, manager: { clearCacheMatching: pattern => cleared.push(pattern) } } },
    ...JE,
  } });
  t.after(() => h.close());
  h.window.addEventListener('je:spoiler-state-changed', () => events.push(true));
  h.load('enhanced/spoilerguard/ids.js');
  h.load('enhanced/spoilerguard/state.js');
  return { ...h, cleared, events, state: h.JE.internals.spoilerGuard };
}

test('a guard change drops every response the server shapes per title', async t => {
  // '/arr/': the calendar's next month and the next page of the requests, on their way when the guard changes.
  // 'anilist': its reviews are left out of the answer while the title is guarded.
  const expected = ['jellyseerr', 'tmdb', 'anilist', 'mdblist-ratings', '/arr/'];
  for (const [name, change] of [
    ['series on', s => s.enableForSeries('AA-BB')], ['series off', s => s.disableForSeries('AA-BB')],
    ['movie on', s => s.enableForMovie('AA-BB', 'Film')], ['movie off', s => s.disableForMovie('AA-BB')],
    ['collection on', s => s.enableForCollection('AA-BB', 'Saga')], ['collection off', s => s.disableForCollection('AA-BB')],
    ['pending on', s => s.enableForTmdb('tv', 42, 'Show')], ['pending off', s => s.disableForTmdb('tv', 42)],
    ['preferences', s => s.setUserPrefs({ HideRatings: false })],
  ]) {
    const h = spoilerState(t);
    await change(h.state);
    assert.deepEqual(h.cleared, expected, name);
    assert.equal(h.events.length, 1, name);
  }
});

test('reading guard state or a failed change leaves those responses alone', async t => {
  const h = spoilerState(t, async (_path, options) => {
    if (options?.method) throw new Error('offline');
    return stateFixture();
  });
  await h.state.loadState();
  await assert.rejects(h.state.enableForSeries('AA-BB'));
  assert.deepEqual(h.cleared, []);
  assert.equal(h.events.length, 0);
});

function seerrToggle(t, { plugin = async (path) => path === '/spoiler-blur/series' ? stateFixture() : ({ promoted: 'pending', removed: true }), data = { id: 42 }, translate = key => key, mediaType = 'tv' } = {}) {
  const opened = [];
  const toasts = [];
  let epoch = 0;
  const session = { getEpoch: () => epoch, isCurrent: e => e === epoch, onUserChange: () => {} };
  const h = spoilerState(t, plugin, { t: translate, toast: text => toasts.push(text), session, jellyseerrMoreInfo: { open: async (...args) => opened.push(args) } });
  h.load('enhanced/spoilerguard/seerr-toggle.js');
  h.state.confirmDisableSpoiler = async () => true;
  const button = h.state.buildSeerrToggle(data, mediaType);
  const modal = h.document.createElement('div');
  modal.className = 'je-more-info-modal';
  modal.appendChild(button);
  h.document.body.appendChild(modal);
  return { ...h, opened, toasts, button, modal, switchUser: () => { epoch++; }, settle: () => new Promise(resolve => h.window.setTimeout(resolve, 0)) };
}

test('the Seerr toggle trusts the server over ids that do not match this library', async t => {
  const h = seerrToggle(t, { data: { id: 42, jeSpoilerGuard: true, mediaInfo: { jellyfinMediaId: 'other-server' } } });
  assert.equal(h.button.getAttribute('aria-pressed'), 'true');
});

test('the Seerr toggle only says pending for a title that has not arrived', async t => {
  const inLibrary = seerrToggle(t, { data: { id: 42, jeSpoilerGuard: true } });
  assert.match(inLibrary.button.textContent, /spoiler_blur_button_on/);
  const waiting = seerrToggle(t, { plugin: async path => (path === '/spoiler-blur/series' ? stateFixture({ PendingTmdb: { 'tv:42': {} } }) : {}) });
  await waiting.state.loadState();
  await waiting.settle();
  assert.match(waiting.button.textContent, /spoiler_blur_pending_button_on/);
});

test('changing the guard from More Info leaves the window open: it is filled anew when the server tells of the change', async t => {
  const h = seerrToggle(t);
  assert.equal(h.button.getAttribute('aria-pressed'), 'false');
  h.button.click();
  await h.settle();
  assert.equal(h.button.getAttribute('aria-pressed'), 'true');
  assert.deepEqual(h.opened, []);
});

test('the toast only promises a later arrival for a title that has not arrived', async t => {
  const waiting = seerrToggle(t);
  waiting.button.click();
  await waiting.settle();
  assert.deepEqual(waiting.toasts, ['spoiler_blur_pending_enabled_toast']);
  const inLibrary = seerrToggle(t, { plugin: async (_path, options) => options?.method ? { promoted: 'series', jellyfinId: 'AA-BB' } : stateFixture() });
  inLibrary.button.click();
  await inLibrary.settle();
  assert.deepEqual(inLibrary.toasts, ['spoiler_blur_enabled_toast']);
});

test('a title guarded through a collection shows a status, not a switch that does nothing', async t => {
  const h = seerrToggle(t, { data: { id: 42, jeSpoilerGuard: true, jeSpoilerGuardInherited: true } });
  assert.equal(h.button.getAttribute('aria-pressed'), 'true');
  assert.equal(h.button.disabled, true);
  // This locale doesn't have the hint yet, so it must not show the raw key.
  assert.equal(h.button.title, 'spoiler_blur_button_on');
  h.button.click();
  await h.settle();
  assert.deepEqual(h.opened, []);
  assert.deepEqual(h.toasts, []);
});

test('a locale that has the collection hint shows it', async t => {
  const translate = key => (key === 'spoiler_blur_inherited_hint' ? 'Protected through a collection.' : key);
  const h = seerrToggle(t, { data: { id: 42, jeSpoilerGuard: true, jeSpoilerGuardInherited: true }, translate });
  assert.equal(h.button.title, 'Protected through a collection.');
});

test('a disable the server could not carry out is not reported as done', async t => {
  const h = seerrToggle(t, { data: { id: 42, jeSpoilerGuard: true }, plugin: async (_path, options) => (options?.method ? { success: true, removed: false } : stateFixture()) });
  h.button.click();
  await h.settle();
  assert.deepEqual(h.toasts, ['spoiler_blur_pending_error_toast']);
  assert.deepEqual(h.opened, []);
});

test('a guard the TMDB id cannot reach comes off through the items the server named', async t => {
  for (const [mediaType, route] of [['tv', 'series'], ['movie', 'movies']]) {
    const sent = [];
    const h = seerrToggle(t, {
      mediaType, data: { id: 42, jeSpoilerGuard: true, jeSpoilerGuardItems: ['aabb', 'ccdd'] },
      plugin: async (path, options) => {
        if (!options?.method) return stateFixture();
        sent.push(path);
        return { success: true, removed: false };
      },
    });
    h.button.click();
    await h.settle();
    assert.deepEqual(sent, [`/spoiler-blur/pending/${mediaType}/42`, `/spoiler-blur/${route}/aabb`, `/spoiler-blur/${route}/ccdd`]);
    assert.deepEqual(h.toasts, ['spoiler_blur_pending_disabled_toast']);
    assert.equal(h.button.getAttribute('aria-pressed'), 'false');
  }
});

test('a user change during a disable stops it touching the new user\'s guards', async t => {
  for (const moment of ['confirmation', 'first request', 'item request']) {
    const sent = [];
    let release;
    const hold = value => new Promise(resolve => { release = () => resolve(value); });
    const h = seerrToggle(t, {
      data: { id: 42, jeSpoilerGuard: true, jeSpoilerGuardItems: ['aabb'] },
      plugin: async (path, options) => {
        if (!options?.method) return stateFixture();
        sent.push(path);
        const held = moment === 'first request' || (moment === 'item request' && path.startsWith('/spoiler-blur/series'));
        return held ? hold({ success: true, removed: true }) : { success: true, removed: true };
      },
    });
    if (moment === 'confirmation') h.state.confirmDisableSpoiler = () => hold(true);
    h.button.click();
    await h.settle();
    h.switchUser();
    release();
    await h.settle();
    const expected = { confirmation: [], 'first request': ['/spoiler-blur/pending/tv/42'], 'item request': ['/spoiler-blur/pending/tv/42', '/spoiler-blur/series/aabb'] };
    assert.deepEqual(sent, expected[moment], moment);
    assert.deepEqual(h.opened, [], moment);
    assert.deepEqual(h.toasts, [], moment);
  }
});

test('a disable that partly fails says so, and the title still counts as guarded', async t => {
  const h = seerrToggle(t, {
    data: { id: 42, jeSpoilerGuard: true, jeSpoilerGuardItems: ['aabb'] },
    plugin: async (path, options) => {
      if (!options?.method) return stateFixture();
      if (path.startsWith('/spoiler-blur/pending')) return { success: true, removed: true };
      throw new Error('offline');
    },
  });
  h.button.click();
  await h.settle();
  assert.deepEqual(h.toasts, ['spoiler_blur_pending_error_toast']);
  assert.equal(h.button.getAttribute('aria-pressed'), 'true');
});

test('a disable where nothing went through leaves the modal alone', async t => {
  const h = seerrToggle(t, {
    data: { id: 42, jeSpoilerGuard: true, jeSpoilerGuardItems: ['aabb'] },
    plugin: async (path, options) => {
      if (!options?.method) return stateFixture();
      if (path.startsWith('/spoiler-blur/pending')) return { success: true, removed: false };
      throw new Error('offline');
    },
  });
  h.button.click();
  await h.settle();
  assert.deepEqual(h.toasts, ['spoiler_blur_pending_error_toast']);
  assert.deepEqual(h.opened, []);
});

test('a guard change that lands after the modal is gone does not bring it back', async t => {
  for (const leave of [h => h.modal.remove(), h => { h.modal._isClosing = true; }, h => h.switchUser()]) {
    let finish;
    const h = seerrToggle(t, { plugin: (_path, options) => options?.method ? new Promise(resolve => { finish = resolve; }) : Promise.resolve(stateFixture()) });
    h.button.click();
    await h.settle();
    leave(h);
    finish({ promoted: 'pending' });
    await h.settle();
    assert.deepEqual(h.opened, []);
  }
});

for (const works of [true, false]) test(`pressed before the list of guards is there, the Seerr toggle keeps a remote's highlight, ${works ? 'and guards once it is' : 'also when it cannot be read'}`, async t => {
  let answer; const posts = [];
  const h = seerrToggle(t, { plugin: (path, options) => {
    if (options?.method) { posts.push(path); return Promise.resolve({ promoted: 'pending' }); }
    return new Promise((resolve, reject) => { answer = () => { if (works) resolve(stateFixture()); else reject(new Error('offline')); }; });
  } });
  if (!works) h.expectConsoleError(/state load failed/);
  const off = () => [h.button.disabled, h.button.getAttribute('aria-disabled')];
  h.button.focus(); h.button.click(); h.button.click();
  assert.deepEqual([off(), posts], [[false, 'true'], []]);
  answer(); await h.settle();
  assert.deepEqual([off(), h.document.activeElement === h.button, posts.length], [[false, works ? null : 'true'], true, works ? 1 : 0]);
  if (works) return;
  h.button.click(); await h.settle();
  assert.deepEqual(posts, [], 'without the list nothing is changed');
});

test('a failed guard change keeps the open modal', async t => {
  const h = seerrToggle(t, { plugin: async (_path, options) => {
    if (options?.method) throw new Error('offline');
    return stateFixture();
  } });
  h.button.click();
  await h.settle();
  assert.deepEqual(h.opened, []);
  assert.equal(h.button.disabled, false);
});

test('OK held too long on the Seerr toggle changes the guard once; letting go or clicking works again at once', async t => {
  const posts = [];
  let asked = 0;
  const h = seerrToggle(t, { plugin: async (path, options) => {
    if (!options?.method) return stateFixture();
    posts.push(`${options.method} ${path}`);
    return options.method === 'DELETE' ? { success: true, removed: true } : { promoted: 'pending' };
  } });
  h.state.confirmDisableSpoiler = async () => { asked++; return true; };
  await h.state.loadState();
  await h.settle();
  const press = (key, repeat = false) => {
    const init = key === 195 ? { key: 'Unidentified', keyCode: 195 } : { key };
    const event = new h.window.KeyboardEvent('keydown', { ...init, repeat, bubbles: true, cancelable: true });
    h.button.dispatchEvent(event);
    if (!event.defaultPrevented) h.button.click();
    return event;
  };
  h.button.focus();
  press('Enter');
  assert.equal(press('Enter', true).defaultPrevented, true, 'held Enter does not toggle back');
  assert.equal(press(' ', true).defaultPrevented, true, 'held Space does not toggle back');
  assert.equal(press(195, true).defaultPrevented, true, 'held Xbox A does not toggle back');
  await h.settle();
  assert.deepEqual([posts, asked, h.button.getAttribute('aria-pressed')], [['POST /spoiler-blur/pending/tv/42'], 0, 'true']);
  h.button.dispatchEvent(new h.window.KeyboardEvent('keyup', { key: 'Enter', bubbles: true }));
  press('Enter');
  assert.equal(press('Enter', true).defaultPrevented, true, 'held Enter on disable does not turn it back on');
  await h.settle();
  assert.deepEqual([posts, asked, h.button.getAttribute('aria-pressed')], [['POST /spoiler-blur/pending/tv/42', 'DELETE /spoiler-blur/pending/tv/42'], 1, 'false']);
  h.button.click();
  await h.settle();
  assert.equal(h.button.getAttribute('aria-pressed'), 'true');
  h.button.click();
  await h.settle();
  assert.deepEqual([asked, h.button.getAttribute('aria-pressed')], [2, 'false']);
});

function requestRules(t, rules) {
  const h = createHarness({ JE: {
    pluginConfig: { JellyseerrEnabled: true }, t: key => key, session: { getEpoch: () => 0, isCurrent: () => true, onUserChange: () => {} },
    core: { api: { fetch: async url => (/radarr|sonarr/.test(String(url)) ? [{ id: 0, isDefault: true, is4k: false }] : rules) } },
  } });
  t.after(() => h.close());
  h.load('jellyseerr/api.js');
  return h.JE.jellyseerrAPI;
}

test('request override rules see a protected title\'s keywords under their new name', async t => {
  const rule = { id: 1, sonarrServiceId: 0, keywords: '210024', profileId: 7, rootFolder: '/anime' };
  const api = requestRules(t, [rule]);
  const matched = await api.evaluateOverrideRules({ jeRuleKeywords: [{ id: 210024, name: 'anime' }] }, 'tv');
  const other = await api.evaluateOverrideRules({ jeRuleKeywords: [{ id: 5, name: 'Western' }] }, 'tv');
  const plain = await api.evaluateOverrideRules({ keywords: [{ id: 210024, name: 'anime' }] }, 'tv');
  assert.equal(plain?.profileId, 7);
  assert.equal(matched?.profileId, 7);
  assert.equal(other, null);
});

function releaseDates(t, responses, JE = {}) {
  const listeners = new Map();
  const h = createHarness({
    html: '<div id="info"></div>',
    apiClient: { getItem: async () => ({ Type: 'Movie', ProviderIds: { Tmdb: '42' } }) },
    fetch: async () => jsonResponse(responses.shift()),
    JE: { pluginConfig: { DEFAULT_REGION: 'US' }, t: key => key, helpers: { addCSS: () => {} }, session: { getEpoch: () => 0, isCurrent: () => true, onUserChange: (key, fn) => listeners.set(key, fn) }, internals: {},
      core: { api: { fetch: async url => (await h.window.fetch(url)).json() } }, ...JE },
  });
  t.after(() => h.close());
  h.load('enhanced/itemdetails/features-release-dates.js');
  return { ...h, api: h.JE.internals.features, container: h.document.getElementById('info'), switchUser: () => { for (const fn of listeners.values()) fn(); } };
}

test('a release lookup from before a guard change neither draws nor caches its dates', async t => {
  let release;
  const h = releaseDates(t, []);
  h.window.fetch = async () => jsonResponse(await new Promise(resolve => { release = resolve; }));
  h.container.replaceChildren();
  h.api.displayReleaseDate('movie', h.container);
  await new Promise(resolve => setImmediate(resolve));
  h.window.dispatchEvent(new h.window.CustomEvent('je:spoiler-state-changed'));
  release(dated());
  await new Promise(resolve => setImmediate(resolve));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(h.container.querySelectorAll('.mediaInfoItem-releaseDate').length, 0);
  // Nothing was cached, so the next visit asks again.
  let asked = 0;
  h.window.fetch = async () => { asked++; return jsonResponse({ results: [] }); };
  await show(h);
  assert.equal(asked, 1);
});

test('a guard change takes the chips already on the page with it', async t => {
  const h = releaseDates(t, [dated()]);
  await show(h);
  assert.equal(chips(h), 1);
  h.window.dispatchEvent(new h.window.CustomEvent('je:spoiler-state-changed'));
  assert.equal(chips(h), 0);
});

const dated = () => ({ results: [{ iso_3166_1: 'US', release_dates: [{ type: 3, release_date: '2025-01-05' }] }] });
const chips = h => h.container.querySelectorAll('.je-release-date-cinema').length;
const show = async h => {
  h.container.replaceChildren();
  h.api.displayReleaseDate('movie', h.container);
  await new Promise(resolve => setImmediate(resolve));
  await new Promise(resolve => setImmediate(resolve));
};

test('with guards on, chips follow what was played instead of keeping an answer for an hour', async t => {
  let now = 1000, asked = 0;
  const h = releaseDates(t, [], { spoilerBlur: { hasAnyState: () => true } });
  h.window.Date.now = () => now;
  h.window.fetch = async () => { asked++; return jsonResponse(dated()); };
  await show(h);
  await show(h);
  assert.equal(asked, 1, 'the page\'s repeat calls share one answer');
  now += 31 * 1000;
  await show(h);
  assert.equal(asked, 2);
});

test('with no guards, chips keep their answer for the hour they always did', async t => {
  let now = 1000, asked = 0;
  const h = releaseDates(t, [], { spoilerBlur: { hasAnyState: () => false } });
  h.window.Date.now = () => now;
  h.window.fetch = async () => { asked++; return jsonResponse(dated()); };
  await show(h);
  now += 59 * 60 * 1000;
  await show(h);
  assert.equal(asked, 1);
});

test('release chips do not outlive the guard they were fetched under', async t => {
  const h = releaseDates(t, [dated(), { results: [] }]);
  await show(h);
  assert.equal(chips(h), 1);
  h.window.dispatchEvent(new h.window.CustomEvent('je:spoiler-state-changed'));
  await show(h);
  assert.equal(chips(h), 0);
});

test('release chips do not carry over to another user, whose guards can differ', async t => {
  const h = releaseDates(t, [dated(), { results: [] }]);
  await show(h);
  assert.equal(chips(h), 1);
  h.switchUser();
  await show(h);
  assert.equal(chips(h), 0);
});

test('a movie on the list is in scope without asking the server', async t => {
  let calls = 0;
  const h = spoilerState(t, async path => {
    if (path.includes('in-scope')) calls++;
    return stateFixture({ Movies: { ccdd: {} }, Collections: { eeff: {} } });
  });
  await h.state.loadState();
  assert.equal(await h.state.isMovieInScope('CC-DD'), true);
  assert.equal(calls, 0);
});

test('with no guarded collections nothing can be in scope that way, so nothing is asked', async t => {
  let calls = 0;
  const h = spoilerState(t, async path => {
    if (path.includes('in-scope')) calls++;
    return stateFixture();
  });
  await h.state.loadState();
  assert.equal(await h.state.isMovieInScope('CC-DD'), false);
  assert.equal(calls, 0);
});

test('a movie only in a guarded collection is in scope on the server\'s word', async t => {
  const paths = [];
  const h = spoilerState(t, async path => {
    paths.push(path);
    return path.includes('in-scope') ? { inScope: true } : stateFixture({ Collections: { eeff: {} } });
  });
  await h.state.loadState();
  assert.equal(await h.state.isMovieInScope('CC-DD'), true);
  assert.equal(paths.at(-1), '/spoiler-blur/movies/ccdd/in-scope');
  // A read, so it must not look like a guard change.
  assert.deepEqual(h.cleared, []);
});

test('a failed collection lookup rejects, so Reviews falls to its fail-closed path', async t => {
  const h = spoilerState(t, async path => {
    if (path.includes('in-scope')) throw new Error('offline');
    return stateFixture({ Collections: { eeff: {} } });
  });
  await h.state.loadState();
  await assert.rejects(h.state.isMovieInScope('CC-DD'));
});

function responseCache(t) {
  const h = createHarness({ JE: { core: { navigation: { onNavigate: () => {} } } } });
  t.after(() => h.close());
  h.load('core/api-client.js');
  return h.JE.core.api.manager;
}

test('a response requested before a clear cannot write the old answer back', t => {
  const cache = responseCache(t);
  const requestedAt = cache.cacheStamp();
  cache.clearCacheMatching('jellyseerr');
  cache.setCache('jellyseerr:/movie/1', { overview: 'old' }, requestedAt);
  assert.equal(cache.getCached('jellyseerr:/movie/1'), null);
  // Another key, or a request from after the clear, stores as usual.
  cache.setCache('mdblist-ratings:/movie/1', { Found: true }, requestedAt);
  assert.ok(cache.getCached('mdblist-ratings:/movie/1'));
  cache.setCache('jellyseerr:/movie/2', { overview: 'new' }, cache.cacheStamp());
  assert.ok(cache.getCached('jellyseerr:/movie/2'));
  // So do callers that don't say when they asked.
  cache.setCache('jellyseerr:/movie/3', { overview: 'plain' });
  assert.ok(cache.getCached('jellyseerr:/movie/3'));
});

test('a clear that scrolled out of its history still stops an older response', t => {
  const cache = responseCache(t);
  const requestedAt = cache.cacheStamp();
  cache.clearCacheMatching('jellyseerr');
  // MDBList clears by key, so a burst of titles can push the clear above out of the record.
  for (let i = 0; i < 40; i++) cache.clearCacheMatching(`mdblist-ratings:/movie/${i}`);
  cache.setCache('jellyseerr:/movie/1', { overview: 'old' }, requestedAt);
  assert.equal(cache.getCached('jellyseerr:/movie/1'), null);
  cache.setCache('jellyseerr:/movie/2', { overview: 'new' }, cache.cacheStamp());
  assert.ok(cache.getCached('jellyseerr:/movie/2'));
});

function itemCache(t, getItem) {
  const h = createHarness({ JE: {
    pluginConfig: {}, session: { onUserChange: () => {} },
    core: { navigation: {}, dom: {}, ui: { escapeHtml: value => value } },
  }, apiClient: { getItem } });
  t.after(() => h.close());
  h.load('enhanced/helpers.js');
  return h;
}

test('an item fetched before a guard change cannot refill the cache afterwards', async t => {
  const pending = [];
  const h = itemCache(t, () => new Promise(resolve => pending.push(resolve)));
  const first = h.JE.helpers.getItemCached('one');
  h.window.dispatchEvent(new h.window.CustomEvent('je:spoiler-state-changed'));
  pending[0]({ Id: 'one', PremiereDate: '2019-01-01' });
  await first;
  const second = h.JE.helpers.getItemCached('one');
  assert.equal(pending.length, 2);
  pending[1]({ Id: 'one' });
  assert.equal((await second).PremiereDate, undefined);
});

test('Top Rated keeps a protected title where its hidden score puts it', async t => {
  const h = createHarness({ html: '<main id="detail"></main>' });
  t.after(() => h.close());
  h.JE.jellyseerrUI = { createJellyseerrCard(item) {
    const card = h.document.createElement('div');
    card.className = 'card';
    card.dataset.id = String(item.id);
    return card;
  } };
  // What the seerr group gives the sections (the slicing helpers, the address parsers) loads first.
  h.load('jellyseerr/seamless-scroll.js');
  h.load('jellyseerr/discovery/discovery-entry.js');
  h.load('jellyseerr/discovery/discovery-filter-utils.js');
  h.JE.discoveryFilter.waitForPageReady = async () => h.document.querySelector('#detail');
  h.JE.discoveryFilter.setupInfiniteScroll = () => {};
  h.JE.discoveryFilter.cleanupScrollObserver = () => {};
  h.JE.discoveryFilter.getSortMode = () => 'vote_average.desc';
  h.load('jellyseerr/discovery/discovery-base.js');
  const controller = h.JE.discoveryBase.createDiscovery({
    key: 'person', mode: 'client-paged', logLabel: 'Person Discovery',
    configKey: 'JellyseerrShowPersonDiscovery', pageSize: 3,
    getIdFromUrl: () => 'person-1',
    // 2 is protected: its score is gone, and a higher hidden one is what ranks it.
    resolveItems: async () => ({ title: 'Person', items: [
      { id: 1, mediaType: 'movie', voteAverage: 6 },
      { id: 2, mediaType: 'movie', jeSortRating: 9 },
      { id: 3, mediaType: 'movie', voteAverage: 7 },
    ] }),
  });
  await controller.render();
  assert.deepEqual([...h.document.querySelectorAll('.card')].map(card => Number(card.dataset.id)), [2, 3, 1]);
  controller.cleanup();
});

test('TV More Info offers validated phone links and plays eligible trailers locally', t => {
  const { load, document, render } = moreInfo(t);
  load('core/ui-kit.js');
  const movie = () => ({ ...fullMovie(), relatedVideos:[{site:'YouTube',type:'Trailer',key:'ABCDEFGHIJK',url:'https://www.youtube.com/watch?v=ABCDEFGHIJK'}], ratings: { imdb: { criticsScore: 8.7, url: 'https://imdb.test' } }, mediaInfo: { status: 5, jellyfinMediaId: 'jf1' } });
  assert.ok(render(movie()).querySelector('a[target="_blank"][href="https://www.youtube.com/watch?v=ABCDEFGHIJK"]'));
  document.documentElement.classList.add('layout-tv');
  const modal = render(movie());
  assert.equal(modal.querySelector('a[target]'), null);
  assert.equal(modal.querySelector('.trailer-item[href], a[title="IMDb Rating"]'), null);
  assert.ok(modal.querySelector('button.trailer-item'));
  assert.equal(modal.querySelector('[title="IMDb Rating"]').tagName, 'SPAN');
  const external = [...modal.querySelectorAll('a.je-more-info-rating-badge-item, a.je-more-info-fact:not(.jellyfin)')];
  assert.equal(external.length, 0);
  assert.ok(modal.querySelector('button.tmdb[data-qr]'));
  assert.equal(modal.querySelector('.je-more-info-fact.jellyfin').getAttribute('href'), '#!/details?id=jf1');
});

test('TV candidates are ordered, canonical, limited to six and need no library ID', t => {
  const {load,document,render} = moreInfo(t);
  load('core/ui-kit.js');
  document.documentElement.classList.add('layout-tv');
  const key='ABCDEFGHIJK', url=`https://www.youtube.com/watch?v=${key}`;
  const clip={type:'Trailer',site:'YouTube',name:'<b>unsafe</b>',key,url};
  const draw=entries=>render({...fullMovie(),mediaInfo:{},externalIds:{imdbId:'tt1234567'},relatedVideos:entries});
  const movie=draw([null,{...clip,type:'Clip'},clip,{...clip,key:'12345678901',url:undefined,type:'Teaser'},...Array(6).fill(clip)]);
  assert.equal(movie.querySelector('button.imdb').dataset.qr,'https://www.imdb.com/title/tt1234567');
  assert.deepEqual([...movie.querySelectorAll('button.trailer-item')].map(b=>b.dataset.video),[key,'12345678901',key,key,key,key]);
  assert.equal(movie.querySelector('.trailer-item b'),null);
  for(const bad of [{site:'Vimeo'},{key:'too-short'},{key:'abcdefghij☃'},...[url+'&v='+key,url+'x',url+'#',url.replace('https','http'),url.replace('www.','user@www.'),url.replace('.com','.com:444'),url.replace('watch','embed'),'javascript:alert(1)','',null].map(url=>({url}))]){
    assert.equal(draw([{...clip,...bad}]).querySelector('button.trailer-item,a.trailer-item'),null,JSON.stringify(bad));
  }
  assert.equal(draw([]).querySelector('.trailers-section'),null);
});
test('desktop trailers keep supplied safe URLs, order and six-slot limit without a player key', t => {
  const {render} = moreInfo(t);
  const urls = ['https://vimeo.com/123?x=1&y=2', 'https://youtu.be/ABCDEFGHIJK?t=10',
    'https://www.youtube.com/watch?v=ABCDEFGHIJK&list=example', 'https://www.youtube.com/embed/ABCDEFGHIJK',
    'http://media.example.org/preview#start', 'https://www.youtube.com/shorts/ABCDEFGHIJK'];
  const entries = [...urls, 'https://media.example.org/seventh'].map((url, i) => ({
    url, site: i === 0 ? 'Vimeo' : 'YouTube', type: i % 2 ? 'Teaser' : 'Trailer', name: String(i)
  }));
  const modal = render({...fullMovie(), relatedVideos: [{type: 'Clip'}, ...entries]});
  const links = [...modal.querySelectorAll('a.trailer-item')];
  assert.deepEqual(links.map(a => a.getAttribute('href')), urls);
  assert.ok(links.every(a => a.target === '_blank' && a.rel === 'noopener noreferrer'));
  assert.equal(modal.querySelector('button.trailer-item'), null);
});

test('desktop trailers reject unsafe or malformed destinations even with a valid key', t => {
  const {render} = moreInfo(t);
  for (const url of [null, '', 'javascript:alert(1)', 'data:text/html,test', 'file:///video', '//example.org/x',
    'https:///example.org', 'https://name@example.org/x', 'https://@example.org/x', 'https://example.org/%zz',
    'https://example.org/\nvideo', 'https://example.org\\evil', 'https://localhost/x', 'https://example..org/x']) {
    const video = {site: 'YouTube', key: 'ABCDEFGHIJK', name: 'test', type: 'Trailer', url};
    assert.equal(render({...fullMovie(), relatedVideos: [video]}).querySelector('a.trailer-item'), null);
  }
});

test('desktop rejects untrusted trailer and IMDb destinations', t=>{
  const {render}=moreInfo(t);
  const film=fullMovie();
  film.ratings={imdb:{url:'javascript:alert(1)',criticsScore:7}};
  film.relatedVideos[0].url='javascript:alert(1)';
  assert.equal(render(film).querySelector('a[href^="javascript:"]'),null);
});
