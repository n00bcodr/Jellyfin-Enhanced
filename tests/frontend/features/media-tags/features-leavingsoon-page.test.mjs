import test from 'node:test';
import assert from 'node:assert/strict';
import { createHarness, deferred } from '../../helpers/harness.mjs';
import { liveFixture } from '../../helpers/live.mjs';
import { advance, settle, until } from '../../helpers/runtime/clock.mjs';

// The Leaving soon page (upstream da0ea773, extras/leavingsoon-page.js): here client/src/features/media-tags/leaving-soon,
// shipped as extras/leavingsoon-page.js and extras/leavingsoon-custom-tab.js, after the item menu whose actions it reuses.

const DAY = 86400000;
const A = 'a'.repeat(32), B = 'b'.repeat(32), C = 'c'.repeat(32);

/** The Leaving soon page over the real UI kit, with the plugin's list route mocked. */
function setup(t, data, { enabled = true, fail = null, config = {}, live = undefined } = {}) {
  const calls = [];
  const h = createHarness({
    html: '<div id="host"></div>',
    JE: {
      pluginConfig: { LeavingSoonPageEnabled: enabled, LeavingSoonProvider: data.provider || 'reclaimerr', ToastDuration: 1500, ...config },
      t: (key, params) => params ? `${key}:${Object.values(params).join('|')}` : key,
      session: { onUserChange: () => {} },
      live,
    },
    apiClient: {
      getUrl: (path, query) => `http://jellyfin.test/${path}${query ? `?${new URLSearchParams(query)}` : ''}`,
      getCurrentUser: async () => ({ Policy: { IsAdministrator: true } }),
      ajax: async ({ type, url, data: body }) => {
        const path = new URL(url).pathname.replace('/JellyfinEnhanced/', '');
        calls.push({ type, path, body: body ? JSON.parse(body) : null });
        if (path === 'leaving-soon/list') {
          if (fail) throw Object.assign(new Error('HTTP ' + fail), { status: fail });
          return data;
        }
        return { ok: true };
      },
    },
  });
  t.after(() => h.close());
  for (const file of ['enhanced/config.js', 'core/ui-kit.js', 'core/dom-observer.js', 'tags/tag-item-menu.js', 'extras/leavingsoon-page.js', 'extras/leavingsoon-custom-tab.js']) h.load(file);
  const settle = async (n = 8) => { for (let i = 0; i < n; i++) await new Promise((r) => setTimeout(r, 0)); };
  const $ = (sel) => h.document.querySelector(sel);
  const $$ = (sel) => Array.from(h.document.querySelectorAll(sel));
  const click = (el) => el.dispatchEvent(new h.window.MouseEvent('click', { bubbles: true, cancelable: true }));
  return { ...h, calls, settle, $, $$, click };
}

const list = (extra = {}) => ({
  provider: 'reclaimerr', admin: false, canRequest: true, actions: false, requests: [], mine: [],
  items: [
    { id: A, name: 'Jailer 2', type: 'Movie', year: 2026, deleteAt: Date.now() + 5 * DAY },
    { id: B, name: 'Sherlock', type: 'Series', year: 2010, deleteAt: Date.now() + DAY },
    { id: C, name: 'Old Show', detail: 'Season 1', type: 'Season', year: 2001, deleteAt: null },
  ],
  ...extra,
});

test('the page lists what is leaving with a days-left chip and filters movies and shows', async t => {
  const h = setup(t, list());
  assert.ok(h.JE.leavingSoonPage, 'the page registers itself');
  h.JE.leavingSoonPage.renderForCustomTab(h.$('#host'));
  await h.settle();
  assert.deepEqual(h.calls.map(c => c.path), ['leaving-soon/list']);
  assert.deepEqual(h.$$('h1 > *').map(e => e.textContent), ['auto_delete', 'leavingsoon_title', '3 leavingsoon_items']);
  assert.deepEqual(h.$$('.je-ls-name').map(e => e.textContent), ['Jailer 2', 'Sherlock', 'Old Show']);
  const chips = h.$$('.je-ls-chip').map(e => e.textContent);
  assert.equal(chips[0], 'leavingsoon_in_days:5');
  assert.equal(chips[1], 'leavingsoon_tomorrow');
  assert.equal(chips[2], 'leavingsoon_soon');
  assert.equal(h.$('.je-page-count').textContent, '3 leavingsoon_items');
  assert.equal(h.$$('.je-ls-actions').length, 0, 'no admin actions for a user');

  const pill = (label) => h.$$('.je-ls-pill').find(b => b.textContent === label);
  h.click(pill('leavingsoon_movies'));
  assert.deepEqual(h.$$('.je-ls-name').map(e => e.textContent), ['Jailer 2']);
  h.click(pill('leavingsoon_shows'));
  assert.deepEqual(h.$$('.je-ls-name').map(e => e.textContent), ['Sherlock', 'Old Show']);
});

test('a TV remote stops once at each title that opens an item: Jellyfin moves only between elements that are focusable', async t => {
  const h = setup(t, list({ mine: [
    { id: 4, title: 'Mine', mediaType: 'movie', status: 'pending', scope: 'movie', itemId: A },
    { id: 5, title: 'Gone', mediaType: 'movie', status: 'completed', scope: 'movie' },
  ] }));
  h.JE.leavingSoonPage.renderForCustomTab(h.$('#host'));
  await h.settle();
  const stops = Object.fromEntries(h.$$('.je-ls-card').map(card => [card.querySelector('.je-ls-name').textContent, card.querySelectorAll('.focusable').length]));
  assert.deepEqual(stops, { 'Jailer 2': 1, Sherlock: 1, 'Old Show': 1, Mine: 1, Gone: 0 });
  assert.ok(h.$$('.focusable').every(el => el.tabIndex === 0));
});

test('the header totals what will be freed, counting a season listed beside its series once', async t => {
  const GB = 1073741824;
  const data = list();
  Object.assign(data.items[0], { size: 600 * GB });
  Object.assign(data.items[1], { size: 500 * GB });
  Object.assign(data.items[2], { size: 40 * GB, within: true });
  const h = setup(t, data);
  h.JE.leavingSoonPage.renderForCustomTab(h.$('#host'));
  await h.settle();
  assert.equal(h.$('.je-page-count').textContent, '3 leavingsoon_items · leavingsoon_to_free:1.07 TB');
});

test('where the list comes from changes while the page is open: it is read again, and the same list stays as it is', async t => {
  const { live, change } = liveFixture(), data = list(), h = setup(t, data, { live });
  change({ answers: true });
  assert.equal(h.calls.length, 0, 'not opened yet');
  h.JE.leavingSoonPage.renderForCustomTab(h.$('#host'));
  await h.settle();
  const first = h.$('.je-ls-card');
  change({ config: ['LeavingSoonCollections'] });
  await h.settle();
  assert.deepEqual([h.$('.je-ls-card') === first, h.calls.length], [true, 2]);
  data.items = data.items.slice(1);
  change({ answers: true });
  await h.settle();
  assert.deepEqual(h.$$('.je-ls-name').map(e => e.textContent), ['Sherlock', 'Old Show']);
  h.$('#host').replaceWith('');
  change({ answers: true });
  await h.settle();
  assert.equal(h.calls.length, 3, 'nobody looks at it any more');
});

test('one version of a movie leaving says so, and item names are text, never markup', async t => {
  const h = setup(t, list({ items: [{ id: A, name: '<img src=x onerror=alert(1)>', type: 'Movie', year: 2026, deleteAt: Date.now() + 3 * DAY, versionOnly: true }] }));
  h.JE.leavingSoonPage.renderForCustomTab(h.$('#host'));
  await h.settle();
  assert.equal(h.$('.je-ls-name').textContent, '<img src=x onerror=alert(1)>');
  assert.equal(h.$$('.je-ls-card img').length, 1, 'only the poster is an image');
  // Upstream 40738412: the year beside the title, the one-version note as a badge beside the days-left chip.
  assert.equal(h.$('.je-ls-year').textContent, '(2026)');
  assert.equal(h.$('.je-ls-scope').textContent, 'leavingsoon_one_version');
});

test('an empty list says nothing is leaving, and a page that is off registers nothing', async t => {
  const h = setup(t, list({ items: [] }));
  h.JE.leavingSoonPage.renderForCustomTab(h.$('#host'));
  await h.settle();
  assert.equal(h.$('.je-ls-empty').textContent, 'leavingsoon_none');
  const off = setup(t, list(), { enabled: false });
  assert.equal(off.JE.leavingSoonPage, undefined);
});

test('a list that cannot be read says so instead of showing nothing is leaving, and a failed reload keeps the last list', async t => {
  const h = setup(t, list(), { fail: 502 });
  h.JE.leavingSoonPage.renderForCustomTab(h.$('#host'));
  await h.settle();
  const failed = () => [h.$('#host [role="alert"]')?.firstChild.textContent, h.$('#host button')?.textContent];
  assert.deepEqual(failed(), ['leavingsoon_unavailable', 'discovery_retry']);
  assert.equal(h.$('.je-ls-empty'), null);
  h.window.ApiClient.ajax = async () => { throw Object.assign(new Error('HTTP 401'), { status: 401 }); };
  h.$('#host button').focus();
  h.$('#host button').click();
  await h.settle();
  assert.equal(h.document.activeElement, h.$('#host button'), 'a remote goes on from the new button');
  assert.deepEqual(failed(), ['error_signed_out', 'discovery_retry'], 'an ended sign-in is said as what it is');
  const said = h.$('#host [role="alert"]');
  h.window.dispatchEvent(new h.window.CustomEvent('je-leaving-soon-changed'));
  await h.settle();
  assert.equal(h.$('#host [role="alert"]'), said, 'once: the same failure is not drawn, and read out, again');
  h.window.ApiClient.ajax = async () => list();
  h.$('#host button').click();
  await h.settle();
  assert.equal(h.document.activeElement, h.$('.je-ls-pill.active'), 'and from the list, once it is there');
  assert.deepEqual(h.$$('.je-ls-name').map(e => e.textContent), ['Jailer 2', 'Sherlock', 'Old Show']);
  const ok = setup(t, list());
  ok.JE.leavingSoonPage.renderForCustomTab(ok.$('#host'));
  await ok.settle();
  const ajax = ok.window.ApiClient.ajax;
  ok.window.ApiClient.ajax = async () => { throw Object.assign(new Error('HTTP 500'), { status: 500 }); };
  ok.window.dispatchEvent(new ok.window.CustomEvent('je-leaving-soon-changed'));
  await ok.settle();
  assert.deepEqual(ok.$$('.je-ls-name').map(e => e.textContent), ['Jailer 2', 'Sherlock', 'Old Show']);
  ok.window.ApiClient.ajax = ajax;
});

test('an administrator gets Keep and the date change on each card, and approves or denies pending requests', async t => {
  const h = setup(t, list({
    admin: true, actions: true, graceDays: 0,
    requests: [{ id: 7, title: '12th Fail', year: 2023, mediaType: 'movie', requestedBy: 'sam_user', note: 'Not my taste', jellyfinUser: 'Sam', jellyfinUserId: 'd'.repeat(32), itemId: 'e'.repeat(32), posterPath: '/p.jpg', status: 'pending', createdAt: '2026-11-16T10:00:00Z' }],
  }));
  h.JE.removalMenu = { act: (...args) => { h.acted = args; }, postpone: (...args) => { h.postponed = args; } };
  h.JE.leavingSoonPage.renderForCustomTab(h.$('#host'));
  await h.settle();
  const first = h.$$('.je-ls-card')[0];
  const keep = first.querySelector('.je-ls-icon-btn.keep');
  const change = first.querySelector('.je-ls-icon-btn.date');
  assert.equal(keep.title, 'maintainerr_keep');
  assert.equal(change.title, 'reclaimerr_change_date', 'Reclaimerr can set any day');
  assert.equal(keep.textContent.trim(), 'shield', 'icons, not text');
  keep.click();
  assert.equal(h.acted[0], 'unmark');
  assert.equal(JSON.stringify(h.acted[1]), JSON.stringify({ itemId: A }));
  assert.equal(h.acted[3], null, 'a Reclaimerr keep has no Undo');
  change.click();
  assert.equal(h.postponed[0], A);

  assert.ok(h.$('.je-ls-section h3').textContent.includes('leavingsoon_requests_title:1'));
  const row = h.$('.je-ls-reqcard');
  assert.match(row.textContent, /12th Fail/);
  assert.match(row.textContent, /leavingsoon_requested_by:Sam/, 'the Jellyfin person, not the Reclaimerr account');
  assert.match(row.textContent, /Not my taste/);
  assert.match(row.querySelector('.je-ls-poster img').getAttribute('src'), /Items\/e{32}\/Images\/Primary/, 'the Jellyfin item\'s own poster');
  assert.match(row.querySelector('.je-ls-avatar img').getAttribute('src'), /\/UserImage\?userId=d{32}$/);
  assert.match(row.querySelector('.je-ls-who').getAttribute('title'), /sam_user/, 'the Reclaimerr account stays in the tooltip');
  assert.ok(row.querySelector('.je-ls-name[role="link"]'), 'the title opens the item');
  const approve = row.querySelector('.je-ls-icon-btn.approve');
  assert.equal(approve.title, 'leavingsoon_approve');
  assert.equal(approve.textContent.trim(), 'check', 'an icon, not text');

  // Approving deletes (now, with no grace period set in Reclaimerr), so it asks first: nothing is sent until "Approve".
  approve.click();
  await h.settle();
  assert.equal(h.calls.some(c => c.path.startsWith('reclaimerr/requests')), false, 'no request yet');
  assert.equal(row.querySelector('.je-ls-warn').textContent, 'leavingsoon_confirm_delete');
  // Cancel goes back to the two buttons.
  Array.from(row.querySelectorAll('.je-ls-btn')).find(b => b.textContent === 'maintainerr_cancel').click();
  assert.ok(row.querySelector('.je-ls-icon-btn.approve'), 'back to Approve and Deny');
  row.querySelector('.je-ls-icon-btn.approve').click();
  row.querySelector('.je-ls-btn.danger').click();
  await h.settle();
  assert.deepEqual(h.calls.find(c => c.path.startsWith('reclaimerr/requests')), { type: 'POST', path: 'reclaimerr/requests/7/approve', body: { when: 'default', graceDays: 0 } });

  // Deny keeps the title, so it needs no confirmation.
  const again = setup(t, list({ admin: true, actions: true, requests: [{ id: 8, title: 'Crash', year: 2004, mediaType: 'movie', requestedBy: 'x', status: 'pending' }] }));
  again.JE.leavingSoonPage.renderForCustomTab(again.$('#host'));
  await again.settle();
  again.$('.je-ls-reqcard .je-ls-icon-btn.deny').click();
  await again.settle();
  assert.ok(again.calls.some(c => c.path === 'reclaimerr/requests/8/deny'));
});

test('a regular user sees their own requests with their state, and Maintainerr says postpone', async t => {
  const h = setup(t, list({ mine: [{ id: 3, title: 'Crash', year: 2004, mediaType: 'movie', status: 'denied', createdAt: '2026-11-01T00:00:00Z' }] }));
  h.JE.leavingSoonPage.renderForCustomTab(h.$('#host'));
  await h.settle();
  const row = h.$('.je-ls-reqcard');
  assert.match(row.textContent, /Crash/);
  assert.equal(row.querySelector('.je-ls-chip').textContent, 'leavingsoon_status_denied');
  assert.equal(row.querySelectorAll('.je-ls-icon-btn').length, 0, 'a user cannot review');
  const m = setup(t, list({ provider: 'maintainerr', admin: true, actions: true }));
  m.JE.removalMenu = { act(...args) { m.acted = args; }, postpone() {} };
  m.JE.leavingSoonPage.renderForCustomTab(m.$('#host'));
  await m.settle();
  const card = m.$$('.je-ls-card')[0];
  assert.equal(card.querySelector('.je-ls-icon-btn.date').title, 'maintainerr_postpone');
  card.querySelector('.je-ls-icon-btn.keep').click();
  assert.deepEqual(JSON.parse(JSON.stringify(m.acted[3])), { path: 'mark', body: { itemId: A }, doneKey: 'maintainerr_marked' }, 'a Maintainerr keep can be undone');
});

test('an action from the item menu reloads the page; stopping the page stops listening', async t => {
  const h = setup(t, list());
  h.JE.leavingSoonPage.renderForCustomTab(h.$('#host'));
  await h.settle();
  h.window.dispatchEvent(new h.window.CustomEvent('je-leaving-soon-changed'));
  await h.settle();
  assert.equal(h.calls.filter(c => c.path === 'leaving-soon/list').length, 2);
  h.JE.leavingSoonPage.stopPolling();
  h.window.dispatchEvent(new h.window.CustomEvent('je-leaving-soon-changed'));
  await h.settle();
  assert.equal(h.calls.filter(c => c.path === 'leaving-soon/list').length, 2);
});

test('the native Home tab is registered only when the page uses it', async t => {
  const tabs = [];
  const nativeTabs = { register: (id, title, mount, icon) => tabs.push({ id, title, icon, mount }) };
  const on = setup(t, list(), { config: { LeavingSoonPageUseNativeTab: true } });
  // The registry is read when the module loads: give it one and load the module again.
  on.JE.nativeTabs = nativeTabs;
  on.load('extras/leavingsoon-custom-tab.js');
  assert.deepEqual(tabs.map(x => [x.id, x.title, x.icon]), [['leavingsoon', 'leavingsoon_title', 'auto_delete']]);
  const panel = on.document.createElement('div');
  tabs[0].mount(panel);
  assert.equal(panel.innerHTML, '<div class="jellyfinenhanced leavingsoon"></div>');
  const off = setup(t, list(), { config: { LeavingSoonPageUseNativeTab: false } });
  const none = [];
  off.JE.nativeTabs = { register: (...args) => none.push(args) };
  off.load('extras/leavingsoon-custom-tab.js');
  assert.deepEqual(none, []);
});

// Upstream c930a60b: the five-minute poll never redraws over an Approve form someone opened (it would wipe the note
// and the date), not even when the poll's read was already on its way, and it reads nothing while the tab is hidden.
test('the poll leaves an open Approve form alone and skips a hidden tab', async t => {
  const h = setup(t, list({
    admin: true, actions: true, graceDays: 0,
    requests: [{ id: 7, title: '12th Fail', year: 2023, mediaType: 'movie', requestedBy: 'sam_user', jellyfinUser: 'Sam', jellyfinUserId: 'd'.repeat(32), itemId: 'e'.repeat(32), status: 'pending', createdAt: '2026-11-16T10:00:00Z' }],
  }));
  let poll = null;
  h.window.setInterval = (fn) => { poll = fn; return 1; };
  h.window.clearInterval = () => { poll = null; };
  const reads = () => h.calls.filter(c => c.path === 'leaving-soon/list').length;
  h.JE.leavingSoonPage.renderForCustomTab(h.$('#host'));
  await h.settle();
  assert.equal(typeof poll, 'function');
  h.$('.je-ls-icon-btn.approve').click();
  h.$('.je-ls-reqactions input[type="text"]').value = 'half-typed note';
  poll();
  await h.settle();
  assert.equal(reads(), 1, 'no read while the form is open');
  assert.equal(h.$('.je-ls-reqactions input[type="text"]')?.value, 'half-typed note');

  // A poll whose read started before the form opened does not draw over it either.
  h.JE.leavingSoonPage.renderForCustomTab(h.$('#host'));
  await h.settle();
  const started = reads();
  poll();
  h.$('.je-ls-icon-btn.approve').click();
  h.$('.je-ls-reqactions input[type="text"]').value = 'typed while loading';
  await h.settle();
  assert.equal(reads(), started + 1);
  assert.equal(h.$('.je-ls-reqactions input[type="text"]')?.value, 'typed while loading');

  // A change made from the item menu reads the list again, and leaves the form as it is too.
  h.window.dispatchEvent(new h.window.CustomEvent('je-leaving-soon-changed'));
  await h.settle();
  assert.equal(reads(), started + 2);
  assert.equal(h.$('.je-ls-reqactions input[type="text"]')?.value, 'typed while loading');
  h.$$('.je-ls-btn').find(b => b.textContent === 'maintainerr_cancel').click();

  Object.defineProperty(h.document, 'visibilityState', { value: 'hidden', configurable: true });
  const hidden = reads();
  poll();
  await h.settle();
  assert.equal(reads(), hidden, 'a hidden tab is not polled');
  h.JE.leavingSoonPage.stopPolling();
});

/** The page and its Home tab with the real session: an administrator is signed in, and `signIn` is Jellyfin's own switch. */
function setupAccounts(t, { selector = '#host' } = {}) {
  const admin = list({
    admin: true, actions: true, graceDays: 0, source: 'reclaimerr-one',
    requests: [{ id: 7, title: '12th Fail', mediaType: 'movie', requestedBy: 'sam_user', jellyfinUser: 'Sam', status: 'pending', createdAt: '2026-11-16T10:00:00Z' }],
  });
  const viewer = list({ items: [{ id: B, name: 'Sherlock', type: 'Series', year: 2010, deleteAt: Date.now() + DAY }] });
  const overview = { problems: [], held: [{ kind: 'candidate', title: 'Held title', state: 'blocked', reasons: [] }], removed: [] };
  let user = 'boss';
  const calls = [], toasts = [], held = new Map();
  const answers = { 'leaving-soon/list': () => user === 'boss' ? admin : viewer, 'reclaimerr/overview': () => overview };
  const h = createHarness({
    url: 'http://jellyfin.test/web/index.html#/home',
    html: '<div id="host"></div><div class="page" id="indexPage"><div class="tabContent is-active"><div class="jellyfinenhanced leavingsoon"></div></div></div>',
    JE: { pluginConfig: { LeavingSoonPageEnabled: true, LeavingSoonProvider: 'reclaimerr', ToastDuration: 1500 }, t: (key, params) => params ? `${key}:${Object.values(params).join('|')}` : key },
    apiClient: {
      getCurrentUserId: () => user,
      setAuthenticationInfo: (_token, id) => { user = id; },
      getCurrentUser: async () => ({ Policy: { IsAdministrator: user === 'boss' } }),
      ajax: async ({ type, url }) => {
        const path = new URL(url).pathname.replace('/JellyfinEnhanced/', '');
        calls.push({ type, path, user });
        const answer = answers[path]?.() ?? { ok: true };
        // `hold` keeps an answer back until the test lets it go.
        if (held.has(path)) await held.get(path).promise;
        return answer;
      },
    },
  });
  t.after(() => h.close());
  for (const file of ['core/navigation.js', 'core/lifecycle.js', 'core/session.js', 'enhanced/config.js', 'core/ui-kit.js', 'core/dom-observer.js', 'enhanced/helpers.js', 'tags/tag-item-menu.js', 'extras/leavingsoon-page.js']) h.load(file);
  h.JE.toast = message => { toasts.push(message); };
  const host = h.document.querySelector(selector);
  return {
    ...h, calls, toasts, host,
    names: () => Array.from(host.querySelectorAll('.je-ls-name'), e => e.textContent),
    signIn: id => h.window.ApiClient.setAuthenticationInfo(`token-${id}`, id),
    hold(path) { held.set(path, deferred()); return error => { const gate = held.get(path); held.delete(path); if (error) gate.reject(error); else gate.resolve(); }; },
  };
}

test('another user signing in takes the administrator\'s page down at once: list, requests, holds, poll and choices', async t => {
  const h = setupAccounts(t);
  h.JE.leavingSoonPage.renderForCustomTab(h.host);
  await settle();
  assert.deepEqual(h.names(), ['Jailer 2', 'Sherlock', 'Old Show', '12th Fail', 'Held title']);
  const click = el => el.dispatchEvent(new h.window.MouseEvent('click', { bubbles: true }));
  const movies = Array.from(h.host.querySelectorAll('.je-ls-pill')).find(b => b.textContent === 'leavingsoon_movies');
  click(movies);
  click(h.host.querySelector('.je-ls-icon-btn.approve'));
  const before = h.calls.length;

  h.signIn('viewer');
  assert.equal(h.host.childNodes.length, 0, 'nothing of the administrator is on screen for the next user');
  await advance(6 * 60 * 1000);
  h.window.dispatchEvent(new h.window.CustomEvent('je-leaving-soon-changed'));
  await settle();
  assert.equal(h.calls.length, before, 'the former mount neither polls nor listens');

  h.JE.leavingSoonPage.renderForCustomTab(h.host);
  await settle();
  assert.deepEqual(h.names(), ['Sherlock'], 'their own list, not the former user\'s Movies filter');
  assert.equal(h.host.querySelector('.je-ls-icon-btn.approve'), null);

  // The next administrator's first paint has no holds of an earlier session.
  h.signIn('boss');
  const release = h.hold('reclaimerr/overview');
  h.JE.leavingSoonPage.renderForCustomTab(h.host);
  await settle();
  assert.deepEqual(h.names(), ['Jailer 2', 'Sherlock', 'Old Show', '12th Fail']);
  release();
  await settle();
  assert.ok(h.names().includes('Held title'));
});

for (const outcome of ['accepted', 'refused']) {
  test(`an answer that arrives after the user switched shows nothing: a review ${outcome}, the list and the holds`, async t => {
    const h = setupAccounts(t);
    const releaseHolds = h.hold('reclaimerr/overview');
    h.JE.leavingSoonPage.renderForCustomTab(h.host);
    await settle();
    const release = h.hold('reclaimerr/requests/7/deny');
    h.host.querySelector('.je-ls-icon-btn.deny').click();
    await settle();
    assert.equal(h.calls.at(-1).path, 'reclaimerr/requests/7/deny');
    h.signIn('viewer');
    const before = h.calls.length;
    release(outcome === 'refused' ? Object.assign(new Error('HTTP 502'), { status: 502, json: async () => ({ error: 'reason for the administrator' }) }) : undefined);
    releaseHolds();
    await settle();
    assert.deepEqual(h.toasts, []);
    assert.equal(h.calls.length, before, 'no reload for the former user');
    assert.equal(h.host.childNodes.length, 0);
  });
}

test('the Home tab shows the next user their own Leaving Soon list without leaving Home', async t => {
  const h = setupAccounts(t, { selector: '.jellyfinenhanced.leavingsoon' });
  h.JE.pluginConfig.LeavingSoonPageUseCustomTabs = true;
  h.load('extras/leavingsoon-custom-tab.js');
  await until(() => h.names().includes('Held title'), 'the administrator\'s tab');
  h.signIn('viewer');
  assert.equal(h.host.childNodes.length, 0);
  await until(() => h.names().length > 0, 'the next user\'s tab');
  await settle();
  assert.deepEqual(h.names(), ['Sherlock']);
  assert.equal(h.host.querySelector('.je-ls-icon-btn'), null);
  assert.equal(h.calls.at(-1).user, 'viewer');
});

/** Admin Leaving Soon page on Reclaimerr with a controllable list response for live setting-change tests. */
async function setupLiveAdmin(t, initial) {
  const { live, change } = liveFixture();
  let answer = () => structuredClone(initial);
  const h = setup(t, initial, { live, config: { MaintainerrActionsAvailable: true } });
  const ajax = h.window.ApiClient.ajax;
  h.window.ApiClient.ajax = async opts => {
    const path = new URL(opts.url).pathname.replace('/JellyfinEnhanced/', '');
    if (path === 'leaving-soon/list') {
      h.calls.push({ type: opts.type, path, body: null });
      return await answer();
    }
    return ajax(opts);
  };
  h.JE.leavingSoonPage.renderForCustomTab(h.$('#host'));
  await settle();
  const card = name => h.$$('.je-ls-card').find(el => el.querySelector('.je-ls-name')?.textContent === name);
  const writes = () => h.calls.filter(c => c.type === 'POST');
  return { ...h, live, change, card, writes, setAnswer(fn) { answer = fn; } };
}

const pending = (id, title = `Asked ${id}`) => ({ id, title, mediaType: 'movie', requestedBy: 'sam', status: 'pending', createdAt: '2026-11-16T10:00:00Z' });

test('after a setting change, old buttons stay locked until the new list arrives, and another Reclaimerr replaces an open Approve form', async t => {
  const initial = list({
    admin: true, actions: true, graceDays: 7, source: 'one',
    items: [
      { id: A, name: 'Jailer 2', type: 'Movie', year: 2026, deleteAt: Date.now() + 5 * DAY },
      { id: B, name: 'Sherlock', type: 'Series', year: 2010, deleteAt: Date.now() + DAY },
    ],
    requests: [pending(7, 'Old 7'), pending(8, 'Old 8'), pending(9, 'Old 9')],
  });
  const h = await setupLiveAdmin(t, initial);
  const actionButtons = () => h.$$('.je-ls-actions button, .je-ls-reqactions .je-ls-icon-btn, .je-ls-reqactions .je-ls-btn.danger');
  assert.deepEqual([actionButtons().length, actionButtons().some(b => b.disabled)], [10, false]);

  // Filter to Movies so Sherlock stays cached off-screen, and open Approve forms on Old 7 and Old 9.
  h.$('[data-filter="movies"]').click();
  h.card('Old 7').querySelector('.approve').click();
  h.card('Old 7').querySelector('input[type="text"]').value = 'old note';
  h.card('Old 9').querySelector('.approve').click();

  const late = deferred();
  h.setAnswer(() => late.promise);
  h.change({ answers: true });
  await settle();

  // While the new list is pending, every action button is locked (including the open Approve confirm button).
  assert.equal(h.card('Jailer 2').querySelector('.keep').disabled, true);
  assert.equal(h.card('Jailer 2').querySelector('.date').disabled, true);
  assert.equal(h.card('Old 8').querySelector('.approve').disabled, true);
  assert.equal(h.card('Old 8').querySelector('.deny').disabled, true);
  assert.equal(h.card('Old 7').querySelector('.je-ls-btn.danger').disabled, true);
  // Changing the timing choice while locked does not re-enable Approve; Cancel puts back disabled Approve and Deny.
  const select = h.card('Old 7').querySelector('select');
  select.value = 'now';
  select.dispatchEvent(new h.window.Event('change', { bubbles: true }));
  assert.equal(h.card('Old 7').querySelector('.je-ls-btn.danger').disabled, true);
  h.card('Old 9').querySelector('.je-ls-confirm .je-ls-btn:not(.danger)').click();
  assert.deepEqual([...h.card('Old 9').querySelectorAll('.je-ls-icon-btn')].map(b => b.disabled), [true, true]);
  // Bringing cached Sherlock back into view while locked keeps its Keep and Change date buttons locked too.
  h.$('[data-filter="all"]').click();
  assert.deepEqual([...h.card('Sherlock').querySelectorAll('.je-ls-actions button')].map(b => b.disabled), [true, true]);
  for (const button of actionButtons()) button.click();
  await settle();
  assert.deepEqual(h.writes(), []);
  assert.equal(h.$('#je-mt-dialog'), null);

  // Another Reclaimerr arrives (even with a request that has the same id and fields): the old Approve form is replaced and new buttons work.
  const next = list({
    admin: true, actions: true, graceDays: 14, source: 'two',
    items: [{ id: B, name: 'Sherlock', type: 'Series', year: 2010, deleteAt: Date.now() + 2 * DAY }],
    requests: [pending(7, 'Old 7')],
  });
  h.setAnswer(() => structuredClone(next));
  late.resolve(structuredClone(next));
  await settle();
  assert.equal(h.card('Old 7').querySelector('.je-ls-confirm'), null, 'another Reclaimerr drops the old open Approve form');
  assert.deepEqual([actionButtons().length, actionButtons().some(b => b.disabled)], [4, false]);
  h.card('Old 7').querySelector('.deny').click();
  await settle();
  assert.deepEqual(h.writes().map(c => [c.path, c.body]), [['reclaimerr/requests/7/deny', { source: 'two' }]]);
  await advance(600);
  h.card('Sherlock').querySelector('.keep').click();
  await settle();
  assert.deepEqual(h.writes().at(-1), { type: 'POST', path: 'reclaimerr/unmark', body: { itemId: B } });
});

test('an unrelated setting change locks buttons only while reading and keeps a half-filled Approve form', async t => {
  const initial = list({
    admin: true, actions: true, graceDays: 7, source: 'one',
    items: [{ id: A, name: 'Jailer 2', type: 'Movie', year: 2026, deleteAt: Date.now() + 5 * DAY }],
    requests: [pending(7, 'Asked 7'), pending(8, 'Asked 8')],
  });
  const h = await setupLiveAdmin(t, initial);
  h.card('Asked 7').querySelector('.approve').click();
  h.card('Asked 7').querySelector('input[type="text"]').value = 'half-filled note';
  h.card('Asked 8').querySelector('.approve').click();
  const sel8 = h.card('Asked 8').querySelector('select');
  sel8.value = 'date';
  sel8.dispatchEvent(new h.window.Event('change', { bubbles: true }));
  const day8 = h.card('Asked 8').querySelector('input[type="datetime-local"]');
  day8.value = '2020-01-01T10:00';
  day8.dispatchEvent(new h.window.Event('input', { bubbles: true }));
  assert.equal(h.card('Asked 8').querySelector('.je-ls-btn.danger').disabled, true, 'past date is already invalid');

  const late = deferred();
  h.setAnswer(() => late.promise);
  h.change({ answers: true });
  await settle();
  assert.equal(h.card('Jailer 2').querySelector('.keep').disabled, true);
  assert.equal(h.card('Jailer 2').querySelector('.date').disabled, true);
  assert.equal(h.card('Asked 7').querySelector('.je-ls-btn.danger').disabled, true);
  assert.equal(h.card('Asked 7').querySelector('input[type="text"]').value, 'half-filled note');

  // Same Reclaimerr, same list: every valid button unlocks right away, the half-filled form stays, and the invalid date stays disabled.
  h.setAnswer(() => structuredClone(initial));
  late.resolve(structuredClone(initial));
  await settle();
  assert.equal(h.card('Jailer 2').querySelector('.keep').disabled, false);
  assert.equal(h.card('Jailer 2').querySelector('.date').disabled, false);
  assert.equal(h.card('Asked 7').querySelector('.je-ls-btn.danger').disabled, false);
  assert.equal(h.card('Asked 7').querySelector('input[type="text"]').value, 'half-filled note');
  assert.equal(h.card('Asked 8').querySelector('.je-ls-btn.danger').disabled, true, 'an invalid past date stays disabled');
  h.card('Asked 7').querySelector('.je-ls-btn.danger').click();
  await settle();
  assert.deepEqual(h.writes().map(c => [c.path, c.body]), [['reclaimerr/requests/7/approve', { note: 'half-filled note', when: 'default', graceDays: 7, source: 'one' }]]);
});

test('when the read after a setting change fails, old buttons stay locked until a list is read', async t => {
  const initial = list({
    admin: true, actions: true, graceDays: 7, source: 'one',
    items: [{ id: A, name: 'Jailer 2', type: 'Movie', year: 2026, deleteAt: Date.now() + 5 * DAY }],
    requests: [pending(7, 'Asked 7'), pending(8, 'Asked 8')],
  });
  const h = await setupLiveAdmin(t, initial);
  h.card('Asked 7').querySelector('.approve').click();
  h.card('Asked 7').querySelector('input[type="text"]').value = 'typed before failure';

  // 1) Reload fails with 503 while the old list stays under the notice: buttons stay locked until the next read (even by poll with an open form).
  h.setAnswer(async () => { throw Object.assign(new Error('HTTP 503'), { status: 503 }); });
  h.change({ answers: true });
  await settle();
  assert.equal(h.$('.je-not-updated').hidden, false);
  assert.deepEqual([
    h.card('Jailer 2').querySelector('.keep').disabled,
    h.card('Jailer 2').querySelector('.date').disabled,
    h.card('Asked 7').querySelector('.je-ls-btn.danger').disabled,
    h.card('Asked 8').querySelector('.approve').disabled,
    h.card('Asked 8').querySelector('.deny').disabled,
  ], [true, true, true, true, true]);
  for (const b of h.$$('.je-ls-actions button, .je-ls-reqactions .je-ls-icon-btn, .je-ls-reqactions .je-ls-btn.danger')) b.click();
  await settle();
  assert.deepEqual(h.writes(), []);

  h.setAnswer(() => structuredClone(initial));
  await advance(5 * 60_000);
  await settle();
  assert.equal(h.$('.je-not-updated').hidden, true);
  assert.deepEqual([
    h.card('Jailer 2').querySelector('.keep').disabled,
    h.card('Jailer 2').querySelector('.date').disabled,
    h.card('Asked 7').querySelector('.je-ls-btn.danger').disabled,
    h.card('Asked 8').querySelector('.approve').disabled,
    h.card('Asked 8').querySelector('.deny').disabled,
  ], [false, false, false, false, false]);
  assert.equal(h.card('Asked 7').querySelector('input[type="text"]').value, 'typed before failure');

  // 2) Requests unavailable on the same source: leaving items unlock, old requests stay locked under the notice until Refresh reads them.
  h.setAnswer(() => structuredClone({ ...initial, requests: [], requestsUnavailable: true, requestsError: 'Reclaimerr down' }));
  h.change({ answers: true });
  await settle();
  assert.equal(h.$('.je-ls-notice').textContent, 'leavingsoon_requests_unavailable_reason:Reclaimerr down');
  assert.deepEqual([
    h.card('Jailer 2').querySelector('.keep').disabled,
    h.card('Jailer 2').querySelector('.date').disabled,
    h.card('Asked 7').querySelector('.je-ls-btn.danger').disabled,
    h.card('Asked 8').querySelector('.approve').disabled,
    h.card('Asked 8').querySelector('.deny').disabled,
  ], [false, false, true, true, true]);
  h.setAnswer(() => structuredClone(initial));
  h.$('.je-page-refresh').click();
  await settle();
  assert.equal(h.$('.je-ls-notice'), null);
  assert.deepEqual([
    h.card('Asked 7').querySelector('.je-ls-btn.danger').disabled,
    h.card('Asked 8').querySelector('.approve').disabled,
    h.card('Asked 8').querySelector('.deny').disabled,
  ], [false, false, false]);
  assert.equal(h.card('Asked 7').querySelector('input[type="text"]').value, 'typed before failure');

  // 3) Once kept.since marks earlier answers outdated, a failed read takes the old list away and Try again brings enabled buttons back.
  h.live.kept.since = Infinity;
  h.setAnswer(async () => { throw Object.assign(new Error('HTTP 503'), { status: 503 }); });
  h.change({ answers: true });
  await settle();
  assert.equal(h.$$('.je-ls-card').length, 0);
  const fresh = list({ admin: true, actions: true, graceDays: 0, source: 'two', items: [initial.items[0]], requests: [pending(10, 'After retry')] });
  h.setAnswer(() => structuredClone(fresh));
  h.$('#host button').click();
  await settle();
  assert.equal(h.card('After retry').querySelector('.approve').disabled, false);
  assert.equal(h.card('Jailer 2').querySelector('.keep').disabled, false);
});

test('a focused button keeps focus while locked and a second setting change during the reading does not leave buttons locked', async t => {
  const initial = list({
    admin: true, actions: true, graceDays: 7, source: 'one',
    items: [{ id: A, name: 'Jailer 2', type: 'Movie', year: 2026, deleteAt: Date.now() + 5 * DAY }],
    requests: [pending(7, 'Asked 7'), pending(8, 'Asked 8')],
  });
  const h = await setupLiveAdmin(t, initial);
  const keep = h.card('Jailer 2').querySelector('.keep');
  const date = h.card('Jailer 2').querySelector('.date');
  const deny8 = h.card('Asked 8').querySelector('.deny');

  // Focus Keep before the first setting change, then trigger a second change while the first read is still in flight.
  keep.focus();
  assert.equal(h.document.activeElement, keep);
  const reads = [];
  h.setAnswer(() => { const gate = deferred(); reads.push(gate); return gate.promise; });
  h.change({ answers: true });
  await settle();
  assert.equal(reads.length, 1);
  // Focused Keep stays focusable via aria-disabled="true" (never HTML disabled, which drops focus in real browsers).
  assert.equal(h.document.activeElement, keep);
  assert.equal(keep.disabled, false);
  assert.equal(keep.getAttribute('aria-disabled'), 'true');
  assert.equal(date.disabled, true);
  assert.equal(deny8.disabled, true);
  keep.click();
  keep.dispatchEvent(new h.window.MouseEvent('click', { bubbles: true, cancelable: true }));
  await settle();
  assert.deepEqual(h.writes(), [], 'a press on a focused locked button sends nothing');

  // A second setting change arrives while the first read is still in flight.
  h.change({ config: ['LeavingSoonCollections'] });
  await settle();
  assert.equal(reads.length, 2);
  assert.equal(h.document.activeElement, keep);
  assert.equal(keep.disabled, false);
  assert.equal(keep.getAttribute('aria-disabled'), 'true');

  // The stale first read finishing (or failing) does not unlock early; the second read unlocks everything and keeps focus on Keep.
  reads[0].resolve(structuredClone(initial));
  await settle();
  assert.equal(keep.getAttribute('aria-disabled'), 'true');
  assert.equal(date.disabled, true);
  assert.equal(deny8.disabled, true);

  h.setAnswer(() => structuredClone(initial));
  reads[1].resolve(structuredClone(initial));
  await settle();
  assert.equal(h.document.activeElement, keep);
  assert.equal(keep.disabled, false);
  assert.equal(keep.getAttribute('aria-disabled'), null);
  assert.equal(date.disabled, false);
  assert.equal(deny8.disabled, false);

  // An open Approve form's focused confirm button also keeps focus while locked (and Cancel while focused keeps focus on Approve).
  h.card('Asked 7').querySelector('.approve').click();
  const yes7 = h.card('Asked 7').querySelector('.je-ls-btn.danger');
  yes7.focus();
  const reads2 = [];
  h.setAnswer(() => { const gate = deferred(); reads2.push(gate); return gate.promise; });
  h.change({ answers: true });
  await settle();
  assert.equal(h.document.activeElement, yes7);
  assert.equal(yes7.disabled, false);
  assert.equal(yes7.getAttribute('aria-disabled'), 'true');
  yes7.click();
  yes7.dispatchEvent(new h.window.MouseEvent('click', { bubbles: true, cancelable: true }));
  await settle();
  assert.deepEqual(h.writes(), []);

  // Second setting change during the read, this time the second resolves before the stale first settles.
  h.change({ answers: true });
  await settle();
  assert.equal(reads2.length, 2);
  // Clicking Cancel while focused inside the form keeps focus on the locked Approve button.
  const cancel7 = h.card('Asked 7').querySelector('.je-ls-confirm .je-ls-btn:not(.danger)');
  cancel7.focus();
  cancel7.click();
  const ok7 = h.card('Asked 7').querySelector('.approve');
  assert.equal(h.document.activeElement, ok7);
  assert.equal(ok7.disabled, false);
  assert.equal(ok7.getAttribute('aria-disabled'), 'true');
  ok7.click();
  assert.equal(h.card('Asked 7').querySelector('.je-ls-confirm'), null, 'locked Approve does not open the confirm form');

  h.setAnswer(() => structuredClone(initial));
  reads2[1].resolve(structuredClone(initial));
  await settle();
  reads2[0].reject(Object.assign(new Error('HTTP 503'), { status: 503 }));
  await settle();
  assert.equal(h.document.activeElement, ok7);
  assert.equal(ok7.disabled, false);
  assert.equal(ok7.getAttribute('aria-disabled'), null);
  assert.equal(deny8.disabled, false);
  ok7.click();
  assert.ok(h.card('Asked 7').querySelector('.je-ls-confirm'), 'Approve works again once unlocked');
});

test('hover styling keeps the enabled red Approve button red and suppresses hover on locked buttons', async t => {
  const initial = list({
    admin: true, actions: true, graceDays: 0, source: 'one',
    items: [{ id: A, name: 'Jailer 2', type: 'Movie', year: 2026, deleteAt: Date.now() + 5 * DAY }],
    requests: [pending(7, 'Asked 7'), pending(8, 'Asked 8')],
  });
  const h = await setupLiveAdmin(t, initial);
  h.card('Asked 7').querySelector('.approve').click();
  const sheet = h.document.getElementById('je-leavingsoon-styles').sheet;
  const weight = sel => {
    const flat = sel.replace(/:not\(([^)]+)\)/g, '$1');
    return (flat.match(/#[\w-]+/g) || []).length * 10000
      + (flat.match(/\.[\w-]+|\[[^\]]+\]|:(?!:)[a-z-]+/g) || []).length * 100;
  };
  /** Winning background value for `el` from `#je-leavingsoon-styles` when `hovered` is true or false. */
  const bg = (el, hovered) => {
    let best = -1, value = '';
    for (const rule of sheet.cssRules) {
      const prop = rule.style?.getPropertyValue('background-color') || rule.style?.getPropertyValue('background');
      if (!prop || !rule.selectorText) continue;
      for (const raw of rule.selectorText.split(',')) {
        const sel = raw.trim();
        if (sel.includes(':focus-visible') || (!hovered && sel.includes(':hover'))) continue;
        const probe = sel.replaceAll(':hover', '');
        if (!probe || !el.matches(probe)) continue;
        const w = weight(sel);
        if (w >= best) { best = w; value = prop; }
      }
    }
    return value;
  };
  const danger = h.card('Asked 7').querySelector('.je-ls-btn.danger');
  const cancel = h.card('Asked 7').querySelector('.je-ls-confirm .je-ls-btn:not(.danger)');
  const activePill = h.$('.je-ls-pill.active');
  const keep = h.card('Jailer 2').querySelector('.keep');
  const deny = h.card('Asked 8').querySelector('.deny');
  const date = h.card('Jailer 2').querySelector('.date');

  // Enabled buttons: red Approve stays red under hover; Cancel and icon buttons get their hover fill; active pill stays active.
  assert.equal(bg(danger, true), bg(danger, false), 'enabled red Approve button stays red on hover');
  assert.notEqual(bg(cancel, true), bg(cancel, false), 'enabled Cancel still hovers');
  assert.equal(bg(activePill, true), bg(activePill, false));
  assert.equal(bg(keep, true), '#2e9d4f');
  assert.equal(bg(deny, true), '#d03a3a');
  assert.equal(bg(date, true), 'var(--je-ls-accent, #00a4dc)');

  // Locked buttons (both HTML disabled and focused aria-disabled="true") show no hover change.
  const late = deferred();
  h.setAnswer(() => late.promise);
  keep.focus();
  h.change({ answers: true });
  await settle();
  assert.equal(bg(keep, true), bg(keep, false), 'focused aria-disabled Keep shows no hover fill');
  assert.equal(bg(deny, true), bg(deny, false), 'disabled Deny shows no hover fill');
  assert.equal(bg(date, true), bg(date, false), 'disabled Change date shows no hover fill');
  assert.equal(bg(danger, true), bg(danger, false), 'disabled red Approve shows no hover change');
  late.resolve(structuredClone(initial));
  await settle();
});

test('a setting change while the Leaving Soon page is closed clears the previous source overview before the next opening', async t => {
  const { live, change } = liveFixture();
  let listData = list({ admin: true, actions: true, source: 'one', items: [] });
  let overviewAnswer = () => ({ problems: [], held: [{ kind: 'candidate', title: 'Old Held Title', state: 'blocked', reasons: [] }], removed: [] });
  const h = setup(t, listData, { live, config: { MaintainerrActionsAvailable: true } });
  const ajax = h.window.ApiClient.ajax;
  h.window.ApiClient.ajax = async opts => {
    const path = new URL(opts.url).pathname.replace('/JellyfinEnhanced/', '');
    if (path === 'leaving-soon/list') return structuredClone(listData);
    if (path === 'reclaimerr/overview') return await overviewAnswer();
    return ajax(opts);
  };
  h.JE.leavingSoonPage.renderForCustomTab(h.$('#host'));
  await settle();
  assert.match(h.$('#host').textContent, /Old Held Title/);

  // Close the page (disconnect its host), then change the Reclaimerr source while closed.
  h.$('#host').remove();
  listData = list({ provider: 'reclaimerr', admin: true, actions: true, source: 'two', items: [] });
  const pendingOverview = deferred();
  overviewAnswer = () => pendingOverview.promise;
  change({ answers: true });
  await settle();

  // Reopen the page into a new host: the old Reclaimerr's overview must not be painted while the new overview loads.
  const host2 = h.document.createElement('div');
  h.document.body.append(host2);
  h.JE.leavingSoonPage.renderForCustomTab(host2);
  await settle();
  assert.doesNotMatch(host2.textContent, /Old Held Title/);
  pendingOverview.resolve({ problems: [], held: [], removed: [] });
  await settle();
});

test('Keep and Change date name the title and keep to the tool the list came from', async t => {
  const h = setup(t, list({ provider: 'reclaimerr', admin: true, actions: true, items: [
    { id: A, name: 'Show', detail: 'Season 2', type: 'Season', year: 2010, deleteAt: Date.now() + DAY },
    { id: B, name: 'Film', type: 'Movie', year: 2019, deleteAt: Date.now() + DAY, versionOnly: true },
  ] })), windows = [];
  let tool;
  h.JE.removalMenu = { act: (...args) => { tool = args[4]; }, postpone: (id, about) => { windows.push([id, about.Name, about.Tool]); } };
  h.JE.leavingSoonPage.renderForCustomTab(h.$('#host'));
  await h.settle();
  h.JE.pluginConfig.LeavingSoonProvider = 'maintainerr';
  for (const date of h.$$('.je-ls-icon-btn.date')) date.click();
  assert.deepEqual(windows, [[A, 'Show (2010) · Season 2', 'reclaimerr'], [B, 'Film (2019) · leavingsoon_one_version', 'reclaimerr']]);
  h.$('.je-ls-icon-btn.keep').click();
  await h.settle();
  assert.equal(tool, 'reclaimerr');
});

test('an answer without a list of titles is a failed read: the last list stays, with the notice, and never says that nothing is leaving', async t => {
  const h = setup(t, list());
  h.JE.leavingSoonPage.renderForCustomTab(h.$('#host'));
  await h.settle();
  for (const answer of [{ error: 'unavailable' }, null]) {
    h.window.ApiClient.ajax = async () => answer;
    h.window.dispatchEvent(new h.window.CustomEvent('je-leaving-soon-changed'));
    await h.settle();
    assert.deepEqual(h.$$('.je-ls-name').map(e => e.textContent), ['Jailer 2', 'Sherlock', 'Old Show'], `the page says: ${h.$('.je-ls-empty')?.textContent}`);
    assert.equal(h.$('.je-not-updated').textContent, 'leavingsoon_unavailable');
  }
});

test('Keep and the date change are offered for what the removal tools take: a film, a show or a season, not a single episode', async t => {
  for (const provider of ['maintainerr', 'reclaimerr']) {
    const h = setup(t, list({ provider, admin: true, actions: true, items: ['Movie', 'Series', 'Season', 'Episode'].map((type, i) => ({ id: String(i).repeat(32), name: type, type, deleteAt: Date.now() + DAY })) }));
    h.JE.leavingSoonPage.renderForCustomTab(h.$('#host'));
    await h.settle();
    assert.deepEqual(h.$$('.je-ls-card').filter(card => card.querySelector('.je-ls-icon-btn')).map(card => card.querySelector('.je-ls-name').textContent), ['Movie', 'Series', 'Season'], provider);
  }
});
