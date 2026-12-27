// Approve, decline and remove on the Requests page answer in the press, whatever Seerr takes.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHarness, deferred } from '../../helpers/harness.mjs';
import { advance, settle } from '../../helpers/runtime/clock.mjs';

const FILES = ['styles', 'data', 'render-helpers', 'render-cards', 'render', 'actions', 'init'];
const waiting = (id, more = {}) => ({ id, title: `Film ${id}`, type: 'movie', requestStatus: 1, mediaStatus: 'Pending', canRemove: true, tmdbId: id, ...more });
const refused = () => Object.assign(new Error('HTTP 409'), { status: 409, responseJSON: { requestOutcome: 'rejected' } });
const nobodyKnows = () => Object.assign(new Error('HTTP 502'), { status: 502, responseJSON: { requestOutcome: 'unknown' } });

/** The page over a Seerr that lists `seerr.requests` and answers each write when the test says so (`writes[n].resolve`). */
async function open(t, requests = [waiting(1), waiting(2), waiting(3)], database = undefined) {
  let epoch = 0;
  const seerr = { requests, database }, writes = [], reads = [], said = [], steps = [], opened = [], changedUser = new Map();
  const h = createHarness({ html: '<div id="je-downloads-container"></div>', JE: {
    internals: {}, t: key => key, escapeHtml: value => String(value ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;'),
    pluginConfig: { JellyseerrEnabled: true, DownloadsPageEnabled: true, ShowDownloadsInRequests: false },
    cdn: { selfhst: () => '' }, toast: text => said.push(text),
    session: { getEpoch: () => epoch, isCurrent: value => value === epoch, onUserChange: (id, callback) => { changedUser.set(id, callback); return () => {}; } },
    helpers: { clearAvatarObjectUrlCache() {}, hydrateAvatarImages() {}, isAdmin: () => false, onSidebarRebuilt() {}, onNavigate: () => () => {} },
    jellyseerrAPI: { resolveJellyseerrBaseUrl: () => 'https://seerr.example' },
    core: {
      ui: { injectCss() {}, skeletonGridHtml: () => '', isTvLayout: () => false },
      lifecycle: { register: () => ({ track: resource => resource, untrack() {} }) },
      api: { plugin: (path, options) => {
        if (options?.method) { const write = { path, method: options.method, headers: options.headers && { ...options.headers }, ...deferred() }; writes.push(write); return write.promise; }
        if (!path.startsWith('/arr/requests')) return Promise.resolve({});
        reads.push(path);
        return Promise.resolve(structuredClone({ requests: seerr.requests, totalPages: 1, canApproveRequests: true, seerrDatabase: seerr.database }));
      } },
    },
  } });
  t.after(() => h.close());
  h.window.confirm = () => true;
  h.window.Emby = { Page: { showItem: id => opened.push(id) } };
  h.document.addEventListener('je:requests-waiting', event => steps.push(event.detail));
  for (const file of FILES) h.load(`arr/requests/requests-page-${file}.js`);
  const P = h.JE.internals.requestsPage, box = h.document.getElementById('je-downloads-container');
  await P.loadAllData(); await settle();
  reads.length = 0;
  const card = id => [...box.querySelectorAll('.je-request-card')].find(one => one.textContent.includes(`Film ${id}`));
  const button = (id, kind) => card(id)?.querySelector(`.je-request-${kind}-btn`) ?? null;
  return { ...h, P, box, seerr, writes, reads, said, steps, opened, card, button,
    chip: id => card(id)?.querySelector('.je-requests-status-chip').textContent,
    order: () => [...box.querySelectorAll('.je-request-card')].map(one => Number(/Film (\d+)/.exec(one.textContent)[1])),
    switchUser() { epoch++; changedUser.forEach(callback => callback()); } };
}

for (const [action, chip, status] of [['approve', 'jellyseerr_btn_requested', 'Approved'], ['decline', 'jellyseerr_btn_declined', 'Declined']]) {
  test(`${action}: the card says so in the press, keeps its place and is not undone by a list read meanwhile`, async t => {
    const h = await open(t), place = h.card(2);
    h.button(2, action).click();
    assert.equal(h.chip(2), chip, 'before anything was answered');
    assert.equal(h.button(2, 'approve') ?? h.button(2, 'decline') ?? h.button(2, 'options'), null);
    assert.equal(h.card(2), place, 'the same card'); assert.deepEqual(h.order(), [1, 2, 3], 'nothing moved under the pointer');
    assert.deepEqual(h.writes.map(({ method, path }) => [method, path]), [['POST', `/arr/requests/2/${action}`]]);
    await h.P.loadAllData();
    assert.equal(h.chip(2), chip, 'Seerr does not know of it yet');
    h.reads.length = 0;
    h.seerr.requests = [waiting(1), waiting(2, { requestStatus: action === 'approve' ? 2 : 3, mediaStatus: status }), waiting(3)];
    h.writes[0].resolve({}); await settle();
    assert.equal(h.reads.length, 1); assert.equal(h.chip(2), chip); assert.deepEqual(h.said, []);
    assert.equal(h.P.state.decisions.size, 0, 'the list says it itself now');
  });

  test(`${action}: a refusal brings the request back and says so once`, async t => {
    const h = await open(t); h.expectConsoleError(`Failed to ${action} request 2`);
    h.button(2, action).click(); h.writes[0].reject(refused()); await settle();
    assert.equal(h.chip(2), 'jellyseerr_btn_pending');
    assert.equal(h.button(2, action).disabled, false);
    assert.deepEqual(h.said, [`requests_${action}_failed`]); assert.deepEqual(h.steps, ['decided', 'undone']);
    assert.equal(h.reads.length, 0, 'the list was right');
  });
}

test('when nobody knows what became of it, the buttons wait until the list was read again', async t => {
  const h = await open(t); h.expectConsoleError('Failed to approve request 2');
  h.button(2, 'approve').click();
  const list = deferred(), { plugin } = h.JE.core.api;
  h.JE.core.api.plugin = (path, options) => options?.method ? plugin(path, options) : list.promise;
  h.writes[0].reject(nobodyKnows()); await settle();
  assert.deepEqual(h.said, ['requests_action_outcome_unknown']);
  assert.deepEqual(['approve', 'decline', 'options', 'remove'].map(kind => h.button(2, kind).disabled), [true, true, true, true]);
  assert.equal(h.button(1, 'approve').disabled, false, 'the others go on');
  list.resolve({ requests: [waiting(1), waiting(2), waiting(3)], totalPages: 1, canApproveRequests: true }); await settle();
  assert.equal(h.button(2, 'approve').disabled, false, 'it did not happen: it can be approved');
  assert.equal(h.writes.length, 1, 'never sent again on its own');
});

// Another database of Seerr's numbers its requests from one again: the server sends nothing for a number of the former one.
for (const action of ['approve', 'decline', 'remove']) test(`${action}: when Seerr has changed that is said, and the list is read again`, async t => {
  const h = await open(t, undefined, 'former'); h.expectConsoleError(`Failed to ${action} request 2`);
  h.seerr.requests = [waiting(2, { title: 'Film 9' })]; h.seerr.database = 'present';
  h.button(2, action).click(); await settle();
  h.writes[0].reject(Object.assign(new Error('HTTP 409'), { status: 409, responseJSON: { code: 'seerr_changed', message: 'Seerr has changed.', requestOutcome: 'not_sent' } })); await settle();
  assert.deepEqual(h.said, ['seerr_changed']);
  assert.deepEqual(h.order(), [9], 'request 2 is another one now');
  h.button(9, action).click(); await settle();
  assert.deepEqual(h.writes.map(({ path, headers }) => [path.split('/')[3], headers]), [['2', { 'X-JE-Seerr': 'former' }], ['2', { 'X-JE-Seerr': 'present' }]]);
});

test('a card that still shows the former list decides by its own database, whatever was read since', async t => {
  const h = await open(t, undefined, 'former'), card = h.card(2).cloneNode(true);
  h.seerr.requests = [waiting(2, { title: 'Film 9' })]; h.seerr.database = 'present';
  await h.P.loadAllData(); await settle();
  h.box.append(card);
  h.P.handleRequestAction(card.querySelector('.je-request-approve-btn'), 'approve');
  assert.deepEqual(h.writes.map(({ headers }) => headers), [{ 'X-JE-Seerr': 'former' }]);
});

test('a removed request is gone with the yes, and is back in its place when Seerr refuses', async t => {
  const h = await open(t); h.expectConsoleError('Failed to remove request 2');
  h.button(2, 'remove').click(); await settle();
  assert.deepEqual(h.order(), [1, 3]); assert.deepEqual(h.said, [], 'nothing is said that is not true yet');
  await h.P.loadAllData(); assert.deepEqual(h.order(), [1, 3]);
  h.writes[0].reject(refused()); await settle();
  assert.deepEqual(h.order(), [1, 2, 3]); assert.deepEqual(h.said, ['requests_remove_request_failed']);
  h.button(3, 'remove').click(); await settle(); h.seerr.requests = [waiting(1), waiting(2)];
  h.writes[1].resolve({}); await settle();
  assert.deepEqual(h.order(), [1, 2]); assert.equal(h.said.at(-1), 'requests_remove_request_success');
});

test('requests decided in a row are read again once, after the last', async t => {
  const h = await open(t);
  for (const id of [1, 2, 3]) h.button(id, 'approve').click();
  assert.equal(h.writes.length, 3, 'different requests do not wait for each other');
  h.seerr.requests = [1, 2, 3].map(id => waiting(id, { requestStatus: 2, mediaStatus: 'Approved' }));
  for (const write of h.writes) { write.resolve({}); await settle(); }
  assert.equal(h.reads.length, 1);
  assert.deepEqual([1, 2, 3].map(h.chip), Array(3).fill('jellyseerr_btn_requested'));
});

test('a list asked for before Seerr had a decision does not take it back, whatever else is still on its way', async t => {
  const h = await open(t), older = deferred(), { plugin } = h.JE.core.api;
  for (const id of [1, 2]) h.button(id, 'approve').click();
  h.JE.core.api.plugin = (path, options) => options?.method ? plugin(path, options) : older.promise;
  const reading = h.P.loadAllData();
  h.writes[0].resolve({}); await settle();
  older.resolve({ requests: [1, 2, 3].map(id => waiting(id)), totalPages: 1, canApproveRequests: true }); await reading; await settle();
  assert.equal(h.chip(1), 'jellyseerr_btn_requested', 'the list is from before it');
  assert.equal(h.button(1, 'approve'), null);
  h.JE.core.api.plugin = plugin;
  h.seerr.requests = [waiting(1, { requestStatus: 2, mediaStatus: 'Approved' }), waiting(2, { requestStatus: 3, mediaStatus: 'Declined' }), waiting(3)];
  h.writes[1].resolve({}); await settle();
  assert.deepEqual([1, 2].map(h.chip), ['jellyseerr_btn_requested', 'jellyseerr_btn_declined'], 'one asked for afterwards has the last word');
  assert.equal(h.P.state.decisions.size, 0);
});

test('a refusal moves no card under a button that somebody is about to press; it is said at once', async t => {
  const h = await open(t); h.expectConsoleError('Failed to remove request 1');
  h.button(1, 'remove').click(); await settle();
  h.button(3, 'approve').focus();
  h.writes[0].reject(refused()); await settle();
  assert.deepEqual(h.order(), [2, 3]); assert.deepEqual(h.said, ['requests_remove_request_failed']);
  h.button(3, 'approve').blur(); await new Promise(resolve => { setTimeout(resolve, 1000); });
  assert.deepEqual(h.order(), [1, 2, 3]);
});

/** Presses Approve with options for request 2; `give` lets its window come, of which `windows` has what was asked for. */
async function chooses(h) {
  const windows = [], stub = () => {}; let give;
  h.JE.core.api.plugin = (plugin => async (url, options) => url.endsWith('/options') ? { type: 'movie' } : plugin(url, options))(h.JE.core.api.plugin);
  Object.assign(h.JE.jellyseerrAPI, { fetchAdvancedRequestData: async () => ({ servers: [] }) });
  h.JE.jellyseerrModal = { ensureLoaded: () => new Promise(resolve => { give = resolve; }), createAdvancedOptionsHTML: stub, populateAdvancedOptions: stub, readAdvancedOptions: () => ({ serverId: 1 }),
    create(options) { windows.push(options); return { show: stub, close: stub }; } };
  h.button(2, 'options').click(); await settle();
  return { windows, give: async () => { give(); await settle(); } };
}

for (const action of ['approve', 'decline', 'remove']) for (const known of [false, true]) test(`${action} while the window of Approve with options is still being fetched counts, and is not called a failure${known ? ', once the list knows of it too' : ''}`, async t => {
  const h = await open(t), { windows, give } = await chooses(h);
  h.button(2, action).click(); await settle();
  if (known) {
    h.seerr.requests = action === 'remove' ? [waiting(1), waiting(3)] : [waiting(1), waiting(2, { requestStatus: action === 'approve' ? 2 : 3 }), waiting(3)];
    h.writes[0].resolve({}); await settle();
    assert.equal(h.P.state.decisions.size, 0);
  }
  const said = [...h.said];
  await give();
  assert.deepEqual(h.said, said); assert.deepEqual(windows, []);
  assert.deepEqual(h.writes.map(({ method, path }) => [method, path]), [action === 'remove' ? ['DELETE', '/arr/requests/2'] : ['POST', `/arr/requests/2/${action}`]]);
});

test('approve while the window of Approve with options is still being fetched: when its answer got lost, only that is said', async t => {
  const h = await open(t), { windows, give } = await chooses(h); h.expectConsoleError('Failed to approve request 2');
  h.button(2, 'approve').click(); await settle();
  h.seerr.requests = [waiting(1), waiting(2, { requestStatus: 2 }), waiting(3)];
  h.writes[0].reject(nobodyKnows()); await settle();
  assert.equal(h.P.state.decisions.size, 0);
  await give();
  assert.deepEqual(h.said, ['requests_action_outcome_unknown']); assert.deepEqual(windows, []);
});

test('approve and remove while the window of Approve with options is still being fetched: when only the removal is refused, only that is said', async t => {
  const h = await open(t), { windows, give } = await chooses(h); h.expectConsoleError('Failed to remove request 2');
  h.button(2, 'approve').click(); h.button(2, 'remove').click(); await settle();
  h.seerr.requests = [waiting(1), waiting(2, { requestStatus: 2 }), waiting(3)];
  h.writes[0].resolve({}); await settle(); h.writes[1].reject(refused()); await settle();
  await give();
  assert.deepEqual(h.said, ['requests_remove_request_failed']); assert.deepEqual(windows, []);
});

test('approve while the window of Approve with options is still being fetched: when it was refused the window comes, and says when the request is gone', async t => {
  const h = await open(t), { windows, give } = await chooses(h); h.expectConsoleError('Failed to approve request 2');
  h.button(2, 'approve').click(); await settle();
  h.writes[0].reject(refused()); await settle();
  assert.deepEqual(h.said, ['requests_approve_failed']);
  await give();
  assert.equal(windows.length, 2);
  h.P.state.requests = h.P.state.requests.filter(({ id }) => id !== 2);
  windows[1].onSave(null, null, () => {}); await settle();
  assert.deepEqual(h.said, ['requests_approve_failed', 'requests_approve_failed']); assert.equal(h.writes.length, 1);
});

for (const action of ['approve', 'decline', 'remove', 'options']) test(`${action}: when the server refused the list under the button, the press says so and shows why`, async t => {
  const h = await open(t), { plugin } = h.JE.core.api; h.expectConsoleError('Failed to fetch requests');
  h.button(2, action).focus();
  h.JE.core.api.plugin = (path, options) => options?.method ? plugin(path, options) : Promise.reject(Object.assign(new Error('no'), { status: 403 }));
  await h.P.loadAllData(); await settle();
  assert.deepEqual(h.order(), [1, 2, 3], 'nothing moves under whoever rests on a button');
  h.button(2, action).click(); await settle();
  assert.equal(h.writes.length, 0);
  assert.deepEqual(h.said, [action === 'remove' ? 'requests_remove_request_failed' : `requests_${action === 'options' ? 'approve' : action}_failed`]);
  assert.deepEqual(h.order(), []); assert.match(h.box.querySelector('.je-requests-section').textContent, /requests_requests_load_failed/);
});

test('a waiting request that is approved and removed counts once, also when only the approval fails', async t => {
  const h = await open(t);
  h.button(2, 'approve').click(); h.button(2, 'remove').click(); await settle();
  assert.deepEqual(h.steps, ['decided']);
  h.writes[0].reject(refused()); await settle();
  h.writes[1].resolve({}); await settle();
  assert.deepEqual(h.steps, ['decided', 'settled']);
});

test('one approved and removed right after is approved first; only the last one that fails is said', async t => {
  const h = await open(t); h.expectConsoleError('Failed to remove request 2');
  h.button(2, 'approve').click(); h.button(2, 'remove').click(); await settle();
  assert.deepEqual(h.order(), [1, 3]); assert.equal(h.writes.length, 1);
  h.seerr.requests = [waiting(1), waiting(2, { requestStatus: 2, mediaStatus: 'Approved' }), waiting(3)];
  h.writes[0].resolve({}); await settle();
  assert.equal(h.writes[1].method, 'DELETE'); assert.deepEqual(h.order(), [1, 3]);
  h.writes[1].reject(refused()); await settle();
  assert.equal(h.chip(2), 'jellyseerr_btn_requested', 'approved it stays'); assert.deepEqual(h.said, ['requests_remove_request_failed']);
});

test('the second click of a double click does nothing', async t => {
  const h = await open(t, [waiting(1, { jellyfinMediaId: 'item-1' }), waiting(2)]);
  const click = (target, detail) => target.dispatchEvent(new h.window.MouseEvent('click', { bubbles: true, cancelable: true, detail }));
  click(h.button(1, 'approve'), 1); click(h.card(1), 2); click(h.button(1, 'remove'), 2); await settle();
  assert.deepEqual(h.opened, [], 'the card below the button is not opened');
  assert.equal(h.writes.length, 1);
});

test('the focus stays with the card, and not on another decision', async t => {
  const h = await open(t);
  const pressed = h.button(2, 'approve'); pressed.focus(); pressed.click();
  const now = h.document.activeElement;
  assert.equal(now.closest('.je-request-card'), h.card(2));
  assert.equal(now.matches('.je-request-approve-btn, .je-request-decline-btn, .je-request-remove-btn'), false);
});

test('the focus stays on a card that has nothing else to press, and goes to the filter when no card is left', async t => {
  const h = await open(t, [waiting(1)]);
  h.JE.jellyseerrAPI.resolveJellyseerrBaseUrl = () => ''; h.P.renderPage();
  for (const link of h.card(1).querySelectorAll('a')) link.remove();
  h.button(1, 'approve').focus(); h.button(1, 'approve').click();
  assert.equal(h.document.activeElement, h.card(1));
  h.button(1, 'remove').focus(); h.button(1, 'remove').click(); await settle();
  assert.deepEqual(h.order(), []);
  assert.equal(h.document.activeElement.matches('.je-requests-tab.active'), true);
});

test('the focus stays on the pressed card when another one appears above it with the press', async t => {
  const h = await open(t); h.expectConsoleError('Failed to remove request 1');
  h.button(1, 'remove').click(); await settle();
  h.button(3, 'approve').focus();
  h.writes[0].reject(refused()); await settle();
  h.button(3, 'approve').click();
  assert.deepEqual(h.order(), [1, 2, 3]);
  assert.equal(h.document.activeElement.closest('.je-request-card'), h.card(3));
});

test("after Jellyfin's own question about a removal the focus is back on the page, not nowhere", async t => {
  for (const yes of [true, false]) {
    const h = await open(t);
    // Jellyfin takes the focus for its dialog, and removes the dialog with the focus in it.
    h.window.Dashboard = { confirm(_text, _title, answer) { h.document.activeElement.blur(); answer(yes); } };
    h.button(1, 'remove').focus(); h.button(1, 'remove').click(); await settle();
    assert.equal(h.document.activeElement.closest('.je-request-card'), h.card(yes ? 2 : 1));
  }
});

test('an unknown outcome that arrives after the page was left and opened again does not leave the buttons locked', async t => {
  const h = await open(t); h.expectConsoleError('Failed to approve request 2');
  h.button(2, 'approve').click(); await settle();
  h.JE.downloadsPage.stopPolling(); await h.P.loadAllData(); await settle();
  h.writes[0].reject(nobodyKnows()); await settle();
  assert.equal(h.chip(2), 'jellyseerr_btn_pending');
  assert.equal(h.button(2, 'approve')?.disabled ?? 'gone', false);
});

test('after another user has signed in nothing of a decision is left', async t => {
  const h = await open(t);
  h.button(2, 'approve').click(); h.switchUser();
  await h.P.loadAllData(); await settle();
  assert.equal(h.chip(2), 'jellyseerr_btn_pending', 'their own list, as Seerr says it');
  h.writes[0].reject(refused()); await settle();
  assert.deepEqual(h.said, []); assert.equal(h.P.state.decisions.size, 0);
});

test('Refresh turns for as long as the page is being read, and a second press meanwhile reads nothing twice', async t => {
  const h = await open(t); h.JE.pluginConfig.ShowDownloadsInRequests = true; h.P.renderPage();
  const list = deferred(); let asked = 0; h.JE.core.api.plugin = () => { asked++; return list.promise; };
  assert.deepEqual([...h.box.querySelectorAll('button')].filter(one => /refresh/.test(one.className)).length, 1, 'one, in the title row');
  h.box.querySelector('.je-page-title + .je-page-actions > .je-page-refresh').click();
  const button = () => h.box.querySelector('.je-page-refresh'), turns = () => button().classList.contains('je-page-refresh-spin');
  await settle(); assert.equal(turns(), true);
  const once = asked; button().click(); await settle();
  assert.deepEqual([asked, button().getAttribute('aria-disabled')], [once, 'true']);
  list.resolve({ requests: [], items: [] }); await settle(); await advance(800);
  assert.equal(turns(), false, 'it finishes its turn');
  button().click(); assert.ok(asked > once, 'and works again');
});
