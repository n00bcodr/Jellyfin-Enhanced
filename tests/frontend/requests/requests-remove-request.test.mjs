import test from 'node:test';
import assert from 'node:assert/strict';
import { createHarness, deferred, plain } from '../helpers/harness.mjs';

// The Requests page's Remove request button (upstream 6916b31b, #1050): shown from the server's canRemove flag,
// one confirmed non-retried DELETE, then a list refresh.

const turn = () => new Promise(resolve => setImmediate(resolve));

/** Real card rendering and click wiring; the remove handler is recorded. */
function cards(t) {
  const removed = [];
  const state = { canApproveRequests: false, requestsFilter: 'all', requests: [], downloads: [], history: [], isLoading: false };
  const P = { state, clearAvatarObjectUrlCache() {}, hydrateAvatarImages() {}, hydrateExternalLinks() {},
    handleRequestAction() {}, handleRemoveRequest: button => removed.push(button.dataset.requestId) };
  const h = createHarness({ html: '<main id="je-downloads-container"></main>',
    JE: { pluginConfig: { JellyseerrEnabled: true, ShowDownloadsInRequests: false },
      internals: { requestsPage: P }, cdn: { selfhst: p => '/fixtures/' + p } } });
  t.after(() => h.close());
  h.load('core/ui-kit.js');
  h.JE.escapeHtml = h.JE.core.ui.escapeHtml;
  h.load('arr/requests/requests-page-render-helpers.js');
  h.load('arr/requests/requests-page-render-cards.js');
  h.load('arr/requests/requests-page-render.js');
  return { ...h, P, state, removed };
}

const own = { id: 5, title: 'Mine', type: 'movie', requestStatus: 2, mediaStatus: 'Approved', canRemove: true };
const theirs = { id: 6, title: 'Theirs', type: 'movie', requestStatus: 2, mediaStatus: 'Approved', canRemove: false };

test('the remove button shows only on requests the server says the caller may remove', t => {
  const h = cards(t);
  h.state.requests = [own, theirs]; h.P.renderPage();
  const buttons = [...h.document.querySelectorAll('.je-request-remove-btn')];
  assert.deepEqual(buttons.map(b => b.dataset.requestId), ['5']);
  assert.equal(buttons[0].dataset.requestTitle, 'Mine');
});

test('one click on the remove button dispatches one removal after rerenders', t => {
  const h = cards(t);
  h.state.requests = [own];
  for (let i = 0; i < 3; i++) h.P.renderPage();
  h.document.querySelector('.je-request-remove-btn .material-icons').click();
  assert.deepEqual(h.removed, ['5']);
});

/**
 * The real data module with this account's list loaded (the two requests above), the plugin API and
 * Jellyfin's confirm dialog stubbed, and the page's button for request 5 in the document.
 * @param {{confirm?: boolean|((answer: (ok: boolean) => void) => void), fail?: unknown, title?: string}} [options]
 *   confirm: the dialog's answer, or a function that keeps the dialog open and gets its answer callback.
 */
async function data(t, { confirm = true, fail = null, title = 'Mine' } = {}) {
  const calls = [], toasts = [];
  let epoch = 0;
  const changed = new Map();
  const h = createHarness({
    globals: { Dashboard: { confirm: (text, dialogTitle, cb) => { calls.push(['confirm', dialogTitle, text]); if (typeof confirm === 'function') confirm(cb); else cb(confirm); } } },
    JE: { pluginConfig: { JellyseerrEnabled: true }, t: () => undefined, escapeHtml: v => String(v), toast: (...a) => toasts.push(a),
      helpers: { clearAvatarObjectUrlCache() {}, hydrateAvatarImages() {} },
      session: { getEpoch: () => epoch, isCurrent: value => value === epoch, onUserChange: (key, fn) => { changed.set(key, fn); } },
      core: { api: { plugin: async (url, options) => {
        calls.push([url, plain(options ?? {})]);
        if (fail && options?.method === 'DELETE') throw fail;
        return { items: [], requests: [{ ...own, title }, theirs], totalPages: 1, canApproveRequests: false };
      } } } },
    apiClient: { getUrl: path => path } });
  t.after(() => h.close());
  h.load('arr/requests/requests-page-data.js');
  const P = h.JE.internals.requestsPage;
  P.renderPage = P.renderSection = () => {};
  await P.fetchRequests();
  calls.length = 0;
  const button = (id, buttonTitle) => {
    const el = h.document.createElement('button');
    el.dataset.requestId = id; el.dataset.requestTitle = buttonTitle;
    el.innerHTML = '<span class="material-icons">delete</span>';
    h.document.body.append(el);
    return el;
  };
  return { ...h, P, calls, toasts, button: button('5', title), other: button('6', 'Theirs'), switchUser() { epoch++; changed.forEach(fn => fn()); } };
}

test('a confirmed removal sends one DELETE without retry and refreshes the list', async t => {
  const h = await data(t);
  await h.P.handleRemoveRequest(h.button); await turn();
  assert.equal(h.calls[0][0], 'confirm');
  assert.match(h.calls[0][2], /Mine/);
  assert.deepEqual(h.calls[1], ['/arr/requests/5', { method: 'DELETE', skipRetry: true, timeoutMs: 90_000 }]);
  assert.match(h.calls[2][0], /^\/arr\/requests\?/);
  assert.equal(h.calls.length, 3);
  assert.equal(h.toasts.length, 1);
});

test('a cancelled removal sends nothing', async t => {
  const h = await data(t, { confirm: false });
  await h.P.handleRemoveRequest(h.button);
  assert.equal(h.calls.length, 1);
  assert.equal(h.button.disabled, false);
});

test('a refused removal brings the request back and tells the user', async t => {
  const h = await data(t, { fail: Object.assign(new Error('403'), { status: 403 }) });
  h.expectConsoleError(/Failed to remove request 5/);
  await h.P.handleRemoveRequest(h.button); await turn();
  assert.deepEqual(h.P.state.requests.map(item => item.id), [5, 6]); assert.equal(h.P.state.decisions.size, 0);
  assert.equal(h.toasts.length, 1);
  assert.equal(h.calls.filter(([url]) => url === '/arr/requests/5').length, 1, 'not retried');
});

test('a removal whose outcome is unknown says so, reads the list again and gives the button back', async t => {
  const h = await data(t, { fail: Object.assign(new Error('HTTP 502'), { status: 502, responseJSON: { requestOutcome: 'unknown' } }) });
  h.expectConsoleError(/Failed to remove request 5/);
  await h.P.handleRemoveRequest(h.button); await turn();
  assert.equal(h.toasts.length, 1);
  assert.match(h.toasts[0][0], /may have gone through/);
  assert.match(h.calls.at(-1)[0], /^\/arr\/requests\?/, 'the list shows what became of it');
  assert.equal(h.calls.filter(([url]) => url === '/arr/requests/5').length, 1, 'not repeated');
  assert.equal(h.P.state.decisions.size, 0);
});

test('a title with replacement patterns is shown as written in the confirmation', async t => {
  const h = await data(t, { title: "Cats $& Dogs $' $1" });
  await h.P.handleRemoveRequest(h.button); await turn();
  assert.ok(h.calls[0][2].includes("Cats $& Dogs $' $1"), h.calls[0][2]);
});

// The rewrite's rules for a request action: it acts only on what this account's list says, as Approve and Decline do.
test('a button for a request the list does not say the caller may remove asks nothing and sends nothing', async t => {
  const h = await data(t);
  await h.P.handleRemoveRequest(h.other);
  const stale = h.document.createElement('button');
  stale.dataset.requestId = '77';
  h.document.body.append(stale);
  await h.P.handleRemoveRequest(stale);
  assert.deepEqual(h.calls, []);
});

test('a sign-in change while the confirmation is open removes nothing for the new account', async t => {
  const answer = deferred();
  const h = await data(t, { confirm: cb => answer.promise.then(cb) });
  const run = h.P.handleRemoveRequest(h.button);
  h.switchUser();
  answer.resolve(true);
  await run;
  assert.deepEqual(h.calls.map(call => call[0]), ['confirm']);
  assert.equal(h.toasts.length, 0);
});

test('a setting saved while the confirmation is open: nothing is removed by a number of before, and the page says so', async t => {
  const answer = deferred(), h = await data(t, { confirm: cb => answer.promise.then(cb) });
  h.P.renewLinks = () => {};
  const run = h.P.handleRemoveRequest(h.button);
  h.P.takeOver({ answers: true, config: new Set() }, true);
  answer.resolve(true);
  await run; await turn();
  assert.ok(!h.calls.some(([, options]) => options?.method === 'DELETE'));
  assert.deepEqual(h.toasts.map(([text]) => text), ['Could not remove the request']);
  // Pressed again it is removed.
  await h.P.handleRemoveRequest(h.button); await turn();
  assert.equal(h.calls.filter(([, options]) => options?.method === 'DELETE').length, 1);
});

test('a second click while the removal is on its way does not send it again', async t => {
  const pending = deferred();
  const h = await data(t, { fail: null });
  const original = h.JE.core.api.plugin;
  h.JE.core.api.plugin = async (url, options) => (options?.method === 'DELETE' ? (h.calls.push([url, plain(options)]), pending.promise) : original(url, options));
  const first = h.P.handleRemoveRequest(h.button);
  await new Promise(resolve => setTimeout(resolve, 0));
  const again = h.document.createElement('button');
  again.dataset.requestId = '5';
  h.document.body.append(again);
  await h.P.handleRemoveRequest(again);
  pending.resolve({});
  await first; await turn();
  assert.equal(h.calls.filter(([url, options]) => url === '/arr/requests/5' && options?.method === 'DELETE').length, 1);
});

test('a 4K request carries a 4K chip beside its status and release date in one row, an HD one does not', t => {
  const h = cards(t);
  const nextWeek = new Date(Date.now() + 7 * 86400_000).toISOString().slice(0, 10);
  h.state.requests = [
    { ...own, id: 7, is4k: true, digitalReleaseDate: nextWeek },
    { ...theirs, id: 8, is4k: false },
  ];
  h.P.renderPage();
  const rows = [...h.document.querySelectorAll('.je-request-card')];
  const chips = rows.map(card => [...card.querySelectorAll('.je-request-chips > span')].map(chip => chip.textContent));
  assert.deepEqual(chips.map(c => c.includes('4K')), [true, false]);
  assert.equal(chips[0][1], '4K');
  assert.equal(rows[0].querySelector('.je-request-chips > .je-chip-4k').getAttribute('aria-hidden'), null);
  assert.ok(rows[0].querySelector('.je-request-chips > .je-release-date-chip'));
  assert.equal(rows[0].querySelector('.je-request-title').tagName, 'DIV');
  assert.equal(rows[0].querySelector('.je-request-title-link'), null);
});

test('fetchRequests keeps is4k from the server response', async t => {
  const h = await data(t);
  h.JE.core.api.plugin = async () => ({ requests: [{ ...own, id: 7, is4k: true }, { ...theirs, id: 8, is4k: false }], totalPages: 1, canApproveRequests: false });
  await h.P.fetchRequests();
  assert.deepEqual(h.P.state.requests.map(item => item.is4k), [true, false]);
});

test('TV layout skips the title link when the play button already opens the item, and keeps it otherwise', t => {
  const h = cards(t);
  const linked = [
    { ...own, id: 9, mediaStatus: 'Available', jellyfinMediaId: 'item-a' },
    { ...own, id: 10, mediaStatus: 'Approved', jellyfinMediaId: 'item-b' },
  ];
  h.state.requests = linked; h.P.renderPage();
  assert.deepEqual([...h.document.querySelectorAll('.je-request-title-link')].map(a => a.getAttribute('tabindex')), [null, null]);

  h.document.documentElement.classList.add('layout-tv');
  h.state.requests = linked.map(r => ({ ...r, title: `${r.title} tv` })); h.P.renderPage();
  const [withPlay, withoutPlay] = [...h.document.querySelectorAll('.je-request-card')];
  assert.equal(withPlay.querySelector('.je-request-title-link').getAttribute('tabindex'), '-1');
  assert.equal(withoutPlay.querySelector('.je-request-title-link').getAttribute('tabindex'), null);
  const remoteStops = card => [...card.querySelectorAll('a[href], button, .focusable')].filter(el => el.getAttribute('tabindex') !== '-1').map(el => el.className);
  assert.deepEqual(remoteStops(withPlay), ['je-request-watch-btn', 'je-request-remove-btn']);
  assert.deepEqual(remoteStops(withoutPlay), ['je-request-title je-request-title-link', 'je-request-remove-btn']);
});
