// What an open or restored details page shows after something changed: watch progress after playback, Sonarr/Radarr
// links across pages and outages, release dates while the TMDB proxy fails, and the unwatched filter of Random.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHarness, deferred, englishT, jsonResponse } from '../../helpers/harness.mjs';
import { everyPageCore } from '../../helpers/every-page-core.mjs';
import { advance, settle } from '../../helpers/runtime/clock.mjs';
import { tabsOfOneBrowser } from '../../helpers/tabs.mjs';

// ── Watch progress ────────────────────────────────────────────────────────
function progressPage(t, { socket = true, answer, globals } = {}) {
  let progress = 20, epoch = 0, requests = 0;
  const messages = new Set(), navigations = [], userChanges = [];
  const h = createHarness({ url: 'http://jellyfin.test/web/index.html#/details?id=film', globals,
    html: '<div id="itemDetailPage"><div id="row"></div></div>',
    apiClient: socket ? { subscribe: (types, callback) => {
      const entry = { types: [...types], callback }; messages.add(entry); return () => messages.delete(entry); } } : {},
    JE: { currentSettings: {}, t: key => key, saveUserSettings() {},
      session: { getEpoch: () => epoch, isCurrent: e => e === epoch, onUserChange: (_name, fn) => userChanges.push(fn) },
      core: { api: { plugin: async () => { requests++; return answer ? answer(requests) : { size: 1073741824, progress, totalPlaybackTicks: 1, totalRuntimeTicks: 2 }; } },
        navigation: { onNavigate: fn => { navigations.push(fn); return () => {}; } } } } });
  t.after(() => h.close());
  h.load('enhanced/itemdetails/features-details-media-info.js');
  const row = h.document.getElementById('row');
  return { ...h, row, messages, page: h.document.getElementById('itemDetailPage'),
    chip: () => row.querySelector('.mediaInfoItem-watchProgress'), get requests() { return requests; },
    set progress(value) { progress = value; },
    show() { h.JE.internals.features.displayWatchProgress('film', row); h.JE.internals.features.displayItemSize('film', row); return settle(); },
    /** Jellyfin's own message after a stop or a played-state change. */
    userDataChanged() {
      for (const { types, callback } of [...messages]) if (types.includes('UserDataChanged')) callback({ MessageType: 'UserDataChanged', Data: { UserDataList: [{ ItemId: 'film' }] } });
      return settle();
    },
    go(hash) { h.window.history.replaceState({}, '', `http://jellyfin.test/web/index.html${hash}`); navigations.forEach(fn => fn()); return settle(); },
    switchUser() { epoch++; userChanges.forEach(fn => fn()); } };
}
test('watch progress: the chip on the open page follows a change of the watched state', async t => {
  const h = progressPage(t); await h.show();
  assert.match(h.chip().textContent, /20%/);
  h.progress = 100; await h.userDataChanged();
  assert.match(h.chip().textContent, /100%/);
  assert.equal(h.row.querySelectorAll('.mediaInfoItem-watchProgress').length, 1);
  assert.match(h.row.querySelector('.mediaInfoItem-fileSize').textContent, /1.*GB/, 'the file size is left alone');
});
test('watch progress: the chip follows in every tab of the browser, though Jellyfin tells one', async t => {
  const globals = { BroadcastChannel: tabsOfOneBrowser() }, told = progressPage(t, { globals }), other = progressPage(t, { globals });
  await told.show(); await other.show();
  told.progress = other.progress = 100; await told.userDataChanged();
  assert.match(told.chip().textContent, /100%/); assert.match(other.chip().textContent, /100%/);
  assert.deepEqual([told.requests, other.requests], [2, 2]);
  told.switchUser(); other.switchUser();
  assert.equal(globals.BroadcastChannel.open, 0);
});
test('watch progress: a page restored after playback, and a new visit, show the new progress', async t => {
  const h = progressPage(t); await h.show();
  h.page.classList.add('hide');
  h.progress = 100; await h.userDataChanged();
  assert.equal(h.requests, 1, 'nothing is asked for a page nobody sees');
  h.page.classList.remove('hide'); await h.show();
  assert.match(h.chip().textContent, /100%/);
  h.row.replaceChildren(); await h.show();
  assert.match(h.chip().textContent, /100%/);
  assert.equal(h.requests, 2, 'and is then kept as before');
});
test('watch progress: without the server\'s messages, leaving the player is enough', async t => {
  const h = progressPage(t, { socket: false }); await h.show();
  h.page.classList.add('hide'); await h.go('#/video');
  h.progress = 100; await h.go('#/details?id=film');
  h.page.classList.remove('hide'); await h.show();
  assert.match(h.chip().textContent, /100%/);
});
test('watch progress: an answer asked for before the change is not shown or kept after it', async t => {
  const early = deferred();
  const h = progressPage(t, { answer: n => n === 1 ? early.promise : { progress: 100 } });
  const shown = h.show(); await shown;
  await h.userDataChanged();
  early.resolve({ progress: 20 }); await settle();
  assert.match(h.chip().textContent, /100%/);
  h.row.replaceChildren(); await h.show();
  assert.match(h.chip().textContent, /100%/);
});
test('watch progress: one subscription per client, ended with the account', async t => {
  const h = progressPage(t); await h.show(); h.row.replaceChildren(); await h.show();
  assert.equal(h.messages.size, 1);
  h.switchUser(); assert.equal(h.messages.size, 0);
  h.row.replaceChildren(); await h.show(); assert.equal(h.messages.size, 1);
});

// ── Sonarr and Radarr links ───────────────────────────────────────────────
const page = (id, tmdb, hidden = false) => `<div id="itemDetailPage" class="${hidden ? 'hide' : ''}" data-page="${id}"><div class="itemExternalLinks"><a href="https://www.themoviedb.org/movie/${tmdb}">TMDB</a></div></div>`;
const match = name => ({ instanceName: name, instanceUrl: `http://${name.toLowerCase()}`, hasFile: true });
/** What the server says of one that did not answer. */
const silentServer = name => ({ instanceName: name, instanceUrl: `http://${name.toLowerCase()}`, reason: 'HTTP 503' });
function arrPages(t, { answer, session, instances = ['A', 'B'] }) {
  let observe; const views = new Set(), paths = [];
  const h = createHarness({ url: 'http://jellyfin.test/web/index.html#/details?id=a', html: page('a', 1) + page('b', 2, true),
    apiClient: { getItem: async (_user, id) => ({ Id: id, Type: 'Movie', Name: id, ProviderIds: { Tmdb: id === 'a' ? '1' : '2' } }), serverAddress: () => 'http://jellyfin.test' },
    JE: { session, t: englishT, pluginConfig: { ArrLinksEnabled: true, ShowArrLinksAsText: true, RadarrInstances: instances.map(name => ({ Name: name, Url: `http://${name.toLowerCase()}` })) },
      toast() {}, cdn: { selfhst: path => `/cdn/${path}` }, core: { api: { plugin: async path => { paths.push(path); return answer(path); } } },
      helpers: { isAdmin: () => true, onBodyMutation: (_name, fn) => { observe = fn; return { unsubscribe() {} }; },
        onViewPage: (fn, options) => { views.add(fn); if (options?.immediate) fn(); return () => views.delete(fn); } } } });
  t.after(() => h.close());
  h.load('arr/arr-links.js');
  const row = id => h.document.querySelector(`[data-page="${id}"] .itemExternalLinks`);
  return { ...h, row, paths, views,
    async start() { await h.JE.initializeArrLinksScript(); },
    async mutate() { observe(); await advance(150); },
    /** Jellyfin shows a page it kept by a class alone; `event`: its viewshow. */
    async open(id, event = true) {
      h.window.history.replaceState({}, '', `http://jellyfin.test/web/index.html#/details?id=${id}`);
      for (const element of h.document.querySelectorAll('[data-page]')) element.classList.toggle('hide', element.dataset.page !== id);
      if (event) for (const view of [...views]) view();
      await advance(1000);
    } };
}
test('arr links: a page opened while the previous page is still looked up gets its links', async t => {
  const slow = deferred();
  const h = arrPages(t, { instances: ['A'], answer: path => path.endsWith('=1') ? slow.promise : { matches: [match('A')] } });
  await h.start(); await h.mutate();
  await h.open('b', false); await h.mutate(); // the last change of page b, while Radarr still answers for a
  slow.resolve({ matches: [match('A')] }); await advance(1000);
  assert.equal(h.row('b').querySelectorAll('.arr-link').length, 1);
  assert.equal(h.row('a').querySelectorAll('.arr-link').length, 0);
});
test('arr links: a page shown again without a DOM change gets its links back', async t => {
  const h = arrPages(t, { instances: ['A'], answer: () => ({ matches: [match('A')] }) });
  await h.start(); await h.mutate(); assert.ok(h.row('a').querySelector('.arr-link'));
  await h.open('b'); assert.equal(h.row('a').querySelector('.arr-link'), null); assert.ok(h.row('b').querySelector('.arr-link'));
  await h.open('a'); assert.ok(h.row('a').querySelector('.arr-link'));
});
test('arr links: a new initialization replaces the view hook instead of adding one', async t => {
  const h = arrPages(t, { answer: () => ({ matches: [] }) });
  await h.start(); await h.start();
  assert.equal(h.views.size, 1);
});
test('arr links: leaving a page takes the whole dropdown and its separator away', async t => {
  const h = arrPages(t, { answer: () => ({ matches: [match('A'), match('B')] }) });
  const before = h.row('a').innerHTML;
  await h.start(); await h.mutate();
  const text = h.row('a').textContent; assert.equal(h.row('a').querySelectorAll('.arr-dropdown').length, 1);
  await h.open('b'); await h.mutate();
  assert.equal(h.row('a').innerHTML, before);
  await h.open('a'); await h.mutate();
  assert.equal(h.row('a').querySelectorAll('.arr-dropdown').length, 1);
  assert.equal(h.row('a').textContent, text);
});
test('arr links: an answer with a failed instance is asked for again on the next visit', async t => {
  let down = true;
  const h = arrPages(t, { answer: () => down ? { matches: [match('A')], errors: [silentServer('B')] } : { matches: [match('A'), match('B')], errors: [] } });
  await h.start(); await h.mutate();
  assert.equal(h.row('a').querySelectorAll('.arr-dropdown-item').length, 0);
  down = false; await h.open('b'); await h.mutate(); await h.open('a'); await h.mutate();
  assert.equal(h.row('a').querySelectorAll('.arr-dropdown-item').length, 2);
  const asked = h.paths.length; await h.open('b'); await h.mutate(); await h.open('a'); await h.mutate();
  assert.equal(h.paths.length, asked, 'a complete answer is kept');
});
test('arr links: while an instance is down, changes of the page do not ask again; the next visit does', async t => {
  for (const answer of [() => ({ matches: [], errors: [silentServer('A')] }), () => { throw new Error('502'); }]) {
    const h = arrPages(t, { instances: ['A'], answer });
    await h.start(); for (let i = 0; i < 20; i++) await h.mutate();
    assert.deepEqual(h.paths, ['/arr/movie-instances?tmdbId=1']);
    await h.open('b'); await h.open('a'); await h.mutate();
    assert.equal(h.paths.filter(path => path.endsWith('=1')).length, 2);
  }
});
// Home, a library or the player instead of another details page: nothing takes the links of the kept page away.
const away = async h => { h.window.history.replaceState({}, '', 'http://jellyfin.test/web/index.html#/home'); h.row('a').parentElement.classList.add('hide'); await advance(1000); };
const names = h => [...h.row('a').querySelectorAll('.arr-dropdown-item-name')].map(name => name.textContent);
test('arr links: Back from Home after an outage gets the link that was missing; a new outage takes none away', async t => {
  let down = true;
  const h = arrPages(t, { instances: ['A', 'B', 'C'], answer: () => down ? { matches: [match('A'), match('B')], errors: [silentServer('C')] } : { matches: ['A', 'B', 'C'].map(match), errors: [] } });
  await h.start(); await h.mutate();
  assert.deepEqual(names(h), ['A', 'B']);
  await away(h); down = false; await h.open('a'); await h.mutate();
  assert.deepEqual(names(h), ['A', 'B', 'C']);
  assert.equal(h.row('a').querySelectorAll('.arr-dropdown').length, 1);
  const asked = h.paths.length; await away(h); await h.open('a'); await h.mutate();
  assert.equal(h.paths.length, asked, 'a complete answer is kept');
  await advance(6 * 60 * 1000); assert.equal(h.paths.length, asked, 'nothing is asked while the page stays open');
  await away(h); down = true; await h.open('a'); for (let i = 0; i < 5; i++) await h.mutate();
  assert.equal(h.paths.length, asked + 1);
  assert.deepEqual(names(h), ['A', 'B', 'C']);
});
test('arr links: Back from another film long after, in an outage, the links are there; what one server says anew is, too', async t => {
  let answer = () => ({ matches: ['A', 'B', 'C'].map(match), errors: [] });
  const h = arrPages(t, { instances: ['A', 'B', 'C'], answer: path => answer(path) });
  await h.start(); await h.mutate();
  assert.deepEqual(names(h), ['A', 'B', 'C']);
  // All of them silent: the known links are there before anybody has answered, and stay when the lookup fails.
  const silent = deferred(); answer = path => path.endsWith('=1') ? silent.promise : Promise.reject(new Error('502'));
  await h.open('b'); await advance(6 * 60 * 1000); await h.open('a');
  assert.deepEqual(names(h), ['A', 'B', 'C']);
  silent.reject(new Error('502')); await h.mutate();
  assert.deepEqual(names(h), ['A', 'B', 'C']);
  // Jellyfin draws the row again in place.
  for (const link of h.row('a').querySelectorAll('.arr-dropdown')) link.remove();
  await h.mutate();
  assert.deepEqual(names(h), ['A', 'B', 'C']);
  // A is still away, C has lost the film: what A said before counts, C's answer of now does.
  answer = () => ({ matches: [match('B')], errors: [silentServer('A')] });
  await h.open('b'); await h.open('a'); await h.mutate();
  assert.deepEqual(names(h), ['A', 'B']);
});
test('arr links: with one server away for good, a page that has a link already gets those of a server that is back', async t => {
  let back = false;
  const h = arrPages(t, { instances: ['A', 'B'], answer: () => ({ matches: back ? [match('A')] : [], errors: ['A', 'B'].slice(back ? 1 : 0).map(silentServer) }) });
  h.JE.pluginConfig.BazarrUrl = 'http://bazarr';
  const links = () => [...h.row('a').querySelectorAll('.arr-link')].map(link => link.textContent);
  await h.start(); await h.mutate(); assert.deepEqual(links(), ['Bazarr']);
  await away(h); back = true; await h.open('a'); await h.mutate();
  assert.deepEqual(links(), ['Radarr', 'Bazarr']);
});
test('arr links: an answer that says nothing new touches nothing, and one that does waits while somebody is at the links', async t => {
  let list = ['A', 'B'];
  const h = arrPages(t, { instances: ['A', 'B', 'C'], answer: () => ({ matches: list.map(match), errors: [] }) });
  await h.start(); await h.mutate();
  const menu = h.row('a').querySelector('.arr-dropdown');
  await away(h); await advance(6 * 60 * 1000); await h.open('a'); await h.mutate();
  assert.equal(h.row('a').querySelector('.arr-dropdown'), menu);
  assert.equal(h.paths.length, 2, 'it was asked');
  list = ['A', 'B', 'C'];
  const late = deferred(); h.JE.core.api.plugin = async path => { h.paths.push(path); await late.promise; return { matches: list.map(match), errors: [] }; };
  await away(h); await advance(6 * 60 * 1000); await h.open('a');
  menu.classList.add('open'); late.resolve(); await h.mutate();
  assert.equal(h.row('a').querySelector('.arr-dropdown'), menu, 'it does not close under the hand');
  menu.classList.remove('open'); await away(h); await h.open('a'); await h.mutate();
  assert.deepEqual(names(h), ['A', 'B', 'C']);
});
test('arr links: two servers of one name are told apart: while one is away the other has its link once', async t => {
  let answer;
  const h = arrPages(t, { answer: () => answer }), name = 'Radarr';
  h.JE.pluginConfig.RadarrInstances = ['one', 'two'].map(host => ({ Name: name, Url: `http://${host}` }));
  const has = host => ({ instanceName: name, instanceUrl: `http://${host}`, hasFile: true }), down = host => ({ instanceName: name, instanceUrl: `http://${host}`, reason: 'HTTP 503' });
  const links = () => [...h.row('a').querySelectorAll('.arr-dropdown-item, .itemExternalLinks > .arr-link')].map(link => new URL(link.href).host);
  const visit = async () => { await away(h); await h.open('a'); await h.mutate(); return links(); };
  answer = { matches: [has('one')], errors: [down('two')] };
  await h.start(); await h.mutate();
  assert.deepEqual(links(), ['one']);
  for (let i = 0; i < 3; i++) assert.deepEqual(await visit(), ['one']);
  answer = { matches: [has('one'), has('two')], errors: [] };
  assert.deepEqual(await visit(), ['one', 'two']);
  answer = { matches: [has('two')], errors: [down('one')] }; await advance(6 * 60 * 1000);
  for (let i = 0; i < 2; i++) assert.deepEqual(await visit(), ['one', 'two']);
  answer = { matches: [], errors: [down('one')] };
  assert.deepEqual(await visit(), ['one'], 'the other one has lost the film');
});
test('arr links: Back from a film whose first lookup hangs, the known links are there at once', async t => {
  const silent = deferred();
  const h = arrPages(t, { instances: ['A'], answer: path => path.endsWith('=1') ? { matches: [match('A')] } : silent.promise });
  const links = id => h.row(id).querySelectorAll('.arr-link').length;
  await h.start(); await h.mutate(); assert.equal(links('a'), 1);
  await h.open('b'); await h.open('a');
  assert.equal(links('a'), 1);
  await h.open('b'); silent.resolve({ matches: [match('A')] }); await h.mutate();
  assert.deepEqual([links('a'), links('b')], [0, 1]);
});
test('arr links: Back to a film that is still looked up waits for that lookup and starts no second one', async t => {
  const slow = deferred();
  const h = arrPages(t, { instances: ['A'], answer: path => path.endsWith('=1') ? slow.promise : { matches: [match('A')] } });
  await h.start(); await h.mutate(); await h.open('b'); await h.open('a');
  slow.resolve({ matches: [match('A')] }); await h.mutate();
  assert.deepEqual([h.paths.filter(path => path.endsWith('=1')).length, h.row('a').querySelectorAll('.arr-link').length], [1, 1]);
});
test('arr links: the focus Jellyfin gives back, or a menu open since the last visit, keeps no outdated link', async t => {
  let list = ['A', 'B'], answer = async () => {};
  const h = arrPages(t, { instances: ['A', 'B', 'C'], answer: async () => { await answer(); return { matches: list.map(match), errors: [] }; } });
  const toggle = () => h.row('a').querySelector('.arr-link');
  await h.start(); await h.mutate();
  toggle().click(); toggle().focus();
  assert.equal(h.row('a').querySelectorAll('.arr-dropdown.open').length, 1);
  await away(h); list = ['A', 'B', 'C']; await advance(6 * 60 * 1000);
  const before = toggle(); await h.open('a'); await h.mutate();
  assert.deepEqual(names(h), ['A', 'B', 'C']);
  assert.notEqual(toggle(), before);
  assert.equal(h.document.activeElement, toggle(), 'the new one has the focus');
  assert.equal(h.row('a').querySelector('.arr-dropdown.open'), null);
  // Somebody goes to the link while the page is open: it stays until the next visit.
  toggle().blur(); await away(h); list = ['A', 'B']; await advance(6 * 60 * 1000);
  const late = deferred(), held = toggle(); answer = () => late.promise;
  await h.open('a'); held.focus(); late.resolve(); await h.mutate();
  assert.equal(toggle(), held);
  held.blur(); await away(h); await h.open('a'); await h.mutate();
  assert.deepEqual(names(h), ['A', 'B']);
  // The focus on an entry of the open menu goes to its link as the menu closes.
  toggle().click(); h.row('a').querySelector('.arr-dropdown-item').focus(); await away(h); await h.open('a');
  assert.equal(h.document.activeElement, toggle());
});
test('arr links: a film that came to Radarr meanwhile has its link after a few minutes, one that left it has none', async t => {
  let matches = [];
  const h = arrPages(t, { instances: ['A'], answer: () => ({ matches, errors: [] }) });
  const status = () => [...h.row('a').querySelectorAll('.arr-link')].map(link => link.textContent);
  await h.start(); await h.mutate(); assert.deepEqual(status(), []);
  matches = [match('A')];
  await advance(6 * 60 * 1000); await h.open('b'); await h.open('a'); await h.mutate();
  assert.deepEqual(status(), ['Radarr']);
  matches = [];
  await advance(6 * 60 * 1000); await away(h); await h.open('a'); await h.mutate();
  assert.deepEqual(status(), []);
  assert.equal(h.row('a').childNodes.length, 1, 'its separator goes with it');
});
test('arr links: a film without any link is looked up once per visit, however long its page goes on changing', async t => {
  const h = arrPages(t, { instances: ['A'], answer: () => ({ matches: [], errors: [] }) }), asked = [], getItem = h.window.ApiClient.getItem;
  h.window.ApiClient.getItem = (user, id) => { asked.push(id); return getItem(user, id); };
  await h.start();
  for (let i = 0; i < 5; i++) { await h.mutate(); await advance(40_000); }
  assert.deepEqual([...asked], ['a']);
  // Another id, after "Identify": the page of the same item, asked for anew.
  h.row('a').querySelector('a').href = 'https://www.themoviedb.org/movie/9'; await h.mutate(); await h.mutate();
  assert.deepEqual([[...asked], h.paths], [['a', 'a'], ['/arr/movie-instances?tmdbId=1', '/arr/movie-instances?tmdbId=9']]);
  await h.open('b'); await h.open('a');
  assert.deepEqual([...asked], ['a', 'a', 'b', 'a']);
});

test('arr links: what is no film and no show is asked for once, however often its page changes', async t => {
  const h = arrPages(t, { instances: ['A'], answer: () => ({ matches: [match('A')] }) }), asked = [];
  h.window.ApiClient.getItem = async (_user, id) => { asked.push(id); return { Id: id, Type: 'BoxSet', ProviderIds: {} }; };
  await h.start();
  for (let i = 0; i < 5; i++) await h.mutate();
  assert.deepEqual([...asked], ['a']);
  await h.open('b'); await h.mutate();
  assert.deepEqual([...asked], ['a', 'b']);
  assert.deepEqual(h.paths, []);
});

// ── Release dates ─────────────────────────────────────────────────────────
function releasePage(t, respond) {
  let fetches = 0;
  const h = createHarness({ html: '<div id="row"></div>', apiClient: { getItem: async () => ({ Type: 'Movie', ProviderIds: { Tmdb: '42' } }) },
    // The unanswered request ends the endless loop this guards against.
    fetch: async () => ++fetches > 20 ? new Promise(() => {}) : respond(),
    JE: { pluginConfig: { DEFAULT_REGION: 'AU' }, t: key => key, helpers: { addCSS() {} },
      core: { api: { fetch: async url => { const response = await h.window.fetch(url); if (!response.ok) throw Object.assign(new Error('failed'), { status: response.status }); return response.json(); } } } } });
  t.after(() => h.close());
  h.load('enhanced/itemdetails/features-release-dates.js');
  const row = h.document.getElementById('row'), show = () => { h.JE.internals.features.displayReleaseDate('movie', row); };
  // The details page places its chips again after every change of the page's children.
  new h.window.MutationObserver(show).observe(row, { childList: true });
  return { ...h, row, show, get fetches() { return fetches; } };
}
test('release dates: a failing TMDB proxy is asked once per page, not after every change of the page', async t => {
  let down = true;
  const h = releasePage(t, () => down ? jsonResponse({}, 503) : jsonResponse({ results: [{ iso_3166_1: 'AU', release_dates: [{ type: 4, release_date: '2025-01-05' }] }] }));
  h.expectConsoleError(/TMDB request failed/);
  h.show(); await advance(2000);
  assert.equal(h.fetches, 1);
  h.row.appendChild(h.document.createElement('i')); await advance(100);
  assert.equal(h.fetches, 1);
  assert.equal([...h.row.children].filter(chip => chip.style.display !== 'none' && chip.tagName !== 'I').length, 0, 'nothing is shown');
  // A page that was kept and is shown again later asks again.
  down = false; await advance(120000); h.show(); await settle();
  assert.equal(h.fetches, 2); assert.match(h.row.textContent, /Jan/);
});

// ── Random ────────────────────────────────────────────────────────────────
function random(t, settings, titles = []) {
  const paths = [];
  const h = createHarness({ html: '<div id="tray"></div>',
    apiClient: { getItem: async () => ({ Id: 'list', Type: 'Playlist', Name: 'List' }),
      ajax: async ({ url }) => { paths.push(new URL(url)); return { Items: titles }; } },
    JE: { core: everyPageCore(), currentSettings: { randomButtonEnabled: true, randomIncludeMovies: true, randomSourceId: 'list', ...settings }, t: key => key, toast() {}, icon: () => '', IconName: { ERROR: 'error' }, escapeHtml: text => text,
      helpers: { getHeaderButtonTray: () => h.document.getElementById('tray') } } });
  t.after(() => h.close());
  if (!titles.length) h.expectConsoleError(/Error fetching random item/);
  h.load('enhanced/features-random-button.js'); h.JE.addRandomButton();
  const press = async () => { h.document.getElementById('randomItemButton').click(); await advance(1000); };
  return { h, press, async filters() { await press(); return paths.map(url => url.searchParams.get('Filters')); } };
}
test('random: the same title drawn again over a page of JE\'s is loaded anew, also when Jellyfin\'s router still stands at it', async t => {
  const { h, press } = random(t, {}, [{ Id: 'film', Type: 'Movie' }]), opened = [];
  // Firefox: Requests kept the step back to its address from the router, which is still at the film and would load nothing.
  h.window.Emby = { Page: { show: path => { opened.push(path.replace('#', '')); }, lastPath: '/details?id=film&serverId=server-a' } };
  h.window.location.hash = '#/downloads'; await press();
  assert.deepEqual([opened, h.window.location.hash], [[], '#!/details?id=film&serverId=server-a'], 'Jellyfin sends this address on and loads the page');
  h.window.location.hash = `#${h.window.Emby.Page.lastPath = '/home'}`; await press();
  assert.deepEqual(opened, ['/details?id=film&serverId=server-a']);
});
// Random's own address, that of a card on Home, and that of a Seerr card.
for (const at of ['/details?id=film&serverId=server-a', '/details?id=film&serverId=server-a&context=home', '/details?id=film'])
test(`random: a title drawn while its page is open (${at}) is loaded anew in its own place, so one press of Back leaves it`, async t => {
  const { h, press } = random(t, {}, [{ Id: 'film', Type: 'Movie' }]);
  h.window.Emby = { Page: { show() {}, lastPath: at } }; h.window.location.hash = `#${at}`;
  const entries = h.window.history.length; await press();
  assert.deepEqual([h.window.location.hash, h.window.history.length - entries], [`#!${at}`, 0]);
});
test('random: with "unwatched only" the server picks among unwatched titles, in the source and in the library', async t => {
  assert.deepEqual(await random(t, { randomUnwatchedOnly: true }).filters(), ['IsUnplayed', 'IsUnplayed']);
  assert.deepEqual(await random(t, {}).filters(), [null, null]);
});
