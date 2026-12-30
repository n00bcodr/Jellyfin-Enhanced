// Upstream a66d70c5 (#1106): the request dialogs' Tags field, "Request as" for administrators and the
// auto-approve note, through the emitted Seerr scripts (api, modal, request and season dialogs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHarness, deferred, plain } from '../helpers/harness.mjs';
import { liveFixture } from '../helpers/live.mjs';
import { pressEnter } from '../helpers/window-keys.mjs';

const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const settle = h => new Promise(resolve => h.window.setTimeout(resolve, 150));

const TAGS = [{ id: 1, label: 'lab' }, { id: 2, label: 'kids' }, { id: 3, label: 'anime' }];
const USERS = [
  { id: 1, displayName: 'real-admin', username: null, jellyfinUserId: '7ef882cd307344279240d0eca8333a9f', email: 'admin@example.test', permissions: 2 },
  { id: 2, displayName: '<b>viewer</b>', jellyfinUserId: 'c799f011678d4423bd7c07d24c672de8', email: 'viewer@example.test', permissions: 32 }
];

/**
 * The Seerr scripts over a Seerr answering like the lab's: one Radarr and one Sonarr server with tags, two users.
 * `status` is the user-status answer (autoApprove, the user's Seerr id); `admin` the Jellyfin administrator check; `signedIn` their account;
 * `answers` other answers by path (called with the whole address); `post` answers a request (throw to refuse it); `live` how the page hears of a save.
 */
function setup(t, { status = {}, admin = false, config = {}, answers = {}, signedIn = USERS[0].jellyfinUserId, post = async () => ({ id: 7 }), live } = {}) {
  const calls = [], gets = [], toasts = [];
  const servers = { radarr: [{ id: 0, name: 'Radarr', isDefault: true, is4k: false, activeProfileId: 4, activeDirectory: '/movies', activeTags: [] }],
    sonarr: [{ id: 0, name: 'Sonarr', isDefault: true, is4k: false, activeProfileId: 4, activeDirectory: '/tv', activeTags: [1] }] };
  const details = root => ({ profiles: [{ id: 3, name: 'HD-720p' }, { id: 4, name: 'HD-1080p' }], rootFolders: [{ path: root }], tags: TAGS });
  const get = async url => {
    const path = new URL(url, 'http://jf.test').pathname.replace(/^\/JellyfinEnhanced\/jellyseerr/, '');
    if (path in answers) return answers[path](url);
    if (path === '/user-status') return { active: true, userFound: true, jellyseerrUserId: '1', reason: 'linked', canRequestAdvanced: true, ...status };
    if (path === '/radarr' || path === '/sonarr') return servers[path.slice(1)];
    if (path === '/radarr/0') return details('/movies');
    if (path === '/sonarr/0') return details('/tv');
    if (path === '/user') return { pageInfo: {}, results: USERS };
    if (path === '/tv/42') return { id: 42, name: 'Show', seasons: [{ seasonNumber: 1, episodeCount: 2 }], externalIds: { tvdbId: 9 }, mediaInfo: { seasons: [] } };
    if (path === '/settings/partial-requests') return { partialRequestsEnabled: false };
    return {};
  };
  const h = createHarness({ JE: {
    ...(live ? { live } : {}), pluginConfig: { JellyseerrEnabled: true, JellyseerrShowAdvanced: true, ...config },
    t: (key, args) => key + (args ? JSON.stringify(args) : ''), escapeHtml,
    toast: (...args) => toasts.push(args), helpers: { trackUsage() {}, isAdmin: () => admin },
    session: { getEpoch: () => 0, isCurrent: value => value === 0, onUserChange() {} },
    requestManager: { clearCacheMatching() {} },
    cdn: { url: () => 'https://cdn.test/none.png', selfhst: () => 'https://cdn.test/seerr.svg' },
    core: { api: { fetch: (url, options) => { gets.push(url); return get(url, options); },
      plugin: (url, options) => { calls.push([url, plain(options)]); return post(url); } },
      ui: { addTouchTapListener() {}, addDelegatedTouchTapListener() {}, isTvLayout: () => false } }
  } });
  t.after(() => h.close());
  const urls = [];
  h.window.ApiClient = { getCurrentUserId: () => signedIn, getUrl: (path, query) => { urls.push(query ? `${path}?${new URLSearchParams(query)}` : path); return `http://jf.test/${path.replace(/^\//, '')}${query ? '?' + new URLSearchParams(query) : ''}`; } };
  for (const file of ['seerr-status.js', 'api.js', 'modal.js', 'ui/ui-icons.js', 'ui/ui-quota.js', 'ui/ui-request-modals.js', 'ui/ui-season-modal.js']) h.load(`jellyseerr/${file}`);
  const dialog = () => [...h.document.querySelectorAll('.jellyseerr-season-modal')].pop();
  return { ...h, api: h.JE.jellyseerrAPI, calls, gets, toasts, dialog, urls,
    request: () => dialog().querySelector('.jellyseerr-modal-button-primary').click(),
    posted: () => calls.filter(([url]) => url.startsWith('/jellyseerr/request')).map(([, options]) => options.body) };
}
const key = (h, target, init) => target.dispatchEvent(new h.window.KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init }));

test('the request dialogs say a request will be approved automatically when the user-status says so, per type and 4K', async t => {
  const h = setup(t, { status: { autoApprove: { movie: true, tv: false, movie4k: false, tv4k: true } } });
  await h.api.checkUserStatus();
  const note = () => h.dialog().querySelector('.jellyseerr-auto-approve')?.textContent.trim() ?? null;
  await h.JE.jellyseerrUI.showMovieRequestModal(5, 'Film', null, false);
  assert.equal(note(), 'check_circlejellyseerr_auto_approve_notice');
  await h.JE.jellyseerrUI.showMovieRequestModal(5, 'Film', null, true);
  assert.equal(note(), null, 'a 4K movie needs a manager');
  await h.JE.jellyseerrUI.showSeasonSelectionModal(42, 'tv', 'Show', null, false);
  assert.equal(note(), null, 'a series needs a manager');
  await h.JE.jellyseerrUI.showSeasonSelectionModal(42, 'tv', 'Show', null, true);
  assert.equal(note(), 'check_circlejellyseerr_auto_approve_notice');
});

test('without autoApprove in the user-status (an older server, a user not yet cached) no note is claimed', async t => {
  const h = setup(t);
  await h.api.checkUserStatus();
  assert.equal(h.api.willAutoApprove('movie'), false);
  await h.JE.jellyseerrUI.showMovieRequestModal(5, 'Film', null, false);
  assert.equal(h.dialog().querySelector('.jellyseerr-auto-approve'), null);
});

test('the advanced options offer the server\'s tags and the request sends the chosen ones', async t => {
  const h = setup(t);
  await h.api.checkUserStatus();
  await h.JE.jellyseerrUI.showMovieRequestModal(5, 'Film', null, false);
  await settle(h);
  const group = h.dialog().querySelector('#movie-tags-group');
  assert.equal(group.hidden, false);
  const input = group.querySelector('input.jellyseerr-tag-input');
  input.dispatchEvent(new h.window.Event('focus'));
  assert.deepEqual([...group.querySelectorAll('.jellyseerr-tag-option')].map(o => o.textContent), ['lab', 'kids', 'anime']);
  input.value = 'ki';
  input.dispatchEvent(new h.window.Event('input'));
  assert.deepEqual([...group.querySelectorAll('.jellyseerr-tag-option')].map(o => o.textContent), ['kids']);
  key(h, input, { key: 'Enter' });
  group.querySelector('.jellyseerr-tag-option').dispatchEvent(new h.window.MouseEvent('mousedown', { bubbles: true, cancelable: true }));
  // Chips keep the server's tag order, as Seerr's own field does.
  assert.deepEqual([...group.querySelectorAll('.jellyseerr-tag-chip')].map(c => c.dataset.tagId), ['1', '2']);
  h.request();
  await settle(h);
  assert.deepEqual(h.posted(), [{ mediaType: 'movie', mediaId: 5, serverId: 0, profileId: 4, rootFolder: '/movies', tags: [1, 2] }]);
});

test('a tag chip can be removed, Backspace in the empty box removes the last, and Escape closes only the list', async t => {
  const h = setup(t);
  await h.api.checkUserStatus();
  await h.JE.jellyseerrUI.showSeasonSelectionModal(42, 'tv', 'Show', null, false);
  await settle(h);
  const group = h.dialog().querySelector('#tv-tags-group');
  const chips = () => [...group.querySelectorAll('.jellyseerr-tag-chip')].map(c => c.firstChild.textContent);
  assert.deepEqual(chips(), ['lab'], 'the server\'s default tags start chosen');
  const input = group.querySelector('input');
  input.value = 'a';
  input.dispatchEvent(new h.window.Event('input'));
  key(h, input, { key: 'ArrowDown' });
  key(h, input, { key: 'Enter' });
  assert.deepEqual(chips(), ['lab', 'anime']);
  group.querySelector('.jellyseerr-tag-chip .jellyseerr-tag-remove').click();
  assert.deepEqual(chips(), ['anime']);
  input.value = '';
  key(h, input, { key: 'Backspace' });
  assert.deepEqual(chips(), []);
  let backs = 0;
  h.window.history.back = () => backs++;
  input.dispatchEvent(new h.window.Event('focus'));
  assert.equal(group.querySelector('.jellyseerr-tag-options').hidden, false);
  key(h, input, { key: 'Escape' });
  assert.equal(group.querySelector('.jellyseerr-tag-options').hidden, true);
  assert.equal(h.dialog().getAttribute('aria-hidden'), null, 'the dialog stays open');
  assert.equal(backs, 0);
});

test('a TV remote\'s Back closes only the open tag or user list, and is spent', async t => {
  const h = setup(t, { admin: true });
  let spent = 0, backs = 0;
  h.JE.core.ui.swallowTvBack = () => { spent++; };
  h.window.history.back = () => backs++;
  await h.api.checkUserStatus();
  await h.JE.jellyseerrUI.showSeasonSelectionModal(42, 'tv', 'Show', null, false);
  await settle(h);
  const back = target => {
    const event = new h.window.KeyboardEvent('keydown', { key: 'Unidentified', keyCode: 10009, bubbles: true, cancelable: true });
    target.dispatchEvent(event);
    return event;
  };
  const input = h.dialog().querySelector('#tv-tags-group input'), tags = h.dialog().querySelector('.jellyseerr-tag-options');
  input.dispatchEvent(new h.window.Event('focus'));
  assert.equal(tags.hidden, false);
  assert.equal(back(input).defaultPrevented, true, 'Jellyfin does not act on it either');
  assert.equal(tags.hidden, true);
  const toggle = h.dialog().querySelector('.jellyseerr-user-toggle'), users = h.dialog().querySelector('.jellyseerr-user-list');
  toggle.click();
  assert.equal(users.hidden, false);
  assert.equal(back(h.document.activeElement).defaultPrevented, true);
  assert.equal(users.hidden, true);
  assert.equal(h.document.activeElement, toggle);
  assert.equal(h.dialog().getAttribute('aria-hidden'), null, 'the dialog stays open');
  assert.deepEqual([spent, backs], [2, 0]);
  back(toggle);
  assert.equal(backs, 1, 'with no list open Back closes the dialog');
});

test('OK held too long on "Request as" neither chooses from the list it opened nor opens the list again', async t => {
  const h = setup(t, { admin: true });
  await h.api.checkUserStatus();
  await h.JE.jellyseerrUI.showSeasonSelectionModal(42, 'tv', 'Show', null, false);
  await settle(h);
  const toggle = h.dialog().querySelector('.jellyseerr-user-toggle'), users = h.dialog().querySelector('.jellyseerr-user-list');
  toggle.focus();
  pressEnter(h);
  pressEnter(h, true);
  assert.equal(users.hidden, false, 'the list stays open');
  users.children[1].focus();
  pressEnter(h);
  assert.deepEqual([h.dialog().querySelector('#tv-user').value, h.document.activeElement], ['2', toggle]);
  pressEnter(h, true);
  assert.equal(users.hidden, true, 'the list stays closed');
});

test('administrators choose who a request is for; the list shows names as text and pictures from Jellyfin only', async t => {
  const h = setup(t, { admin: true });
  await h.api.checkUserStatus();
  await h.JE.jellyseerrUI.showMovieRequestModal(5, 'Film', null, false);
  await settle(h);
  const select = h.dialog().querySelector('#movie-user');
  assert.deepEqual([...select.options].map(o => [o.value, o.textContent]), [['1', 'real-admin'], ['2', '<b>viewer</b>']]);
  assert.equal(select.value, '1', 'the signed-in user\'s Seerr account first');
  const picker = h.dialog().querySelector('.jellyseerr-user-picker');
  assert.equal(picker.querySelector('b'), null);
  // Pictures: each user's Jellyfin picture, from the Jellyfin server (Seerr's avatar would be a request to Seerr).
  const pictures = h.urls.filter(path => /Image/.test(path));
  assert.deepEqual([...new Set(pictures)].sort(), USERS.map(u => `UserImage?userId=${u.jellyfinUserId}`).sort());
  assert.ok([...h.document.querySelectorAll('img')].every(img => !img.src || img.src.startsWith('http://jf.test/')), 'no picture from another host');
  // There can be thousands: each waits until its row comes near the screen, which only a picture on the page can do.
  const waiting = [...picker.querySelectorAll('.jellyseerr-user-item img')];
  assert.deepEqual(waiting.map(img => img.getAttribute('loading') ?? img.loading), ['lazy', 'lazy']);
  waiting[1].dispatchEvent(new h.window.Event('error'));
  assert.equal(waiting[1].isConnected, false, 'who has none keeps the first letter alone');
  picker.querySelector('.jellyseerr-user-toggle').click();
  picker.querySelectorAll('.jellyseerr-user-item')[1].click();
  assert.equal(select.value, '2');
  // Until a picture loads, the avatar is the name's first character.
  assert.equal(picker.querySelector('.jellyseerr-user-toggle').textContent.trim(), '<<b>viewer</b>');
  h.request();
  await settle(h);
  assert.equal(h.posted()[0].userId, 2);
  assert.ok(h.gets.some(url => url.includes('/jellyseerr/user?take=1000')));
});

test('a request with chosen options says which Seerr they are of, as its status names it', async t => {
  const h = setup(t, { status: { seerr: 'a' } });
  await h.api.checkUserStatus();
  await h.JE.jellyseerrUI.showMovieRequestModal(5, 'Film', null, false);
  await settle(h);
  h.request();
  await settle(h);
  assert.equal(h.posted()[0].seerr, 'a');
});

test('after another Seerr is saved an open window is filled in from that one, with its rights, and its request says so', async t => {
  const { live, change } = liveFixture();
  let seerr = 'a';
  const h = setup(t, { live, admin: true, answers: { '/user-status': () => ({ active: true, userFound: true, jellyseerrUserId: '1', canRequestAdvanced: true, canSetRequestUser: seerr === 'a', seerr }) } });
  await h.api.checkUserStatus();
  await h.JE.jellyseerrUI.showMovieRequestModal(5, 'Film', null, false);
  await settle(h);
  h.dialog().querySelector('#movie-quality').value = '3';
  h.dialog().querySelectorAll('.jellyseerr-user-item')[1].click();
  seerr = 'b';
  change({ answers: true });
  await settle(h);
  assert.equal(h.dialog().querySelector('#movie-quality').value, '4', 'the default one: profile 3 is another there');
  assert.ok(!h.dialog().querySelector('#movie-user'), 'its account may not use "Request as"');
  h.request();
  await settle(h);
  const { serverId, profileId, userId, seerr: chosenIn } = h.posted()[0];
  assert.deepEqual([serverId, profileId, userId, chosenIn], [0, 4, undefined, 'b']);
});

test('a window opened right after another Seerr was saved offers only what this account may choose there', async t => {
  for (const [rights, admin, options, people] of [[{ canRequestAdvanced: false }, false, false, false], [{ canSetRequestUser: false }, true, true, false], [{}, true, true, true]]) {
    const { live, change } = liveFixture();
    let now = {};
    const h = setup(t, { live, admin, answers: { '/user-status': () => ({ active: true, userFound: true, jellyseerrUserId: '1', canRequestAdvanced: true, canSetRequestUser: true, ...now }) } });
    await h.api.checkUserStatus();
    now = rights;
    change({ answers: true });
    assert.equal(h.api.shouldShowAdvanced(), true, 'not read again yet');
    await h.JE.jellyseerrUI.showMovieRequestModal(5, 'Film', null, false);
    await settle(h);
    assert.deepEqual(['server', 'user'].map(name => h.dialog().querySelector(`#movie-${name}`) !== null), [options, people]);
    h.request();
    await settle(h);
    assert.deepEqual([h.posted().length, h.posted()[0].serverId], [1, options ? 0 : undefined]);
  }
});

test('a Seerr whose address or key was emptied has not said that this account may not request for others', async t => {
  const linked = { active: true, userFound: true, jellyseerrUserId: '1', canRequestAdvanced: true, canSetRequestUser: true };
  for (const [now, options, said] of [[{ active: false, userFound: false, reason: 'disabled' }, true, 'yourself'], [{ ...linked, canRequestAdvanced: false }, false, 'not_allowed']]) {
    const { live, change } = liveFixture();
    let status = linked, down = false;
    const h = setup(t, { live, admin: true, answers: { '/user-status': () => status, '/radarr': () => { if (down) throw new Error('down'); return [{ id: 0, name: 'Radarr', isDefault: true, is4k: false, activeProfileId: 4, activeDirectory: '/movies' }]; } } });
    h.allowConsoleError(/advanced options|server/i);
    await h.api.checkUserStatus();
    await h.JE.jellyseerrUI.showMovieRequestModal(5, 'Film', null, false);
    await settle(h);
    h.dialog().querySelectorAll('.jellyseerr-user-item')[1].click();
    status = now; down = true;
    change({ answers: true });
    await h.api.checkUserStatus();
    await settle(h);
    assert.deepEqual(h.toasts.map(([text]) => text.split('{')[0]).filter(text => text.includes('request_as')), [`jellyseerr_request_as_${said}`]);
    assert.equal(!!h.dialog().querySelector('#movie-user'), options);
    h.request();
    await settle(h);
    assert.deepEqual(h.posted().map(({ userId }) => userId), [undefined], 'your own');
  }
});

const EVE = { id: 3, displayName: 'Eve', jellyfinUserId: '0b5b5bd3a1f04f0fb0b0d4a8e6a5c111' };
/** A film's window at a Seerr that has more people than one part of its list: `rest` answers for all of them. */
async function manyPeople(t, rest) {
  const h = setup(t, { admin: true, answers: { '/user': url => url.endsWith('?take=1000') ? { pageInfo: { results: 3 }, results: USERS } : rest() } });
  await h.api.checkUserStatus();
  await h.JE.jellyseerrUI.showMovieRequestModal(5, 'Film', null, false);
  await settle(h);
  const find = part => h.dialog().querySelector(`.jellyseerr-user-${part}`);
  return { ...h, find, names: () => [...find('list').children].map(row => row.lastElementChild.textContent), note: () => find('note')?.textContent,
    chosen: () => ['server', 'quality', 'folder', 'user'].map(name => h.dialog().querySelector(`#movie-${name}`).value) };
}

test('"Request as" lists everybody: the first part comes with the servers, the others join it under the hand of who looks at it', async t => {
  const rest = deferred(), h = await manyPeople(t, () => rest.promise);
  assert.deepEqual(h.chosen(), ['0', '4', '/movies', '1'], 'nothing waits for the others');
  assert.deepEqual([h.names(), h.note()], [['real-admin', '<b>viewer</b>'], 'discovery_filter_loading']);
  h.find('toggle').click();
  const row = h.find('list').children[1];
  row.focus();
  rest.resolve({ pageInfo: { results: 3 }, results: [...USERS, EVE] });
  await settle(h);
  assert.deepEqual([h.names(), h.note()], [['real-admin', '<b>viewer</b>', 'Eve'], '']);
  assert.deepEqual([h.find('list').hidden, h.document.activeElement === row, h.chosen()[3]], [false, true, '1']);
  h.find('list').children[2].click();
  h.request();
  await settle(h);
  assert.equal(h.posted()[0].userId, 3);
});

for (const [what, people, rest] of [
  ['breaks off', ['real-admin', '<b>viewer</b>', 'Eve'], () => ({ pageInfo: { results: 4 }, results: [...USERS, EVE] })],
  ['does not come', ['real-admin', '<b>viewer</b>'], () => { throw new Error('No answer'); }]
]) {
  test(`"Request as" says that it is not complete when the rest of the people ${what}`, async t => {
    const h = await manyPeople(t, rest);
    assert.deepEqual([h.names(), h.note(), h.chosen()[3]], [people, 'jellyseerr_request_as_incomplete', '1']);
    const inView = [];
    h.window.HTMLElement.prototype.scrollIntoView = function () { inView.push(this); };
    h.find('toggle').click();
    assert.deepEqual(inView.map(element => element.className), ['jellyseerr-user-note'], 'it is not left below the open list, out of sight');
  });
}

test('"Request as" never falls back to someone else when the signed-in user\'s Seerr account is not known', async t => {
  const h = setup(t, { admin: true, signedIn: 'user-a', status: { jellyseerrUserId: undefined } });
  await h.api.checkUserStatus();
  await h.JE.jellyseerrUI.showMovieRequestModal(5, 'Film', null, false);
  await settle(h);
  assert.equal(h.dialog().querySelector('#movie-user').value, '');
  h.request();
  await settle(h);
  assert.equal('userId' in h.posted()[0], false, 'the request is the caller\'s own');
});

test('anyone else gets no "Request as" and Seerr\'s user list is never read for them', async t => {
  const h = setup(t);
  await h.api.checkUserStatus();
  await h.JE.jellyseerrUI.showMovieRequestModal(5, 'Film', null, false);
  await settle(h);
  assert.equal(h.dialog().querySelector('#movie-user'), null);
  assert.equal(h.gets.some(url => url.includes('/jellyseerr/user?')), false);
  assert.deepEqual(plain((await h.api.fetchAdvancedRequestData('movie')).users), []);
  h.request();
  await settle(h);
  assert.equal('userId' in h.posted()[0], false);
});

test('an existing request\'s values are chosen instead of the server defaults, until another server is chosen', async t => {
  const h = setup(t, { admin: true });
  await h.api.checkUserStatus();
  const modal = h.JE.jellyseerrModal;
  const created = modal.create({ title: 'T', subtitle: 'S', bodyHtml: modal.createAdvancedOptionsHTML('req', { showUser: true }), onSave() {} });
  h.document.body.append(created.modalElement);
  const data = await h.api.fetchAdvancedRequestData('movie');
  data.servers.push({ ...data.servers[0], id: 1, name: 'Radarr 2', isDefault: false, activeProfileId: 4, activeTags: [] });
  modal.populateAdvancedOptions(created.modalElement, data, 'req', false, { serverId: 0, profileId: 3, rootFolder: '/movies', tags: [3], userId: 2 });
  await settle(h);
  assert.deepEqual(plain(modal.readAdvancedOptions(created.modalElement, 'req')), { serverId: 0, profileId: 3, rootFolder: '/movies', tags: [3], userId: 2 });
  const server = created.modalElement.querySelector('#req-server');
  server.value = '1';
  server.dispatchEvent(new h.window.Event('change'));
  assert.deepEqual(plain(modal.readAdvancedOptions(created.modalElement, 'req')), { serverId: 1, profileId: 4, rootFolder: '/movies', tags: [], userId: 2 });
  server.value = '';
  server.dispatchEvent(new h.window.Event('change'));
  assert.equal(modal.readAdvancedOptions(created.modalElement, 'req'), null, 'no server chosen: nothing to approve with');
  assert.equal(await modal.ensureLoaded(), undefined);
});

/** The three request dialogs; each gives what it sends for what was chosen. */
const DIALOGS = {
  movie: { path: '/radarr/0', open: h => h.JE.jellyseerrUI.showMovieRequestModal(5, 'Film', null, false),
    chosen: { mediaType: 'movie', mediaId: 5, serverId: 0, profileId: 4, rootFolder: '/movies', tags: [] } },
  series: { path: '/sonarr/0', open: h => h.JE.jellyseerrUI.showSeasonSelectionModal(42, 'tv', 'Show', null, false),
    chosen: { mediaType: 'tv', mediaId: 42, seasons: [1], serverId: 0, profileId: 4, rootFolder: '/tv', tags: [1] } },
  collection: { path: '/radarr/0', open: h => h.JE.jellyseerrUI.showCollectionRequestModal(8, 'Films'),
    chosen: { mediaType: 'movie', mediaId: 5, serverId: 0, profileId: 4, rootFolder: '/movies', tags: [] } }
};
const COLLECTION = () => ({ id: 8, name: 'Films', parts: [{ id: 5, title: 'Film', releaseDate: '2020-01-01' }] });

for (const [name, { path, open, chosen }] of Object.entries(DIALOGS)) {
  test(`${name}: a server whose options cannot be read is asked for by itself, with Seerr's own defaults`, async t => {
    const h = setup(t, { answers: { [path]: () => { throw Object.assign(new Error('HTTP 500'), { status: 500 }); }, '/collection/8': COLLECTION } });
    h.allowConsoleError(/Could not fetch details/);
    await h.api.checkUserStatus();
    await open(h);
    await settle(h);
    assert.deepEqual(h.toasts.map(([text]) => text), ['jellyseerr_err_load_server_options']);
    h.request();
    await settle(h);
    const { profileId, rootFolder, tags, ...server } = chosen;
    assert.deepEqual(h.posted(), [server]);
    assert.equal(h.toasts.some(([text]) => text === 'jellyseerr_modal_toast_options_missing'), false);
  });
}

for (const [name, { open }] of Object.entries(DIALOGS)) {
  test(`${name}: an administrator whose Seerr account may not request for others gets no "Request as"`, async t => {
    // null: the server does not know what the account may do, so nothing is taken away.
    for (const [canSetRequestUser, offered] of [[false, false], [true, true], [null, true]]) {
      const h = setup(t, { admin: true, status: { canSetRequestUser }, answers: { '/collection/8': COLLECTION } });
      await h.api.checkUserStatus();
      await open(h);
      await settle(h);
      assert.equal(h.dialog().querySelector('.jellyseerr-user-toggle') !== null, offered, `canSetRequestUser: ${canSetRequestUser}`);
      h.request();
      await settle(h);
      assert.equal(h.posted().length, 1, 'the request itself is made');
      assert.equal('userId' in h.posted()[0], false, 'in their own name');
    }
  });
}

const CAN_REQUEST = { movie: false, tv: false, movie4k: false, tv4k: false };

test('a collection shows somebody who may not request films what is in it, and nothing to tick or to send', async t => {
  const parts = [{ id: 5, title: 'Film', releaseDate: '2020-01-01' }, { id: 6, title: 'Second', releaseDate: '2022-01-01', mediaInfo: { status: 5 } }];
  for (const [canRequest, boxes, buttons, title] of [
    [{ ...CAN_REQUEST, tv: true, movie4k: true }, 0, ['jellyseerr_modal_cancel'], 'jellyseerr_card_badge_collection'],
    [{ ...CAN_REQUEST, movie: true }, 3, ['jellyseerr_modal_cancel', 'jellyseerr_modal_request_selected_movies'], 'jellyseerr_modal_request_collection']
  ]) {
    const h = setup(t, { status: { canRequest }, answers: { '/collection/8': () => ({ id: 8, name: 'Films', parts }) } });
    await h.api.checkUserStatus();
    const opening = h.JE.jellyseerrUI.showCollectionRequestModal(8, 'Films');
    const look = () => [...h.dialog().querySelectorAll('.jellyseerr-modal-footer button')].map(button => button.textContent);
    // Also while its films are being read: no button is there first and gone then.
    assert.deepEqual(look(), buttons);
    await opening;
    assert.deepEqual([look(), h.dialog().querySelectorAll('input[type=checkbox]').length, h.dialog().querySelector('#jellyseerr-modal-title').textContent], [buttons, boxes, title]);
    assert.deepEqual([...h.dialog().querySelectorAll('.jellyseerr-collection-movie-row')].map(row => [row.querySelector('.title').textContent, row.querySelector('.jellyseerr-season-status').textContent]),
      [['Film', 'jellyseerr_season_status_not_requested'], ['Second', 'jellyseerr_btn_available']]);
    assert.equal(h.dialog().querySelector('.jellyseerr-advanced-options') !== null, boxes > 0);
    // (A remote goes through the films all the same.)
    assert.equal(h.dialog().querySelectorAll('.jellyseerr-collection-movie-row.focusable[tabindex="0"]').length, boxes ? 0 : 2);
  }
});

test('a button drawn before it was known what the account may do opens no window of seasons that Seerr would refuse, and says why', async t => {
  for (const [canRequest, is4k, opens] of [
    [{ ...CAN_REQUEST, movie: true }, false, false], [{ ...CAN_REQUEST, tv: true }, true, false], [{ ...CAN_REQUEST, tv: true }, false, true], [{ ...CAN_REQUEST, tv4k: true }, true, true], [null, false, true]
  ]) {
    const h = setup(t, { status: { canRequest } });
    await h.api.checkUserStatus();
    await h.JE.jellyseerrUI.showSeasonSelectionModal(42, 'tv', 'Show', null, is4k);
    assert.deepEqual([!!h.dialog(), h.toasts.map(([text]) => text)], opens ? [true, []] : [false, ['jellyseerr_err_no_request_permission']], JSON.stringify({ canRequest, is4k }));
  }
});

test('an administrator who may request for others in Seerr, and not for themselves, still can where the window lets them choose who', async t => {
  for (const [admin, canSetRequestUser, JellyseerrShowAdvanced, opens] of [[true, true, true, true], [true, true, false, false], [true, false, true, false], [false, true, true, false]]) {
    const h = setup(t, { admin, status: { canRequest: CAN_REQUEST, canSetRequestUser }, config: { JellyseerrShowAdvanced } });
    await h.api.checkUserStatus();
    await h.JE.jellyseerrUI.showSeasonSelectionModal(42, 'tv', 'Show', null, false);
    assert.equal(!!h.dialog(), opens, JSON.stringify({ admin, canSetRequestUser, JellyseerrShowAdvanced }));
  }
});

test('after a refusal the window opens with the chosen server again, and what was chosen on it goes to no other one', async t => {
  let broken = null;
  const details = id => () => {
    if (id === broken) throw Object.assign(new Error('HTTP 500'), { status: 500 });
    return { profiles: [{ id: 3, name: 'HD-720p' }, { id: 4, name: 'HD-1080p' }], rootFolders: [{ path: `/movies${id}` }], tags: TAGS };
  };
  const listing = id => ({ id, name: `Radarr ${id}`, isDefault: id === 0, is4k: false, activeProfileId: 4, activeDirectory: `/movies${id}`, activeTags: [1] });
  const h = setup(t, { answers: { '/radarr': () => [listing(0), listing(1)], '/radarr/0': details(0), '/radarr/1': details(1) },
    post: async () => { throw Object.assign(new Error('HTTP 409'), { status: 409, responseJSON: { message: 'Refused.', requestOutcome: 'rejected' } }); } });
  h.allowConsoleError(/Could not fetch details/);
  await h.api.checkUserStatus();
  const ask = async change => {
    await DIALOGS.movie.open(h);
    await settle(h);
    for (const [id, value] of Object.entries(change)) {
      const field = h.dialog().querySelector(`#movie-${id}`);
      field.value = value;
      field.dispatchEvent(new h.window.Event('change'));
    }
    h.request();
    await settle(h);
    const { mediaType, mediaId, ...sent } = h.posted().at(-1);
    return sent;
  };
  assert.deepEqual(await ask({ server: '1', quality: '3' }), { serverId: 1, profileId: 3, rootFolder: '/movies1', tags: [1] });
  broken = 1;
  assert.deepEqual(await ask({}), { serverId: 1 }, 'its server cannot be read now: it is still that one, by itself');
  broken = null;
  assert.deepEqual(await ask({}), { serverId: 1, profileId: 4, rootFolder: '/movies1', tags: [1] }, 'read again: the defaults of that server');
  assert.deepEqual(await ask({ quality: '3', server: '0' }), { serverId: 0, profileId: 4, rootFolder: '/movies0', tags: [1] }, 'another server has its own');
});

// An account from which Jellyfin keeps something gets the lists without names: the number of a folder stands where its path was.
const UNNAMED = {
  '/radarr': () => [{ id: 0, name: 'Radarr 1', isDefault: true, is4k: false, activeProfileId: 4, activeTags: [] }, { id: 2, name: 'Radarr 2', isDefault: false, is4k: false, activeProfileId: 4, activeTags: [] }],
  '/radarr/0': () => ({ server: { id: 0, activeDirectory: '#9' }, profiles: [{ id: 4, name: 'HD-1080p' }], rootFolders: [{ id: 7, path: '#7', freeSpace: 0 }, { id: 9, path: '#9' }], tags: TAGS }),
  '/radarr/2': () => ({ server: { id: 2, activeDirectory: '#1' }, profiles: [{ id: 4, name: 'HD-1080p' }], rootFolders: [{ id: 1, path: '#1' }], tags: TAGS })
};

test('without the names of folders the dialog counts them, starts from the default one and sends its number', async t => {
  let answer = async () => ({ id: 7 });
  const h = setup(t, { answers: UNNAMED, post: () => answer() });
  await h.api.checkUserStatus();
  await DIALOGS.movie.open(h);
  await settle(h);
  const read = id => [...h.dialog().querySelectorAll(`#movie-${id} option`)].slice(1).map(option => `${option.textContent}${option.selected ? ' *' : ''}`);
  assert.deepEqual(read('server'), ['Radarr 1 *', 'Radarr 2']);
  assert.match(read('folder').join(), /^jellyseerr_folder_select 1 \(0 [^)]+\),jellyseerr_folder_select 2 \*$/);
  answer = async () => { throw Object.assign(new Error('HTTP 409'), { status: 409, responseJSON: { code: 'folder_unknown', message: 'gone', requestOutcome: 'not_sent' } }); };
  h.request();
  await settle(h);
  assert.equal(h.posted()[0].rootFolder, '#9');
  assert.match(h.toasts.map(([text]) => text).join(), /jellyseerr_err_folder_unknown/);
});

test('approving with options: the number of the request\'s folder chooses it, and one no server offers chooses none', async t => {
  const h = setup(t, { answers: UNNAMED }), modal = h.JE.jellyseerrModal;
  const data = await h.api.fetchAdvancedRequestData('movie');
  for (const [folder, sent] of [['#7', '#7'], ['#9', '#9'], [undefined, '#9'], ['#', null]]) {
    const created = modal.create({ title: 'T', subtitle: 'S', bodyHtml: modal.createAdvancedOptionsHTML('req'), onSave() {} });
    h.document.body.append(created.modalElement);
    modal.populateAdvancedOptions(created.modalElement, data, 'req', false, { serverId: 0, profileId: 4, rootFolder: folder });
    assert.equal(modal.readAdvancedOptions(created.modalElement, 'req')?.rootFolder ?? null, sent);
  }
});

test('approving with options: a server that cannot be read keeps the request\'s own choices, and no other one takes them', async t => {
  const h = setup(t);
  const modal = h.JE.jellyseerrModal;
  const created = modal.create({ title: 'T', subtitle: 'S', bodyHtml: modal.createAdvancedOptionsHTML('req'), onSave() {} });
  h.document.body.append(created.modalElement);
  const unread = id => ({ id, name: `Radarr ${id}`, isDefault: id === 0, is4k: false, unread: true, qualityProfiles: [], rootFolders: [], tags: [] });
  modal.populateAdvancedOptions(created.modalElement, { servers: [unread(0), unread(1)], users: [] }, 'req', false, { serverId: 0, profileId: 3, rootFolder: '/movies' });
  assert.deepEqual(plain(modal.readAdvancedOptions(created.modalElement, 'req')), { serverId: 0 }, 'what is not sent stays as it is');
  const server = created.modalElement.querySelector('#req-server');
  server.value = '1';
  server.dispatchEvent(new h.window.Event('change'));
  assert.equal(modal.readAdvancedOptions(created.modalElement, 'req'), null);

  // A request can have a profile, a folder and tags without naming a server: they are those of the default one.
  const choose = (preset, id) => {
    modal.populateAdvancedOptions(created.modalElement, { servers: [unread(0), unread(1)], users: [] }, 'req', false, preset);
    if (id !== undefined) { server.value = id; server.dispatchEvent(new h.window.Event('change')); }
    return plain(modal.readAdvancedOptions(created.modalElement, 'req'));
  };
  for (const own of [{ profileId: 3, rootFolder: '/movies' }, { profileId: 3 }, { rootFolder: '/movies' }, { tags: [2] }]) {
    assert.deepEqual(choose(own), { serverId: 0 });
    assert.equal(choose(own, '1'), null, 'another server does not get them');
  }
  assert.deepEqual(choose({}, '1'), { serverId: 1 }, 'a request with none of them can go to any');
  assert.deepEqual(h.toasts, [], 'nothing is said about a dialog that is not open');
});
