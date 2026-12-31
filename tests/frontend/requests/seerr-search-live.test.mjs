// The search page and what Seerr's modules keep, while an administrator changes Seerr's settings (docs/rewrite/live.md).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHarness, deferred } from '../helpers/harness.mjs';
import { liveFixture } from '../helpers/live.mjs';
import { advance } from '../helpers/runtime/clock.mjs';

const film = (id, title = `Film ${id}`, more = {}) => ({ id, mediaType: 'movie', title, ...more });
const linked = { active: true, userFound: true, jellyseerrUserId: '1' }, away = { active: false, userFound: false, reason: 'unreachable' };
const html = '<div id="searchPage"><div class="searchFields"><div class="inputContainer"><input id="searchTextInput"></div></div><div class="alphaPicker"></div>'
  + '<div class="searchResults"><div class="verticalSection" id="movies"><div class="card" data-type="Movie"></div></div></div></div>';

/** The search page with the shipped API, cards and search. `seerr` is what the server answers now; `asked` what it was asked. */
async function searchPage(t, { config = {}, box = 'dark', seerr = {} } = {}) {
  const { live, change } = liveFixture();
  const asked = [], resets = [], hooks = { body: new Set(), navigate: new Set() };
  const state = { status: linked, results: [film(1), film(2)], ...seerr };
  const hook = kind => fn => { hooks[kind].add(fn); return () => hooks[kind].delete(fn); };
  let epoch = 0;
  const h = createHarness({
    html, url: 'http://jellyfin.test/web/#/search',
    JE: {
      live, pluginConfig: { JellyseerrEnabled: true, JellyseerrShowGenreDiscovery: false, ShowCollectionsInSearch: false, ...config },
      t: key => key, toast() {}, escapeHtml: String,
      session: { getEpoch: () => epoch, isCurrent: value => value === epoch, onUserChange: (_name, fn) => { resets.push(fn); return () => resets.splice(resets.indexOf(fn), 1); } },
      helpers: { onBodyMutation: (_name, fn) => ({ disconnect: hook('body')(fn) }), onNavigate: hook('navigate'), trackUsage() {} },
      cdn: { selfhst: path => `/${path}`, url: () => '/none.png' }, requestManager: { getAbortSignal: () => new AbortController().signal, abortRequest() {}, clearCacheMatching() {} },
      core: { ui: { addTouchTapListener() {} }, api: { plugin: async () => ({}), fetch: async url => {
        const path = url.replace('http://jellyfin.test/JellyfinEnhanced/jellyseerr/', '');
        asked.push(path.split('?')[0]);
        if (path === 'user-status') return state.status;
        if (path.startsWith('search')) return state.answer ? state.answer() : { results: structuredClone(state.results), page: 1, totalPages: 1 };
        return state[path.split('?')[0]] ?? {};
      } } },
    },
  });
  t.after(() => h.close());
  const { document } = h;
  document.getElementById('searchTextInput').value = box;
  for (const file of ['seerr-status.js', 'api.js', 'ui/ui-icons.js', 'ui/ui-styles.js', 'ui/ui-popover.js', 'ui/ui-buttons.js', 'ui/ui-cards.js', 'ui/ui-results.js', 'jellyseerr.js']) h.load(`jellyseerr/${file}`);
  h.JE.initializeJellyseerrScript();
  await advance(500);
  const page = {
    ...h, asked, state, hooks, resets, api: h.JE.jellyseerrAPI,
    row: () => document.querySelector('.jellyseerr-section'), icon: () => document.getElementById('jellyseerr-search-icon'),
    titles: () => [...document.querySelectorAll('.jellyseerr-section .jellyseerr-card .cardText-first')].map(el => el.textContent),
    async type(text) { const input = document.getElementById('searchTextInput'); input.value = text; input.dispatchEvent(new h.window.Event('input', { bubbles: true })); await advance(500); },
    async tell(what) { asked.length = 0; change(what); await advance(500); },
    async set(values) { Object.assign(h.JE.pluginConfig, values); await page.tell({ config: Object.keys(values) }); },
    switchUser() { epoch++; for (const fn of [...resets]) fn(); return advance(500); },
  };
  return page;
}

test('Seerr in the search goes with its switches and leaves nothing behind; back on, it has the search of the box', async t => {
  const s = await searchPage(t);
  assert.deepEqual(s.titles(), ['Film 1', 'Film 2']);
  const listening = { body: s.hooks.body.size, navigate: s.hooks.navigate.size, resets: s.resets.length };
  for (const name of ['JellyseerrShowSearchResults', 'JellyseerrEnabled']) {
    await s.set({ [name]: false });
    assert.equal(s.row(), null, name);
    assert.equal(s.icon(), null, name);
    assert.equal(s.document.getElementById('searchPage').innerHTML.includes('eerr'), false, name);
    assert.equal(s.JE.jellyseerr, undefined);
    assert.equal(s.hooks.body.size + s.hooks.navigate.size, 0);
    assert.deepEqual(s.asked, []);
    await s.type('light');
    s.document.dispatchEvent(new s.window.CustomEvent('jellyseerr-manual-refresh'));
    s.document.querySelector('.alphaPicker').click();
    await advance(500);
    assert.deepEqual(s.asked, [], 'nothing listens to the box any more');
    await s.set({ [name]: true });
    assert.deepEqual(s.titles(), ['Film 1', 'Film 2'], name);
    assert.ok(s.icon().classList.contains('is-active'));
    assert.deepEqual({ body: s.hooks.body.size, navigate: s.hooks.navigate.size, resets: s.resets.length }, listening);
    await s.type('dark');
    assert.equal(s.asked.filter(path => path === 'search').length, 2, 'one search for the box, one for what was typed');
  }
});

test('the row stays, with its cards, until the answer of the Seerr at the new address is there', async t => {
  const s = await searchPage(t);
  const row = s.row(), held = deferred();
  s.state.answer = () => held.promise;
  await s.tell({ answers: true });
  assert.deepEqual(s.titles(), ['Film 1', 'Film 2']);
  assert.deepEqual(s.asked, ['user-status', 'search']);
  held.resolve({ results: [film(3)], page: 1, totalPages: 1 });
  await advance(1);
  assert.deepEqual(s.titles(), ['Film 3']);
  assert.equal(s.row(), row);
});

test('an address that is wrong for now costs one question for each save, and the row is back when it is right', async t => {
  const s = await searchPage(t);
  s.state.status = away;
  for (let save = 0; save < 3; save++) {
    await s.tell({ answers: true });
    assert.deepEqual(s.asked, ['user-status'], `save ${save}`);
    assert.equal(s.row(), null);
    assert.ok(s.icon().classList.contains('is-disabled'));
  }
  s.asked.length = 0;
  await advance(30000);
  assert.deepEqual(s.asked, []);
  s.state.status = linked;
  await s.tell({ answers: true });
  assert.deepEqual(s.asked, ['user-status', 'search']);
  assert.deepEqual(s.titles(), ['Film 1', 'Film 2']);
});

test('Seerr away as the search page opens: the next search asks again, and the row is there when it is back', async t => {
  const s = await searchPage(t, { box: '', seerr: { status: away } });
  assert.ok(s.icon().classList.contains('is-disabled'));
  s.asked.length = 0;
  await s.type('dark');
  assert.deepEqual([s.asked, s.row()], [['user-status'], null], 'still away: no search goes to it');
  s.asked.length = 0;
  s.state.status = linked;
  await s.type('darker');
  assert.deepEqual(s.asked, ['user-status', 'search']);
  assert.deepEqual(s.titles(), ['Film 1', 'Film 2']);
  assert.ok(s.icon().classList.contains('is-active'));
  s.asked.length = 0;
  await s.type('darkest');
  assert.deepEqual(s.asked, ['search'], 'known now');
});

test('a Seerr that is away after a save is asked again by the next search too', async t => {
  const s = await searchPage(t);
  s.state.status = away;
  await s.tell({ answers: true });
  assert.equal(s.row(), null);
  s.state.status = linked;
  s.asked.length = 0;
  await s.type('darker');
  assert.deepEqual(s.asked, ['user-status', 'search']);
  assert.deepEqual(s.titles(), ['Film 1', 'Film 2']);
});

test('a no is not asked about again by a search: Seerr is switched off, or nobody is signed in to it', async t => {
  const s = await searchPage(t, { box: '', seerr: { status: { active: false, userFound: false, reason: 'disabled' } } });
  s.asked.length = 0;
  await s.type('dark');
  await advance(120000);
  await s.type('darker');
  assert.deepEqual([s.asked, s.row()], [[], null]);
});

test('cards of the former Seerr do not stay when the new one does not answer the search', async t => {
  const s = await searchPage(t);
  s.state.answer = async () => { throw new Error('refused'); };
  await s.tell({ answers: true });
  assert.deepEqual(s.titles(), []);
});

test('titles in the library and collections come and go in the row', async t => {
  const s = await searchPage(t, { seerr: { results: [film(1, 'Mine', { mediaInfo: { status: 5, jellyfinMediaId: 'a'.repeat(32) } }), film(2)], 'movie-collections': { results: { 2: { id: 9, name: 'Trilogy' } } } } });
  assert.deepEqual(s.titles(), ['Mine', 'Film 2']);
  await s.set({ JellyseerrSearchExcludeLibraryItems: true });
  assert.deepEqual(s.titles(), ['Film 2']);
  await s.set({ JellyseerrSearchExcludeLibraryItems: false, ShowCollectionsInSearch: true });
  assert.deepEqual(s.titles(), ['Mine', 'Film 2', 'Trilogy']);
  await s.set({ ShowCollectionsInSearch: false });
  assert.deepEqual(s.titles(), ['Mine', 'Film 2']);
});

test('what was typed while Seerr is asked wins: no row of the query before', async t => {
  const s = await searchPage(t);
  const held = deferred();
  s.state.answer = () => held.promise;
  await s.tell({ answers: true });
  s.state.answer = null;
  s.state.results = [film(7)];
  await s.type('seven');
  held.resolve({ results: [film(3)], page: 1, totalPages: 1 });
  await advance(500);
  assert.deepEqual(s.titles(), ['Film 7']);
});

test('the request buttons of a series and of a collection work where search shows nothing of Seerr', async t => {
  const s = await searchPage(t, { config: { JellyseerrShowSearchResults: false } });
  const opened = [];
  s.JE.jellyseerrUI.showSeasonSelectionModal = async id => { opened.push(id); };
  s.document.body.insertAdjacentHTML('beforeend', '<button class="jellyseerr-request-button" data-tmdb-id="5" data-media-type="tv"></button>');
  const press = () => s.document.querySelector('.jellyseerr-request-button').click();
  press();
  assert.deepEqual(opened, ['5']);
  await s.set({ JellyseerrEnabled: false });
  press();
  assert.deepEqual(opened, ['5']);
  await s.set({ JellyseerrEnabled: true });
  press();
  assert.deepEqual(opened, ['5', '5']);
});

test('nothing Seerr answered before the settings were saved is kept: not what was there, and not what was still on its way', async t => {
  const s = await searchPage(t, { box: '' });
  const { api } = s;
  const reads = { 'user-status': api.checkUserStatus, overrideRule: api.fetchOverrideRules, 'streaming-region': api.getStreamingRegion };
  s.state.overrideRule = [];
  s.state['streaming-region'] = { region: 'DE' };
  for (const [path, read] of Object.entries(reads)) {
    await read();
    s.asked.length = 0;
    await read();
    assert.deepEqual(s.asked, [], `${path} is kept`);
  }
  assert.equal(api.streamingRegion, 'DE');
  s.document.getElementById('searchPage').remove();
  await s.tell({ answers: true });
  assert.deepEqual(s.asked.filter(path => path !== 'user-status'), [], 'nothing is asked for that no page needs');
  assert.equal(api.streamingRegion, null);
  // On its way as the settings change.
  api.clearUserStatusCache();
  const held = deferred();
  s.state.status = held.promise;
  const early = api.checkUserStatus();
  const earlyRegion = api.getStreamingRegion();
  s.state.status = away;
  const told = s.tell({ answers: true });
  s.state['streaming-region'] = { region: 'FR' };
  held.resolve(linked);
  assert.equal((await early).active, true);
  await earlyRegion;
  await told;
  assert.equal((await api.checkUserStatus()).active, false);
  assert.equal(await api.getStreamingRegion(), 'FR');
  assert.equal(api.streamingRegion, 'FR');
});

test('another user on the page gets a search of their own, once', async t => {
  const s = await searchPage(t);
  s.asked.length = 0;
  await s.switchUser();
  assert.deepEqual(s.asked, ['user-status', 'search']);
  assert.deepEqual(s.titles(), ['Film 1', 'Film 2']);
});
