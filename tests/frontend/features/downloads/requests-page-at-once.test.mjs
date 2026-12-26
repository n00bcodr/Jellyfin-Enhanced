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
async function open(t, requests = [waiting(1), waiting(2), waiting(3)]) {
  let epoch = 0;
  const seerr = { requests }, writes = [], reads = [], said = [], steps = [], opened = [], changedUser = new Map();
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
        if (options?.method) { const write = { path, method: options.method, ...deferred() }; writes.push(write); return write.promise; }
        if (!path.startsWith('/arr/requests')) return Promise.resolve({});
        reads.push(path);
        return Promise.resolve(structuredClone({ requests: seerr.requests, totalPages: 1, canApproveRequests: true }));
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
