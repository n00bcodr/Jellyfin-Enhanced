import test from 'node:test';
import assert from 'node:assert/strict';
import { createHarness, plain } from '../helpers/harness.mjs';

// The Requests page's "Approve with options" (upstream a66d70c5, #1106): a button on pending requests for those
// who may approve, the request dialog's advanced options filled with what the request asks for, then one
// non-retried approve carrying the choices.

/** Real card rendering and click wiring; the handler is recorded. */
function cards(t, config = {}) {
  const opened = [];
  const state = { canApproveRequests: true, requestsFilter: 'all', requests: [], downloads: [], history: [], isLoading: false };
  const P = { state, clearAvatarObjectUrlCache() {}, hydrateAvatarImages() {}, hydrateExternalLinks() {},
    handleRequestAction() {}, handleRemoveRequest() {}, handleApproveWithOptions: button => opened.push(button.dataset.requestId) };
  const h = createHarness({ html: '<main id="je-downloads-container"></main>',
    JE: { pluginConfig: { JellyseerrEnabled: true, ShowDownloadsInRequests: false, ...config },
      internals: { requestsPage: P }, cdn: { selfhst: p => '/fixtures/' + p } } });
  t.after(() => h.close());
  h.load('core/ui-kit.js');
  h.JE.escapeHtml = h.JE.core.ui.escapeHtml;
  h.load('arr/requests/requests-page-render-helpers.js');
  h.load('arr/requests/requests-page-render-cards.js');
  h.load('arr/requests/requests-page-render.js');
  return { ...h, P, state, opened };
}

const pendingMovie = { id: 3, title: 'Resident "Evil"', type: 'movie', requestStatus: 1, mediaStatus: 'Pending' };
const pendingCollection = { id: 8, title: 'Saga', type: 'collection', requestStatus: 1, mediaStatus: 'Pending' };
const approved = { id: 5, title: 'Done', type: 'movie', requestStatus: 2, mediaStatus: 'Approved' };

test('pending requests get Approve with options beside Approve, for those who may approve, and not for collections', t => {
  const h = cards(t);
  h.state.requests = [pendingMovie, pendingCollection, approved];
  h.P.renderPage();
  const buttons = [...h.document.querySelectorAll('.je-request-options-btn')];
  assert.deepEqual(buttons.map(b => b.dataset.requestId), ['3']);
  assert.equal(buttons[0].dataset.requestTitle, 'Resident "Evil"');
  assert.equal(buttons[0].nextElementSibling.className, 'je-request-approve-btn');
  buttons[0].querySelector('.material-icons').click();
  assert.deepEqual(h.opened, ['3']);
  h.state.canApproveRequests = false;
  h.P.renderPage();
  assert.equal(h.document.querySelector('.je-request-options-btn'), null);
});

test('without Seerr there is no Approve with options', t => {
  const h = cards(t, { JellyseerrEnabled: false });
  h.state.requests = [pendingMovie];
  h.P.renderPage();
  assert.equal(h.document.querySelector('.je-request-options-btn'), null);
});

/**
 * The real data module, Seerr API and request dialog, over a plugin answering like the lab's: request 3 is a
 * pending movie request for the viewer (Seerr user 2), already with a server, quality profile, folder and tag.
 * `approve` answers the approve POST (throw to refuse it); `answers` other answers of Seerr by path (called with the whole address).
 */
async function page(t, { admin = true, canApprove = true, approve = async () => ({ success: true }), options = null, answers = {}, expectedConsoleErrors = [] } = {}) {
  const calls = [], toasts = [];
  const current = options ?? { id: 3, type: 'movie', is4k: false, status: 1, serverId: 0, profileId: 3, rootFolder: '/movies', tags: [2], userId: 2, seasons: [] };
  const seerr = (path, url) => {
    if (path in answers) return answers[path](url);
    if (path === '/user-status') return { active: true, userFound: true, jellyseerrUserId: '1', canRequestAdvanced: true };
    if (path === '/radarr') return [{ id: 0, name: 'Radarr', isDefault: true, activeProfileId: 4, activeDirectory: '/movies', activeTags: [] }];
    if (path === '/radarr/0') return { profiles: [{ id: 3, name: 'HD-720p' }, { id: 4, name: 'HD-1080p' }], rootFolders: [{ path: '/movies' }], tags: [{ id: 1, label: 'lab' }, { id: 2, label: 'kids' }] };
    if (path === '/user') return { results: [{ id: 1, displayName: 'real-admin' }, { id: 2, displayName: 'real-viewer' }] };
    return {};
  };
  const h = createHarness({ html: '<main id="je-downloads-container"></main>',
    JE: { pluginConfig: { JellyseerrEnabled: true, JellyseerrShowAdvanced: true }, t: key => key,
      helpers: { clearAvatarObjectUrlCache() {}, hydrateAvatarImages() {}, isAdmin: () => admin, trackUsage() {} },
      session: { getEpoch: () => 0, isCurrent: value => value === 0, onUserChange() {} },
      requestManager: { clearCacheMatching() {} },
      core: { api: {
        fetch: async url => seerr(new URL(url, 'http://jf.test').pathname.replace(/^.*\/JellyfinEnhanced\/jellyseerr/, ''), url),
        plugin: async (url, opts) => {
          calls.push([url, plain(opts ?? {})]);
          if (url === '/arr/requests/3/options') { if (current instanceof Error) throw current; return current; }
          if (url === '/arr/requests/3/approve') return approve();
          return { items: [], requests: [pendingMovie], totalPages: 1, canApproveRequests: canApprove };
        } } } },
    apiClient: { getUrl: path => path }, expectedConsoleErrors });
  t.after(() => h.close());
  h.load('core/ui-kit.js');
  const show = h.JE.toast;
  h.JE.toast = (...a) => { toasts.push(a); return show(...a); };
  for (const file of ['seerr-status.js', 'api.js', 'modal.js']) h.load(`jellyseerr/${file}`);
  h.load('arr/requests/requests-page-data.js');
  const P = h.JE.internals.requestsPage;
  let renders = 0;
  P.renderPage = P.renderSection = () => { renders++; };
  await P.fetchRequests();
  calls.length = 0;
  const button = h.document.createElement('button');
  button.className = 'je-request-options-btn';
  button.dataset.requestId = '3';
  button.dataset.requestTitle = 'Resident Evil';
  h.document.body.append(button);
  const settle = () => new Promise(resolve => h.window.setTimeout(resolve, 150));
  const dialog = () => h.document.querySelector('.jellyseerr-season-modal:not([aria-hidden="true"])');
  return { ...h, P, calls, toasts, button, settle, dialog, renders: () => renders,
    open: async () => { await P.handleApproveWithOptions(button); await settle(); } };
}

test('Approve with options opens the dialog filled with what the request asks for, then approves with the choices', async t => {
  const h = await page(t);
  await h.open();
  const modal = h.dialog();
  assert.equal(modal.querySelector('.jellyseerr-season-title').textContent, 'requests_approve_with_options');
  assert.equal(modal.querySelector('.jellyseerr-season-subtitle').textContent, 'Resident Evil');
  assert.equal(modal.querySelector('.jellyseerr-modal-button-primary').textContent, 'requests_approve');
  assert.deepEqual(plain(h.JE.jellyseerrModal.readAdvancedOptions(modal, 'req')), { serverId: 0, profileId: 3, rootFolder: '/movies', tags: [2], userId: 2 },
    'the request\'s own server, quality profile, folder, tags and requester');
  assert.equal(h.button.disabled, false);
  modal.querySelector('#req-quality').value = '4';
  modal.querySelector('.jellyseerr-modal-button-primary').click();
  await h.settle();
  assert.deepEqual(h.calls.filter(([url]) => url.startsWith('/arr/requests/3')), [
    ['/arr/requests/3/options', { timeoutMs: 90_000 }],
    ['/arr/requests/3/approve', { method: 'POST', body: { serverId: 0, profileId: 4, rootFolder: '/movies', tags: [2] }, skipRetry: true, timeoutMs: 90_000 }]
  ]);
  assert.equal(h.dialog(), null, 'the dialog closed');
  assert.ok(h.calls.some(([url]) => url.startsWith('/arr/requests?')), 'the list was read again');
  assert.ok(h.renders() > 0);
});

test('a request without advanced options starts from the server defaults; only administrators get Request As', async t => {
  const h = await page(t, { admin: false, options: { id: 3, type: 'movie', is4k: false, status: 1, rootFolder: '', tags: [], userId: 2, seasons: [] } });
  await h.open();
  const modal = h.dialog();
  assert.equal(modal.querySelector('#req-user'), null);
  assert.deepEqual(plain(h.JE.jellyseerrModal.readAdvancedOptions(modal, 'req')), { serverId: 0, profileId: 4, rootFolder: '/movies', tags: [] });
  modal.querySelector('.jellyseerr-modal-button-primary').click();
  await h.settle();
  assert.deepEqual(h.calls.find(([url]) => url.endsWith('/approve'))[1].body, { serverId: 0, profileId: 4, rootFolder: '/movies', tags: [] });
});

test('an administrator whose Seerr account may not change who a request is for gets no Request As', async t => {
  for (const [canSetRequestUser, offered] of [[false, false], [true, true]]) {
    const h = await page(t, { answers: { '/user-status': () => ({ active: true, userFound: true, jellyseerrUserId: '1', canRequestAdvanced: true, canSetRequestUser }) } });
    await h.open();
    assert.equal(h.dialog().querySelector('.jellyseerr-user-toggle') !== null, offered, `canSetRequestUser: ${canSetRequestUser}`);
    h.dialog().querySelector('.jellyseerr-modal-button-primary').click();
    await h.settle();
    assert.deepEqual(h.calls.find(([url]) => url.endsWith('/approve'))[1].body, { serverId: 0, profileId: 3, rootFolder: '/movies', tags: [2] });
  }
});

test('an approval that was refused does not say that the request is your own when "Request As" is not offered any more', async t => {
  let canSetRequestUser = true;
  const h = await page(t, { approve: async () => { throw new Error('HTTP 502'); }, expectedConsoleErrors: [/Failed to approve request 3/],
    answers: { '/user-status': () => ({ active: true, userFound: true, jellyseerrUserId: '1', canRequestAdvanced: true, canSetRequestUser }) } });
  await h.open();
  [...h.dialog().querySelectorAll('.jellyseerr-user-item')].find(item => item.textContent.endsWith('real-admin')).click();
  h.dialog().querySelector('.jellyseerr-modal-button-primary').click();
  await h.settle();
  canSetRequestUser = false;
  h.JE.jellyseerrAPI.clearUserStatusCache();
  await h.open();
  assert.equal(h.dialog().querySelector('#req-user'), null);
  assert.equal(h.toasts.some(([text]) => text.includes('request_as')), false, 'it stays with who asked for it');
});

test('an approval says who the request is for only when somebody else was chosen, yourself included', async t => {
  const h = await page(t, { approve: async () => { throw new Error('HTTP 502'); }, expectedConsoleErrors: [/Failed to approve request 3/] });
  const approve = async name => {
    await h.open();
    if (name) [...h.dialog().querySelectorAll('.jellyseerr-user-item')].find(item => item.textContent.endsWith(name)).click();
    h.dialog().querySelector('.jellyseerr-modal-button-primary').click();
    await h.settle();
    return h.calls.filter(([url]) => url.endsWith('/approve')).at(-1)[1].body.userId;
  };
  assert.equal(await approve(), undefined, 'still the one who asked for it');
  assert.equal(await approve('real-admin'), 1);
  assert.equal(await approve(), 1, 'chosen at the refused try');
  assert.equal(await approve('real-viewer'), undefined, 'back to the one who asked for it');
});

test('who was chosen at a refused approval stays chosen while the rest of a long list is on its way, and is not given up without a word', async t => {
  const first = [{ id: 1, displayName: 'real-admin' }, { id: 2, displayName: 'real-viewer' }], zoe = { id: 3, displayName: 'Zoe', jellyfinUserId: '0b5b5bd3a1f04f0fb0b0d4a8e6a5c111' };
  for (const [users, total, shown, sent, said] of [[null, 3, 'Zoe', 3, []], [[...first, zoe], 3, 'Zoe', 3, []], [first, 3, 'Zoe', 3, []], [first, 2, '', undefined, ['jellyseerr_err_request_as_unknown']]]) {
    let all = async () => ({ pageInfo: { results: 3 }, results: [...first, zoe] });
    const h = await page(t, { approve: async () => { throw new Error('HTTP 502'); }, expectedConsoleErrors: [/Failed to approve request 3/],
      answers: { '/user': url => url.endsWith('?take=1000') ? { pageInfo: { results: 3 }, results: first } : all() } });
    const approve = async () => { h.dialog().querySelector('.jellyseerr-modal-button-primary').click(); await h.settle(); return h.calls.filter(([url]) => url.endsWith('/approve')).at(-1)[1].body; };
    await h.open();
    [...h.dialog().querySelectorAll('.jellyseerr-user-item')].find(item => item.textContent.endsWith('Zoe')).click();
    assert.equal((await approve()).userId, 3);
    h.toasts.length = 0;
    all = () => users ? Promise.resolve({ pageInfo: { results: total }, results: users }) : new Promise(() => {});
    await h.open();
    assert.deepEqual([h.dialog().querySelector('.jellyseerr-user-toggle').lastElementChild?.textContent ?? '', h.toasts.map(([text]) => text)], [shown, said]);
    const body = await approve();
    assert.deepEqual([body.userId, 'requestedFor' in body, 'person' in body], [sent, false, false]);
  }
});

test('an approval leaves a request with who asked for it, also when they are further back in a long list than what is there', async t => {
  const first = [{ id: 1, displayName: 'real-admin' }, { id: 2, displayName: 'real-viewer' }], zoe = { id: 3, displayName: 'Zoe' };
  for (const [rest, shown] of [[() => new Promise(() => {}), ''], [async () => ({ pageInfo: { results: 3 }, results: [...first, zoe] }), 'Zoe'], [async () => ({ pageInfo: { results: 2 }, results: first }), '']]) {
    const h = await page(t, { options: { id: 3, type: 'movie', is4k: false, status: 1, serverId: 0, profileId: 3, rootFolder: '/movies', tags: [2], userId: 3, seasons: [] },
      answers: { '/user': url => url.endsWith('?take=1000') ? { pageInfo: { results: 3 }, results: first } : rest() } });
    await h.open();
    assert.deepEqual([h.dialog().querySelector('.jellyseerr-user-toggle').lastElementChild?.textContent ?? '', h.toasts], [shown, []]);
    h.dialog().querySelector('.jellyseerr-modal-button-primary').click();
    await h.settle();
    assert.equal('userId' in h.calls.find(([url]) => url.endsWith('/approve'))[1].body, false);
  }
});

test('a request that never chose tags starts from the default ones of its server; one whose tags were taken off has none', async t => {
  const answers = { '/radarr': () => [{ id: 0, name: 'Radarr', isDefault: true, activeProfileId: 4, activeDirectory: '/movies', activeTags: [1] }] };
  for (const [tags, sent] of [[null, [1]], [[], []], [[2], [2]]]) {
    const h = await page(t, { answers, options: { id: 3, type: 'movie', is4k: false, status: 1, serverId: 0, profileId: 3, rootFolder: '/movies', tags, userId: 2, seasons: [] } });
    await h.open();
    h.dialog().querySelector('.jellyseerr-modal-button-primary').click();
    await h.settle();
    assert.deepEqual(h.calls.find(([url]) => url.endsWith('/approve'))[1].body.tags, sent);
  }
});

test('nothing opens for a request this account may not approve', async t => {
  const h = await page(t, { canApprove: false });
  await h.open();
  assert.equal(h.dialog(), null);
  assert.deepEqual(h.calls, []);
});

test('a refused approval brings the request back with the server\'s reason as text, and its dialog keeps the choices', async t => {
  const refusal = Object.assign(new Error('HTTP 403'), { status: 403, responseJSON: { error: true, message: '<b>Only administrators can change who a request is for.</b>' } });
  const h = await page(t, { approve: async () => { throw refusal; }, expectedConsoleErrors: [/Failed to approve request 3/] });
  await h.open();
  h.dialog().querySelector('#req-quality').value = '4';
  h.dialog().querySelector('.jellyseerr-modal-button-primary').click();
  assert.equal(h.dialog(), null, 'it closes with the press');
  await h.settle();
  assert.deepEqual(plain(h.toasts.at(-1)), ['&lt;b&gt;Only administrators can change who a request is for.&lt;/b&gt;', 6000, { failed: true }]);
  assert.equal(h.calls.filter(([url]) => url.endsWith('/approve')).length, 1, 'never repeated on its own');
  await h.open();
  assert.equal(h.JE.jellyseerrModal.readAdvancedOptions(h.dialog(), 'req').profileId, 4, 'what was chosen is still chosen');
});

// The number of a request, a server and a person is another's in another Seerr (#5413).
test('what was chosen at a refused approval counts again only for the same server of the same Seerr, and goes out with which one that is', async t => {
  let seerr = 'a', name = 'Radarr';
  const h = await page(t, { approve: async () => { throw new Error('HTTP 502'); }, expectedConsoleErrors: [/Failed to approve request 3/],
    answers: { '/user-status': () => ({ active: true, userFound: true, jellyseerrUserId: '1', canRequestAdvanced: true, canSetRequestUser: true, seerr }),
      '/radarr': () => [{ id: 0, name, isDefault: true, activeProfileId: 4, activeDirectory: '/movies', activeTags: [] }] } });
  const now = () => { const { profileId, userId } = h.JE.jellyseerrModal.readAdvancedOptions(h.dialog(), 'req'); return [profileId, userId]; };
  const approve = async () => { h.dialog().querySelector('.jellyseerr-modal-button-primary').click(); await h.settle(); return h.calls.filter(([url]) => url.endsWith('/approve')).at(-1)[1].body.seerr; };
  const choose = () => { h.dialog().querySelector('#req-quality').value = '4'; [...h.dialog().querySelectorAll('.jellyseerr-user-item')].find(item => item.textContent.endsWith('real-admin')).click(); };
  await h.open(); choose();
  assert.equal(await approve(), 'a');
  await h.open();
  assert.deepEqual(now(), [4, 1], 'the same one');
  await approve();
  name = 'Elsewhere';
  await h.open();
  assert.deepEqual(now(), [3, 1], 'another server with its number');
  choose();
  await approve();
  seerr = 'b';
  h.JE.jellyseerrAPI.clearUserStatusCache();
  await h.open();
  assert.deepEqual(now(), [3, 2], 'another Seerr');
  assert.equal(await approve(), 'b');
});

test('an approval refused while the server could not be read leaves the request its own quality and tags at the next try', async t => {
  let away = true;
  const h = await page(t, { approve: async () => { throw new Error('HTTP 502'); }, expectedConsoleErrors: [/Failed to approve request 3/, /Could not fetch details for radarr server ID 0/],
    answers: { '/radarr/0': () => { if (away) throw new Error('HTTP 500'); return { profiles: [{ id: 3 }, { id: 4 }], rootFolders: [{ path: '/movies' }], tags: [{ id: 2, label: 'kids' }] }; } } });
  await h.open();
  h.dialog().querySelector('.jellyseerr-modal-button-primary').click();
  await h.settle();
  away = false;
  await h.open();
  const { profileId, tags } = h.JE.jellyseerrModal.readAdvancedOptions(h.dialog(), 'req');
  assert.deepEqual([profileId, [...tags]], [3, [2]]);
});

test('another server chosen at a refused approval counts again only while it can be read: its options and the request\'s own are never mixed', async t => {
  const away = new Set();
  const server = (id, name) => ({ id, name, isDefault: id === 0, activeProfileId: 4, activeDirectory: `/films/${id}`, activeTags: [] });
  const h = await page(t, { approve: async () => { throw new Error('HTTP 502'); },
    expectedConsoleErrors: [/Failed to approve request 3/, /Could not fetch details for radarr server ID 1/, /Could not fetch details for radarr server ID 0/],
    options: { id: 3, type: 'movie', is4k: false, status: 1, serverId: 0, profileId: 3, rootFolder: '/films/0', tags: [2], userId: 2, seasons: [] },
    answers: { '/radarr': () => [server(0, 'Radarr'), server(1, 'Second')],
      '/radarr/0': () => { if (away.has(0)) throw new Error('HTTP 500'); return { profiles: [{ id: 3 }, { id: 4 }], rootFolders: [{ path: '/films/0' }], tags: [{ id: 2, label: 'kids' }] }; },
      '/radarr/1': () => { if (away.has(1)) throw new Error('HTTP 500'); return { profiles: [{ id: 4 }], rootFolders: [{ path: '/films/1' }], tags: [] }; } } });
  const approve = async () => { h.dialog().querySelector('.jellyseerr-modal-button-primary').click(); await h.settle(); return h.calls.filter(([url]) => url.endsWith('/approve')).at(-1)[1].body; };
  const onScreen = () => [...h.document.querySelectorAll('.jellyfin-enhanced-toast')].map(el => el.textContent);
  const clearToasts = () => { h.toasts.length = 0; h.document.querySelectorAll('.jellyfin-enhanced-toast').forEach(el => el.remove()); };
  const second = { serverId: 1, profileId: 4, rootFolder: '/films/1', tags: [] };
  await h.open();
  const chosen = h.dialog().querySelector('#req-server');
  chosen.value = '1';
  chosen.dispatchEvent(new h.window.Event('change'));
  assert.deepEqual(await approve(), second);
  await h.open();
  assert.deepEqual(await approve(), second);
  away.add(1);
  clearToasts();
  await h.open();
  assert.deepEqual(h.toasts.map(([text]) => text), ['jellyseerr_err_load_server_options']);
  assert.deepEqual(onScreen(), ['jellyseerr_err_load_server_options']);
  assert.deepEqual(await approve(), { serverId: 0, profileId: 3, rootFolder: '/films/0', tags: [2] });
  // When the request's own server is away at the next open, the failure is still shown and announced once.
  away.add(0);
  clearToasts();
  await h.open();
  assert.deepEqual(onScreen(), ['jellyseerr_err_load_server_options'], 'one message on screen when the request\'s own server is away');
  assert.deepEqual(h.toasts.map(([text]) => text), ['jellyseerr_err_load_server_options'], 'announced once when the request\'s own server is away');
  assert.deepEqual(await approve(), { serverId: 0 });
  // Picking the away server again while the fallback message is still up replaces it instead of stacking a second one.
  away.clear();
  await h.open();
  const pick = h.dialog().querySelector('#req-server');
  pick.value = '1';
  pick.dispatchEvent(new h.window.Event('change'));
  await approve();
  away.add(1);
  clearToasts();
  await h.open();
  const again = h.dialog().querySelector('#req-server');
  again.value = '1';
  again.dispatchEvent(new h.window.Event('change'));
  assert.deepEqual(onScreen(), ['jellyseerr_err_load_server_options'], 'choosing the away server replaces the notice instead of stacking');
});

test('the dialog is there with the press, and everything it lists is asked for together', async t => {
  const h = await page(t), asked = [], held = [];
  const hold = kind => (...args) => { asked.push(kind); return new Promise((resolve, reject) => held.push({ resolve, reject, args })); };
  const { plugin } = h.JE.core.api;
  h.JE.core.api.plugin = (url, options) => url.endsWith('/options') ? hold('options')() : plugin(url, options);
  h.JE.jellyseerrAPI.fetchAdvancedRequestData = hold('servers');
  const opening = h.P.handleApproveWithOptions(h.button);
  await Promise.resolve(); await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
  assert.equal(h.dialog().getAttribute('aria-busy'), 'true', 'while nothing was answered');
  assert.equal(h.dialog().querySelector('.jellyseerr-season-subtitle').textContent, 'Resident Evil');
  assert.equal(h.dialog().querySelector('.jellyseerr-modal-button-primary').disabled, true);
  assert.deepEqual(asked.sort(), ['options', 'servers']);
  // Closed before the answers: they do not open it again, and nothing is said about them.
  h.dialog().querySelector('.jellyseerr-modal-button-secondary').click();
  held[0].reject(new Error('late')); h.expectConsoleError(/Could not open approve options/); await opening; await h.settle();
  assert.equal(h.dialog(), null); assert.deepEqual(h.toasts, []);
});

test('an approval nobody can confirm closes the dialog, says so and reads the list again', async t => {
  const h = await page(t, { approve: async () => { throw new DOMException('timed out', 'AbortError'); }, expectedConsoleErrors: [/Failed to approve request 3/] });
  await h.open();
  h.dialog().querySelector('.jellyseerr-modal-button-primary').click();
  await h.settle();
  assert.equal(h.dialog(), null, 'no button that invites to approve again');
  assert.deepEqual(h.toasts.map(([text]) => text), ['requests_action_outcome_unknown']);
  assert.equal(h.calls.filter(([url]) => url.endsWith('/approve')).length, 1);
  assert.ok(h.calls.at(-1)[0].startsWith('/arr/requests?'));
});

const seerrChanged = () => Object.assign(new Error('HTTP 409'), { status: 409, responseJSON: { code: 'seerr_changed', message: 'Seerr has changed.', requestOutcome: 'not_sent' } });
test('when Seerr has changed, neither the options nor the approval are taken for the new request of that number', async t => {
  let answer = async () => { throw seerrChanged(); };
  const h = await page(t, { approve: () => answer(), expectedConsoleErrors: [/Failed to approve request 3/, /Could not open approve options for request 3/] });
  const card = h.document.createElement('div');
  card.className = 'je-request-card'; card.dataset.seerr = 'former';
  h.button.replaceWith(card); card.append(h.button);
  await h.open();
  h.dialog().querySelector('#req-quality').value = '4';
  h.dialog().querySelector('.jellyseerr-modal-button-primary').click();
  await h.settle();
  assert.deepEqual(h.toasts.map(([text]) => text), ['seerr_changed']);
  assert.deepEqual(h.calls.filter(([url]) => url.startsWith('/arr/requests/3')).map(([, options]) => options.headers), [{ 'X-JE-Seerr': 'former' }, { 'X-JE-Seerr': 'former' }]);
  assert.ok(h.calls.at(-1)[0].startsWith('/arr/requests?'), 'the list was read again');

  // What was chosen for the former request 3 is not what the present one opens with.
  card.dataset.seerr = 'present';
  await h.open();
  assert.equal(h.dialog().querySelector('#req-quality').value, '3');
  h.dialog().querySelector('.jellyseerr-modal-button-primary').click();
  await h.settle();

  const { plugin } = h.JE.core.api;
  h.JE.core.api.plugin = async (url, options) => { if (url.endsWith('/options')) throw seerrChanged(); return plugin(url, options); };
  h.calls.length = 0;
  await h.open();
  assert.equal(h.dialog(), null);
  assert.equal(h.toasts.at(-1)[0], 'seerr_changed');
  assert.ok(h.calls.at(-1)[0].startsWith('/arr/requests?'), 'the list was read again');
});

test('when the request cannot be read, the page says so and opens no dialog', async t => {
  const h = await page(t, { options: Object.assign(new Error('HTTP 502'), { status: 502 }), expectedConsoleErrors: [/Could not open approve options for request 3/] });
  await h.open();
  assert.equal(h.dialog(), null);
  assert.deepEqual(plain(h.toasts.at(-1)), ['jellyseerr_err_load_server_options', 4000, { failed: true }]);
  assert.equal(h.button.disabled, false);
});

test('choices saved while the list is read again are sent; for a request that left the list the dialog says so', async t => {
  const h = await page(t);
  const plugin = h.JE.core.api.plugin;
  const reads = [];
  const answer = list => { for (const resolve of reads.splice(0)) resolve(list); };
  h.JE.core.api.plugin = (url, options) => url.startsWith('/arr/requests?') ? new Promise(resolve => reads.push(resolve)) : plugin(url, options);
  const approvals = () => h.calls.filter(([url]) => url.endsWith('/approve')).length;

  await h.open();
  let read = h.P.fetchRequests();
  h.dialog().querySelector('.jellyseerr-modal-button-primary').click();
  await h.settle();
  assert.equal(approvals(), 1);
  answer({ requests: [pendingMovie], totalPages: 1, canApproveRequests: true });
  await read; await h.settle();

  await h.open();
  read = h.P.fetchRequests();
  answer({ requests: [], totalPages: 1, canApproveRequests: true });
  await read;
  h.dialog().querySelector('.jellyseerr-modal-button-primary').click();
  await h.settle();
  assert.equal(approvals(), 1);
  assert.equal(h.dialog(), null);
  assert.deepEqual(h.toasts.map(([text]) => text), ['requests_approve_failed']);
});

test('a setting saved while somebody chooses: nothing is approved by a number of before, and the page says so', async t => {
  const h = await page(t);
  h.P.renewLinks = () => {};
  await h.open();
  h.P.takeOver({ answers: true, config: new Set() }, true);
  h.dialog().querySelector('.jellyseerr-modal-button-primary').click();
  await h.settle();
  assert.equal(h.dialog(), null);
  assert.ok(!h.calls.some(([url]) => url.endsWith('/approve')));
  assert.deepEqual(h.toasts.map(([text]) => text), ['requests_approve_failed']);
});

test('a setting saved while the window is still being fetched: the press says that nothing came of it', async t => {
  const h = await page(t);
  h.P.renewLinks = () => {};
  let give;
  h.JE.jellyseerrModal.ensureLoaded = () => new Promise(resolve => { give = resolve; });
  const pressed = h.P.handleApproveWithOptions(h.button);
  h.P.takeOver({ answers: true, config: new Set() }, true);
  give(); await pressed; await h.settle();
  assert.equal(h.dialog(), null);
  assert.deepEqual(h.toasts.map(([text]) => text), ['requests_approve_failed']);
  // Once the list is there again, the next press opens it.
  h.JE.jellyseerrModal.ensureLoaded = async () => {};
  await h.open();
  assert.ok(h.dialog());
});

for (const filled of [false, true]) test(`a removal confirmed while the window is ${filled ? 'open' : 'being filled'} counts, and is not called a failed approval`, async t => {
  const h = await page(t), { plugin } = h.JE.core.api, answered = [];
  let give, yes, fill = () => {};
  h.P.state.requests[0].canRemove = true;
  h.window.Dashboard = { confirm(_text, _title, answer) { yes = answer; } };
  h.JE.jellyseerrModal.ensureLoaded = () => new Promise(resolve => { give = resolve; });
  h.JE.core.api.plugin = async (url, options) => {
    if (options?.method === 'DELETE') { answered.push(url); return new Promise(() => {}); }
    if (url.endsWith('/options') && !filled) await new Promise(resolve => { fill = resolve; });
    return plugin(url, options);
  };
  const pressed = h.P.handleApproveWithOptions(h.button);
  void h.P.handleRemoveRequest(h.button); await h.settle();
  give(); await h.settle();
  assert.ok(h.dialog());
  yes(true); await h.settle();
  fill(); await pressed; await h.settle();
  h.dialog()?.querySelector('.jellyseerr-modal-button-primary').click(); await h.settle();
  assert.equal(h.dialog(), null);
  assert.deepEqual(answered, ['/arr/requests/3']);
  assert.ok(!h.calls.some(([url]) => url.endsWith('/approve')));
  assert.deepEqual(h.toasts, []);
});
