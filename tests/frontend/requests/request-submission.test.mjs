import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHarness, deferred, plain } from '../helpers/harness.mjs';
import { liveFixture } from '../helpers/live.mjs';
import { advance } from '../helpers/runtime/clock.mjs';

function setup(t, { get = async () => ({}), post = async () => ({ id: 7 }), config = {}, live } = {}) {
  const calls = [], invalidated = [], usage = [], events = [], toasts = [];
  const changes = [];
  let epoch = 0;
  const h = createHarness({ JE: {
    ...(live ? { live } : {}), pluginConfig: config, t: (key, args) => key + (args ? JSON.stringify(args) : ''),
    escapeHtml: value => String(value).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])),
    toast: (...args) => toasts.push(args), helpers: { trackUsage: key => usage.push(key) },
    session: { getEpoch: () => epoch, isCurrent: value => value === epoch, onUserChange: (_, fn) => { changes.push(fn); } },
    requestManager: { clearCacheMatching: key => invalidated.push(key) },
    core: { api: { fetch: (url, options) => get(url, options), plugin: (url, options) => { calls.push([url, plain(options)]); return post(url, options); } } }
  }});
  t.after(() => h.close());
  h.load('jellyseerr/api.js');
  for (const event of ['jellyseerr-media-requested', 'jellyseerr-tv-requested']) h.document.addEventListener(event, e => events.push([event, plain(e.detail)]));
  return { ...h, api: h.JE.jellyseerrAPI, calls, invalidated, usage, events, toasts, switchUser() { epoch++; for (const change of changes) change(); } };
}

for (const type of ['movie', 'tv']) test(`${type} request sends explicit settings without retry and broadcasts success`, async t => {
  const h = setup(t);
  const result = await h.api.requestMedia('42', type, { serverId: 2, profileId: 5 }, true, null, 88);
  assert.equal(result.id, 7);
  assert.deepEqual(h.calls, [['/jellyseerr/request', { method: 'POST', skipRetry: true, body: {
    mediaType: type, mediaId: 42, serverId: 2, profileId: 5, ...(type === 'tv' ? { seasons: 'all', tvdbId: 88 } : {}), is4k: true
  }}]]);
  assert.ok(h.invalidated.includes(`jellyseerr:/${type}/42`));
  assert.ok(h.invalidated.includes('jellyseerr:/quota'));
  assert.equal(h.events.length, type === 'tv' ? 2 : 1);
  // Both events say which copy was requested.
  for (const [, detail] of h.events) assert.deepEqual(detail, { tmdbId: '42', mediaType: type, is4k: true });
  assert.deepEqual(h.usage, ['seerr.request_submitted']);
});

test('a title that nobody requested meanwhile comes back as Seerr sent it', async t => {
  const h = setup(t), withRequests = h.api.requestsFromNow();
  await h.api.requestMedia(1, 'movie');
  const titles = [{ id: 1 }, { id: 2 }, { id: 1, mediaType: 'tv' }, { id: 1, mediaInfo: { status: 5, jellyfinMediaId: 'a' } }], now = withRequests(titles);
  assert.equal(now[0].mediaInfo.status, 3);
  // (An empty record would count as Seerr's word that nothing is known of it.)
  assert.deepEqual([1, 2, 3].map(at => now[at] === titles[at]), [true, true, true]);
});

test('selected seasons and manual TVDB match survive override-rule evaluation', async t => {
  const h = setup(t, { get: async path => (String(path).includes('overrideRule') ? [{ sonarrServiceId: 9, language: 'ja', profileId: 3, rootFolder: '/anime' }] : [{ id: 9, isDefault: true, is4k: false }]) });
  await h.api.requestTvSeasons('42', [0, 2], {}, { originalLanguage: 'ja', keywords: [] }, false, 777);
  assert.deepEqual(h.calls[0][1].body, { mediaType: 'tv', mediaId: 42, seasons: [0, 2], serverId: 9, profileId: 3, rootFolder: '/anime', tvdbId: 777 });
});

test('a request for somebody else with nothing else chosen goes by the override rules as well, and by their number in one that names people', async t => {
  const rule = (id, users, profileId) => ({ id, radarrServiceId: 9, language: 'ja', users, profileId, rootFolder: null });
  const bob = { userId: 5, requestedFor: { jellyfinUserId: 'b0b', name: 'Bob' } };
  const h = setup(t, { get: async path => (String(path).includes('overrideRule') ? [rule(1, '1', 3), rule(2, '5,6', 4)] : String(path).includes('user-status') ? { active: true, userFound: true, jellyseerrUserId: '1' } : [{ id: 9, isDefault: true, is4k: false }]) });
  for (const settings of [{}, bob, { serverId: 9, ...bob }]) await h.api.requestMedia('42', 'movie', settings, false, { originalLanguage: 'ja' });
  assert.deepEqual(h.calls.map(call => call[1].body), [{ serverId: 9, profileId: 3 }, { serverId: 9, profileId: 4, ...bob }, { serverId: 9, ...bob }].map(more => ({ mediaType: 'movie', mediaId: 42, ...more })));
});

test('an override rule that names you holds for your own request also when Seerr was away a moment ago', async t => {
  let status = { active: false, userFound: false, reason: 'unreachable' }, asked = 0;
  const h = setup(t, { get: async path => (String(path).includes('overrideRule') ? [{ id: 1, radarrServiceId: 9, users: '1', profileId: 3 }]
    : String(path).includes('user-status') ? (asked++, status) : [{ id: 9, isDefault: true, is4k: false }]) });
  await h.api.checkUserStatus();
  status = { active: true, userFound: true, jellyseerrUserId: '1' };
  for (const id of [42, 43]) await h.api.requestMedia(id, 'movie', {}, false, { originalLanguage: 'ja' });
  assert.deepEqual(h.calls.map(([, { body }]) => body.profileId), [3, 3]);
  assert.equal(asked, 2, 'once it has answered it is not asked again');
});

for (const status of [403, 404, 429, 503]) test(`request ${status} fails without success side effects or retry`, async t => {
  const failure = Object.assign(new Error('rejected'), { status });
  const h = setup(t, { post: async () => { throw failure; } });
  await assert.rejects(h.api.requestTvSeasons(42, [1]), error => error === failure);
  assert.equal(h.calls.length, 1);
  assert.deepEqual(h.events, []); assert.deepEqual(h.usage, []);
  // 503: nobody knows whether Seerr has the request, so nothing read before it is trusted; a refusal changes nothing.
  assert.equal(h.invalidated.length > 0, status === 503);
});

test('watchlist failure does not turn an accepted request into a retryable failure', async t => {
  const h = setup(t); h.api.addToWatchlist = async () => { throw new Error('unavailable'); };
  assert.equal((await h.api.requestMedia(42, 'movie')).id, 7);
  assert.equal(h.calls.length, 1); assert.equal(h.events.length, 1);
});

test('advanced options require both administrator setting and current user permission', async t => {
  let status = { active: true, userFound: true, canRequestAdvanced: true };
  const h = setup(t, { config: { JellyseerrShowAdvanced: true }, get: async () => status });
  assert.equal(h.api.shouldShowAdvanced(), false);
  await h.api.checkUserStatus(); assert.equal(h.api.shouldShowAdvanced(), true);
  h.JE.pluginConfig.JellyseerrShowAdvanced = false; assert.equal(h.api.shouldShowAdvanced(), false);
  h.JE.pluginConfig.JellyseerrShowAdvanced = true;
  status = { active: true, userFound: true, canRequestAdvanced: false }; h.switchUser();
  assert.equal(h.api.shouldShowAdvanced(), false);
  await h.api.checkUserStatus(); assert.equal(h.api.shouldShowAdvanced(), false);
});

test('late status response from previous user cannot grant advanced options to next user', async t => {
  const pending = deferred(); let reads = 0;
  const h = setup(t, { config: { JellyseerrShowAdvanced: true }, get: () => ++reads === 1 ? pending.promise : Promise.resolve({ active: true, userFound: true, canRequestAdvanced: false }) });
  const first = h.api.checkUserStatus(); h.switchUser();
  pending.resolve({ active: true, userFound: true, canRequestAdvanced: true }); await first;
  assert.equal(h.api.shouldShowAdvanced(), false);
  await h.api.checkUserStatus(); assert.equal(reads, 2); assert.equal(h.api.shouldShowAdvanced(), false);
});

test('late status failure from previous user is neither cached nor shown to next user', async t => {
  const pending = deferred(); let reads = 0;
  const h = setup(t, { get: () => ++reads === 1 ? pending.promise : Promise.resolve({ active: true, userFound: true }) });
  const first = h.api.checkUserStatus(); h.switchUser();
  pending.reject({ responseJSON: { code: 'blocked' } });
  assert.equal((await first).reason, 'blocked');
  assert.equal(h.toasts.length, 0);
  assert.equal((await h.api.checkUserStatus()).active, true); assert.equal(reads, 2);
});

test('status banners escape upstream HTML and reset on user switch', t => {
  const h = setup(t); const status = { reason: 'blocked', message: '<img src=x onerror=evil()>' };
  h.api.surfaceUserStatusBanner(status); h.api.surfaceUserStatusBanner(status);
  assert.equal(h.toasts.length, 1); assert.ok(h.toasts[0][0].includes('&lt;img')); assert.ok(!h.toasts[0][0].includes('<img'));
  h.switchUser(); h.api.surfaceUserStatusBanner(status); assert.equal(h.toasts.length, 2);
});

test('the status notice is in the user\'s language, and tells an administrator where the reason is', t => {
  for (const [reason, admin, said] of [
    ['unreachable', false, 'discovery_load_failed'], ['unreachable', true, 'discovery_load_failed seerr_reason_in_log'],
    ['unlinked', false, 'seerr_status_unlinked'], ['blocked', false, 'seerr_status_blocked'], ['no_user', false, 'seerr_status_no_user'],
  ]) {
    const h = setup(t);
    h.JE.helpers = { ...h.JE.helpers, isAdmin: () => admin };
    h.api.surfaceUserStatusBanner({ active: false, userFound: false, reason });
    assert.deepEqual(h.toasts.map(([text]) => text), [said]);
  }
});

function uiSetup(t, options) {
  const h = setup(t, options);
  h.JE.core.ui = { addTouchTapListener() {} };
  for (const file of ['seerr-status.js', 'ui/ui-icons.js', 'ui/ui-quota.js', 'ui/ui-buttons.js', 'ui/ui-results.js']) h.load(`jellyseerr/${file}`);
  h.button = h.document.createElement('button'); h.document.body.append(h.button);
  h.item = { id: 42, mediaType: 'movie', title: 'Film' };
  h.configure = (active = true, user = true) => h.JE.jellyseerrUI.configureRequestButton(h.button, h.item, active, user);
  return h;
}
const flush = () => new Promise(resolve => setImmediate(resolve));
/** What the toast says of a title that was not requested; it shows HTML, so its text arrives escaped. */
const notRequested = (title, reason = '') => `jellyseerr_not_requested{&quot;title&quot;:&quot;${title}&quot;}${reason && ` ${reason}`}`;
for (const [active, linked] of [[false, true], [true, false]]) test(`request button blocks offline/unlinked state ${active}/${linked}`, async t => {
  const h = uiSetup(t); h.configure(active, linked); h.button.click(); await flush();
  assert.equal(h.button.disabled, true); assert.equal(h.calls.length, 0);
});

// split: the 4K-enabled split button's main half has its own copy of the request handler.
const mainButton = (h, split) => split ? h.document.querySelector('.jellyseerr-split-main') : h.button;
for (const split of [false, true]) test(`rapid repeated clicks submit one movie request and update status on success (split=${split})`, async t => {
  const pending = deferred(); const h = uiSetup(t, { config: { JellyseerrEnable4KRequests: split }, post: () => pending.promise }); h.configure();
  const button = mainButton(h, split);
  button.click();
  // With the press itself, before anything was sent.
  assert.equal(button.disabled, true); assert.ok(button.textContent.includes('jellyseerr_btn_requested'));
  button.click(); await flush(); assert.equal(h.calls.length, 1);
  // The standard half requests this movie in standard quality: no is4k flag.
  assert.deepEqual(h.calls[0][1].body, { mediaType: 'movie', mediaId: 42 });
  pending.resolve({ id: 7 }); await flush();
  assert.equal(h.item.mediaInfo.status, 3); assert.equal(button.disabled, true);
  assert.ok(button.classList.contains('jellyseerr-button-pending')); assert.ok(button.textContent.includes('jellyseerr_btn_requested'));
});

for (const split of [false, true]) test(`request failure escapes message and permits explicit retry (split=${split})`, async t => {
  let tries = 0;
  const h = uiSetup(t, { config: { JellyseerrEnable4KRequests: split }, post: async () => { if (++tries === 1) throw { status: 400, responseJSON: { message: '<img src=x onerror=evil()>' } }; return { id: 7 }; } });
  h.configure(); const button = split ? h.document.querySelector('.jellyseerr-split-main') : h.button;
  button.click(); await flush(); assert.equal(button.disabled, false); assert.equal(button.textContent.trim(), 'jellyseerr_btn_request');
  assert.deepEqual(h.toasts.map(([text]) => text), [notRequested('Film', '&lt;img src=x onerror=evil()&gt;')]);
  button.click(); await flush(); assert.equal(h.calls.length, 2); assert.equal(button.disabled, true);
});

for (const split of [false, true]) test(`quota rejection shows escaped dialog and restores request button (split=${split})`, async t => {
  const h = uiSetup(t, { config: { JellyseerrEnable4KRequests: split }, post: async () => { throw { status: 403, responseJSON: { message: 'Movie Quota exceeded. <img src=x>' } }; }, get: async () => ({ movie: { limit: 2, used: 2, restricted: true } }) });
  const dialogs = []; h.window.Dashboard = { alert: data => dialogs.push(data) }; h.configure();
  const button = mainButton(h, split); button.click(); await flush();
  assert.equal(dialogs.length, 1); assert.ok(dialogs[0].message.includes('&lt;img')); assert.equal(button.disabled, false); assert.equal(h.events.length, 0);
  // Back to the idle label exactly (not the in-flight "requesting" one) with no spinner.
  assert.equal(button.textContent.trim(), 'jellyseerr_btn_request'); assert.equal(button.querySelector('.jellyseerr-button-spinner'), null);
  assert.equal(button.classList.contains('jellyseerr-button-error'), false);
});

for (const split of [false, true]) test(`a deleted movie that is downloading again reads as processing, not requestable (split=${split})`, async t => {
  const h = uiSetup(t, { config: { JellyseerrEnable4KRequests: split } });
  h.JE.internals.jellyseerrUi.addDownloadProgressHover = () => {}; // lives in ui-popover.js
  h.item.mediaInfo = { status: 7, status4k: 1, downloadStatus: [{ downloadId: 'a', size: 4, sizeLeft: 3 }] };
  h.configure(); const button = mainButton(h, split); button.click(); await flush();
  assert.equal(button.disabled, true); assert.ok(button.classList.contains('jellyseerr-button-processing')); assert.equal(h.calls.length, 0);
});

for (const split of [false, true]) test(`a deleted movie with only a 4K download stays requestable (split=${split})`, t => {
  const h = uiSetup(t, { config: { JellyseerrEnable4KRequests: split } });
  h.item.mediaInfo = { status: 7, status4k: 7, downloadStatus4k: [{ downloadId: 'b', size: 4, sizeLeft: 3 }] };
  h.configure();
  assert.equal(mainButton(h, split).disabled, false);
});

test('only a download turns a deleted status into processing', t => {
  const S = uiSetup(t).JE.seerrStatus;
  assert.equal(S.resolveDisplayStatus(S.MEDIA.DELETED, true), S.DISPLAY.PROCESSING);
  assert.equal(S.resolveDisplayStatus(S.MEDIA.DELETED, false), S.DISPLAY.DELETED);
  assert.equal(S.isRequestable(S.MEDIA.DELETED, true), false);
  assert.equal(S.isRequestable(S.MEDIA.DELETED), true);
  assert.equal(S.resolve4kDisplayStatus({ status4k: 7, downloadStatus4k: [{}] }), S.DISPLAY.PROCESSING);
  assert.equal(S.resolve4kDisplayStatus({ status4k: 5, downloadStatus4k: [{}] }), S.DISPLAY.AVAILABLE);
  assert.equal(S.resolve4kDisplayStatus(undefined), S.DISPLAY.NONE);
});

test('quota detection distinguishes permission errors and honors feature toggle', t => {
  const h = uiSetup(t); const ui = h.JE.jellyseerrUI;
  assert.equal(ui.isQuotaError({ status: 403, responseJSON: { message: 'TV Quota exceeded.' } }), true);
  assert.equal(ui.isQuotaError({ status: 403, responseJSON: { message: 'Forbidden' } }), false);
  assert.equal(ui.isQuotaError({ status: 400, responseJSON: { message: 'Quota exceeded' } }), false);
  h.JE.pluginConfig.JellyseerrShowQuotaInfo = false;
  assert.equal(ui.isQuotaError({ status: 403, responseJSON: { message: 'Quota exceeded' } }), false);
});

test('reconfiguring a request button does not duplicate submission handlers', async t => {
  const h = uiSetup(t); h.configure(); h.configure(); h.button.click(); await flush();
  assert.equal(h.calls.length, 1);
});

test('reconfigured button submits the new media rather than stale item data', async t => {
  const h = uiSetup(t); h.configure(); h.item = { id: 99, title: 'New film', mediaType: 'movie' }; h.configure();
  h.button.click(); await flush(); assert.equal(h.calls.length, 1); assert.equal(h.calls[0][1].body.mediaId, 99);
});

test('a results refresh updates only its own section and matches the media type as well as the exact id', async t => {
  const h = uiSetup(t, { config: { JellyseerrEnable4KRequests: true } });
  // A retained overview elsewhere on the page keeps its own 4K split button for movie 42.
  h.button.dataset.tmdbId = '42'; h.button.dataset.mediaType = 'movie'; h.configure();
  const overviewMain = h.document.querySelector('.jellyseerr-split-main');
  // The refreshed section holds a show and a movie that share TMDB id 42, and a
  // second movie whose id 420 starts with the same digits.
  const section = h.document.createElement('div'); h.document.body.append(section);
  const sectionButton = item => {
    const button = h.document.createElement('button'); button.className = 'jellyseerr-request-button';
    Object.assign(button.dataset, { tmdbId: String(item.id), mediaType: item.mediaType, searchResultItem: JSON.stringify(item) });
    section.append(button); return button;
  };
  const show = { id: 42, mediaType: 'tv', name: 'Show', mediaInfo: { status: 1 } };
  const showButton = sectionButton(show);
  sectionButton({ id: 42, mediaType: 'movie', title: 'Film', mediaInfo: { status: 1 } });
  sectionButton({ id: 420, mediaType: 'movie', title: 'Other film', mediaInfo: { status: 2 } });
  // Movie 42 became available and movie 420 requestable again. Movie 42 comes first, so an
  // id-only match would hand it to the show, and a type-only or prefix match to movie 420.
  h.JE.jellyseerrUI.updateJellyseerrResults([{ id: 42, mediaType: 'movie', title: 'Film', mediaInfo: { status: 5 } }, show,
    { id: 420, mediaType: 'movie', title: 'Other film', mediaInfo: { status: 1 } }], true, true, section);
  assert.ok(showButton.isConnected); assert.equal(JSON.parse(showButton.dataset.searchResultItem).mediaType, 'tv');
  const sectionMain = section.querySelector('.jellyseerr-split-main[data-tmdb-id="42"]');
  assert.equal(sectionMain.disabled, true); assert.equal(JSON.parse(sectionMain.dataset.searchResultItem).mediaInfo.status, 5);
  const otherMain = section.querySelector('.jellyseerr-split-main[data-tmdb-id="420"]');
  assert.equal(otherMain.disabled, false); assert.equal(JSON.parse(otherMain.dataset.searchResultItem).mediaInfo.status, 1);
  // The overview outside the section keeps its split styling and its own request handler.
  assert.ok(overviewMain.classList.contains('jellyseerr-split-main'));
  overviewMain.click(); await flush(); otherMain.click(); await flush();
  assert.deepEqual(h.calls.map(call => call[1].body), [{ mediaType: 'movie', mediaId: 42 }, { mediaType: 'movie', mediaId: 420 }]);
});

for (const split of [false, true]) test(`advanced-permission UI opens options without prematurely submitting (split=${split})`, async t => {
  const h = uiSetup(t, { config: { JellyseerrShowAdvanced: true, JellyseerrEnable4KRequests: split }, get: async () => ({ active: true, userFound: true, canRequestAdvanced: true }) });
  await h.api.checkUserStatus(); const opened = []; h.JE.jellyseerrUI.showMovieRequestModal = (...args) => opened.push(args);
  h.configure(); mainButton(h, split).click(); await flush(); assert.equal(h.calls.length, 0); assert.equal(opened.length, 1); assert.equal(opened[0][0], 42);
  // The standard half opens the standard-quality options, never the 4K ones.
  assert.equal(opened[0][3], false);
});

test('a press asks for the options while Seerr is away, and after a save before anything was read again', async t => {
  const { live, change } = liveFixture();
  let status = { active: true, userFound: true, canRequestAdvanced: true };
  const h = uiSetup(t, { live, config: { JellyseerrShowAdvanced: true }, get: async () => status });
  await h.api.checkUserStatus(); const opened = []; h.JE.jellyseerrUI.showMovieRequestModal = (...args) => opened.push(args[0]);
  const press = async () => { h.configure(); h.button.click(); await flush(); return [opened.length, h.calls.length]; };
  change({ answers: true });
  assert.deepEqual(await press(), [1, 0], 'after a save');
  status = { active: false, userFound: false, reason: 'unreachable' };
  await h.api.checkUserStatus();
  assert.deepEqual(await press(), [2, 0], 'Seerr is away');
  status = { active: true, userFound: false, reason: 'unlinked' };
  await h.api.checkUserStatus({ again: true });
  assert.deepEqual(await press(), [2, 1], 'Seerr says that they may not choose');
});

for (const split of [false, true]) for (const code of ['no_request_permission']) test(`typed permission denial ${code} is shown without success state (split=${split})`, async t => {
  const h = uiSetup(t, { config: { JellyseerrEnable4KRequests: split }, post: async () => { throw { status: 403, responseJSON: { code } }; } });
  h.configure(); const button = mainButton(h, split); button.click(); await flush();
  assert.deepEqual(h.toasts.map(([text]) => text), [notRequested('Film', `jellyseerr_err_${code}`)]); assert.equal(h.events.length, 0); assert.equal(button.disabled, false); assert.equal(h.item.mediaInfo, undefined);
});

/** What Seerr takes of an account that may request only what is named here. */
const mayRequest = (...kinds) => ({ active: true, userFound: true, reason: 'linked', canRequest: Object.fromEntries(['movie', 'tv', 'movie4k', 'tv4k'].map(kind => [kind, kinds.includes(kind)])) });
/** What stands where the button was drawn: its words, those that can be pressed marked with "!", an arrow by its title. */
const offers = h => [...h.document.querySelectorAll('button')].map(button => `${button.disabled ? '' : '!'}${(button.querySelector('span')?.textContent || button.title).replace('jellyseerr_btn_', '')}`);

test('a card offers what the account may ask Seerr for, each kind by a right of its own, and says as before what a title is', async t => {
  const REQUEST = '!request', IN_4K = '!request_4k';
  for (const [may, mediaType, fourK, info, expected] of [
    [[], 'movie', false, null, []], [[], 'movie', true, null, []], [[], 'tv', false, null, []], [[], 'tv', true, null, []], [[], 'collection', false, null, []],
    // Films only, and series only.
    [['movie'], 'movie', false, null, [REQUEST]], [['movie'], 'movie', true, null, [REQUEST]], [['movie'], 'tv', true, null, []], [['movie'], 'collection', false, null, ['!jellyseerr_modal_request_collection']],
    [['tv'], 'tv', false, null, [REQUEST]], [['tv'], 'tv', true, null, [REQUEST]], [['tv'], 'movie', true, null, []], [['tv'], 'collection', false, null, []],
    // 4K only: that is what the button asks for, when the server offers 4K at all.
    [['movie4k'], 'movie', true, null, [IN_4K]], [['movie4k'], 'movie', false, null, []], [['tv4k'], 'tv', true, null, [IN_4K]], [['movie4k'], 'tv', true, null, []],
    [['movie4k'], 'movie', true, { status: 5, status4k: 5 }, ['available', 'available_4k']], [['movie4k'], 'movie', true, { status: 1, status4k: 3 }, ['requested_4k']], [['movie4k'], 'movie', true, { status: 1, status4k: 5 }, ['available_4k']], [['movie4k'], 'movie', true, { status: 1, status4k: 6 }, []], [[], 'movie', true, { status: 1, status4k: 3 }, []],
    [['movie', 'movie4k'], 'movie', true, null, [REQUEST, IN_4K]], [['tv', 'tv4k'], 'tv', true, null, [REQUEST, IN_4K]],
    // What there is of a title is still said, only not as something to press.
    [[], 'movie', false, { status: 2 }, ['pending']], [[], 'movie', true, { status: 5 }, ['available']], [['movie'], 'movie', true, { status: 5, status4k: 3 }, ['available', '!requested_4k']],
    [[], 'tv', false, { status: 2 }, ['pending']], [[], 'tv', false, { status: 5 }, ['available']], [[], 'tv', false, { status: 6 }, ['blocklisted']],
    // More of a series is a request as well.
    [[], 'tv', false, { status: 4 }, []], [[], 'tv', false, { status: 3 }, []], [[], 'tv', false, { status: 7 }, []], [['tv'], 'tv', false, { status: 4 }, ['!request_missing']],
  ]) {
    const h = uiSetup(t, { config: { JellyseerrEnable4KRequests: fourK, JellyseerrEnable4KTvRequests: fourK }, get: async () => mayRequest(...may) });
    await h.api.checkUserStatus();
    h.item = { id: 42, mediaType, title: 'Title', ...(info ? { mediaInfo: info } : {}) };
    h.configure();
    assert.deepEqual(offers(h), expected, JSON.stringify({ may, mediaType, fourK, info }));
  }
});

test('nobody loses the button by a Seerr, or a server, that does not say what they may do', async t => {
  for (const [what, answer] of [
    ['nothing asked yet', null], ['the account is not known to the server', { active: true, userFound: true, reason: 'linked', canRequest: null }], ['an older server', { active: true, userFound: true, reason: 'linked' }],
    ['Seerr is away', { active: false, userFound: false, reason: 'unreachable' }],
  ]) {
    const h = uiSetup(t, { get: async () => answer });
    if (answer) await h.api.checkUserStatus();
    h.configure();
    assert.deepEqual(offers(h), ['!request'], what);
  }
});

test('what an account may not ask for stays so over a save and while Seerr is away, is another person\'s own, and is asked again after a while', async t => {
  const { live, change } = liveFixture();
  let status = mayRequest(), asked = 0;
  const h = uiSetup(t, { live, get: async path => { if (String(path).includes('user-status')) asked++; return status; } });
  const drawn = () => { h.configure(); const seen = offers(h); if (!h.button.isConnected) h.document.body.append(h.button); return seen; };
  await h.api.checkUserStatus();
  assert.deepEqual(drawn(), []);
  change({ answers: true });
  assert.deepEqual(drawn(), [], 'after a save, before anything was read again');
  status = { active: false, userFound: false, reason: 'unreachable' };
  await h.api.checkUserStatus();
  assert.deepEqual(drawn(), [], 'Seerr is away');

  h.switchUser();
  assert.deepEqual(drawn(), ['!request'], 'nothing is known of the next person');
  status = mayRequest();
  await h.api.checkUserStatus();
  assert.deepEqual(drawn(), []);

  // The right is given in Seerr while the app stays open, as it does for days on a TV.
  status = mayRequest('movie', 'tv', 'movie4k', 'tv4k');
  const before = asked;
  await h.api.checkUserStatus();
  assert.equal(asked, before, 'not with each page');
  await advance(5 * 60 * 1000);
  // Whoever asks has the former answer at once: nothing waits for the new one.
  assert.equal((await h.api.checkUserStatus()).canRequest.movie, false);
  await flush();
  assert.deepEqual([asked - before, drawn()], [1, ['!request']]);
  await advance(5 * 60 * 1000);
  await h.api.checkUserStatus();
  assert.equal(asked - before, 1, 'who may do everything is not asked about again');
});

test('a Seerr that does not answer when a refused right is asked for again changes nothing', async t => {
  let status = mayRequest('tv');
  const h = uiSetup(t, { get: async () => { if (!status) throw Object.assign(new Error('HTTP 502'), { status: 502 }); return status; } });
  await h.api.checkUserStatus();
  // (The last: the server still knows whose account it is, and not any more what it may do.)
  for (const now of [null, { active: false, userFound: false, reason: 'unreachable' }, { active: true, userFound: true, reason: 'linked', canRequestAdvanced: false, canRequest: null }]) {
    status = now;
    await advance(5 * 60 * 1000);
    await h.api.checkUserStatus(); await flush();
    const known = await h.api.checkUserStatus();
    assert.deepEqual([known.active, known.canRequest?.tv, h.toasts], [true, true, []]);
  }
});

test('an account of which the server cannot say what it may do takes no known refusal back, and is asked about again after a while', async t => {
  const MINUTE = 60 * 1000, untold = { active: true, userFound: true, reason: 'linked', canRequestAdvanced: false, canRequest: null };
  for (const known of [true, false]) {
    const { live, change } = liveFixture();
    let status = known ? mayRequest() : untold, asked = 0;
    const h = uiSetup(t, { live, get: async path => { if (String(path).includes('user-status')) asked++; return status; } });
    const drawn = () => { h.configure(); const seen = offers(h); if (!h.button.isConnected) h.document.body.append(h.button); return seen; };
    /** As many cards and pages ask, and how often the server was asked by then. */
    const ask = async () => { for (let card = 0; card < 5; card++) { await h.api.checkUserStatus(); await flush(); } return asked; };
    await ask();
    if (known) {
      // The settings are saved while Seerr is away.
      await advance(4 * MINUTE);
      status = untold;
      change({ answers: true });
    }
    const before = await ask();
    assert.deepEqual([before, drawn()], known ? [2, []] : [1, ['!request']]);
    await advance(4 * MINUTE);
    assert.equal(await ask(), before);
    await advance(MINUTE);
    assert.equal(await ask(), before + 1, 'Seerr is still away');
    assert.deepEqual(drawn(), known ? [] : ['!request']);
    status = known ? mayRequest('movie') : mayRequest('tv');
    await advance(5 * MINUTE);
    assert.equal(await ask(), before + 2);
    assert.deepEqual(drawn(), known ? ['!request'] : [], 'Seerr is back');
  }
});

test('quota chips hide unlimited quotas and distinguish warning from restriction', t => {
  const h = uiSetup(t); const ui = h.JE.jellyseerrUI;
  assert.equal(ui.buildQuotaChip({ movie: { limit: 0, used: 500 } }, 'movie'), null);
  const warning = ui.buildQuotaChip({ movie: { limit: 4, remaining: 1, used: 3 } }, 'movie');
  assert.ok(warning.classList.contains('jellyseerr-quota-chip-warning'));
  const blocked = ui.buildQuotaChip({ tv: { limit: 2, remaining: 0, used: 2, restricted: true } }, 'tv');
  assert.ok(blocked.classList.contains('jellyseerr-quota-chip-restricted')); assert.ok(blocked.textContent.includes('restricted_hint'));
});

test('disabled quota feature makes no network request', async t => {
  let gets = 0;
  const h = setup(t, { config: { JellyseerrShowQuotaInfo: false }, get: async () => { gets++; return { movie: { limit: 1 } }; } });
  assert.equal(await h.api.fetchUserQuota(), null);
  assert.equal(gets, 0);
  // Control: the same setup fetches once the feature is on.
  h.JE.pluginConfig.JellyseerrShowQuotaInfo = true;
  assert.deepEqual(plain(await h.api.fetchUserQuota()), { movie: { limit: 1 } });
  assert.equal(gets, 1);
});

for (const split of [false, true]) for (const succeeds of [true, false]) test(`late request ${succeeds ? 'success' : 'failure'} cannot overwrite a refreshed offline button (split=${split})`, async t => {
  const pending = deferred(); const h = uiSetup(t, { config: { JellyseerrEnable4KRequests: split }, post: () => pending.promise }); h.configure();
  if (split) h.button = h.document.querySelector('.jellyseerr-split-main');
  h.button.click(); await flush(); h.configure(false, true);
  const offlineLabel = h.button.textContent;
  if (succeeds) pending.resolve({ id: 7 }); else pending.reject({ status: 400, responseJSON: { message: 'old failure' } });
  await flush(); assert.equal(h.button.disabled, true); assert.equal(h.button.textContent, offlineLabel);
});

// Already requested, partial, available and blocked media show a disabled button that cannot submit;
// a deleted one (status 7) can be requested again.
for (const split of [false, true]) for (const [label, status, disabled] of [['pending', 2, true], ['requested', 3, true], ['partial', 4, true], ['available', 5, true], ['blocked', 6, true], ['deleted', 7, false]]) {
  test(`movie ${label} status ${disabled ? 'renders a disabled button that cannot submit' : 'stays requestable'} (split=${split})`, async t => {
    const h = uiSetup(t, { config: { JellyseerrEnable4KRequests: split } }); h.item.mediaInfo = { status }; h.configure();
    const button = mainButton(h, split); button.click(); await flush();
    assert.equal(button.disabled, true); assert.equal(h.calls.length, disabled ? 0 : 1);
    if (disabled) assert.equal(button.classList.contains('jellyseerr-button-request'), false);
  });
}
for (const [label, status] of [['available', 5], ['blocked', 6]]) test(`tv ${label} status renders a disabled button`, t => {
  const h = uiSetup(t); h.item = { id: 42, mediaType: 'tv', name: 'Show', mediaInfo: { status } }; h.configure();
  assert.equal(h.button.disabled, true);
});

/**
 * Opens the real season-selection modal over a stubbed modal shell. `save` clicks Request.
 * @returns {Promise<object>} The harness plus the modal element, its request button and `save`.
 */
async function seasonModal(t, { tvDetails, partial = true, specials = true, post, config, api = {}, title = 'Show' } = {}) {
  const h = setup(t, { post, config });
  const polls = [];
  h.window.setInterval = callback => polls.push(callback);
  for (const file of ['seerr-status.js', 'ui/ui-icons.js', 'ui/ui-quota.js', 'ui/ui-season-modal.js']) h.load(`jellyseerr/${file}`);
  h.JE.internals.jellyseerrUi.markCardRequested = () => {};
  Object.assign(h.api, { fetchRequestSettings: async () => ({ partialRequestsEnabled: partial, enableSpecialEpisodes: specials }),
    fetchTvShowDetails: async () => tvDetails, fetchSonarrLookup: async () => [], fetchUserQuota: async () => null, fetchTvSeasonDetails: async () => ({}),
    followUpOptions: details => (details?.jeSpoilerGuard ? { skipCache: true } : undefined), ...api });
  let modal;
  h.JE.jellyseerrModal = { createAdvancedOptionsHTML: () => '', populateAdvancedOptions() {}, create(o) {
    const el = h.document.createElement('div'); el.innerHTML = `<div class="jellyseerr-modal-body">${o.bodyHtml}</div>`;
    h.document.body.append(el); modal = { el, o }; return { modalElement: el, show() {} }; } };
  await h.JE.jellyseerrUI.showSeasonSelectionModal(42, 'tv', title, null, false);
  const requestBtn = h.document.createElement('button');
  const closed = [];
  return { ...h, el: modal.el, requestBtn, closed, save: () => modal.o.onSave(modal.el, requestBtn, () => closed.push(1)), poll: () => polls.at(-1)() };
}
const seasonCheckbox = (h, number) => h.el.querySelector(`.jellyseerr-season-checkbox[data-season-number="${number}"]`);
const tvSeasons = [{ seasonNumber: 0, name: 'Specials', episodeCount: 2, airDate: '2020-01-01' }, { seasonNumber: 1, name: '<img src=x onerror=evil()>', episodeCount: 3, airDate: '2020-01-01' }, { seasonNumber: 2, episodeCount: 3, airDate: '2021-01-01' }];

test('a season list redraw keeps the checkbox, so a TV remote keeps its place', async t => {
  let seasons = [{ seasonNumber: 1, name: 'First', episodeCount: 3 }];
  const h = await seasonModal(t, { api: { fetchTvShowDetails: async () => ({ seasons, externalIds: { tvdbId: 1 } }) } });
  const checkbox = seasonCheckbox(h, 1);
  checkbox.focus();
  checkbox.checked = true;
  seasons = [{ seasonNumber: 1, name: 'Renamed', episodeCount: 3 }];
  await h.poll();
  assert.equal(seasonCheckbox(h, 1), checkbox);
  assert.equal(h.document.activeElement, checkbox);
  assert.equal(checkbox.checked, true);
  assert.deepEqual([...h.el.querySelectorAll('.jellyseerr-season-name')].map(e => e.textContent), ['Renamed']);
});

test("a TV remote's OK ticks and unticks a season, and Select All", async t => {
  const h = await seasonModal(t, { api: { fetchTvShowDetails: async () => ({ seasons: tvSeasons, externalIds: { tvdbId: 1 } }) } });
  const ok = (box, init) => box.dispatchEvent(new h.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true, ...init }));
  const box = seasonCheckbox(h, 1);
  assert.equal(ok(box), false);
  assert.equal(box.checked, true);
  ok(box, { repeat: true });
  assert.equal(box.checked, true);
  ok(box);
  assert.equal(box.checked, false);
  ok(h.el.querySelector('#jellyseerr-select-all-seasons'));
  assert.deepEqual([box.checked, seasonCheckbox(h, 2).checked], [true, true]);
});

/** What a screen reader says a box is; a press on that ticks the box. */
function nameThatTicks(box) {
  const [label] = box.labels, was = box.checked;
  label?.click();
  return [label?.textContent.replace(/\s+/g, ' ').trim(), box.checked !== was];
}

test('each season to tick has its name, after a refresh too, and a press on the name ticks it', async t => {
  let seasons = [{ seasonNumber: 1, name: 'First', episodeCount: 3, airDate: '2020-01-01' }, { seasonNumber: 2, name: 'Second', episodeCount: 3, airDate: '2021-01-01' }];
  const h = await seasonModal(t, { api: { fetchTvShowDetails: async () => ({ seasons, externalIds: { tvdbId: 1 } }) } });
  const names = () => [1, 2].map(number => nameThatTicks(seasonCheckbox(h, number)));
  for (const first of ['First', 'Renamed']) {
    const [one, two] = names();
    assert.deepEqual([one[1], two[1]], [true, true]);
    assert.match(one[0], new RegExp(`^${first} 2020`)); assert.match(two[0], /^Second 2021/);
    seasons = [{ ...seasons[0], name: 'Renamed' }, seasons[1]];
    await h.poll();
  }
});

test('season modal refreshes from the server, so a cached answer cannot undo a protected one', async t => {
  // Cached on this device before the guard went on elsewhere: only the server knows.
  const secret = { seasons: [{ seasonNumber: 2, name: 'Secret season title', episodeCount: 3 }], externalIds: { tvdbId: 1 } };
  const guarded = { jeSpoilerGuard: true, seasons: [{ seasonNumber: 2, name: 'Season 2', episodeCount: 3, jeYear: '2021' }], externalIds: { tvdbId: 1 } };
  const h = await seasonModal(t, { api: { fetchTvShowDetails: async (_id, options) => (options?.skipCache ? guarded : secret) } });
  await h.poll();
  assert.doesNotMatch(h.el.textContent, /Secret season title/);
  assert.equal(h.el.querySelector('.jellyseerr-season-name').textContent, 'Season 2');
});

test('season modal shows the name of a started season the server sends whole, through every refresh', async t => {
  const details = () => ({ jeSpoilerGuard: true, seasons: [{ seasonNumber: 1, name: 'Season 1', episodeCount: 3, airDate: '2020-01-01' }, { seasonNumber: 2, name: 'Season 2', episodeCount: 3, jeYear: '2021' }], externalIds: { tvdbId: 1 } });
  const asked = [];
  const h = await seasonModal(t, { api: {
    fetchTvShowDetails: async () => details(),
    fetchTvSeasonDetails: async (_id, number) => { asked.push(number); return { name: 'The Real Name' }; },
  } });
  await new Promise(resolve => h.window.setTimeout(resolve, 0));
  const name = number => seasonCheckbox(h, number).closest('.jellyseerr-season-item').querySelector('.jellyseerr-season-name').textContent;
  assert.equal(name(2), 'The Real Name');
  await h.poll();
  assert.equal(name(2), 'The Real Name');
  assert.deepEqual(asked, [2], 'season 1 always stays visible, so it needs no lookup');
});

test('season modal lets go of a name it kept once the title is no longer protected', async t => {
  let guarded = true;
  const details = () => (guarded
    ? { jeSpoilerGuard: true, seasons: [{ seasonNumber: 2, name: 'Season 2', episodeCount: 3, jeYear: '2021' }], externalIds: { tvdbId: 1 } }
    : { seasons: [{ seasonNumber: 2, name: 'The Real Name', episodeCount: 3, airDate: '2021-01-01' }], externalIds: { tvdbId: 1 } });
  const h = await seasonModal(t, { api: { fetchTvShowDetails: async () => details(), fetchTvSeasonDetails: async () => ({ name: 'Season 2' }) } });
  await new Promise(resolve => h.window.setTimeout(resolve, 0));
  guarded = false;
  await h.poll();
  assert.equal(seasonCheckbox(h, 2).closest('.jellyseerr-season-item').querySelector('.jellyseerr-season-name').textContent, 'The Real Name');
});

test('season modal asks a Seerr that is slow to answer one question at a time', async t => {
  let asked = 0, answer = async () => ({ seasons: tvSeasons, externalIds: { tvdbId: 1 } });
  const h = await seasonModal(t, { api: { fetchTvShowDetails: () => { asked++; return answer(); } } });
  asked = 0;
  let finish;
  answer = () => new Promise(resolve => { finish = resolve; });
  const first = h.poll();
  void h.poll();
  void h.poll();
  assert.equal(asked, 1);
  finish(null);
  await first;
  void h.poll();
  assert.equal(asked, 2, 'and goes on when that one has its answer, an empty one too');
});

test('a slow season lookup from before a guard cannot undo the refresh that brought it', async t => {
  const open = { seasons: [{ seasonNumber: 2, name: 'The Secret Season', episodeCount: 3 }], externalIds: { tvdbId: 1 } };
  const guarded = { jeSpoilerGuard: true, seasons: [{ seasonNumber: 2, name: 'Season 2', episodeCount: 3, jeYear: '2021' }], externalIds: { tvdbId: 1 } };
  let answer = open, finish;
  const h = await seasonModal(t, { api: {
    fetchTvShowDetails: async () => answer,
    fetchTvSeasonDetails: () => new Promise(resolve => { finish = () => resolve({ episodes: [{ airDate: '2021-02-03' }] }); }),
  } });
  answer = guarded;
  await h.poll();
  finish();
  await new Promise(resolve => h.window.setTimeout(resolve, 0));
  assert.equal(seasonCheckbox(h, 2).closest('.jellyseerr-season-item').querySelector('.jellyseerr-season-name').textContent, 'Season 2');
});

test('season modal looks nothing up for a season with a date on an unprotected title', async t => {
  const asked = [];
  await seasonModal(t, { tvDetails: { seasons: tvSeasons, externalIds: { tvdbId: 1 } }, api: { fetchTvSeasonDetails: async (_id, number) => { asked.push(number); return {}; } } });
  assert.deepEqual(asked, []);
});

test('season modal keeps a protected season\'s year, from each source that has it', async t => {
  const season = number => ({ seasonNumber: number, episodeCount: 3 });
  const meta = (h, number) => seasonCheckbox(h, number).closest('.jellyseerr-season-item').querySelector('.jellyseerr-season-meta').textContent;
  const lookups = [];
  const h = await seasonModal(t, {
    config: { TmdbEnabled: true },
    tvDetails: { jeSpoilerGuard: true, seasons: [{ ...season(2), jeYear: '2021' }, season(3), season(4)], externalIds: { tvdbId: 1 } },
    api: {
      // Seerr's TVDB mode sends seasons with no date, so season 3's year is its first episode's.
      fetchTvSeasonDetails: async (_id, number) => { lookups.push(number); return number === 3 ? { episodes: [{ jeYear: '2022' }] } : {}; },
      fetchTmdbTvDetails: async () => ({ seasons: [{ season_number: 4, jeYear: '2023' }] }),
    },
  });
  await new Promise(resolve => h.window.setTimeout(resolve, 0));
  assert.match(meta(h, 2), /^2021/);
  assert.match(meta(h, 3), /^2022/);
  assert.match(meta(h, 4), /^2023/);
});

for (const partial of [true, false]) test(`season modal success toast shows a show title holding HTML as text (partial=${partial})`, async t => {
  const name = '<img src=x id=pwn onerror="window.pwned=1">';
  const h = await seasonModal(t, { partial, title: '', tvDetails: { name, seasons: tvSeasons, externalIds: { tvdbId: 1 }, mediaInfo: { seasons: [] } } });
  if (partial) seasonCheckbox(h, 1).checked = true;
  h.save(); await flush();
  const [message] = h.toasts.find(([m]) => m.startsWith('jellyseerr_modal_toast_request_success'));
  // JE.toast renders its message as HTML.
  const toast = h.document.createElement('div');
  toast.innerHTML = message;
  assert.equal(toast.querySelector('img'), null, 'no element from the show title');
  assert.ok(toast.textContent.includes(name), 'the title is shown as written');
});

test('season modal sends a stored TVDB id with the selected seasons', async t => {
  const h = await seasonModal(t, { tvDetails: { seasons: tvSeasons, externalIds: {}, mediaInfo: { tvdbId: 555, seasons: [] } } });
  assert.equal(h.el.querySelector('#jellyseerr-tvdb-id'), null);
  seasonCheckbox(h, 1).checked = true; h.save(); await flush();
  assert.deepEqual(h.calls[0][1].body.seasons, [1]); assert.equal(h.calls[0][1].body.tvdbId, 555);
});

// #653: without a TVDB id Seerr accepts the request, then Sonarr drops it.
for (const partial of [true, false]) test(`season modal requires a TVDB match when TMDB has none and sends it (partial=${partial})`, async t => {
  const h = await seasonModal(t, { partial, tvDetails: { seasons: tvSeasons, externalIds: {}, mediaInfo: { seasons: [] } } });
  if (partial) seasonCheckbox(h, 1).checked = true;
  h.save(); await flush();
  assert.equal(h.calls.length, 0); assert.equal(h.toasts.at(-1)[0], 'jellyseerr_modal_toast_tvdb_required'); assert.equal(h.requestBtn.disabled, false);
  // Seerr stores the id in a 32-bit column: a larger one is rejected like a missing one.
  h.el.querySelector('#jellyseerr-tvdb-id').value = '2147483648'; h.save(); await flush(); assert.equal(h.calls.length, 0);
  h.el.querySelector('#jellyseerr-tvdb-id').value = '777'; h.save(); await flush();
  assert.equal(h.calls.length, 1); assert.equal(h.calls[0][1].body.tvdbId, 777);
  assert.deepEqual(h.calls[0][1].body.seasons, partial ? [1] : [1, 2]);
});

test('season modal escapes season names and leaves Specials out of a whole-show request', async t => {
  const h = await seasonModal(t, { partial: false, tvDetails: { seasons: tvSeasons, externalIds: { tvdbId: 1 } } });
  assert.equal(h.el.querySelector('.jellyseerr-season-name img'), null);
  assert.equal(h.el.querySelectorAll('.jellyseerr-season-name')[1].textContent, '<img src=x onerror=evil()>');
  assert.ok(seasonCheckbox(h, 0), 'Specials are listed when Seerr enables them');
  h.save(); await flush(); assert.deepEqual(h.calls[0][1].body.seasons, [1, 2]);
});

test('season modal disables requested seasons but re-offers one Seerr still calls available after its deletion', async t => {
  // Season 2 is "available" in Seerr, but nothing in Jellyfin backs it any more (no media id).
  const h = await seasonModal(t, { tvDetails: { seasons: tvSeasons, externalIds: { tvdbId: 1 }, mediaInfo: { seasons: [{ seasonNumber: 1, status: 3 }, { seasonNumber: 2, status: 5 }] } } });
  assert.equal(seasonCheckbox(h, 1).disabled, true); assert.equal(seasonCheckbox(h, 2).disabled, false);
  seasonCheckbox(h, 2).checked = true; h.save(); await flush(); assert.deepEqual(h.calls[0][1].body.seasons, [2]);
});

test('season modal closes with the press, and the failure toast escapes the upstream message', async t => {
  const h = await seasonModal(t, { tvDetails: { seasons: tvSeasons, externalIds: { tvdbId: 1 } }, post: async () => { throw { status: 400, responseJSON: { message: '<img src=x>' } }; } });
  seasonCheckbox(h, 1).checked = true; h.save();
  assert.deepEqual(h.closed, [1]);
  await flush();
  assert.deepEqual(h.toasts.map(([text]) => text), [notRequested('Show', '&lt;img src=x&gt;')]);
});

/**
 * Loads the real movie/collection request modals over a stubbed modal shell with
 * server/quality/folder selects. `save` clicks Request on the last modal opened.
 */
function requestModals(t, options) {
  const h = setup(t, options);
  for (const file of ['seerr-status.js', 'ui/ui-icons.js', 'ui/ui-quota.js', 'ui/ui-request-modals.js']) h.load(`jellyseerr/${file}`);
  h.JE.cdn = { url: () => 'https://cdn.test/poster.png' };
  // Distinct values, so a server/quality mix-up reaches the request body.
  const values = { 'movie-server': 2, 'movie-quality': 5, 'movie-folder': '/movies' };
  const select = id => `<select id="${id}"><option value=""></option><option value="${values[id]}">x</option></select>`;
  let current;
  h.JE.jellyseerrModal = { createAdvancedOptionsHTML: () => ['movie-server', 'movie-quality', 'movie-folder'].map(select).join(''), populateAdvancedOptions() {},
    create(o) { const el = h.document.createElement('div'); el.innerHTML = `<div class="jellyseerr-modal-body">${o.bodyHtml}</div>`; h.document.body.append(el); current = { el, o }; return { modalElement: el, show() {} }; } };
  h.requestBtn = h.document.createElement('button');
  h.closed = [];
  h.modal = () => current.el;
  h.save = () => current.o.onSave(current.el, h.requestBtn, () => h.closed.push(1));
  return h;
}

test('movie request modal needs every advanced option before it submits them', async t => {
  const h = requestModals(t); h.api.fetchAdvancedRequestData = async () => ({});
  await h.JE.jellyseerrUI.showMovieRequestModal(42, 'Film', null);
  const ids = ['movie-server', 'movie-quality', 'movie-folder'];
  h.save(); await flush(); assert.equal(h.calls.length, 0); assert.equal(h.toasts.at(-1)[0], 'jellyseerr_modal_toast_options_missing');
  // Any one option left empty blocks the request on its own.
  for (const empty of ids) {
    for (const id of ids) h.modal().querySelector(`#${id}`).selectedIndex = id === empty ? 0 : 1;
    const toasts = h.toasts.length;
    h.save(); await flush();
    assert.equal(h.calls.length, 0, `${empty} empty`);
    assert.equal(h.toasts.length, toasts + 1); assert.equal(h.toasts.at(-1)[0], 'jellyseerr_modal_toast_options_missing');
  }
  for (const id of ids) h.modal().querySelector(`#${id}`).selectedIndex = 1;
  h.save(); await flush(); assert.equal(h.calls.length, 1);
  assert.deepEqual([h.calls[0][1].body.serverId, h.calls[0][1].body.profileId, h.calls[0][1].body.rootFolder], [2, 5, '/movies']);
});

test('each movie of a collection has its name on its box, and a press on the name ticks it', async t => {
  const h = requestModals(t);
  h.api.fetchCollectionDetails = async () => ({ parts: [{ id: 1, title: 'One', releaseDate: '1999-01-01' }, { id: 2, title: 'Two' }] });
  await h.JE.jellyseerrUI.showCollectionRequestModal(9, 'Saga');
  assert.deepEqual([1, 2].map(id => nameThatTicks(h.modal().querySelector(`#movie-${id}`))), [['One 1999', true], ['Two', true]]);
});

test('collection request modal escapes titles, skips owned movies and stops at the quota', async t => {
  let posts = 0;
  const h = requestModals(t, { post: async () => { if (++posts === 1) throw { status: 403, responseJSON: { message: 'Movie Quota exceeded.' } }; return { id: 7 }; } });
  const dialogs = []; h.window.Dashboard = { alert: data => dialogs.push(data) };
  // The quote would end the poster's alt attribute and start an onerror one if it were not escaped.
  const hostile = '<img src=x onerror=evil()>" onerror="evil()';
  h.api.fetchCollectionDetails = async () => ({ parts: [{ id: 1, title: hostile, mediaInfo: { status: 5 } }, { id: 2, title: 'Two' }, { id: 3, title: 'Three' }] });
  await h.JE.jellyseerrUI.showCollectionRequestModal(9, 'Saga');
  assert.equal(h.modal().querySelector('.jellyseerr-collection-movie-details .title img'), null);
  assert.equal(h.modal().querySelector('.jellyseerr-collection-movie-poster').getAttribute('alt'), hostile);
  assert.equal(h.modal().querySelector('[onerror]'), null);
  assert.equal(h.modal().querySelector('#movie-1').disabled, true);
  h.save(); await flush();
  // The quota rejection on the first selected movie ends the batch: nothing is sent for the rest.
  assert.deepEqual(h.calls.map(call => call[1].body.mediaId), [2]);
  assert.equal(dialogs.length, 1);
});

// Upstream 2e1f123d (#1032): a request also goes on the Seerr watchlist when the setting is on.
const on = { AddRequestedMediaToWatchlist: true, JellyseerrEnabled: true };
const watchlistCalls = h => h.calls.filter(([url]) => url === '/jellyseerr/watchlist');

for (const type of ['movie', 'tv']) test(`a ${type} request also goes on the Seerr watchlist when the setting is on`, async t => {
  const h = setup(t, { config: on });
  if (type === 'tv') await h.api.requestTvSeasons('42', [1]); else await h.api.requestMedia('42', 'movie');
  assert.deepEqual(watchlistCalls(h), [['/jellyseerr/watchlist', { method: 'POST', skipRetry: true, body: { tmdbId: 42, mediaType: type } }]]);
});

test('a title requested for somebody else ("Request As") does not go on the Seerr watchlist of whoever pressed', async t => {
  const h = setup(t, { config: on });
  const bob = { userId: 5, requestedFor: { jellyfinUserId: 'b0b', name: 'Bob' } };
  await h.api.requestMedia('42', 'movie', bob);
  await h.api.requestTvSeasons('43', [1], bob);
  assert.deepEqual(h.calls.map(([url, { body }]) => [url, body.mediaId, body.userId]), [['/jellyseerr/request', 42, 5], ['/jellyseerr/request', 43, 5]]);
});

for (const config of [{}, { AddRequestedMediaToWatchlist: true }, { JellyseerrEnabled: true }]) test(`no Seerr watchlist call unless both settings are on (${JSON.stringify(config)})`, async t => {
  const h = setup(t, { config });
  await h.api.requestMedia('42', 'movie');
  assert.deepEqual(watchlistCalls(h), []);
});

test('a title already on the Seerr watchlist (409) is fine, and any other failure never fails the request', async t => {
  for (const status of [409, 500]) {
    const failure = Object.assign(new Error('rejected'), { status });
    const h = setup(t, { config: on, post: async url => { if (url === '/jellyseerr/watchlist') throw failure; return { id: 7 }; } });
    // Only a genuine failure is logged; "already on the list" is not.
    if (status !== 409) h.expectConsoleError(/Seerr watchlist/);
    assert.equal((await h.api.requestMedia('42', 'movie')).id, 7);
    assert.equal(await h.api.addToWatchlist('42', 'movie'), status === 409);
    assert.equal(h.events.length, 1);
  }
});

test('addToWatchlist rejects an invalid id or media type without calling Seerr', async t => {
  const h = setup(t, { config: on });
  for (const [id, type] of [['abc', 'movie'], [0, 'movie'], [5, 'person'], [5, undefined]]) assert.equal(await h.api.addToWatchlist(id, type), false);
  assert.deepEqual(watchlistCalls(h), []);
});

test('season rows give the episode count in the translated form', async t => {
  const h = await seasonModal(t, { tvDetails: { seasons: [{ seasonNumber: 1, episodeCount: 3, airDate: '2020-01-01' }], externalIds: { tvdbId: 1 } } });
  const item = seasonCheckbox(h, 1).closest('.jellyseerr-season-item');
  assert.match(item.querySelector('.jellyseerr-season-meta').textContent, /jellyseerr_season_episode_count\{"count":3\}/);
  assert.equal(item.querySelector('.jellyseerr-season-episodes').textContent, 'jellyseerr_season_episode_count{"count":3}');
});


for (const split of [false, true]) test(`a press on a card is told Seerr's own reason for a refused request, never a raw key (split=${split})`, async t => {
  const h = uiSetup(t, { config: { JellyseerrEnable4KRequests: split }, post: async () => { throw { status: 403, responseJSON: { code: 'Forbidden', message: 'You do not have permission to make 4K movie requests.' } }; } });
  h.configure(); const button = mainButton(h, split); button.click(); await flush();
  assert.deepEqual(h.toasts.map(([text]) => text), [notRequested('Film', 'You do not have permission to make 4K movie requests.')]);
});

/** What the server answers when it refuses before asking Seerr (JeSeerrController's requestOutcome not_sent). */
const refusal = (status, code, message) => async () => { throw { status, responseJSON: { code, message, requestOutcome: 'not_sent' } }; };
const refusals = [
  ['no request permission', refusal(403, 'no_request_permission', 'No permission'), 'jellyseerr_err_no_request_permission'],
  ['Seerr unreachable', refusal(502, 'unreachable', 'Unable to reach Seerr <now>'), 'Unable to reach Seerr &lt;now&gt;'],
];
async function movieDialog(t, options) {
  const h = requestModals(t, options); h.api.fetchAdvancedRequestData = async () => ({});
  await h.JE.jellyseerrUI.showMovieRequestModal(42, 'Film', null, options.is4k);
  for (const select of h.modal().querySelectorAll('select')) select.selectedIndex = 1;
  return h;
}
for (const [reason, post, message] of refusals) {
  test(`a season request that the server refused says why: ${reason}`, async t => {
    const h = await seasonModal(t, { tvDetails: { seasons: tvSeasons, externalIds: { tvdbId: 1 } }, post });
    seasonCheckbox(h, 1).checked = true; h.save(); assert.deepEqual(h.closed, [1]); await flush();
    assert.deepEqual(h.toasts.map(([text]) => text), [notRequested('Show', message)]);
  });
  test(`a movie request that the server refused says why: ${reason}`, async t => {
    const h = await movieDialog(t, { post }); h.save(); assert.deepEqual(h.closed, [1]); await flush();
    assert.deepEqual(h.toasts.map(([text]) => text), [notRequested('Film', message)]);
  });
}

test('a request dialog closes without a word when the account changed before its request was sent', async t => {
  const h = await movieDialog(t, {});
  // The options were read, then the user switched while the override rules were looked up.
  h.api.requestMedia = async () => { h.switchUser(); throw Object.assign(new Error('changed'), { name: 'SeerrRequestNotSent', reason: 'identity-changed' }); };
  h.save(); await flush();
  assert.deepEqual(h.closed, [1]); assert.deepEqual(h.toasts, []);
});

/** The season dialog over the real modal shell, counting its reads of the series. */
function realSeasonDialogs(t) {
  const h = setup(t, { get: async () => [] }); h.reads = 0;
  for (const file of ['seerr-status.js', 'ui/ui-icons.js', 'ui/ui-quota.js', 'modal.js', 'ui/ui-season-modal.js']) h.load(`jellyseerr/${file}`);
  Object.assign(h.api, { fetchRequestSettings: async () => ({ partialRequestsEnabled: true, enableSpecialEpisodes: false }), fetchUserQuota: async () => null,
    fetchTvShowDetails: async () => { h.reads++; return { seasons: tvSeasons, externalIds: { tvdbId: 1 } }; } });
  h.dialogs = () => [...h.document.querySelectorAll('.jellyseerr-season-modal:not([aria-hidden="true"])')];
  h.press = is4k => h.JE.jellyseerrUI.showSeasonSelectionModal(42, 'tv', 'Show', null, is4k);
  h.cancel = dialog => dialog.querySelector('.jellyseerr-modal-button-secondary').click();
  return h;
}

test('pressing a TV Request button twice opens one season dialog, and closing it ends its refreshes', async t => {
  const h = realSeasonDialogs(t);
  await Promise.all([h.press(false), h.press(false)]);
  assert.equal(h.dialogs().length, 1);
  const opened = h.reads;
  await advance(10000);
  assert.equal(h.reads, opened + 1, 'the open dialog refreshes');
  h.cancel(h.dialogs()[0]);
  await advance(60000);
  assert.equal(h.reads, opened + 1, 'a closed dialog does not');
});

test('a season dialog opened above another one ends only its own refreshes', async t => {
  const h = realSeasonDialogs(t);
  await h.press(false); await h.press(true);
  const [below, above] = h.dialogs();
  h.cancel(above); await advance(1000);
  const before = h.reads;
  await advance(10000);
  assert.equal(h.reads, before + 1);
  h.cancel(below); await advance(60000);
  assert.equal(h.reads, before + 1);
});

test('a slow season dialog does not open above another request dialog or on another page', async t => {
  for (const leave of ['movie', 'page']) {
    const h = realSeasonDialogs(t);
    h.load('jellyseerr/ui/ui-request-modals.js');
    let answer;
    const read = h.api.fetchTvShowDetails;
    h.api.fetchTvShowDetails = () => new Promise(resolve => { answer = () => resolve(read()); });
    const opening = h.press(false);
    for (let i = 0; i < 50 && !answer; i++) await advance(0);
    if (leave === 'movie') h.JE.jellyseerrUI.showMovieRequestModal(7, 'Film', null, false);
    else h.window.location.hash = '#/elsewhere';
    answer(); await opening;
    assert.equal(h.document.querySelectorAll('.jellyseerr-season-list').length, 0, leave);
  }
});

test('pressing a movie Request button twice opens one dialog, and it opens again once closed', async t => {
  const h = realSeasonDialogs(t);
  h.load('jellyseerr/ui/ui-request-modals.js');
  const press = is4k => h.JE.jellyseerrUI.showMovieRequestModal(7, 'Film', null, is4k);
  press(false); press(false);
  assert.equal(h.dialogs().length, 1);
  h.cancel(h.dialogs()[0]);
  press(false);
  assert.equal(h.dialogs().length, 1);
  press(true);
  assert.equal(h.dialogs().length, 2, 'the 4K request is another one');
});

test('pressing Request Collection twice opens one collection dialog', async t => {
  const h = requestModals(t);
  h.api.fetchCollectionDetails = async () => ({ parts: [{ id: 2, title: 'Two' }] });
  await Promise.all([h.JE.jellyseerrUI.showCollectionRequestModal(9, 'Saga'), h.JE.jellyseerrUI.showCollectionRequestModal(9, 'Saga')]);
  assert.equal(h.document.querySelectorAll('.jellyseerr-collection-list').length, 1);
});

for (const is4k of [true, false]) test(`a movie requested in the advanced dialog marks the copy that was requested (is4k=${is4k})`, async t => {
  const h = await movieDialog(t, { is4k });
  h.load('jellyseerr/ui/ui-results.js');
  const group = h.document.createElement('div'); group.className = 'jellyseerr-button-group';
  group.innerHTML = '<button class="jellyseerr-request-button jellyseerr-split-main" data-tmdb-id="42" data-media-type="movie">Request</button><button class="jellyseerr-split-arrow"></button>';
  h.document.body.append(group);
  h.save(); await flush();
  assert.equal(h.calls.length, 1);
  const [main, arrow] = group.children;
  assert.equal(main.textContent, is4k ? 'Request' : 'jellyseerr_btn_requested');
  assert.equal(main.disabled, !is4k); assert.equal(arrow.disabled, is4k);
});

/** The movies the collection dialog has ticked, and those it says are requested. */
const collectionRows = h => ['.jellyseerr-collection-checkbox:checked', '.jellyseerr-collection-checkbox:disabled'].map(boxes => [...h.modal().querySelectorAll(`.jellyseerr-collection-movie-row ${boxes}`)].map(box => box.id));

test('the collection dialog does not offer a movie that Seerr took while the collection was being loaded', async t => {
  const first = deferred(), details = deferred();
  const h = requestModals(t, { post: async () => first.promise });
  void h.api.requestMedia(2, 'movie');
  await flush();
  h.api.fetchCollectionDetails = () => details.promise;
  const opening = h.JE.jellyseerrUI.showCollectionRequestModal(9, 'Saga');
  first.resolve({ id: 6 });
  await flush();
  details.resolve({ parts: [{ id: 2, title: 'Two' }, { id: 3, title: 'Three' }] });
  await opening;
  assert.deepEqual(collectionRows(h), [['movie-3'], ['movie-2']]);
});

test('collection dialog offers only movies that can be requested', async t => {
  const h = requestModals(t);
  const statuses = [undefined, 1, 2, 3, 4, 5, 6, 7];
  h.api.fetchCollectionDetails = async () => ({ parts: statuses.map((status, i) => ({ id: i + 1, title: `M${i}`, mediaInfo: status && { status } })) });
  await h.JE.jellyseerrUI.showCollectionRequestModal(9, 'Saga');
  const rows = [...h.modal().querySelectorAll('.jellyseerr-collection-movie-row')].map(row => [row.querySelector('input').checked, row.querySelector('.jellyseerr-season-status').textContent]);
  assert.deepEqual(rows, [
    [true, 'jellyseerr_movie_status_not_requested'], [true, 'jellyseerr_movie_status_not_requested'], [false, 'jellyseerr_btn_pending'], [false, 'jellyseerr_btn_requested'],
    [false, 'jellyseerr_btn_partially_available'], [false, 'jellyseerr_btn_available'], [false, 'jellyseerr_btn_blocklisted'], [true, 'jellyseerr_movie_status_not_requested']]);
});

test('a language that has no word yet for a film nobody requested says the one it has for seasons', async t => {
  const h = requestModals(t);
  h.api.fetchCollectionDetails = async () => ({ parts: [{ id: 1, title: 'Un' }] });
  const said = async fromEnglish => {
    h.JE.translationsFromEnglish = new Set(fromEnglish);
    await h.JE.jellyseerrUI.showCollectionRequestModal(9, 'Saga');
    return h.modal().querySelector('.jellyseerr-season-status').textContent;
  };
  assert.equal(await said(['jellyseerr_movie_status_not_requested']), 'jellyseerr_season_status_not_requested');
  assert.equal(await said([]), 'jellyseerr_movie_status_not_requested');
});

test('each movie of a collection is judged by the override rules on its own genres and language', async t => {
  const h = requestModals(t, { get: async url => (url.endsWith('/overrideRule') ? [{ id: 1, radarrServiceId: 0, genre: '16', profileId: 9 }]
    : url.endsWith('/radarr') ? [{ id: 0, name: 'Radarr', isDefault: true, is4k: false }] : {}) });
  h.api.shouldShowAdvanced = () => false;
  h.api.fetchCollectionDetails = async () => ({ parts: [{ id: 2, title: 'Animated', genreIds: [16] }, { id: 3, title: 'Drama', genreIds: [18] }] });
  // Opened from a card that says nothing about either movie.
  await h.JE.jellyseerrUI.showCollectionRequestModal(9, 'Saga', { id: 9, mediaType: 'collection', name: 'Saga' });
  h.save(); await advance(0);
  assert.deepEqual(h.calls.map(call => [call[1].body.mediaId, call[1].body.profileId]), [[2, 9], [3, undefined]]);
});

for (const [outcome, post] of [['worked', async url => (url === '/jellyseerr/issue' ? { id: 1 } : {})], ['has an unknown outcome', async () => { throw new Error('connection lost'); }]]) {
  test(`cached issue lists are dropped after a report that ${outcome}`, async t => {
    const h = setup(t, { get: async () => ({ id: 42, mediaInfo: { id: 5 } }), post });
    if (outcome !== 'worked') h.expectConsoleError(/Failed to report issue/);
    await h.api.reportIssue(42, 'movie', 1, 'text').catch(() => undefined);
    assert.ok(h.invalidated.includes('jellyseerr:/issue'));
  });
}

const seerrChanged = () => Object.assign(new Error('HTTP 409'), { status: 409, responseJSON: { code: 'seerr_changed', message: 'Seerr has changed.', requestOutcome: 'not_sent' } });
const ISSUE_WRITES = {
  report: api => api.reportIssue(42, 'movie', 1, 'text'),
  comment: (api, mark) => api.replyToIssue(7, 'text', mark),
  status: (api, mark) => api.setIssueStatus(7, 'resolved', mark),
};
for (const [what, write] of Object.entries(ISSUE_WRITES)) {
  // Each database of Seerr's numbers its issues and titles from one: the server sends nothing for a number of another one.
  test(`a ${what} says which database its number is from, and nothing when nobody knows`, async t => {
    let mark = 'former';
    // The server names it to who asks; what the browser kept of the title does not have it.
    const h = setup(t, { get: async (url, { headers, skipCache }) => ({ id: 42, mediaInfo: { id: 5, ...(mark && skipCache && headers?.['X-JE-Seerr'] ? { seerrDatabase: mark } : {}) } }) });
    await write(h.api, mark);
    mark = undefined;
    await write(h.api, mark);
    assert.deepEqual(h.calls.map(([, options]) => options.headers ?? null), [{ 'X-JE-Seerr': 'former' }, null]);
  });
  test(`when another database answers, a ${what} is not repeated and nothing that was read of Seerr is kept`, async t => {
    const h = setup(t, { get: async () => ({ id: 42, mediaInfo: { id: 5, seerrDatabase: 'former' } }), post: async () => { throw seerrChanged(); } });
    if (what === 'report') h.expectConsoleError(/Failed to report issue/);
    await assert.rejects(write(h.api, 'former'), error => error.responseJSON.code === 'seerr_changed');
    assert.equal(h.calls.length, 1);
    assert.ok(h.invalidated.includes('jellyseerr:'), 'its titles, lists and issues');
  });
}

/** The card's Request button over the real API, with every read noted; `rules` answers the override rules. */
function cardButton(t, rules = async () => []) {
  const reads = [];
  const h = setup(t, { get: async url => { reads.push(url.split('/JellyfinEnhanced')[1]); return url.endsWith('/overrideRule') ? rules() : [{ id: 9, isDefault: true, is4k: false }]; } });
  h.api.shouldShowAdvanced = () => false;
  for (const file of ['seerr-status.js', 'ui/ui-icons.js', 'ui/ui-quota.js', 'ui/ui-buttons.js']) h.load(`jellyseerr/${file}`);
  h.reads = reads;
  h.show = id => {
    const button = h.document.createElement('button');
    h.document.body.append(button);
    h.JE.jellyseerrUI.configureRequestButton(button, { id, mediaType: 'movie', title: 'Film', genreIds: [16], originalLanguage: 'ja' }, true, true);
    return button;
  };
  return h;
}

test('a card has read what its request waits for before the button is pressed, once for all cards', async t => {
  const h = cardButton(t);
  const button = h.show(42); h.show(43); h.show(44);
  await advance(0);
  assert.deepEqual(h.reads, ['/jellyseerr/overrideRule']);
  button.click();
  await advance(0);
  assert.deepEqual(h.reads, ['/jellyseerr/overrideRule'], 'the press asks for nothing');
  assert.equal(h.calls.filter(([url]) => url === '/jellyseerr/request').length, 1);
});

test('what a request waits for is read again for another account, and not for every card when it cannot be read', async t => {
  const h = cardButton(t, async () => { throw new Error('unavailable'); });
  h.expectConsoleError(/Failed to fetch override rules/);
  h.show(42); await advance(0); h.show(43); await advance(0);
  assert.equal(h.reads.length, 1);
  h.switchUser();
  h.show(44); await advance(0);
  assert.equal(h.reads.length, 2);
});

test('with override rules the servers they belong to are read ahead too, and the rule still applies', async t => {
  const h = cardButton(t, async () => [{ radarrServiceId: 9, language: 'ja', profileId: 3, rootFolder: '/anime' }]);
  const button = h.show(42);
  await advance(0);
  assert.deepEqual(h.reads, ['/jellyseerr/overrideRule', '/jellyseerr/radarr']);
  button.click();
  await advance(0);
  assert.deepEqual(h.calls[0][1].body, { mediaType: 'movie', mediaId: 42, serverId: 9, profileId: 3, rootFolder: '/anime' });
});

test('someone who chooses the options themselves has no rules read ahead', async t => {
  const h = cardButton(t); h.api.shouldShowAdvanced = () => true;
  h.show(42); await advance(0);
  assert.deepEqual(h.reads, []);
});

test('an open season dialog has read what its request waits for', async t => {
  const h = realSeasonDialogs(t); let rules = 0;
  h.api.shouldShowAdvanced = () => false;
  h.api.fetchOverrideRules = async () => { rules++; return []; };
  await h.press(false);
  assert.equal(rules, 1);
});
