// An item's page asked for as a whole, ahead of its parts (item-ahead.ts): one request instead of one per part, which
// Jellyfin's own page shares, and nothing kept that the next user, a guard or a change could make wrong.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHarness, deferred, jsonResponse, plain } from '../../helpers/harness.mjs';
import { advance, settle } from '../../helpers/runtime/clock.mjs';

const STATS = '/item-stats/user-a/film?mediaSourceId=film', REVIEWS = '/reviews/movie/7', AWARDS = '/awards/movie/7';
const answers = () => ({ [STATS]: { size: 1, progress: 2 }, [REVIEWS]: { reviews: [] }, [AWARDS]: { Found: false } });

function setup(t, { hash = '#/home', html = '', page = () => jsonResponse({ answers: answers(), languages: { film: ['en'] } }), JE = {}, saveData = false, route = path => jsonResponse({ own: path }) } = {}) {
  const asked = [], groups = [];
  let user = 'user-a';
  const h = createHarness({
    url: `http://jellyfin.test/web/index.html${hash}`, html,
    apiClient: { getCurrentUserId: () => user, getItem: async (_user, id) => { asked.push(`item ${id}`); return id === 'season' ? { Id: id, Type: 'Season', SeriesId: 'show' } : { Id: id, Type: 'Movie' }; },
      getUrl: (path, query) => `http://jellyfin.test/${path.replace(/^\//, '')}${query ? `?${new URLSearchParams(query)}` : ''}` },
    fetch: async url => {
      const path = String(url).replace('http://jellyfin.test/JellyfinEnhanced', '');
      asked.push(path);
      return path.startsWith('/item-page/') ? page(path) : route(path);
    },
    JE: { initialized: true, currentSettings: { showFileSizes: true, showAudioLanguages: true }, pluginConfig: { ShowUserReviews: true },
      helpers: { getItemCached: (id, { userId }) => h.window.ApiClient.getItem(userId, id) },
      loader: { needed: address => [`for ${address}`], ensure: async (ids, options) => { groups.push([ids, options]); }, settled: () => new Promise(() => {}) }, ...JE },
  });
  t.after(() => h.close());
  if (saveData) Object.defineProperty(h.window.navigator, 'connection', { value: { saveData: true } });
  for (const file of ['navigation', 'session', 'api-client', 'lifecycle']) h.load(`core/${file}.js`);
  h.load('enhanced/features-random-button.js');
  const pointer = (type, element, pointerType = 'mouse') => {
    const event = new h.window.MouseEvent(type, { bubbles: true });
    Object.defineProperty(event, 'pointerType', { value: pointerType });
    element.dispatchEvent(event);
  };
  return { ...h, asked, groups, pointer, el: id => h.document.getElementById(id),
    pages: () => asked.filter(path => path.startsWith('/item-page/')).length,
    async go(address) { h.window.history.pushState({}, '', address); await settle(1); },
    switchUser() { user = 'user-b'; h.JE.session.checkNow('switch'); },
    part: path => h.JE.core.api.plugin(path), jellyfin: (id = 'film') => h.window.ApiClient.getItem('user-a', id) };
}

test('an item page costs one request for all its parts, and Jellyfin shares the one for the item', async t => {
  const h = setup(t);
  await h.go('#/details?id=film');
  const [stats, reviews, awards, item, languages] = await Promise.all([h.part(STATS), h.part(REVIEWS), h.part(AWARDS), h.jellyfin(), h.JE.internals.features.knownAhead('film', 'languages')]);
  assert.deepEqual(h.asked, ['/item-page/film?stats=true&audio=true', 'item film']);
  assert.deepEqual(plain([stats, reviews, awards]), Object.values(answers()));
  assert.equal(item.Id, 'film'); assert.deepEqual(plain(languages), { film: ['en'] });
});
test('with a season comes the series whose ids its parts go by', async t => {
  const h = setup(t);
  await h.go('#/details?id=season');
  assert.deepEqual(h.asked.slice(1), ['item season', 'item show']);
});
test('the series a season belongs to is named with the page, so that no part waits for the series itself', async t => {
  const h = setup(t, { page: () => jsonResponse({ answers: {}, seriesTmdb: '77' }) }), named = () => h.JE.internals.features.knownAhead('season', 'seriesTmdb');
  assert.equal(await named(), null, 'nothing asked for yet');
  await h.go('#/details?id=season'); assert.equal(await named(), '77'); assert.equal(await named(), '77', 'for every part');
  h.switchUser(); assert.equal(await named(), null);
});
test('the page opened first is asked for as well', async t => {
  const h = setup(t, { hash: '#/details?id=film' });
  await h.part(STATS);
  assert.deepEqual(h.asked, ['/item-page/film?stats=true&audio=true', 'item film']);
});
test('every answer has one taker: what is asked again, or was not in it, is asked anew', async t => {
  const h = setup(t);
  await h.go('#/details?id=film');
  await h.part(STATS); await h.jellyfin(); h.asked.length = 0;
  assert.deepEqual(plain(await h.part(STATS)), { own: STATS });
  assert.deepEqual(plain(await h.part('/ddd/movie/7')), { own: '/ddd/movie/7' });
  await h.jellyfin();
  assert.deepEqual(h.asked, [STATS, '/ddd/movie/7', 'item film']);
});
test('Jellyfin gets a copy of the item: what it changes stays its own', async t => {
  let cached; const h = setup(t);
  const { getItemCached } = h.JE.helpers;
  h.JE.helpers.getItemCached = (...args) => cached = getItemCached(...args);
  await h.go('#/details?id=film');
  const item = await h.jellyfin(); item.Name = 'changed';
  assert.equal((await cached).Name, undefined);
});
test('the item waits until Jellyfin has given up the room of its second header row, but not for ever', async t => {
  for (const settles of [true, false]) {
    const h = setup(t, { html: '<header></header><div id="itemDetailPage"></div>' }), frames = []; let top = 96, item = null;
    h.window.requestAnimationFrame = callback => frames.push(callback);
    Object.defineProperty(h.document.querySelector('header'), 'offsetHeight', { value: 48 });
    h.el('itemDetailPage').getBoundingClientRect = () => ({ top });
    await h.go('#/details?id=film'); void h.jellyfin().then(value => { item = value; }); await settle();
    assert.equal(item, null, 'the page would move up by a row');
    if (settles) top = 48;
    let drawn = 0;
    for (; !item && drawn < 100; drawn++) { frames.splice(0).forEach(callback => callback()); await settle(); }
    assert.equal(item.Id, 'film'); assert.equal(drawn, settles ? 1 : 6);
    if (settles) continue;
    await h.go('#/home'); await h.go('#/details?id=film');
    assert.equal((await h.jellyfin()).Id, 'film', 'a theme that keeps the page lower for good is waited for once');
  }
});
test('only the page in the address is answered', async t => {
  const h = setup(t, { page: path => jsonResponse({ answers: path.includes('/film?') ? answers() : {} }) });
  await h.go('#/details?id=film'); await h.go('#/details?id=other'); h.asked.length = 0;
  assert.deepEqual(plain(await h.part(STATS)), { own: STATS });
  await h.jellyfin();
  assert.deepEqual(h.asked, [STATS, 'item film']);
});
test('a request that fails is nobody\'s answer: each part asks its own route', async t => {
  const h = setup(t, { page: () => jsonResponse({}, 404) });
  await h.go('#/details?id=film');
  assert.deepEqual(plain(await h.part(STATS)), { own: STATS });
  assert.equal(h.pages(), 1, 'an older server is not asked twice');
});
test('nothing is asked for an account that shows none of it, but the item', async t => {
  const h = setup(t, { JE: { currentSettings: {}, pluginConfig: {} } });
  await h.go('#/details?id=film');
  assert.deepEqual(h.asked, ['item film']);
});
test('an answer is not kept for later: after ten seconds it is asked again', async t => {
  const h = setup(t);
  await h.go('#/details?id=film'); await advance(10_000);
  assert.deepEqual(plain(await h.part(STATS)), { own: STATS });
});

for (const [name, change] of [
  ['another user signs in', h => h.switchUser()],
  ['a guard changes', h => h.window.dispatchEvent(new h.window.CustomEvent('je:spoiler-state-changed'))],
  ['a guarded title was watched', h => h.window.dispatchEvent(new h.window.CustomEvent('je:spoiler-watched-changed'))],
  ['a button is pressed', h => h.el('watched').click()],
]) test(`what was asked for ahead is dropped when ${name}, also while it is on its way`, async t => {
  for (const arrived of [true, false]) {
    const answer = deferred();
    const h = setup(t, { html: '<button id="watched"></button>', page: () => answer.promise });
    await h.go('#/details?id=film');
    const give = () => { answer.resolve(jsonResponse({ answers: answers(), languages: { film: ['en'] } })); return settle(); };
    const languages = h.JE.internals.features.knownAhead('film', 'languages'); // asked before the change
    if (arrived) await give();
    change(h);
    if (!arrived) { await give(); assert.equal(await languages, null); }
    assert.deepEqual(plain(await h.part(STATS)), { own: STATS });
    assert.equal(await h.JE.internals.features.knownAhead('film', 'languages'), null);
  }
});
test('a film marked watched on its card opens as watched, also seconds later', async t => {
  let played = false; const h = setup(t, { html: '<div class="card" id="one" data-id="film" data-type="Movie"><button id="watched"></button></div>' });
  h.window.ApiClient.getItem = async (_user, id) => ({ Id: id, Type: 'Movie', UserData: { Played: played } });
  delete h.JE.helpers; // the real ones, with the item cache every feature shares
  for (const file of ['core/dom-observer.js', 'core/ui-kit.js', 'enhanced/helpers.js']) h.load(file);
  h.pointer('pointerdown', h.el('watched')); await advance(1);
  h.el('watched').click(); played = true;
  await advance(2000); await h.go('#/details?id=film');
  assert.equal((await h.jellyfin()).UserData.Played, true);
});
test('what was known before playing something is dropped when the player is left', async t => {
  const h = setup(t);
  await h.go('#/details?id=film'); await h.go('#/video'); await h.go('#/details?id=film');
  assert.equal(h.pages(), 2);
});

const AWAY = '/tmdb/movie/7/watch/providers', missing = [AWAY, '/ddd/movie/7'];
test('what the server does not know is asked when the page is opened, not when its part is drawn, and not on pointing', async t => {
  const h = setup(t, { html: '<a id="link" href="#/details?id=film">Film</a>', page: () => jsonResponse({ answers: answers(), missing }) });
  h.pointer('pointerover', h.el('link')); await advance(1000);
  assert.deepEqual(h.asked, ['/item-page/film?stats=true&audio=true', 'item film'], 'no outside service for a link that is only pointed at');
  await h.go('#/details?id=film');
  assert.deepEqual(h.asked.slice(2), missing);
  assert.deepEqual(plain(await h.JE.core.api.plugin(AWAY, { cacheKey: 'tmdb:/movie/7/watch/providers' })), { own: AWAY });
  assert.equal(h.asked.length, 4, 'the part takes it over');
  await settle(11_000); await h.go('#/home'); await h.go('#/details?id=film');
  assert.deepEqual(h.asked.slice(4).filter(path => missing.includes(path)), ['/ddd/movie/7'], 'what this browser keeps is not asked again');
});
test('outside services never take the requests to the own server their turn', async t => {
  const held = [], h = setup(t, { page: () => jsonResponse({ answers: {}, missing: [1, 2, 3, 4, 5].map(n => `/tmdb/movie/${n}`) }), route: path => path.startsWith('/tmdb/') ? new Promise(() => { held.push(path); }) : jsonResponse({ own: path }) });
  await h.go('#/details?id=film'); await settle();
  assert.deepEqual(plain(await h.part('/arr/links')), { own: '/arr/links' });
  assert.ok(held.length < 4, `${held.length} at once`);
});
test('the content warnings, which take seconds, are asked for with the page and hold no other service up', async t => {
  const others = [1, 2, 3, 4, 5].map(n => `/tmdb/movie/${n}`);
  const open = async missing => {
    const waiting = new Map(), h = setup(t, { page: () => jsonResponse({ answers: {}, missing }),
      route: path => /^\/(ddd|tmdb)\//.test(path) ? new Promise(resolve => { waiting.set(path, resolve); }) : jsonResponse({ own: path }) });
    await h.go('#/details?id=film'); await settle();
    return { h, waiting, turns: others.filter(path => waiting.has(path)) };
  };
  const without = await open(others), { h, waiting, turns } = await open([...others, '/ddd/movie/7']);
  assert.ok(waiting.has('/ddd/movie/7'), 'asked for at once');
  assert.deepEqual(turns, without.turns, 'the others have the turns they had');
  assert.deepEqual(plain(await h.part('/arr/links')), { own: '/arr/links' });
  const part = h.part('/ddd/movie/7'); waiting.get('/ddd/movie/7')(jsonResponse({ Found: true }));
  assert.deepEqual(plain(await part), { Found: true });
  assert.equal(h.asked.filter(path => path === '/ddd/movie/7').length, 1, 'the part takes it over');
});
test('titles opened one after the other have one request for content warnings beside the queue, not one each', async t => {
  const held = [], full = [1, 2, 3, 4, 5].map(n => `/tmdb/movie/${n}`);
  const h = setup(t, { page: path => jsonResponse({ answers: {}, missing: path.includes('/film?') ? [...full, '/ddd/movie/7'] : ['/ddd/movie/8'] }),
    route: path => new Promise(() => { held.push(path); }) });
  await h.go('#/details?id=film'); await settle(); await h.go('#/details?id=other'); await settle();
  assert.deepEqual(held.filter(path => path.startsWith('/ddd/')), ['/ddd/movie/7'], 'the next one waits for its turn');
});
test('a page left at once asks no outside service, and one that fails is not asked twice', async t => {
  const page = deferred(), h = setup(t, { page: () => page.promise });
  await h.go('#/details?id=film'); await h.go('#/home'); page.resolve(jsonResponse({ answers: {}, missing })); await settle();
  assert.deepEqual(h.asked, ['/item-page/film?stats=true&audio=true', 'item film']);
  const down = setup(t, { page: () => jsonResponse({ answers: {}, missing: [AWAY] }), route: () => new Response('', { status: 404 }) });
  await down.go('#/details?id=film');
  await assert.rejects(down.part(AWAY), { status: 404 }); assert.equal(down.asked.filter(path => path === AWAY).length, 1);
});

const CARDS = '<div class="card" id="one" data-id="film" data-type="Movie"><a id="link" href="#/details?id=film">Film</a></div>'
  + '<div class="card" id="two" data-id="b" data-type="Series"></div><div class="card" id="three" data-id="c" data-type="Movie"></div>'
  + '<div class="card" id="folder" data-id="f" data-type="Folder"></div><a id="plain" href="#/details?id=named">Name</a>';
test('pointing at a card asks for its page once, and opening it asks for nothing more', async t => {
  const h = setup(t, { html: CARDS });
  h.pointer('pointerover', h.el('one')); await advance(50);
  assert.deepEqual(h.asked, [], 'a pointer passing by asks for nothing');
  h.pointer('pointerover', h.el('link')); await advance(50);
  h.pointer('pointerdown', h.el('link')); await advance(1); h.el('link').click();
  await h.go('#/details?id=film'); await h.part(STATS); await h.jellyfin();
  assert.deepEqual(h.asked, ['/item-page/film?stats=true&audio=true', 'item film']);
  assert.deepEqual(plain(h.groups), [[['for #/details'], { pace: 'background', prefetch: true }]], 'the scripts of the page are fetched too, once');
});
test('a pointer that crosses a row of cards asks for none of them; other cards are never asked for', async t => {
  const h = setup(t, { html: CARDS });
  for (const id of ['one', 'two', 'three']) { h.pointer('pointerover', h.el(id)); await advance(60); }
  h.pointer('pointerover', h.el('folder')); await advance(1000);
  assert.deepEqual(h.asked, []);
  h.pointer('pointerover', h.el('plain')); await advance(1000);
  assert.deepEqual(h.asked, ['/item-page/named?stats=true&audio=true', 'item named'], 'a link by its address');
});
test('at most two items are asked for at once by pointing', async t => {
  const h = setup(t, { html: CARDS, page: () => new Promise(() => {}) });
  for (const id of ['one', 'two', 'three']) { h.pointer('pointerover', h.el(id)); await advance(200); }
  assert.equal(h.pages(), 2);
});
test('a finger that starts a scroll asks for nothing; one that stays, and the focus of a remote, do', async t => {
  const h = setup(t, { html: CARDS });
  h.pointer('pointerdown', h.el('one'), 'touch'); await advance(30); h.pointer('pointercancel', h.el('one'), 'touch'); await advance(1000);
  assert.deepEqual(h.asked, []);
  h.pointer('pointerdown', h.el('one'), 'touch'); await advance(100); assert.equal(h.pages(), 1);
  h.pointer('focusin', h.el('two')); await advance(100); assert.equal(h.pages(), 1); await advance(150); assert.equal(h.pages(), 2);
});
test('with the browser\'s data saver on, only the page that is opened is asked for', async t => {
  const h = setup(t, { html: CARDS, saveData: true });
  h.pointer('pointerover', h.el('one')); await advance(1000); assert.deepEqual(h.asked, []);
  await h.go('#/details?id=film'); assert.equal(h.pages(), 1);
});
