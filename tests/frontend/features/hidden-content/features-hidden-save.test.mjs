import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHarness, plain } from '../../helpers/harness.mjs';

// hidden-content.json is saved whole. These tests drive the real data, save, dialog and filter
// modules against a fake server that keeps the stored list, so what a save writes is observable.
// Upstream's tests/frontend/features/features-hidden-save.test.mjs (n00bcodr/Jellyfin-Enhanced 7649dda9), run against
// this tree's built modules. One difference, marked where it is: an edit refused because the list is not loaded
// throws here (after the same message), where upstream's returns false.

/** Manual clock for the debounce and retry timers. */
function clock() {
  let now = 0, next = 0;
  const timers = new Map();
  return {
    setTimeout: (fn, ms = 0) => { const id = ++next; timers.set(id, { at: now + ms, fn }); return id; },
    clearTimeout: id => { timers.delete(id); },
    /** Runs every timer due within `ms`, letting the requests each one starts settle. */
    async advance(ms) {
      const end = now + ms;
      for (;;) {
        await settle();
        const [id, timer] = [...timers].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0] || [];
        if (!timer) break;
        timers.delete(id); now = timer.at; timer.fn();
      }
      now = end;
      await settle();
    }
  };
}
async function settle() { for (let i = 0; i < 20; i++) await new Promise(resolve => setImmediate(resolve)); }

/**
 * The plugin's hidden-content routes over one stored list. `failGets`/`failPosts` count down failures. `damaged` is what
 * can still be read of a stored file that is damaged: it is refused until somebody starts it anew.
 */
function server(initial) {
  const state = { stored: plain(initial), requests: [], failGets: 0, failPosts: 0, damaged: null };
  // Jellyfin's ApiClient hands out the whole answer when the server refuses.
  const refused = (status, body) => { throw { status, json: async () => plain(body) }; };
  state.ajax = async request => {
    const url = new URL(request.url);
    state.requests.push({ type: request.type, path: url.pathname, data: request.data });
    if (url.pathname === '/JellyfinEnhanced/user-settings/user-a/hidden-content.json') {
      if (request.type === 'GET') {
        if (state.failGets > 0) { state.failGets--; throw Object.assign(new Error('read failed'), { status: 500 }); }
        if (state.damaged) refused(500, { damaged: true, readable: state.damaged });
        return plain(state.stored);
      }
      const { StartAnew: anew, ...sent } = JSON.parse(request.data);
      if (state.damaged && !anew) refused(503, { damaged: true });
      if (anew) { state.stored = state.damaged ?? state.stored; state.damaged = null; return { success: true }; }
      if (state.failPosts > 0) { state.failPosts--; throw Object.assign(new Error('write failed'), { status: 500 }); }
      state.stored = sent;
      return { success: true };
    }
    throw new Error(`Unexpected request ${request.type} ${url.pathname}`);
  };
  state.posts = () => state.requests.filter(r => r.type === 'POST');
  return state;
}

/** Real hidden-content modules with the given boot-time list (null = it failed to load). */
export function setup(t, { loadedList = { items: {}, settings: {} }, stored = loadedList ?? { items: {}, settings: {} }, html = '' } = {}) {
  const timers = clock(), api = server(stored), toasts = [];
  let epoch = 0; const handlers = new Map();
  const h = createHarness({ html, apiClient: { ajax: request => api.ajax(request) },
    globals: { requestAnimationFrame: fn => fn(), setTimeout: timers.setTimeout, clearTimeout: timers.clearTimeout },
    JE: { userConfig: { hiddenContent: loadedList && plain(loadedList) }, t: key => key, toast: message => toasts.push(message),
      session: { getEpoch: () => epoch, isCurrent: e => e === epoch, onUserChange: (key, fn) => handlers.set(key, fn), userScopedKey: key => `${key}:user-a` } } });
  t.after(() => h.close());
  // Every confirmation is skipped, as after "Don't ask again for 15 minutes".
  h.window.localStorage.setItem('je_hide_confirm_suppressed_until:user-a', new Date(Date.now() + 3600000).toISOString());
  for (const name of ['data', 'save', 'dialogs', 'filter']) h.load(`enhanced/hiddencontent/hidden-content-${name}.js`);
  const hc = h.JE.internals.hiddenContent;
  hc.resetFromUserConfig();
  return { ...h, hc, api, timers, toasts,
    switchUser() { epoch++; h.JE.userConfig = { hiddenContent: { items: {}, settings: {} } }; for (const fn of handlers.values()) fn({ userId: 'next' }); } };
}

const item = id => ({ itemId: id, name: `Title ${id}`, type: 'Movie', hideScope: 'global' });
const list = (...ids) => ({ items: Object.fromEntries(ids.map(id => [id, item(id)])), settings: { filterSearch: true } });

test('a hidden list that failed to load is not saved over the stored one', async t => {
  const h = setup(t, { loadedList: null, stored: list('a', 'b', 'c') });
  h.api.failGets = Infinity;
  assert.equal(h.hc.getHiddenCount(), 0, 'nothing shows as hidden');

  // This tree's edits throw when refused (upstream's return false); the message is the same.
  assert.throws(() => h.hc.hideItem(item('new')), /unavailable/);
  assert.throws(() => h.hc.updateSettings({ filterLibrary: false }), /unavailable/);
  assert.throws(() => h.hc.unhideAll(), /unavailable/);
  let hidden = false;
  h.hc.confirmAndHide(item('other'), () => { hidden = true; });
  await h.timers.advance(30000);

  assert.deepEqual(h.api.stored, list('a', 'b', 'c'));
  assert.equal(h.api.posts().length, 0);
  assert.equal(hidden, false);
  assert.equal(h.document.querySelector('.je-hide-confirm-overlay'), null, 'nothing is asked');
  assert.equal(h.hc.getHiddenCount(), 0);
  assert.ok(h.toasts.length >= 1 && h.toasts.every(message => message === 'hidden_content_not_loaded_retry'), h.toasts.join());
});

test('a change refused because the list is not there asks for the list, so trying again works', async t => {
  const h = setup(t, { loadedList: null, stored: list('a', 'b') });
  assert.throws(() => h.hc.hideItem(item('new')), /unavailable/);
  assert.throws(() => h.hc.hideItem(item('new')), /unavailable/);
  await h.timers.advance(0);
  assert.equal(h.api.requests.filter(request => request.type === 'GET').length, 1, 'asked for once');
  assert.equal(h.hc.getHiddenCount(), 2);
  h.hc.hideItem(item('new'));
  await h.timers.advance(30000);
  assert.deepEqual(Object.keys(h.api.stored.items), ['a', 'b', 'new']);
});

test('what can still be read of a damaged list stays hidden; the person is told, and nothing is saved over it', async t => {
  const h = setup(t, { loadedList: null, stored: list('a', 'b') });
  h.api.damaged = list('a');
  h.document.dispatchEvent(new h.window.Event('je:user-data-loaded'));
  await h.timers.advance(0);
  assert.deepEqual([h.hc.isHidden('a'), h.hc.shouldFilterSurface('search'), h.hc.isLoadOk(), h.toasts], [true, true, false, ['hidden_content_damaged']]);
  let drawn = 0; h.window.addEventListener('je-hidden-content-changed', () => { drawn++; });
  assert.equal(await h.hc.refresh(), false);
  assert.deepEqual([drawn, h.toasts.length], [0, 1], 'the same answer again is no news');
  for (const change of [() => h.hc.hideItem(item('new')), () => h.hc.unhideItem('a'), () => h.hc.updateSettings({ filterSearch: false })]) {
    h.toasts.length = 0;
    assert.throws(change, /unavailable/);
    await h.timers.advance(0);
    assert.deepEqual(h.toasts, ['hidden_content_damaged'], 'trying again is no help');
  }
  assert.deepEqual([h.hc.isHidden('a'), h.api.posts().length], [true, 0]);

  assert.equal(await h.hc.startAnew(), true);
  assert.deepEqual([Object.keys(h.api.stored.items), h.hc.isLoadOk(), h.hc.isDamaged()], [['a'], true, false]);
  h.hc.hideItem(item('new'));
  await h.timers.advance(1000);
  assert.deepEqual(Object.keys(h.api.stored.items), ['a', 'new']);
});

test('a list that gets damaged while the page is open goes on hiding what it hid, and a change is not sent again and again', async t => {
  const h = setup(t, { loadedList: list('a') });
  h.api.damaged = { items: {}, settings: {} };
  h.expectConsoleError(/save not possible/);
  h.hc.hideItem(item('b'));
  await h.timers.advance(60000);
  assert.deepEqual(h.toasts.filter(message => /damaged|not_saved/.test(message)), ['hidden_content_damaged']);
  assert.deepEqual([h.hc.isHidden('a'), h.hc.isHidden('b'), h.hc.isDamaged(), h.api.requests.length], [true, true, true, 1]);
});

test('a list that could not be started anew stays as it is', async t => {
  const h = setup(t, { loadedList: null });
  h.api.damaged = list('a');
  h.document.dispatchEvent(new h.window.Event('je:user-data-loaded'));
  await h.timers.advance(0);
  const { ajax } = h.api;
  h.api.ajax = request => request.type === 'POST' ? Promise.reject({ status: 500, json: async () => ({}) }) : ajax(request);
  assert.equal(await h.hc.startAnew(), false);
  assert.deepEqual([h.hc.isHidden('a'), h.hc.isDamaged(), h.hc.isLoadOk()], [true, true, false]);
});

test("another person's page does not take over that a list is damaged", async t => {
  const h = setup(t, { loadedList: null });
  h.api.damaged = list('a');
  h.document.dispatchEvent(new h.window.Event('je:user-data-loaded'));
  await h.timers.advance(0);
  h.switchUser();
  h.document.dispatchEvent(new h.window.Event('je:user-data-loaded'));
  assert.deepEqual([h.hc.isHidden('a'), h.hc.isDamaged(), h.hc.isLoadOk()], [false, false, true]);
});

test("an administrator's request about another user's list that the server never answers counts as failed", async t => {
  const h = setup(t), answers = {};
  h.api.ajax = () => new Promise(() => {});
  for (const [what, call] of Object.entries({ unhide: h.hc.adminUnhideForUser('user-b', ['a']), hide: h.hc.adminHideForUser('user-b', [item('a')]), read: h.hc.fetchUserHiddenItemsForAdmin('user-b'), users: h.hc.fetchHiddenContentUsers() })) {
    void call.then(answer => { answers[what] = answer; });
  }
  await h.timers.advance(29000);
  assert.deepEqual(answers, {});
  await h.timers.advance(1000);
  assert.deepEqual(answers, { unhide: false, hide: false, read: null, users: null }, 'the page then says so and draws its list again');
});

for (const loaded of [false, true]) test(`a settings panel switch ${loaded ? 'saves its change' : 'goes back when the change is refused'} (${loaded ? 'list loaded' : 'list not loaded'})`, async t => {
  const switches = { hiddenContentEnabledToggle: true, hiddenShowHideButtons: true, hiddenShowButtonLibrary: false, hiddenFilterSearch: false, hiddenShowConfirmation: true, hiddenExperimentalCollections: false };
  const html = Object.entries(switches).map(([id, on]) => `<input type="checkbox" id="${id}"${on ? ' checked' : ''}>`).join('');
  const h = setup(t, { loadedList: loaded ? list('a') : null, stored: list('a'), html });
  const calls = [];
  h.JE.hiddenContent = { updateSettings: h.hc.updateSettings, getSettings: h.hc.getSettings,
    addLibraryHideButtons: () => calls.push('add'), removeLibraryHideButtons: () => calls.push('remove'), clearConfirmationSuppression: h.hc.clearConfirmationSuppression };
  const suppressed = () => h.window.localStorage.getItem('je_hide_confirm_suppressed_until:user-a') !== null;
  assert.equal(suppressed(), true);
  h.load('enhanced/settingspanel/ui-panel-hidden-content.js');
  h.JE.internals.enhancedUi.wireHiddenContentListeners({ resetAutoCloseTimer() {}, closePanel() {} });

  for (const id of Object.keys(switches)) h.document.getElementById(id).click();
  await h.timers.advance(1000);

  for (const [id, on] of Object.entries(switches)) assert.equal(h.document.getElementById(id).checked, loaded ? !on : on, id);
  if (loaded) {
    assert.equal(h.api.stored.settings.filterSearch, true);
    assert.equal(h.api.stored.settings.enabled, false);
    // Turning the confirmation off and on again also ends the "Don't ask again for 15 minutes".
    assert.equal(suppressed(), false);
  } else {
    assert.deepEqual(h.api.stored, list('a'));
    assert.deepEqual(calls, [], 'no hide buttons added or removed');
    assert.equal(suppressed(), true);
    assert.ok(h.toasts.length >= 1 && h.toasts.every(message => message === 'hidden_content_not_loaded_retry'), h.toasts.join());
  }
});

test('the Hidden Content switches of an open panel follow what another tab stores, but not under a press that is not stored yet', async t => {
  const ids = ['hiddenContentEnabledToggle', 'hiddenShowButtonLibrary', 'hiddenFilterSearch', 'hiddenShowConfirmation', 'hiddenExperimentalCollections'];
  const h = setup(t, { loadedList: list('a'), stored: list('a'), html: ids.map(id => `<input type="checkbox" id="${id}">`).join('') + '<button id="manageHiddenContentBtn"></button>' });
  const closers = [], boxes = ids.map(id => h.document.getElementById(id)), shown = () => boxes.map(box => box.checked);
  h.JE.hiddenContent = { ...h.hc, addLibraryHideButtons() {}, removeLibraryHideButtons() {} };
  h.load('enhanced/settingspanel/ui-panel-hidden-content.js');
  const other = settings => h.hc.takeStored({ ...list('a', 'b'), settings });
  // As the panel draws them.
  const { enabled, showButtonLibrary, filterSearch, showHideConfirmation, experimentalHideCollections } = h.hc.getSettings();
  [enabled, showButtonLibrary, filterSearch, showHideConfirmation, experimentalHideCollections].forEach((on, i) => { boxes[i].checked = on; });
  h.JE.internals.enhancedUi.wireHiddenContentListeners({ resetAutoCloseTimer() {}, closePanel() {}, onClose: fn => closers.push(fn) });
  other({ enabled: true, showButtonLibrary: true, filterSearch: false, showHideConfirmation: false, experimentalHideCollections: true });
  assert.deepEqual(shown(), [true, true, false, false, true]);
  assert.match(h.document.getElementById('manageHiddenContentBtn').textContent, /\(2\)/, 'and says how many titles are hidden by now');
  boxes[2].click();
  other({ enabled: false, showButtonLibrary: false, filterSearch: false, showHideConfirmation: true, experimentalHideCollections: false });
  assert.deepEqual(shown(), [false, false, true, true, false], 'the press is not stored yet');
  await h.timers.advance(1000);
  assert.equal(h.api.stored.settings.filterSearch, true);
  other({ enabled: true, showButtonLibrary: false, filterSearch: false, showHideConfirmation: true, experimentalHideCollections: false });
  assert.deepEqual(shown(), [true, false, false, true, false]);
  for (const close of closers) close();
  other({ enabled: false });
  assert.equal(boxes[0].checked, true, 'nothing listens for a panel that was taken down');
});

test('the Hidden Content switches of an open panel show what is stored once a list that was missing arrives', async t => {
  const names = { hiddenContentEnabledToggle: 'enabled', hiddenShowButtonLibrary: 'showButtonLibrary', hiddenFilterSearch: 'filterSearch' };
  const stored = { ...list('a'), settings: { enabled: true, showButtonLibrary: true, filterSearch: false } };
  const h = setup(t, { loadedList: null, stored, html: Object.keys(names).map(id => `<input type="checkbox" id="${id}">`).join('') });
  h.JE.hiddenContent = { ...h.hc, addLibraryHideButtons() {}, removeLibraryHideButtons() {} };
  h.load('enhanced/settingspanel/ui-panel-hidden-content.js');
  const box = id => h.document.getElementById(id), shown = () => Object.fromEntries(Object.entries(names).map(([id, name]) => [name, box(id).checked]));
  // As the panel draws them: nothing is known yet.
  for (const [id, name] of Object.entries(names)) box(id).checked = h.hc.getSettings()[name] === true;
  assert.notDeepEqual(shown(), stored.settings);
  h.JE.internals.enhancedUi.wireHiddenContentListeners({ resetAutoCloseTimer() {}, closePanel() {} });
  // Refused, and it asks for the list.
  box('hiddenFilterSearch').click();
  await h.timers.advance(1000);
  assert.equal(h.hc.isLoadOk(), true);
  assert.deepEqual(shown(), stored.settings);
  box('hiddenFilterSearch').click();
  await h.timers.advance(1000);
  assert.equal(h.api.stored.settings.filterSearch, true, 'the next press turns it on');
});

test('a list that loads later becomes writable', async t => {
  const h = setup(t, { loadedList: null, stored: list('a') });
  assert.equal(await h.hc.refresh(), true);
  h.hc.hideItem(item('b'));
  await h.timers.advance(1000);
  assert.deepEqual(Object.keys(h.api.stored.items).sort(), ['a', 'b']);
});

test('a loaded list, empty or not, is writable', async t => {
  for (const loadedList of [{ items: {}, settings: {} }, list('a')]) {
    const h = setup(t, { loadedList });
    h.hc.hideItem(item('b'));
    await h.timers.advance(1000);
    assert.equal(h.api.posts().length, 1);
    assert.ok(h.api.stored.items.b);
    assert.equal(h.toasts.length, 0);
  }
});

test('between a user switch and the incoming list loading, nothing is saved', async t => {
  const h = setup(t, { loadedList: list('a') });
  h.switchUser();
  assert.throws(() => h.hc.hideItem(item('b')), /unavailable/); // upstream's returns false
  await h.timers.advance(30000);
  assert.deepEqual(h.api.stored, list('a'));
  assert.equal(h.api.posts().length, 0);
});

// Every save writes the whole list. It must carry only this session's changes onto the list as stored now:
// other devices, an administrator and the server itself write the same file while a tab stays open.
const keys = doc => Object.keys(doc.items).sort();

test('a hide on another device is kept when this tab saves', async t => {
  const h = setup(t, { loadedList: list('a') });
  h.api.stored.items.b = item('b'); // the phone, after this tab loaded
  h.hc.hideItem(item('c'));
  await h.timers.advance(1000);
  assert.deepEqual(keys(h.api.stored), ['a', 'b', 'c']);
  assert.equal(h.hc.isHidden('b'), true, 'the tab now shows what the save read');
});

test('an unhide on another device is not undone when this tab saves', async t => {
  const h = setup(t, { loadedList: list('a', 'b') });
  delete h.api.stored.items.b;
  h.hc.hideItem(item('c'));
  await h.timers.advance(1000);
  assert.deepEqual(keys(h.api.stored), ['a', 'c']);
  assert.equal(h.hc.isHidden('b'), false);
});

test("an administrator's hides and unhides for the user survive the user's next change", async t => {
  const h = setup(t, { loadedList: list('a', 'b') });
  // "Add items" and "Unhide" for this user from the administrator's Hidden Content page (server read-modify-write).
  h.api.stored.items.admin = { ...item('admin'), hiddenAt: '2026-01-01T00:00:00.000Z' };
  delete h.api.stored.items.a;
  h.hc.updateSettings({ filterLibrary: false });
  await h.timers.advance(1000);
  assert.deepEqual(keys(h.api.stored), ['admin', 'b']);
  assert.equal(h.api.stored.settings.filterLibrary, false);
  assert.equal(h.api.stored.settings.filterSearch, true);
});

test('a setting changed elsewhere is kept; this tab writes only the settings it changed', async t => {
  const h = setup(t, { loadedList: list('a') });
  h.api.stored.settings.filterCalendar = false;
  h.hc.updateSettings({ filterSearch: false });
  await h.timers.advance(1000);
  assert.deepEqual(h.api.stored.settings, { filterSearch: false, filterCalendar: false });
});

test('unhiding an item this tab knew removes it; items added elsewhere stay', async t => {
  const h = setup(t, { loadedList: list('a', 'b') });
  h.api.stored.items.c = item('c');
  h.hc.unhideItem('a');
  await h.timers.advance(1000);
  assert.deepEqual(keys(h.api.stored), ['b', 'c']);
  h.hc.unhideAll();
  await h.timers.advance(1000);
  assert.deepEqual(keys(h.api.stored), [], 'Unhide All clears what the tab shows, which now includes c');
});

/** Answers the next request of this type (the read as of now, or the write) only when released. */
function holdNext(h, type = 'GET') {
  let answer, deliver;
  const ajax = h.api.ajax;
  h.api.ajax = request => {
    if (request.type !== type || answer) return ajax(request);
    answer = ajax(request);
    return new Promise(resolve => { deliver = resolve; });
  };
  return () => deliver(answer);
}

for (const step of ['GET', 'POST']) test(`a change made while a save's ${step === 'GET' ? 'read' : 'write'} is in flight is kept and saved`, async t => {
  const h = setup(t, { loadedList: list('a') });
  const release = holdNext(h, step);
  h.hc.hideItem(item('b'));
  await h.timers.advance(500); // the save has started
  h.hc.hideItem(item('c'));
  release();
  await h.timers.advance(2000);
  assert.deepEqual(keys(h.api.stored), ['a', 'b', 'c']);
  for (const id of ['a', 'b', 'c']) assert.equal(h.hc.isHidden(id), true, id);
});

test('a save whose read fails writes nothing and retries onto the list stored then', async t => {
  const h = setup(t, { loadedList: list('a') });
  h.api.failGets = 1;
  h.hc.hideItem(item('b'));
  await h.timers.advance(600);
  assert.equal(h.api.posts().length, 0);
  h.api.stored.items.c = item('c');
  await h.timers.advance(2000);
  assert.deepEqual(keys(h.api.stored), ['a', 'b', 'c']);
});

test('a hidden list that is too large to be saved says why at once and goes out again with the next change', async t => {
  const h = setup(t, { loadedList: list('a') }), ajax = h.api.ajax;
  let tooLarge = true;
  h.api.ajax = request => tooLarge && request.type === 'POST' ? Promise.reject(Object.assign(new Error('too large'), { status: 413 })) : ajax(request);
  h.expectConsoleError(/save not possible/);
  h.hc.hideItem(item('b'));
  await h.timers.advance(0);
  assert.deepEqual(h.toasts.filter(message => /large|not_saved/.test(message)), ['save_too_large']);
  tooLarge = false;
  await h.timers.advance(60000);
  assert.deepEqual(h.api.stored, list('a'), 'the same list is not sent again by itself');
  h.hc.hideItem(item('c'));
  await h.timers.advance(1000);
  assert.deepEqual(Object.keys(h.api.stored.items).sort(), ['a', 'b', 'c']);
});

test('a change undone before it is saved writes nothing', async t => {
  const h = setup(t, { loadedList: list('a') });
  h.hc.hideItem(item('b'));
  h.hc.unhideItem('b');
  await h.timers.advance(1000);
  assert.equal(h.api.posts().length, 0);
  assert.deepEqual(h.api.stored, list('a'));
});

/** Continue Watching removal through the real remove-home module and the server's scoped write. */
function withContinueWatching(h, { answerEntry = false } = {}) {
  h.load('enhanced/homeremoval/features-remove-home.js');
  h.JE.hiddenContent = { flushPendingSave: h.hc.flushPendingSave, markScopedHidden: h.hc.markScopedHidden };
  const ajax = h.api.ajax;
  h.api.ajax = async request => {
    const match = /\/JellyfinEnhanced\/(?:continue-watching|next-up)\/hide\/(\w+)$/.exec(new URL(request.url).pathname);
    if (!match) return ajax(request);
    h.api.requests.push({ type: request.type, path: match[0] });
    // As the server does: a read-modify-write that stores the entry under the dashed id.
    const n = match[1], dashed = `${n.slice(0, 8)}-${n.slice(8, 12)}-${n.slice(12, 16)}-${n.slice(16, 20)}-${n.slice(20)}`;
    h.api.stored.items[dashed] = { itemId: dashed, name: 'Episode', type: 'Episode', hideScope: 'continuewatching', hiddenAt: '2026-11-13T00:00:00.0000000Z' };
    if (answerEntry) {
      // The route's answer, in the casing Jellyfin's serializer gives the entry.
      return { success: true, key: dashed, entry: { ItemId: dashed, Name: 'Episode', Type: 'Episode', TmdbId: '', HiddenAt: '2026-11-13T00:00:00.0000000Z',
        PosterPath: '', SeriesId: 'show', SeriesName: 'Show', SeasonNumber: 2, EpisodeNumber: 5, HideScope: 'continuewatching' } };
    }
    return { success: true };
  };
  return h.JE.internals.features.removeFromHomeSurface;
}
const episode = '0123456789abcdef0123456789abcdef', episodeDashed = '01234567-89ab-cdef-0123-456789abcdef';

test('a Continue Watching hide the server dropped on playback is not written back by the next save', async t => {
  const h = setup(t, { loadedList: list('a') });
  const remove = withContinueWatching(h);
  assert.equal(await remove(episode, 'continuewatching'), true);
  assert.equal(h.hc.isHiddenOnSurface(episode, 'continuewatching'), true);
  delete h.api.stored.items[episodeDashed]; // the user resumed it: the playback consumer dropped the hide
  h.hc.hideItem(item('b'));
  await h.timers.advance(1000);
  assert.deepEqual(keys(h.api.stored), ['a', 'b']);
  assert.equal(h.hc.isHiddenOnSurface(episode, 'continuewatching'), false, 'the tab shows it in Continue Watching again');
});

test('a Continue Watching hide the server dropped is not written back when the clock moves while it is recorded', async t => {
  const h = setup(t, { loadedList: list('a') });
  const remove = withContinueWatching(h), RealDate = h.window.Date;
  let reads = 0;
  // Every read of the time is a millisecond later than the one before it.
  h.window.Date = class extends RealDate { constructor(...args) { if (args.length) super(...args); else super(RealDate.UTC(2026, 0, 1) + ++reads); } };
  assert.equal(await remove(episode, 'continuewatching'), true);
  delete h.api.stored.items[episodeDashed];
  h.hc.hideItem(item('b'));
  await h.timers.advance(1000);
  assert.deepEqual(keys(h.api.stored), ['a', 'b']);
});

test('an item just removed from Continue Watching is listed with its name, type and series', async t => {
  const h = setup(t, { loadedList: list('a') });
  const remove = withContinueWatching(h, { answerEntry: true });
  assert.equal(await remove(episode, 'continuewatching'), true);
  const listed = plain(h.hc.getAllHiddenItems().find(entry => entry._key === episode));
  assert.deepEqual([listed.name, listed.type, listed.seriesName, listed.seasonNumber, listed.episodeNumber, listed.hideScope, listed.hiddenAt],
    ['Episode', 'Episode', 'Show', 2, 5, 'continuewatching', '2026-11-13T00:00:00.0000000Z']);
  await h.timers.advance(1000);
  assert.equal(h.api.posts().filter(r => r.path.includes('user-settings')).length, 0, 'the entry is the server\'s: nothing to save');
});

test('removing an item from Next Up keeps what its hidden entry already says', async t => {
  const own = { ...item(episode), name: 'My name', hideScope: 'continuewatching', posterPath: '/p.jpg', note: 'kept' };
  const h = setup(t, { loadedList: { items: { [episode]: own }, settings: {} } });
  const remove = withContinueWatching(h, { answerEntry: true });
  assert.equal(await remove(episode, 'nextup'), true);
  const listed = plain(h.hc.getHiddenData().items[episode]);
  assert.deepEqual([listed.name, listed.posterPath, listed.note, listed.seriesName, listed.hideScope], ['My name', '/p.jpg', 'kept', 'Show', 'homesections']);
});

test('adding back to Continue Watching right after removing it sticks', async t => {
  const h = setup(t, { loadedList: list('a') });
  const remove = withContinueWatching(h);
  assert.equal(await remove(episode, 'continuewatching'), true);
  h.hc.unhideItem(episode);
  await h.timers.advance(1000);
  assert.deepEqual(keys(h.api.stored), ['a']);
});

test('a save in flight when Continue Watching removal starts finishes first and keeps the entry', async t => {
  const h = setup(t, { loadedList: list('a') });
  const remove = withContinueWatching(h);
  const release = holdNext(h);
  h.hc.hideItem(item('b'));
  await h.timers.advance(500);
  const removed = remove(episode, 'continuewatching');
  await h.timers.advance(0);
  release();
  assert.equal(await removed, true);
  await h.timers.advance(2000);
  assert.deepEqual(keys(h.api.stored), [episodeDashed, 'a', 'b']);
});

for (const step of ['GET', 'POST']) test(`a save whose ${step === 'GET' ? 'read' : 'write'} never gets an answer gives up, so later saves and Continue Watching removal go ahead`, async t => {
  const h = setup(t, { loadedList: list('a') });
  const remove = withContinueWatching(h);
  holdNext(h, step); // never released
  h.hc.hideItem(item('b'));
  await h.timers.advance(500); // the save has started
  let removed = 'waiting';
  remove(episode, 'continuewatching').then(result => { removed = result; });
  await h.timers.advance(29000);
  assert.equal(removed, 'waiting', 'a removal waits for the save in flight');
  await h.timers.advance(1000); // 30 seconds without an answer
  assert.equal(removed, false, 'the removal is refused: that save may still land');
  assert.deepEqual(h.toasts, ['remove_continue_watching_error_api']);

  await h.timers.advance(1000); // the save's retry
  assert.deepEqual(keys(h.api.stored), ['a', 'b']);
  h.hc.hideItem(item('c'));
  await h.timers.advance(1000);
  assert.deepEqual(keys(h.api.stored), ['a', 'b', 'c']);
  assert.equal(await remove(episode, 'continuewatching'), true);
  assert.deepEqual(keys(h.api.stored), [episodeDashed, 'a', 'b', 'c']);
  assert.equal(h.toasts.length, 1);
});

test('a row-only hide made here does not replace a global hide another device stored for the same title', async t => {
  const h = setup(t, { loadedList: list('a') });
  h.api.stored.items[episodeDashed] = { ...item(episodeDashed), hideScope: 'global' };
  h.hc.hideItem({ ...item(episode), hideScope: 'nextup' });
  await h.timers.advance(1000);
  assert.deepEqual(keys(h.api.stored), [episodeDashed, episode, 'a']);
  assert.equal(h.api.stored.items[episodeDashed].hideScope, 'global');
});

// A Continue Watching removal is stored under the dashed id; a later hide from a card is stored under the
// undashed one. Both entries are listed, and each is removed on its own.
for (const [removed, kept] of [[episodeDashed, episode], [episode, episodeDashed]]) {
  const name = id => id === episode ? 'hide' : 'Continue Watching entry';
  test(`removing the ${name(removed)} keeps the separate ${name(kept)} of the same item`, async t => {
    const both = { items: { [episodeDashed]: { ...item(episodeDashed), hideScope: 'continuewatching' }, [episode]: item(episode) }, settings: {} };
    const h = setup(t, { loadedList: both, html: `<div class="card je-hidden" data-id="${episode}"></div>` });
    h.window.location.hash = '#/list?parentId=x';
    const removedOne = h.hc.unhideItem(removed);
    await h.timers.advance(1000);
    assert.deepEqual(keys(h.api.stored), [kept]);
    assert.equal(removedOne, true);
    assert.deepEqual(plain(h.hc.getAllHiddenItems().map(entry => entry._key)), [kept]);
    assert.equal(h.hc.isHidden(episode), kept === episode);
    assert.equal(h.document.querySelector('.card').classList.contains('je-hidden'), kept === episode, 'the card shows what is left');
  });
}

test('an unhide that matches no entry says so and writes nothing', async t => {
  const h = setup(t, { loadedList: list('a') });
  assert.equal(h.hc.unhideItem('missing'), false);
  await h.timers.advance(1000);
  assert.equal(h.api.posts().length, 0);
});

test('unhiding one entry leaves a separate TMDB entry for the same title alone', async t => {
  const h = setup(t, { loadedList: { items: { abc: item('abc'), 'tmdb-42': { ...item(''), tmdbId: '42', name: 'Seerr hide' } }, settings: {} } });
  h.hc.unhideItem('abc');
  await h.timers.advance(1000);
  assert.deepEqual(keys(h.api.stored), ['tmdb-42']);
});

// jellyfin-web dispatches a bubbling legacy `pagehide` on each view it leaves; only the page's own pagehide
// (not persisted in the back/forward cache) means the retry can never run.
for (const [label, hide, retried] of [
  ['a view jellyfin-web leaves', h => h.document.querySelector('#view').dispatchEvent(new h.window.CustomEvent('pagehide', { bubbles: true })), true],
  ['a back/forward cache hide', h => h.window.dispatchEvent(new h.window.PageTransitionEvent('pagehide', { persisted: true })), true],
  ['the page being unloaded', h => h.window.dispatchEvent(new h.window.PageTransitionEvent('pagehide', { persisted: false })), false],
]) test(`a save waiting to retry is ${retried ? 'still retried after' : 'dropped on'} the pagehide of ${label}`, async t => {
  const h = setup(t, { loadedList: list('a'), html: '<div id="view" class="page"></div>' });
  h.api.failPosts = 1;
  h.hc.hideItem(item('b'));
  await h.timers.advance(600);
  assert.equal(h.api.posts().length, 1, 'the first attempt failed');
  hide(h);
  await h.timers.advance(2000);
  assert.deepEqual(keys(h.api.stored), retried ? ['a', 'b'] : ['a']);
});

// Seerr cards used to pass the title HTML-escaped, and it was stored that way.
test('a name stored HTML-escaped reads as its title, and is not rewritten by other changes', async t => {
  const escaped = { itemId: '', tmdbId: '7', name: 'Tom &amp; Jerry&#039;s &lt;Show&gt; &quot;Live&quot; &amp;amp;', type: 'Series', hideScope: 'global' };
  const h = setup(t, { loadedList: { items: { 'tmdb-7': escaped }, settings: {} } });
  assert.equal(h.hc.getAllHiddenItems()[0].name, 'Tom & Jerry\'s <Show> "Live" &amp;');
  assert.equal(h.hc.filterCalendarEvents([{ title: 'Tom & Jerry\'s <Show> "Live" &amp;' }]).length, 0, 'the calendar matches the title');

  h.hc.hideItem(item('b'));
  await h.timers.advance(5000);
  assert.equal(h.api.stored.items['tmdb-7'].name, escaped.name, 'the stored text is left as it is');
  assert.equal(h.api.requests.filter(r => r.type === 'GET').length, 1, 'one save, no repeat');
  assert.equal(h.hc.getAllHiddenItems().find(i => i._key === 'tmdb-7').name, 'Tom & Jerry\'s <Show> "Live" &amp;');
});

// A change not saved yet (the save reads the list first) stays when the list is read again before it is saved.
test('a refresh keeps a change this tab has not saved yet', async t => {
  const h = setup(t, { loadedList: list('a') });
  h.api.stored.items.c = item('c'); // another device, after this tab loaded
  h.hc.hideItem(item('b'));
  assert.equal(await h.hc.refresh(), true);
  assert.equal(h.hc.isHidden('b'), true, 'the hide still shows');
  assert.equal(h.hc.isHidden('c'), true, 'and so does what the refresh read');
  await h.timers.advance(1000);
  assert.deepEqual(keys(h.api.stored), ['a', 'b', 'c']);
});

test('the hide confirmation closes on a TV remote Back key as well as Escape', async t => {
  for (const init of [{ key: 'Escape' }, { key: 'Unidentified', keyCode: 10009 }]) {
    const h = setup(t, { loadedList: list('a'), stored: list('a') });
    h.window.localStorage.removeItem('je_hide_confirm_suppressed_until:user-a');
    h.hc.confirmAndHide(item('other'), () => {});
    assert.ok(h.document.querySelector('.je-hide-confirm-overlay'), 'asked');
    h.load('core/ui-kit.js');
    const e = new h.window.KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });
    h.document.dispatchEvent(e);
    assert.equal(h.document.querySelector('.je-hide-confirm-overlay'), null, JSON.stringify(init));
    assert.equal(e.defaultPrevented, true);
  }
});

// The page may be left right after the "hidden" message: nothing can be sent safely then, so the save must be on its way.
test('a single hide is saved at once', async t => {
  const h = setup(t, { loadedList: list('a') });
  h.hc.hideItem(item('b'));
  await h.timers.advance(0);
  assert.deepEqual(Object.keys(h.api.stored.items), ['a', 'b']);
});

test('changes made in quick succession share one save after the first', async t => {
  const h = setup(t, { loadedList: list('a', 'b', 'c', 'd') });
  for (const id of ['a', 'b']) h.hc.unhideItem(id); // one step, as Unhide All for a show
  await h.timers.advance(0);
  assert.equal(h.api.posts().length, 1);
  for (const id of ['c', 'd', 'e']) { h.hc.hideItem(item(id)); await h.timers.advance(200); }
  assert.equal(h.api.posts().length, 1);
  await h.timers.advance(1000);
  assert.equal(h.api.posts().length, 2);
  assert.deepEqual(Object.keys(h.api.stored.items), ['c', 'd', 'e']);
  h.hc.unhideItem('e');
  await h.timers.advance(0);
  assert.equal(h.api.posts().length, 3);
});

test('saving a long list writes it as text once, for the request, and works out no spelling per entry', async t => {
  const stored = { Items: Object.fromEntries(Array.from({ length: 300 }, (_, n) => [`film${n}`, { ItemId: `film${n}`, Name: `Film ${n}`, Type: 'Movie', HideScope: 'global' }])), Settings: {} };
  const h = setup(t, { loadedList: stored });
  const texts = [], { JSON: json, String: { prototype: string } } = h.window, { stringify } = json, { toUpperCase } = string;
  let spelled = 0;
  json.stringify = (value, ...rest) => { const text = stringify(value, ...rest); if (text?.includes('Film 299')) texts.push(text); return text; };
  string.toUpperCase = function () { spelled++; return toUpperCase.call(this); };
  h.hc.hideItem(item('new'));
  await h.timers.advance(5000);
  assert.equal(h.api.posts().length, 1);
  assert.equal(Object.keys(h.api.stored.items).length, 301);
  assert.deepEqual(texts, [h.api.posts()[0].data]);
  assert.ok(spelled < 300, `${spelled} spellings worked out for 300 entries`);
});

test('an entry changed on another device during a save shows here, and unchanged ones keep their objects', async t => {
  const h = setup(t, { loadedList: list('a', 'b') });
  h.api.stored.items.a.hideScope = 'nextup';
  h.api.stored.items.c = item('c');
  h.hc.hideItem(item('new'));
  await h.timers.advance(5000);
  assert.deepEqual(Object.keys(plain(h.hc.getHiddenData().items)).sort(), ['a', 'b', 'c', 'new']);
  assert.equal(h.hc.getHiddenData().items.a.hideScope, 'nextup');
  assert.equal(h.hc.isHidden('c'), true);
  assert.equal(h.api.posts().length, 1, 'what came from the server is not sent back');
});

/**
 * The page's JE.live over the server's count of this user's saves; an answer carries it as ApiClient hands it out. `between`: what
 * others save after this page's look or read, and before its next save arrives. The server refuses a save that says it was made
 * from an older count.
 */
function counted(h, { others = () => {} } = {}) {
  const live = { count: 0, shown: 0, looks: 0, saved: [], between: null }, ajax = h.api.ajax;
  const stamp = () => `b,c.0,u.${live.count}`;
  h.api.ajax = async request => {
    if (request.type === 'POST') {
      live.between?.();
      const from = request.headers?.['X-JE-Live'];
      if (from && from !== stamp()) { h.api.requests.push({ type: 'refused' }); throw { status: 409, json: async () => ({ success: false }) }; }
    }
    const from = stamp(), body = await ajax(request);
    if (request.type !== 'POST') return request.dataType ? body : { headers: new Headers({ 'X-JE-Live': from }), json: async () => body };
    live.count++;
    others(live);
    return request.dataType ? body : { headers: new Headers({ 'X-JE-Live': stamp() }), json: async () => body };
  };
  h.JE.live = {
    wrote: save => save, seen() {},
    async unchanged(name) { assert.equal(name, 'hiddenContent'); live.looks++; return live.count === live.shown; },
    stamp: () => `b,c.0,u.${live.shown}`,
    saved(save) { live.saved.push(save); if (save.stamp === `b,c.0,u.${live.shown + 1}`) live.shown++; }
  };
  return live;
}
const kinds = h => h.api.requests.splice(0).map(request => request.type);

test('a list the server still has as this page knows it is not read again before it is saved', async t => {
  const escaped = { ...item('a'), name: 'Tom &amp; Jerry' };
  const h = setup(t, { loadedList: { ...list('a', 'b'), items: { a: escaped, b: item('b') } } }), live = counted(h);
  h.hc.hideItem(item('c'));
  await h.timers.advance(1000);
  assert.deepEqual(kinds(h), ['POST'], 'the list goes over the line once, not three times');
  assert.deepEqual([Object.keys(h.api.stored.items), h.api.stored.items.a.name], [['a', 'b', 'c'], 'Tom &amp; Jerry'], 'a name is stored as it was');
  assert.deepEqual(live.saved.map(({ document, onlyHides, written }) => [document, onlyHides, Object.keys(written.items)]), [['hiddenContent', true, ['a', 'b', 'c']]]);

  h.hc.unhideItem('b');
  await h.timers.advance(1000);
  h.hc.updateSettings({ filterLibrary: false });
  await h.timers.advance(1000);
  assert.deepEqual(kinds(h), ['POST', 'POST']);
  assert.deepEqual(live.saved.map(save => save.onlyHides), [true, false, false], 'these let titles come back');
  assert.deepEqual(plain(live.saved.at(-1).written), h.api.stored.items.a.name === 'Tom &amp; Jerry' && { ...h.api.stored, items: { ...h.api.stored.items, a: { ...escaped, name: 'Tom & Jerry' } } });
});

test('a save that changes nothing for the page leaves it the list it has drawn', async t => {
  const h = setup(t, { loadedList: list('a') });
  h.hc.hideItem(item('b'));
  const drawn = h.hc.getHiddenData();
  await h.timers.advance(1000);
  assert.equal(h.api.posts().length, 1);
  assert.equal(h.hc.getHiddenData(), drawn);
});

test('a save that ends after somebody else has signed in is not counted as one of theirs', async t => {
  const h = setup(t, { loadedList: list('a') }), live = counted(h), release = holdNext(h, 'POST');
  h.hc.hideItem(item('b'));
  await h.timers.advance(500);
  h.switchUser();
  release();
  await h.timers.advance(1000);
  assert.deepEqual([keys(h.api.stored), live.saved], [['a', 'b'], []]);
});

test('a list another device has changed since is read first, and its change is kept', async t => {
  const h = setup(t, { loadedList: list('a') }), live = counted(h);
  h.api.stored.items.other = item('other');
  live.count++;
  h.hc.hideItem(item('b'));
  await h.timers.advance(1000);
  assert.deepEqual(kinds(h), ['GET', 'POST']);
  assert.deepEqual(keys(h.api.stored), ['a', 'b', 'other']);
});

/** What another tab, another device or the server itself does to the stored list, `times` times, each right before a save of this page arrives. */
function meanwhile(h, live, change, times = 1) {
  live.between = () => { if (times-- > 0) { change(h.api.stored.items, times); live.count++; } };
}

for (const [how, read] of [['the list it knew to be the stored one', false], ['the list it had just read', true]])
  test(`two tabs hide a title in the same moment: neither is lost, although this one made its list from ${how}`, async t => {
    const h = setup(t, { loadedList: list('a') }), live = counted(h);
    if (read) live.count++;
    meanwhile(h, live, items => { items.other = item('other'); });
    h.hc.hideItem(item('b'));
    await h.timers.advance(400);
    assert.deepEqual(keys(h.api.stored), ['a', 'b', 'other']);
    assert.equal(h.hc.isHidden('other') && h.hc.isHidden('b'), true, 'and both are hidden here');
    assert.deepEqual(kinds(h), [...read ? ['GET'] : [], 'refused', 'GET', 'POST']);
    assert.deepEqual(h.toasts.filter(toast => /not_saved|damaged/.test(toast)), []);
  });

test('what another tab shows again while this one saves is not hidden again', async t => {
  const h = setup(t, { loadedList: list('a', 'other') }), live = counted(h);
  meanwhile(h, live, items => { delete items.other; });
  h.hc.hideItem(item('b'));
  await h.timers.advance(400);
  assert.deepEqual([keys(h.api.stored), h.hc.isHidden('other')], [['a', 'b'], false]);
});

test('a list that keeps changing is not asked for without end, and what was hidden here is saved with a retry', async t => {
  const h = setup(t, { loadedList: list('a') }), live = counted(h);
  meanwhile(h, live, (items, left) => { items[`other${left}`] = item(`other${left}`); }, 8);
  h.hc.hideItem(item('b'));
  await h.timers.advance(400);
  assert.equal(kinds(h).filter(kind => kind === 'refused').length, 5);
  assert.equal(h.hc.isHidden('b'), true);
  await h.timers.advance(2000);
  assert.deepEqual(keys(h.api.stored), ['a', 'b', ...Array.from({ length: 8 }, (_, i) => `other${i}`)]);
});

test('a server that does not say whether the list changed is given up on like any other request', async t => {
  const h = setup(t, { loadedList: list('a') }), live = counted(h), { unchanged } = h.JE.live;
  h.JE.live.unchanged = () => new Promise(() => {});
  h.hc.hideItem(item('b'));
  await h.timers.advance(29000);
  assert.deepEqual(kinds(h), []);
  h.JE.live.unchanged = unchanged;
  await h.timers.advance(3000);
  assert.deepEqual(keys(h.api.stored), ['a', 'b']);
  assert.equal(live.saved.length, 1);
});

test('after a removal from Continue Watching the page knows the list, but not how the server spells the entry: the next save reads it', async t => {
  const h = setup(t, { loadedList: list('a') }), remove = withContinueWatching(h), live = counted(h);
  assert.equal(await remove(episode, 'continuewatching'), true);
  assert.deepEqual(live.saved.map(({ stamp, onlyHides, written }) => [stamp, onlyHides, Object.keys(written.items)]), [['b,c.0,u.1', true, ['a', episode]]]);
  kinds(h);
  h.hc.hideItem(item('b'));
  await h.timers.advance(1000);
  h.hc.hideItem(item('c'));
  await h.timers.advance(1000);
  assert.deepEqual(kinds(h), ['GET', 'POST', 'POST']);
  assert.deepEqual(keys(h.api.stored), [episodeDashed, 'a', 'b', 'c']);
});
