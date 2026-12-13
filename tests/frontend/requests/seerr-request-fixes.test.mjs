import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHarness } from '../helpers/harness.mjs';

// Audit follow-ups to #1158: what the request dialogs send, which servers they offer and which card a request marks.

function modalSetup(t) {
  const h = createHarness({ JE: {
    t: key => key, escapeHtml: value => String(value ?? ''), toast() {},
    pluginConfig: { JellyseerrEnabled: true, JellyseerrShowAdvanced: true },
    helpers: { isAdmin: () => true },
  } });
  t.after(() => h.close());
  const ticks = [];
  h.window.setInterval = fn => { ticks.push(fn); return ticks.length; };
  h.window.clearInterval = () => {};
  for (const file of ['core/ui-kit.js', 'jellyseerr/seerr-status.js', 'jellyseerr/modal.js']) h.load(file);
  const modal = h.JE.jellyseerrModal;
  const el = h.document.createElement('div');
  el.innerHTML = modal.createAdvancedOptionsHTML('movie', { showUser: true });
  h.document.body.appendChild(el);
  const server = (id, name, is4k) => ({ id, name, is4k, isDefault: true, activeProfileId: 1, activeDirectory: '/m', qualityProfiles: [{ id: 1, name: 'HD' }], rootFolders: [{ id: 1, path: '/m' }] });
  const data = { servers: [server(1, 'Radarr', false), server(2, 'Radarr 4K', true)], tags: [], users: [{ id: 5, displayName: 'Me' }, { id: 9, displayName: 'Other' }], currentUserId: 5 };
  return { h, modal, el, data, run: () => ticks.forEach(fn => fn()) };
}

test('a 4K request only offers 4K servers and a regular one only regular servers', t => {
  for (const [is4k, expected] of [[true, ['2']], [false, ['1']]]) {
    const { modal, el, data, run } = modalSetup(t);
    modal.populateAdvancedOptions(el, data, 'movie', is4k);
    run();
    const ids = [...el.querySelectorAll('#movie-server option')].map(o => o.value).filter(Boolean);
    assert.deepEqual(ids, expected);
  }
});

test('the server list is left whole when no server matches the request mode', t => {
  const { modal, el, data, run } = modalSetup(t);
  data.servers = data.servers.filter(s => !s.is4k);
  modal.populateAdvancedOptions(el, data, 'movie', true);
  run();
  assert.deepEqual([...el.querySelectorAll('#movie-server option')].map(o => o.value).filter(Boolean), ['1']);
});

test('"Request as" sends no userId for the caller themselves, and the other user when picked', t => {
  const { h, modal, el, data, run } = modalSetup(t);
  modal.populateAdvancedOptions(el, data, 'movie', false);
  run();
  const settings = () => modal.readAdvancedOptions(el, 'movie');
  assert.equal(el.querySelector('#movie-user').value, '5');
  assert.equal('userId' in settings(), false, 'own account is not named');
  el.querySelector('#movie-user').value = '9';
  assert.equal(settings().userId, 9);
  assert.ok(h);
});

function apiSetup(t, status, isAdmin = true) {
  const h = createHarness({ JE: {
    pluginConfig: { JellyseerrEnabled: true }, t: key => key, helpers: { isAdmin: () => isAdmin },
    session: { getEpoch: () => 0, isCurrent: () => true, onUserChange: () => {} },
    core: { api: { fetch: async () => status } },
  } });
  t.after(() => h.close());
  h.load('jellyseerr/api.js');
  return h.JE.jellyseerrAPI;
}

test('the "Request as" picker follows what Seerr lets this account do', async t => {
  for (const [status, admin, expected] of [
    [{ active: true, userFound: true, canSetRequestUser: false }, true, false],
    [{ active: true, userFound: true, canSetRequestUser: true }, true, true],
    [{ active: true, userFound: true, canSetRequestUser: null }, true, true],
    [{ active: true, userFound: true, canSetRequestUser: true }, false, false],
  ]) {
    const api = apiSetup(t, status, admin);
    await api.checkUserStatus();
    assert.equal(api.canSetRequestUser(), expected);
  }
});

function resultsSetup(t) {
  const h = createHarness({ JE: { t: key => key, escapeHtml: value => String(value ?? ''), pluginConfig: {} } });
  t.after(() => h.close());
  for (const file of ['core/ui-kit.js', 'jellyseerr/seerr-status.js', 'jellyseerr/ui/ui-icons.js', 'jellyseerr/ui/ui-results.js']) h.load(file);
  const card = (type, id, split) => {
    const c = h.document.createElement('div');
    c.className = 'jellyseerr-card';
    c.innerHTML = split
      ? `<div class="jellyseerr-button-group"><button class="jellyseerr-request-button jellyseerr-split-main jellyseerr-button-request" data-tmdb-id="${id}" data-media-type="${type}">Request</button><button class="jellyseerr-split-arrow"></button></div>`
      : `<button class="jellyseerr-request-button jellyseerr-button-request" data-tmdb-id="${id}" data-media-type="${type}">Request</button>`;
    h.document.body.appendChild(c);
    return c;
  };
  const fire = detail => h.document.dispatchEvent(new h.window.CustomEvent('jellyseerr-media-requested', { detail }));
  return { card, fire };
}

test('a request marks the card of its own media type, not another with the same TMDB id', t => {
  const { card, fire } = resultsSetup(t);
  const tv = card('tv', 100, false), movie = card('movie', 100, false);
  fire({ tmdbId: '100', mediaType: 'movie', is4k: false });
  assert.ok(movie.querySelector('button').classList.contains('jellyseerr-button-pending'));
  assert.ok(!tv.querySelector('button').classList.contains('jellyseerr-button-pending'));
});

test('a 4K request only marks the 4K arrow and leaves the regular request button alone', t => {
  const { card, fire } = resultsSetup(t);
  const c = card('movie', 7, true);
  fire({ tmdbId: '7', mediaType: 'movie', is4k: true });
  assert.ok(c.querySelector('.jellyseerr-split-arrow').classList.contains('jellyseerr-4k-pending'));
  assert.ok(!c.querySelector('.jellyseerr-split-main').classList.contains('jellyseerr-button-pending'));
  assert.equal(c.querySelector('.jellyseerr-split-main').disabled, false);
});

// The season dialog: request statuses from Seerr's requests list must not be read as media statuses (#1158 audit).
async function seasonModal(t, requests, seasonStatuses = []) {
  const h = createHarness({ JE: {
    t: key => key, escapeHtml: value => String(value ?? ''), toast() {},
    pluginConfig: { JellyseerrEnabled: true, JellyseerrShowAdvanced: false },
    helpers: { isAdmin: () => false },
  } });
  t.after(() => h.close());
  h.window.setInterval = () => 1;
  h.window.clearInterval = () => {};
  for (const file of ['core/ui-kit.js', 'jellyseerr/seerr-status.js', 'jellyseerr/modal.js', 'jellyseerr/ui/ui-icons.js', 'jellyseerr/ui/ui-quota.js', 'jellyseerr/ui/ui-season-modal.js']) h.load(file);
  const submitted = [];
  h.JE.internals.jellyseerrUi.markCardRequested = () => {};
  h.JE.jellyseerrAPI = {
    shouldShowAdvanced: () => false, willAutoApprove: () => false, canSetRequestUser: () => false,
    fetchRequestSettings: async () => ({ partialRequestsEnabled: true, enableSpecialEpisodes: false }),
    fetchTvShowDetails: async () => ({
      id: 5, name: 'Show', externalIds: { tvdbId: 1 },
      seasons: [1, 2, 3].map(n => ({ seasonNumber: n, name: `Season ${n}`, episodeCount: 8, airDate: '2024-01-01' })),
      mediaInfo: { status: 2, requests, seasons: seasonStatuses },
    }),
    fetchTvSeasonDetails: async () => ({}), fetchTmdbTvDetails: async () => null, fetchSonarrLookup: async () => [],
    fetchUserQuota: async () => null, followUpOptions: () => undefined, fetchAdvancedRequestData: async () => ({ servers: [], tags: [], users: [] }),
    requestTvSeasons: async (_id, seasons) => { submitted.push(seasons); },
    requestMedia: async () => { submitted.push('all'); },
  };
  await h.JE.jellyseerrUI.showSeasonSelectionModal(5, 'tv', 'Show', null, false);
  const el = h.document.querySelector('.jellyseerr-season-modal');
  const box = n => el.querySelector(`.jellyseerr-season-checkbox[data-season-number="${n}"]`);
  return { h, el, box, submitted };
}

test('a pending season request blocks that season, while declined and completed ones leave it requestable', async t => {
  const { box } = await seasonModal(t, [{ is4k: false, seasons: [{ seasonNumber: 1, status: 1 }, { seasonNumber: 2, status: 3 }, { seasonNumber: 3, status: 5 }] }]);
  assert.equal(box(1).disabled, true, 'pending request: not tickable');
  assert.equal(box(2).disabled, false, 'declined request: can ask again');
  assert.equal(box(3).disabled, false, 'completed request alone changes nothing');
});

test('an approved season request is shown as in progress and blocked', async t => {
  const { box } = await seasonModal(t, [{ is4k: false, seasons: [{ seasonNumber: 2, status: 2 }] }]);
  assert.equal(box(2).disabled, true);
  assert.equal(box(1).disabled, false);
});

test('a season that is ticked and then blocked is not sent with the request', async t => {
  const { el, box, submitted } = await seasonModal(t, [{ is4k: false, seasons: [{ seasonNumber: 1, status: 1 }] }]);
  box(1).checked = true;   // ticked before a refresh found it already requested
  box(2).checked = true;
  el.querySelector('.jellyseerr-modal-button-primary').click();
  await new Promise(r => setTimeout(r, 0));
  assert.deepEqual(JSON.parse(JSON.stringify(submitted)), [[2]]);
});

// Override rules in Seerr's own formats (comma-separated ids; the most specific rule wins).
function rulesApi(t, rules, userId = '3') {
  const h = createHarness({ JE: {
    pluginConfig: { JellyseerrEnabled: true }, t: key => key, helpers: { isAdmin: () => true },
    session: { getEpoch: () => 0, isCurrent: () => true, onUserChange: () => {} },
    core: { api: { fetch: async url => (String(url).includes('overrideRule') ? rules : /\/tv\/77/.test(String(url)) ? { keywords: [{ id: 210024 }] } : /radarr|sonarr/.test(String(url)) ? [{ id: 1, isDefault: true, is4k: false }, { id: 2, isDefault: false, is4k: false }, { id: 3, isDefault: true, is4k: true }] : { active: true, userFound: true, jellyseerrUserId: userId }) } },
  } });
  t.after(() => h.close());
  h.load('jellyseerr/api.js');
  return h.JE.jellyseerrAPI;
}

test('override rules match comma-separated genre and keyword ids and pick the most specific rule', async t => {
  const api = rulesApi(t, [
    { id: 1, radarrServiceId: 1, genre: '16,28', profileId: 10, rootFolder: '/any-action' },
    { id: 2, radarrServiceId: 1, genre: '16', language: 'ja', keywords: '210024,5', profileId: 20, rootFolder: '/anime', tags: '3,5' },
  ]);
  const anime = { genreIds: [16, 35], originalLanguage: 'ja', keywords: [{ id: 210024 }] };
  const plain = { genreIds: [28], originalLanguage: 'en', keywords: [] };
  assert.deepEqual(JSON.parse(JSON.stringify(await api.evaluateOverrideRules(anime, 'movie'))), { profileId: 20, rootFolder: '/anime', tags: [3, 5], serverId: 1 });
  assert.equal((await api.evaluateOverrideRules(plain, 'movie')).rootFolder, '/any-action');
});

test('a rule that needs data the title does not carry is skipped, and 4K is left to Seerr', async t => {
  const api = rulesApi(t, [{ id: 1, radarrServiceId: 1, genre: '16', profileId: 1 }]);
  assert.equal(await api.evaluateOverrideRules({ originalLanguage: 'en' }, 'movie'), null, 'no genres known');
  assert.equal(await api.evaluateOverrideRules({ genreIds: [16] }, 'movie', true), null, '4K request');
  assert.equal(await api.evaluateOverrideRules({ genreIds: [35] }, 'movie'), null, 'other genre');
});

test('a user-limited rule applies only to the listed Seerr users', async t => {
  const rules = [{ id: 1, radarrServiceId: 1, users: '3,4', profileId: 7 }];
  assert.equal((await rulesApi(t, rules, '4').evaluateOverrideRules({ genreIds: [] }, 'movie')).profileId, 7);
  assert.equal(await rulesApi(t, rules, '9').evaluateOverrideRules({ genreIds: [] }, 'movie'), null);
});

test('a deleted season with an active request is blocked', async t => {
  const { box } = await seasonModal(t, [{ is4k: false, seasons: [{ seasonNumber: 1, status: 1 }] }], [{ seasonNumber: 1, status: 7 }]);
  assert.equal(box(1).disabled, true);
});

test('handing an existing request to yourself still sends your id, and keeping its owner sends none', t => {
  const { modal, el, data, run } = modalSetup(t);
  modal.populateAdvancedOptions(el, data, 'movie', false, { userId: 9 });
  run();
  assert.equal(el.querySelector('#movie-user').value, '9');
  assert.equal('userId' in modal.readAdvancedOptions(el, 'movie'), false, 'owner unchanged');
  el.querySelector('#movie-user').value = '5';
  assert.equal(modal.readAdvancedOptions(el, 'movie').userId, 5, 'the caller takes it over');
});

test('only rules of the default non-4K server count, as in Seerr', async t => {
  const api = rulesApi(t, [
    { id: 1, radarrServiceId: 2, genre: '16', profileId: 10 },
    { id: 2, radarrServiceId: 3, genre: '16', profileId: 11 },
  ]);
  assert.equal(await api.evaluateOverrideRules({ genreIds: [16] }, 'movie'), null);
});

test('a series from a search card gets its keywords looked up so anime stays out of other rules', async t => {
  const rules = [{ id: 1, sonarrServiceId: 1, genre: '16', profileId: 10 }];
  const api = rulesApi(t, rules);
  assert.equal(await api.evaluateOverrideRules({ id: 77, genreIds: [16] }, 'tv'), null, 'anime is kept out of a genre-only rule');
  assert.equal(await api.evaluateOverrideRules({ genreIds: [16] }, 'tv'), null, 'no keywords and no id to look them up with');
  assert.equal((await api.evaluateOverrideRules({ id: 78, genreIds: [16], keywords: [] }, 'tv')).profileId, 10);
});

test('the default server decides, and unknown keywords are looked up or leave the choice to Seerr', async t => {
  const rules = [
    { id: 1, radarrServiceId: 1, genre: '16', profileId: 10 },
    { id: 2, radarrServiceId: 1, genre: '16', keywords: '5', profileId: 11 },
    { id: 3, sonarrServiceId: 1, genre: '16', profileId: 12 },
  ];
  const api = rulesApi(t, rules);
  assert.equal(await api.evaluateOverrideRules({ genreIds: [16] }, 'movie'), null, 'a movie rule needs keywords the title lacks');
  assert.equal((await api.evaluateOverrideRules({ genreIds: [16], keywords: [{ id: 5 }] }, 'movie')).profileId, 11, 'default server rule applies');
  assert.equal((await api.evaluateOverrideRules({ id: 78, genreIds: [16], keywords: [] }, 'tv')).profileId, 12);
});

test('no rules means no further lookups, and no default server leaves the choice to Seerr', async t => {
  const urls = [];
  const h = createHarness({ JE: {
    pluginConfig: { JellyseerrEnabled: true }, t: key => key, helpers: { isAdmin: () => true },
    session: { getEpoch: () => 0, isCurrent: () => true, onUserChange: () => {} },
    core: { api: { fetch: async url => { urls.push(String(url)); return String(url).includes('overrideRule') ? (urls.noRules ? [] : [{ sonarrServiceId: 1, genre: '16', profileId: 1 }]) : []; } } },
  } });
  t.after(() => h.close());
  h.load('jellyseerr/api.js');
  const api = h.JE.jellyseerrAPI;
  urls.noRules = true;
  assert.equal(await api.evaluateOverrideRules({ id: 9, genreIds: [16] }, 'tv'), null);
  assert.deepEqual(urls.filter(u => !u.includes('overrideRule')), []);
  api.invalidateRequestCaches?.();
  assert.equal(await api.evaluateOverrideRules({ genreIds: [16], keywords: [] }, 'tv'), null, 'servers list empty');
});
