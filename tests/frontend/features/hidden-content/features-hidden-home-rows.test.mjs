import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHarness, deferred, plain } from '../../helpers/harness.mjs';

// What the hidden list does to the cards on screen: Home's Continue Watching and Next Up rows, and the hide buttons.
const owned = JSON.parse(readFileSync('Jellyfin.Plugin.JellyfinEnhanced/js/component-scripts.json')).filter(p => /^enhanced\/(hiddencontent|homeremoval)\//.test(p));
const settle = async () => { for (let i = 0; i < 10; i++) await new Promise(resolve => setImmediate(resolve)); };

/** Every hidden-content module over one stored list (`h.stored`, which a test changes as the server would). */
function setup(t, { items = {}, settings = {}, html = '', hash = '#/home', initialize = true, helpers = {}, answer = () => null, hasHas = true, tv = false } = {}) {
  const frames = [], timers = [], views = [], observers = [], requests = [];
  const state = { stored: { items: plain(items), settings: plain(settings) }, answer: null, hold: null };
  const h = createHarness({ html, globals: { CSS: { supports: () => hasHas, escape: text => text }, requestAnimationFrame: fn => frames.push(fn), setTimeout: fn => timers.push(fn), clearTimeout: () => {} },
    apiClient: { getDisplayPreferences: async () => ({ CustomPrefs: {} }), ajax: async request => {
      requests.push(request);
      if (request.type === 'GET' && request.url.includes('/hidden-content.json')) return state.answer ? state.answer() : plain(state.stored);
      if (request.type === 'POST' && request.url.includes('/hidden-content.json')) { if (state.hold) await state.hold; state.stored = JSON.parse(request.data); }
      return answer(request) ?? { success: true };
    } },
    JE: { userConfig: { hiddenContent: { items, settings } }, pluginConfig: { HiddenContentEnabled: initialize }, currentSettings: { removeContinueWatchingEnabled: true },
      state: { removeContext: null }, t: key => key, escapeHtml: text => text, toast: () => {},
      session: { getEpoch: () => 0, isCurrent: () => true, onUserChange: () => () => {}, userScopedKey: key => key },
      helpers: { isAdmin: () => false, debounce: fn => fn, onViewPage: fn => { views.push(fn); return () => { views.splice(views.indexOf(fn), 1); }; }, onBodyMutation: (name, fn) => observers.push(fn),
        addCSS: (id, css) => { const style = h.document.createElement('style'); style.id = id; style.textContent = css; h.document.head.append(style); },
        onSidebarRebuilt: () => {}, isActiveTabContainer: () => true, observeTabContainers: () => {}, ...helpers },
      core: { api: { fetch: async () => ({ Items: [] }) }, ui: { skeletonGridHtml: () => '', isTvLayout: () => tv } } } });
  t.after(() => h.close());
  for (const path of owned) h.load(path);
  h.window.location.hash = hash;
  if (initialize) h.JE.initializeHiddenContent();
  const run = queue => { while (queue.length) queue.shift()(); };
  return { ...h, state, requests, hc: h.JE.internals.hiddenContent, frames: () => run(frames),
    /** One animation frame: what it asks for next waits for the frame after it. */
    frame() { for (const fn of frames.splice(0)) fn(); },
    /** Jellyfin shows the page the address names: the view handlers run, then what they put off. */
    async show(address) { h.window.location.hash = address; for (const fn of [...views]) fn(); run(timers); await settle(); run(frames); await settle(); run(frames); },
    /** Jellyfin puts new cards into a row, as a refreshed items container does. */
    async fill(container, markup) {
      this.arrive(container, markup);
      run(frames); await settle(); run(frames);
    },
    /** The same up to the moment the browser would paint the cards: no frame and no timer has run. */
    arrive(container, markup) {
      container.innerHTML = markup;
      for (const fn of observers) fn([{ addedNodes: [...container.children] }]);
    },
    timers: () => run(timers), settle,
    reads: () => requests.filter(r => r.type === 'GET' && r.url.includes('/hidden-content.json')).length,
    shown(element) { for (let el = element; el; el = el.parentElement) if (h.window.getComputedStyle(el).display === 'none') return false; return true; } };
}
const card = (id, type = 'Movie', extra = '') => `<div class="card ${extra}" data-id="${id}" data-type="${type}"><div class="cardBox"><div class="cardText">${id}</div></div></div>`;
const row = (surface, title, cards) => `<div class="verticalSection ${surface}"><h2 class="sectionTitle">${title}</h2><div class="itemsContainer">${cards}</div></div>`;
const entry = (itemId, hideScope = 'global') => ({ itemId, name: itemId, type: 'Movie', hideScope });

for (const [scope, left] of [['continuewatching', undefined], ['homesections', 'nextup']]) {
  test(`a title resumed after its ${scope} hide shows in Continue Watching again when Home is shown`, async t => {
    const h = setup(t, { items: { a: entry('a', scope) }, html: row('continuewatching', 'Continue Watching', card('a')) });
    await h.show('#/home');
    const container = h.document.querySelector('.itemsContainer');
    assert.equal(h.shown(container.firstElementChild), false);
    // Playback starts: the server drops the hide, or keeps only its Next Up half.
    if (left) h.state.stored.items.a.hideScope = left; else delete h.state.stored.items.a;
    await h.show('#/details?id=a');
    await h.show('#/home');
    await h.fill(container, card('a'));
    assert.equal(h.shown(container.firstElementChild), true);
    assert.equal(h.hc.isHiddenOnSurface('a', 'nextup'), left === 'nextup');
  });
}

test('with nothing on the list the page of a film goes through no card; a card hidden before is shown again', async t => {
  const h = setup(t, { html: `<div id="library">${card('a')}${card('b')}</div>` }), [a, b] = h.document.getElementById('library').children;
  let touched = 0;
  for (const el of [a, b]) for (const name of ['setAttribute', 'removeAttribute', 'toggleAttribute']) el[name] = function (...args) { touched++; return h.window.Element.prototype[name].apply(this, args); };
  await h.show('#/details?id=a');
  assert.equal(touched, 0);
  // As a list that was emptied elsewhere leaves it.
  b.classList.add('je-hidden');
  await h.show('#/details?id=b');
  assert.deepEqual([a, b].map(el => el.classList.contains('je-hidden')), [false, false]);
});

test('Home reads the list again only for a user with a Continue Watching hide', async t => {
  const h = setup(t, { items: { a: entry('a'), b: entry('b', 'nextup') } });
  await h.show('#/home');
  assert.equal(h.reads(), 0);
});

test('the list is read once more when it changed while Home was reading it', async t => {
  const h = setup(t, { items: { a: entry('a', 'continuewatching') } });
  let reads = 0;
  h.state.answer = async () => { if (++reads === 1) { await new Promise(resolve => setImmediate(resolve)); h.hc.hideItem(entry('b')); } return { items: {}, settings: {} }; };
  await h.show('#/home');
  assert.equal(reads, 2);
  assert.deepEqual(Object.keys(plain(h.hc.getHiddenData().items)), ['b']);
});

test('a list read before a save was stored does not take that save back', async t => {
  const h = setup(t, { items: { a: entry('a', 'continuewatching') } });
  const old = plain(h.state.stored);
  let release;
  h.hc.hideItem(entry('b'));
  h.state.answer = () => new Promise(resolve => { release = () => resolve(old); });
  const refreshing = h.hc.refresh();
  await settle();
  h.state.answer = null;
  const saving = h.hc.flushPendingSave();
  await settle();
  release();
  await Promise.all([refreshing, saving]);
  assert.equal(h.hc.isHidden('b'), true);
  assert.deepEqual(Object.keys(h.state.stored.items), ['a', 'b']);
});

// Hide on the details page, then Back: Home reads the list again while the save is still on its way.
for (const [name, act, left] of [
  ['an unhide after it is stored', async h => { h.hc.unhideItem('b'); await h.hc.flushPendingSave(); }, ['a']],
  ['a hide the server dropped goes', async h => { delete h.state.stored.items.b; assert.equal(await h.hc.refresh(), true); }, ['a']],
  ['the next save does not write a dropped hide back', async h => { delete h.state.stored.items.b; h.hc.hideItem(entry('c')); await h.hc.flushPendingSave(); }, ['a', 'c']]
]) {
  test(`a list read again while a save was being written: ${name}`, async t => {
    const h = setup(t, { items: { a: entry('a', 'continuewatching') } });
    let release;
    h.state.hold = new Promise(resolve => { release = resolve; });
    h.hc.hideItem(entry('b', 'continuewatching'));
    const saving = h.hc.flushPendingSave();
    await settle();
    const refreshing = h.hc.refresh();
    await settle();
    h.state.hold = null; release();
    await Promise.all([saving, refreshing]);
    assert.deepEqual(Object.keys(h.state.stored.items), ['a', 'b']);
    await act(h);
    assert.deepEqual(Object.keys(h.state.stored.items), left);
    assert.deepEqual(Object.keys(plain(h.hc.getHiddenData().items)), left);
  });
}

for (const [address, reads] of [['#/home', 1], ['#/home?tab=1', 1], ['#/home.html', 1], ['', 1], ['#/', 1],
  ['#/details?id=5', 0], ['#/movies?topParentId=1', 0], ['#/search', 0], ['#/homevideos?topParentId=2', 0]]) {
  test(`showing "${address}" reads the hidden list ${reads ? 'again' : 'not at all'}`, async t => {
    const h = setup(t, { items: { a: entry('a', 'continuewatching') } });
    await h.show(address);
    assert.equal(h.reads(), reads);
  });
}

test('unhiding one title shows no other hidden card, not even for one frame', async t => {
  const h = setup(t, { items: { a: entry('a'), b: entry('b'), show: { ...entry('show'), type: 'Series' } }, html: row('latest', 'Latest', card('a') + card('b') + card('e1', 'Episode')),
    answer: request => request.url.includes('/Items') ? { Items: [{ Id: 'e1', SeriesId: 'show' }] } : null });
  h.hc.refreshNativeCardVisibility(); h.frames(); await settle(); h.frames();
  const visible = () => [...h.document.querySelectorAll('.card')].filter(h.shown).map(el => el.dataset.id);
  assert.deepEqual(visible(), []);
  h.hc.unhideItem('a');
  assert.deepEqual(visible(), ['a']);
  h.frame();
  assert.deepEqual(visible(), ['a'], 'one frame later');
  h.frame();
  assert.deepEqual(visible(), ['a'], 'two frames later');
});

for (const [name, title, initialize] of [['Hidden Content on', 'Continue Watching', true], ['Hidden Content off, in another language', 'Weiterschauen', false]]) {
  test(`an emptied Continue Watching row goes with its heading and comes back with its next title (${name})`, async t => {
    const h = setup(t, { html: row('continuewatching', title, card('a')) + '<div class="actionSheetScroller"><button data-id="play"></button></div>', initialize });
    const section = h.document.querySelector('.verticalSection'), container = h.document.querySelector('.itemsContainer');
    h.JE.state.removeContext = { itemId: 'a', surface: 'continuewatching', card: container.firstElementChild, ts: Date.now() };
    h.JE.addRemoveButton();
    h.document.querySelector('[data-id="remove-continue-watching"]').click();
    await settle(); h.frames();
    assert.equal(h.shown(section), false, 'no title is left');
    await h.fill(container, card('b'));
    assert.equal(h.shown(section), true);
  });
}

test('a Continue Watching row that has no card yet stays', async t => {
  const h = setup(t, { items: { x: entry('x') }, html: row('continuewatching', 'Continue Watching', '') + row('latest', 'Latest', card('x')) });
  await h.show('#/home');
  assert.equal(h.shown(h.document.querySelector('.continuewatching')), true);
  assert.equal(h.shown(h.document.querySelector('.latest')), false);
});

test('with Filter Library off, hiding a second Next Up card keeps the first one hidden', async t => {
  const h = setup(t, { settings: { filterLibrary: false }, items: { x: entry('x') }, html: row('nextup', 'Next Up', card('a') + card('b') + card('c')) + row('latest', 'Latest', card('x')) });
  for (const id of ['a', 'b']) { h.hc.hideItem(entry(id, 'nextup')); h.frames(); }
  const visible = () => [...h.document.querySelectorAll('.card')].filter(h.shown).map(el => el.dataset.id);
  assert.deepEqual(visible(), ['c', 'x']);
  await h.fill(h.document.querySelector('.nextup .itemsContainer'), card('a') + card('b') + card('c'));
  assert.deepEqual(visible(), ['c', 'x'], 'and when the row is drawn again');
});

test('with Filter Next Up off, the row shows hidden titles while the library still filters', async t => {
  const h = setup(t, { settings: { filterNextUp: false }, items: { a: entry('a') }, html: row('nextup', 'Next Up', card('a')) + row('latest', 'Latest', card('a') + card('b')) });
  h.hc.refreshNativeCardVisibility(); h.frames();
  assert.deepEqual([...h.document.querySelectorAll('.card')].map(h.shown), [true, false, true]);
});

test('with Filter Library off, an episode of a hidden show is hidden in Next Up only', async t => {
  const h = setup(t, { settings: { filterLibrary: false }, items: { show: { ...entry('show'), type: 'Series' } }, html: row('nextup', 'Next Up', '') + row('latest', 'Latest', '') });
  h.window.ApiClient.ajax = async () => ({ Items: [{ Id: 'e1', SeriesId: 'show' }, { Id: 'e2', SeriesId: 'show' }] });
  await h.fill(h.document.querySelector('.latest .itemsContainer'), card('e1', 'Episode'));
  await h.fill(h.document.querySelector('.nextup .itemsContainer'), card('e2', 'Episode'));
  assert.deepEqual([...h.document.querySelectorAll('.card')].map(el => [el.dataset.id, h.shown(el)]), [['e2', false], ['e1', true]]);
});

test('Show on Cast/Actors alone puts a hide button on cast cards, and on no other card', async t => {
  const h = setup(t, { settings: { showButtonCast: true, showButtonLibrary: false }, hash: '#/details?id=m',
    html: `<div id="cast">${card('p1', 'Person', 'personCard')}</div><div id="similar">${card('m2')}</div>` });
  await h.show('#/details?id=m');
  const withButton = () => [...h.document.querySelectorAll('.card')].filter(el => el.querySelector('.je-hide-btn')).map(el => el.dataset.id);
  assert.deepEqual(withButton(), ['p1'], 'when the page is shown');
  await h.fill(h.document.getElementById('cast'), card('p2', 'Person', 'personCard')); h.timers();
  assert.deepEqual(withButton(), ['p2'], 'when the cast arrives later');

  h.document.body.insertAdjacentHTML('beforeend', '<input type="checkbox" id="hiddenShowHideButtons" checked>');
  h.load('enhanced/settingspanel/ui-panel-hidden-content.js');
  h.JE.internals.enhancedUi.wireHiddenContentListeners({ resetAutoCloseTimer() {}, closePanel() {} });
  const toggle = h.document.getElementById('hiddenShowHideButtons');
  toggle.click();
  assert.deepEqual(withButton(), []);
  toggle.click();
  assert.deepEqual(withButton(), ['p2'], 'when Show Hide Buttons is turned on again');
});

for (const [name, id, left] of [
  ['Hidden Content itself', 'hiddenContentEnabledToggle', []],
  ['Show Hide Buttons', 'hiddenShowHideButtons', []],
  ['the buttons in the library', 'hiddenShowButtonLibrary', ['person']],
  ['the buttons on the cast', 'hiddenShowButtonCast', ['film', 'set']],
  ['hiding collections', 'hiddenExperimentalCollections', ['film', 'person']],
]) test(`switched off and on again in the panel, ${name} takes the hide buttons it stands for off the cards on screen and brings them back`, async t => {
  const h = setup(t, { settings: { enabled: true, showHideButtons: true, showButtonLibrary: true, showButtonCast: true, experimentalHideCollections: true }, hash: '#/movies',
    html: card('film') + card('set', 'BoxSet') + card('person', 'Person', 'personCard') + `<input type="checkbox" id="${id}" checked>` });
  h.hc.addLibraryHideButtons();
  h.load('enhanced/settingspanel/ui-panel-hidden-content.js');
  h.JE.internals.enhancedUi.wireHiddenContentListeners({ resetAutoCloseTimer() {}, closePanel() {} });
  const withButton = () => [...h.document.querySelectorAll('.card')].filter(el => el.querySelectorAll('.je-hide-btn').length === 1).map(el => el.dataset.id);
  const toggle = h.document.getElementById(id), all = ['film', 'set', 'person'];
  assert.deepEqual(withButton(), all);
  toggle.click();
  assert.deepEqual(withButton(), left);
  toggle.click();
  assert.deepEqual(withButton(), all);
});

for (const [name, id] of [["Seerr's cards", 'hiddenShowButtonJellyseerr'], ['the page of a title', 'hiddenShowButtonDetails']])
  test(`the switch for the hide button on ${name} leaves the ones on the cards of the library as they are`, async t => {
    const h = setup(t, { settings: { enabled: true, showHideButtons: true, showButtonLibrary: true }, hash: '#/movies', html: card('film') + `<input type="checkbox" id="${id}" checked>` });
    h.hc.addLibraryHideButtons();
    h.load('enhanced/settingspanel/ui-panel-hidden-content.js');
    h.JE.internals.enhancedUi.wireHiddenContentListeners({ resetAutoCloseTimer() {}, closePanel() {} });
    const button = h.document.querySelector('.je-hide-btn');
    h.document.getElementById(id).click();
    assert.ok(button);
    assert.equal(h.document.querySelector('.je-hide-btn'), button);
  });

test('hide buttons, which nobody sees before a card is pointed at, do not hold up the cards: they are made in idle time, or as a card is reached', async t => {
  const ids = Array.from({ length: 40 }, (_, i) => `m${i}`), h = setup(t, { settings: { showButtonLibrary: true }, hash: '#/movies', html: '<div id="library"></div>' }), library = h.document.getElementById('library');
  const withButton = () => [...h.document.querySelectorAll('.card')].filter(el => el.querySelector('.je-hide-btn')).map(el => el.dataset.id);
  h.arrive(library, ids.map(id => card(id)).join(''));
  assert.deepEqual(withButton(), [], 'none before the cards are painted');
  const over = pointerType => library.children[20].querySelector('.cardBox').dispatchEvent(Object.assign(new h.window.Event('pointerover', { bubbles: true }), { pointerType }));
  over('touch');
  assert.deepEqual(withButton(), [], 'none under a finger, whose tap a phone could drop for it');
  over('mouse');
  assert.deepEqual(withButton(), ['m19', 'm20', 'm21'], 'the card pointed at, and the ones the keys go to from it');
  h.timers();
  assert.deepEqual(withButton(), ids);
  assert.equal(h.document.querySelectorAll('.je-hide-btn').length, 40, 'one each');
  // Cards that come while the others are being given theirs.
  h.arrive(library, ids.map(id => card(id)).join(''));
  library.insertAdjacentHTML('beforeend', card('late')); h.arrive(library, library.innerHTML);
  h.timers();
  assert.deepEqual(withButton(), [...ids, 'late']);
});

// With filtering off by default, of everything or of that row, the first removal creates the user's list on the server with filtering on.
for (const [what, settings] of [['turned filtering on', { enabled: false }], ['has the row filtered', { enabled: true, filterContinueWatching: false }], ['', { enabled: true }]])
  test(`a removal ${what ? `learns that the server ${what}` : 'with filtering on reads nothing again'}`, async t => {
    const h = setup(t, { settings });
    h.state.stored = { items: { a: entry('a', 'continuewatching') }, settings: { enabled: true } };
    assert.equal(await h.JE.internals.features.removeFromHomeSurface('a', 'continuewatching'), true);
    await settle();
    assert.deepEqual([h.hc.getSettings().enabled, h.hc.getSettings().filterContinueWatching], [true, true]);
    assert.equal(h.hc.isHiddenOnSurface('a', 'continuewatching'), true);
    assert.equal(h.reads(), what ? 1 : 0);
  });

test('a hidden title that reaches the page is never painted: not from a list Jellyfin kept, not in a row the server does not filter', async t => {
  const h = setup(t, { items: { a: entry('a'), b: entry('b', 'nextup'), c: entry('c', 'homesections') }, hash: '#/movies',
    html: `<div id="library"></div>${row('nextup', 'Next Up', '')}` });
  const [library, next] = [h.document.getElementById('library'), h.document.querySelector('.itemsContainer')];
  const seen = container => [...container.children].filter(h.shown).map(el => el.dataset.id);
  h.arrive(library, card('a') + card('x') + card('b'));
  assert.deepEqual(seen(library), ['x', 'b'], 'before a frame or a timer has run');
  h.window.location.hash = '#/home';
  h.arrive(next, card('a') + card('b') + card('c') + card('y'));
  assert.deepEqual(seen(next), ['y']);
});

test('the very first title removed stays away when Jellyfin draws the row anew while the server is still asked', async t => {
  const answer = deferred();
  const h = setup(t, { html: row('continuewatching', 'Continue Watching', card('a') + card('b')), answer: request => request.url.includes('/hide/a') ? answer.promise : null });
  const container = h.document.querySelector('.itemsContainer'), seen = () => [...container.children].filter(h.shown).map(el => el.dataset.id);
  const removed = h.JE.internals.features.removeFromHomeSurface('a', 'continuewatching', container.firstElementChild);
  await h.settle();
  h.arrive(container, card('a') + card('b'));
  assert.deepEqual(seen(), ['b']);
  answer.resolve({ success: true });
  assert.equal(await removed, true);
  h.frames();
  assert.deepEqual(seen(), ['b']);
});

test('a hidden title that was on the page before JE had started is gone the moment it has', t => {
  const h = setup(t, { items: { a: entry('a') }, hash: '#/movies', html: `<div id="library">${card('a')}${card('x')}</div>` });
  assert.deepEqual([...h.document.querySelectorAll('.card')].filter(h.shown).map(el => el.dataset.id), ['x'], 'before a frame or a timer has run');
});

test('the shows of episodes that arrive one after the other are asked for in one request, and known ones are hidden at once', async t => {
  const id = n => String(n).repeat(32), waiting = [];
  const h = setup(t, { items: { s: entry('show') }, html: '<div id="library"><div></div><div></div><div></div></div>',
    // A debounce as the helper is: the last call counts, when the test says that the time is up.
    helpers: { debounce: fn => { waiting.push({ fn, due: false }); const own = waiting.at(-1); return () => { own.due = true; }; } },
    answer: request => request.url.includes('/Items') ? { Items: [1, 2, 3].map(n => ({ Id: id(n), SeriesId: n === 2 ? 'other' : 'show' })) } : null });
  const library = h.document.getElementById('library'), seen = () => [...library.querySelectorAll('.card')].filter(h.shown).map(el => el.dataset.id);
  const lookups = () => h.requests.filter(r => r.type === 'GET' && r.url.includes('/Items')).length;
  const timeIsUp = async () => { for (const own of waiting) if (own.due) { own.due = false; own.fn(); } await h.settle(); h.frames(); };
  for (const n of [1, 2, 3]) h.arrive(library.children[n - 1], card(id(n), 'Episode'));
  assert.equal(lookups(), 0);
  await timeIsUp();
  assert.equal(lookups(), 1);
  assert.deepEqual(seen(), [id(2)]);
  // Back on the page later: the answers are known, so nothing is asked and nothing of the show is painted.
  h.arrive(library, [1, 2, 3].map(n => card(id(n), 'Episode')).join(''));
  assert.deepEqual(seen(), [id(2)]);
  await timeIsUp();
  assert.equal(lookups(), 1);
});

// As jellyfin-web 12 writes it outside the TV layout (cardBuilder.js getTextActionButton).
const named = (id, show) => card(id, 'Episode').replace(`<div class="cardText">${id}</div>`, `<div class="cardText"><a href="#/details?id=${show}" data-id="${show}" data-serverid="s" data-type="Series" class="itemAction textActionButton">Show</a></div>`);
test('an episode whose card names its show is hidden before it is painted, and nobody is asked', async t => {
  const h = setup(t, { items: { show: { ...entry('show'), type: 'Series' } }, html: row('nextup', 'Next Up', ''),
    answer: request => request.url.includes('/Items') ? { Items: [{ Id: 'e3', SeriesId: 'other' }] } : null });
  const container = h.document.querySelector('.itemsContainer'), lookups = () => h.requests.filter(r => r.url.includes('/Items')).length;
  h.arrive(container, named('e1', 'show') + named('e2', 'other'));
  assert.deepEqual([...container.children].map(el => h.shown(el)), [false, true]);
  h.frames(); await h.settle(); h.frames();
  assert.equal(lookups(), 0);
  h.arrive(container, named('e1', 'show') + card('e3', 'Episode'));
  await h.settle();
  assert.equal(lookups(), 1, 'only for the card that does not say');
});

test('an episode the server knew no show of a moment ago goes with its show once its card names it', async t => {
  const h = setup(t, { items: { show: { ...entry('show'), type: 'Series' } }, html: row('nextup', 'Next Up', ''),
    answer: request => request.url.includes('/Items') ? { Items: [{ Id: 'e1' }] } : null });
  const container = h.document.querySelector('.itemsContainer');
  await h.fill(container, card('e1', 'Episode'));
  assert.equal(h.shown(container.firstElementChild), true);
  h.arrive(container, named('e1', 'show'));
  assert.equal(h.shown(container.firstElementChild), false);
});

// Jellyfin keeps the pages somebody came from, hidden, and shows them again on Back as they were.
function keptPages(t, options) {
  const episodes = (...ids) => ids.map(id => card(id, 'Episode')).join('');
  const h = setup(t, { items: { show: { ...entry('show'), type: 'Series' }, f: entry('f') }, answer: request => request.url.includes('/Items') ? { Items: ['e1', 'e2', 'e3'].map(Id => ({ Id, SeriesId: 'show' })) } : null, ...options,
    html: `<div id="indexPage" class="page">${row('nextup', 'Next Up', '')}${row('latest', 'Latest', '')}</div><div id="itemDetailPage" class="page hide">${row('own', 'Next Up', '')}${row('seasons', 'Episodes', '')}</div>` });
  const list = name => h.document.querySelector(`.${name} .itemsContainer`), seen = name => [...list(name).children].filter(el => !el.classList.contains('je-hidden')).map(el => el.dataset.id);
  const page = id => { for (const el of h.document.querySelectorAll('.page')) el.classList.toggle('hide', el.id !== id); };
  return { ...h, episodes, list, seen, page };
}
test('a hidden show stays out of Next Up on Home after a title page was open, and its own page lists its episodes', async t => {
  const h = keptPages(t);
  await h.fill(h.list('nextup'), h.episodes('e1', 'x')); await h.fill(h.list('latest'), card('f') + card('g'));
  assert.deepEqual([h.seen('nextup'), h.seen('latest')], [['x'], ['g']]);
  h.page('itemDetailPage');
  await h.show('#/details?id=show');
  await h.fill(h.list('own'), h.episodes('e2')); await h.fill(h.list('seasons'), h.episodes('e2', 'e3'));
  await h.show('#/details?id=show');
  assert.deepEqual([h.seen('own'), h.seen('seasons')], [['e2'], ['e2', 'e3']], 'the page of the show');
  assert.deepEqual([h.seen('nextup'), h.seen('latest')], [['x'], ['g']], 'Home behind it');
  h.page('indexPage'); h.window.location.hash = '#/home';
  assert.deepEqual([h.seen('nextup'), h.seen('latest')], [['x'], ['g']], 'Back');
  h.hc.hideItem(entry('g')); h.frames(); await h.settle(); h.frames();
  assert.deepEqual([h.seen('nextup'), h.seen('latest')], [['x'], []]);
  assert.deepEqual([h.seen('own'), h.seen('seasons')], [['e2'], ['e2', 'e3']], 'the kept page of the show, after another title was hidden on Home');
});
test('with Filter Search off, hiding a title on the search page brings nothing back on the page behind it', async t => {
  const h = keptPages(t, { settings: { filterSearch: false } });
  await h.fill(h.list('latest'), card('f') + card('g') + h.episodes('e1'));
  assert.deepEqual(h.seen('latest'), ['g']);
  h.page('searchPage'); h.window.location.hash = '#/search';
  h.hc.hideItem(entry('z')); h.frames(); await h.settle(); h.frames();
  assert.deepEqual(h.seen('latest'), ['g']);
});

test('with Filter Search off, the eye on a card of the results says what the list says: after its own press, after Undo, after an unhide elsewhere', async t => {
  const h = setup(t, { settings: { showButtonLibrary: true, filterSearch: false }, hash: '#/search', html: '<div id="searchPage" class="page"><div class="results"></div></div>' });
  await h.fill(h.document.querySelector('.results'), card('f') + card('g')); h.timers();
  const [film, other] = [...h.document.querySelectorAll('.je-hide-btn')], crossed = button => button.classList.contains('je-already-hidden');
  const paint = async () => { h.frames(); await h.settle(); h.frames(); };
  film.click(); h.document.querySelector('.je-hide-confirm-hide').click(); await paint();
  assert.equal(h.hc.isHidden('f'), true);
  assert.equal(h.shown(film), true, 'that filter is off');
  assert.deepEqual([crossed(film), crossed(other)], [true, false]);
  h.document.querySelector('.je-undo-btn').click(); await paint();
  assert.deepEqual([h.hc.isHidden('f'), crossed(film)], [false, false]);
  h.hc.hideItem(entry('g')); await paint();
  assert.deepEqual([crossed(film), crossed(other)], [false, true]);
  h.hc.unhideItem('g'); await paint();
  assert.equal(crossed(other), false);
});

const crossed = h => [...h.document.querySelectorAll('.je-hide-btn')].map(button => button.classList.contains('je-already-hidden'));
test('with Filter Next Up off, hiding an entire show crosses the eye of each of its episodes, and one press shows the show again', async t => {
  const h = setup(t, { settings: { showButtonLibrary: true, filterNextUp: false }, html: row('nextup', 'Next Up', '') });
  h.window.ApiClient.getItem = async (_user, Id) => Id === 'show' ? { Id, Type: 'Series', Name: 'Show' } : { Id, Type: 'Episode', Name: Id, SeriesId: 'show', SeriesName: 'Show' };
  await h.fill(h.document.querySelector('.itemsContainer'), card('e1', 'Episode') + named('e2', 'show') + named('x', 'other')); h.timers();
  const paint = async () => { h.frames(); await h.settle(); h.frames(); };
  assert.deepEqual(crossed(h), [false, false, false]);
  h.document.querySelector('.je-hide-btn').click();
  [...h.document.querySelectorAll('.je-hide-confirm-hide')].find(button => button.textContent === 'hidden_content_confirm_hide_show').click(); await paint();
  assert.equal(h.hc.isHidden('show'), true);
  assert.equal([...h.document.querySelectorAll('.card')].every(h.shown), true, 'that filter is off');
  assert.deepEqual(crossed(h), [true, true, false]);
  h.document.querySelector('.je-hide-btn').click(); await paint();
  assert.deepEqual([h.document.querySelector('.je-hide-confirm-overlay'), h.hc.isHidden('show'), h.hc.isHidden('e1')], [null, false, false]);
  assert.deepEqual(crossed(h), [false, false, false]);
});

test('an episode in the search results that is hidden itself and with its show takes two presses, as on its own page', async t => {
  const h = setup(t, { items: { show: { ...entry('show'), type: 'Series' }, e1: entry('e1') }, settings: { showButtonLibrary: true, filterSearch: false }, hash: '#/search', html: '<div class="results"></div>' });
  await h.fill(h.document.querySelector('.results'), named('e1', 'show') + named('e2', 'show')); h.timers();
  const [eye] = h.document.querySelectorAll('.je-hide-btn');
  assert.deepEqual(crossed(h), [true, true]);
  eye.click();
  assert.deepEqual([h.hc.isHidden('e1'), h.hc.isHidden('show'), crossed(h)], [false, true, [true, true]]);
  eye.click();
  assert.deepEqual([h.hc.isHidden('show'), crossed(h)], [false, [false, false]]);
});

// As jellyfin-web 12 marks its title page (itemDetails: renderName, and the "Mark played" button's setItem).
for (const [where, title, type] of [
  ['the page of the show', '<h1 class="itemName">Show</h1></div><button class="btnPlaystate" data-id="show" data-type="Series"></button>', 'Season'],
  ['the page of another episode', '<h1><a data-id="show" data-type="Series">Show</a></h1></div><button class="btnPlaystate" data-id="e9" data-type="Episode"></button>', 'Episode']
]) test(`on ${where}, the eye on a card of the hidden show is crossed, and nobody is asked`, async t => {
  const h = setup(t, { items: { show: { ...entry('show'), type: 'Series' } }, settings: { showButtonLibrary: true }, hash: '#/details?id=x',
    html: `<div id="itemDetailPage" class="page"><div class="nameContainer">${title}<div class="itemsContainer"></div></div>` });
  await h.fill(h.document.querySelector('.itemsContainer'), card('c1', type) + card('film')); h.timers();
  assert.equal([...h.document.querySelectorAll('.card')].every(h.shown), true);
  assert.deepEqual(crossed(h), [true, false]);
  h.hc.unhideItem('show');
  assert.deepEqual(crossed(h), [false, false]);
  assert.equal(h.requests.filter(r => r.url.includes('/Items')).length, 0);
});

// A collection holds single episodes, and nothing on its page says of which show they are.
const inCollection = (t, options) => {
  const h = setup(t, { hash: '#/details?id=box', ...options, settings: { showButtonLibrary: true, ...options.settings },
    html: '<div id="itemDetailPage" class="page"><div class="nameContainer"><h1 class="itemName">Best of</h1></div><button class="btnPlaystate" data-id="box" data-type="BoxSet"></button><div class="itemsContainer"></div></div>' });
  return { ...h, questions: () => h.requests.filter(r => r.url.includes('/Items')).length, paint: async () => { await h.settle(); h.frames(); await h.settle(); h.frames(); },
    all: () => [...h.document.querySelectorAll('.card')].every(h.shown) };
};
const ALL_FILTERS = ['filterLibrary', 'filterDiscovery', 'filterSearch', 'filterUpcoming', 'filterCalendar', 'filterRecommendations', 'filterRequests', 'filterNextUp', 'filterContinueWatching'];
for (const filters of ['as they are by default', 'all off']) test(`on the page of a collection, the eyes follow the show the server names, and no card goes (filters ${filters})`, async t => {
  const settings = filters === 'all off' ? Object.fromEntries(ALL_FILTERS.map(name => [name, false])) : {};
  const h = inCollection(t, { settings, answer: request => request.url.includes('/Items') ? { Items: [{ Id: 'e1', SeriesId: 'show' }, { Id: 'e2', SeriesId: 'other' }] } : null });
  h.arrive(h.document.querySelector('.itemsContainer'), card('e1', 'Episode') + card('e2', 'Episode') + card('film'));
  h.timers(); await h.paint();
  assert.equal(h.questions(), 0, 'nothing is hidden: nobody needs to know');
  h.hc.hideItem({ ...entry('show'), type: 'Series' }); await h.paint();
  assert.deepEqual(crossed(h), [true, false, false]);
  assert.equal(h.all(), true);
  const asked = h.questions();
  h.document.querySelector('.je-hide-btn').click(); await h.paint();
  assert.deepEqual([h.hc.isHidden('show'), h.hc.isHidden('e1'), crossed(h)], [false, false, [false, false, false]]);
  h.hc.hideItem({ ...entry('other'), type: 'Series' }); await h.paint();
  assert.deepEqual([crossed(h), h.all(), h.questions()], [[false, true, false], true, asked], 'known from then on');
});

/** Cards that come together are asked about together, as in the browser. */
const together = { debounce: fn => { let due = false; return () => { if (due) return; due = true; queueMicrotask(() => { due = false; fn(); }); }; } };

// Jellyfin keeps the page of the collection behind the next one, and brings it back as it was.
test('the eyes of a collection that was left before the server named the shows are right on the way back', async t => {
  let answers; const named = new Promise(resolve => { answers = resolve; });
  const h = inCollection(t, { helpers: together, answer: request => request.url.includes('/Items') ? named : null });
  const leaveFor = async hash => { h.document.dispatchEvent(new h.window.Event('viewhide', { bubbles: true })); h.window.location.hash = hash; await h.settle(); };
  h.arrive(h.document.querySelector('.itemsContainer'), card('e1', 'Episode') + card('e2', 'Episode'));
  h.timers(); await h.paint();
  h.hc.hideItem({ ...entry('show'), type: 'Series' }); await h.paint();
  assert.deepEqual([h.questions(), crossed(h)], [1, [false, false]]);
  await leaveFor('#/details?id=other');
  answers({ Items: [{ Id: 'e1', SeriesId: 'show' }, { Id: 'e2', SeriesId: 'other' }] }); await h.paint();
  await leaveFor('#/details?id=box'); await h.paint();
  assert.deepEqual([crossed(h), h.all(), h.questions()], [[true, false], true, 1]);
});

test('a server that fails is asked for the shows of a collection once for each change of the list, not again and again', async t => {
  const h = inCollection(t, { helpers: together,
    answer: request => { if (request.url.includes('/Items')) throw new Error('busy'); return null; } });
  h.arrive(h.document.querySelector('.itemsContainer'), card('e1', 'Episode') + card('e2', 'Episode'));
  h.timers(); await h.paint();
  for (const [id, questions] of [['f', 1], ['g', 2]]) {
    h.hc.hideItem(entry(id)); await h.paint(); await h.paint();
    assert.deepEqual([crossed(h), h.all(), h.questions()], [[false, false], true, questions]);
  }
});

test('without :has(), an emptied row goes with its heading too, and comes back with its next title', async t => {
  const h = setup(t, { items: { a: entry('a', 'continuewatching'), b: entry('b', 'continuewatching') }, html: row('continuewatching', 'Continue Watching', '') + row('latest', 'Latest', card('x')), hasHas: false });
  const [section, latest] = h.document.querySelectorAll('.verticalSection'), container = h.document.querySelector('.itemsContainer');
  await h.fill(container, card('a') + card('c')); await h.settle();
  assert.equal(h.shown(section), true, 'one title is left');
  h.hc.hideItem(entry('c', 'continuewatching')); h.frames(); await h.settle();
  assert.equal(h.shown(section), false, 'no title is left');
  assert.equal(h.shown(latest), true);
  h.hc.unhideItem('a'); h.frames(); await h.settle();
  assert.equal(h.shown(section), true, 'unhidden');
  await h.fill(container, card('a') + card('b')); h.hc.hideItem(entry('a', 'continuewatching')); h.frames(); await h.settle();
  assert.equal(h.shown(section), false);
  container.innerHTML = ''; await h.settle();
  assert.equal(h.shown(section), true, 'it loads again');
  await h.fill(container, card('d')); await h.settle();
  assert.equal(h.shown(section), true, 'a new title');
  h.hc.hideItem(entry('d', 'continuewatching')); h.frames(); await h.settle();
  assert.equal(h.shown(section), false, 'the new title goes too');
  assert.equal([...h.document.styleSheets].some(sheet => [...sheet.cssRules].some(rule => rule.selectorText?.includes(':has('))), false);
});

test('on a TV the highlight goes to the card beside the one taken off, whoever gives it back to that card', async t => {
  const tvCard = id => `<button class="card" data-id="${id}" data-type="Movie" data-positionticks="1"></button>`;
  const h = setup(t, { html: `<div class="page">${row('continuewatching', 'Continue Watching', ['a', 'b', 'c'].map(tvCard).join(''))}${row('discover', 'Another plugin', '<div class="card" data-id="p"></div>')}${row('latest', 'Latest', tvCard('d'))}<div id="favorites">${row('favorites', 'Movies', tvCard('e'))}</div></div>`, tv: true });
  // Favorites is a tab of the same page, with its cards still there after it was left: nothing of it is laid out.
  h.window.Element.prototype.getClientRects = function () { return this.closest('#favorites, .je-hidden') ? [] : [{}]; };
  const card = id => h.document.querySelector(`[data-id="${id}"]`), remove = id => h.JE.internals.features.removeFromHomeSurface(id, 'continuewatching', card(id)), at = () => h.document.activeElement.dataset.id;
  // Jellyfin's menu gives the focus back to the card it was opened from, once it has closed.
  h.document.activeElement.blur(); await remove('b'); card('b').focus();
  assert.equal(at(), 'c');
  await remove('c');
  assert.equal(at(), 'a', 'it had the highlight itself, and was the last of its row');
  await remove('a');
  assert.equal(at(), 'd', 'the row is empty: the next one on the page that takes it');
  card('b').classList.remove('je-hidden'); await h.JE.internals.features.removeFromHomeSurface('d', 'continuewatching', card('d'));
  assert.equal(at(), 'b', 'no card follows that can be seen: the one before');
  card('b').classList.remove('je-hidden'); card('b').focus();
  assert.equal(at(), 'b', 'back on the page');
});

test('the arrows Jellyfin gives a row for a mouse lead on past a hidden title, in both reading directions', async t => {
  const pair = '<div class="emby-scrollbuttons"><button class="emby-scrollbuttons-button" data-direction="left"></button><button class="emby-scrollbuttons-button" data-direction="right"></button></div>';
  const h = setup(t, { html: `<div class="verticalSection latest">${pair}<div class="emby-scroller"><div class="itemsContainer scrollSlider">${[...'abcdefghijklmnop'].map(id => card(id)).join('')}</div></div></div>` });
  const scroller = h.document.querySelector('.emby-scroller'), strip = scroller.firstElementChild, errors = [];
  h.window.addEventListener('error', event => { errors.push(event.message); event.preventDefault(); });
  Object.defineProperty(h.window.HTMLElement.prototype, 'offsetWidth', { get() { return !this.classList.contains('card') ? 900 : this.classList.contains('je-hidden') ? 0 : 200; } });
  let at = 0;
  scroller.getScrollPosition = () => at;
  scroller.scrollToPosition = to => { at = to; };
  // As elements/emby-scrollbuttons/utils.ts: it counts in cards as wide as the first.
  h.document.querySelector('[data-direction=right]').addEventListener('click', () => {
    const items = [...strip.children], last = Math.floor((Math.abs(at) + scroller.offsetWidth) / items[0].offsetWidth);
    scroller.scrollToPosition(last * (items[last] || items[last - 1]).offsetWidth);
  });
  // Whoever closes a list or a card's overview at a click elsewhere.
  let presses = 0, heard = 0;
  h.document.addEventListener('click', () => { heard++; });
  const press = side => { presses++; h.document.querySelector(`[data-direction=${side}]`).click(); return at; };
  await h.show('#/home');
  assert.equal(press('right'), 800, 'no title is hidden: Jellyfin\'s own step');
  at = 0;
  for (const [id, what] of [['a', 'the first title'], ['e', 'the title at the edge too']]) {
    h.hc.hideItem(entry(id)); h.frames(); await h.settle();
    assert.deepEqual([press('right'), press('right'), press('left'), press('left')], [800, 1600, 800, 0], what);
  }
  h.document.documentElement.dir = 'rtl';
  assert.deepEqual([press('right'), press('right'), press('left')], [-800, -1600, -800]);
  assert.deepEqual([errors, heard], [[], presses]);
});

test('a press beside a hidden title in a row that only Jellyfin can move (its library tabs, elements/emby-scroller/Scroller.tsx) is Jellyfin\'s', async t => {
  const h = setup(t, { hash: '#/movies', html: `<div class="verticalSection"><div class="emby-scrollbuttons"><button class="emby-scrollbuttons-button btnPrev"></button><button class="emby-scrollbuttons-button btnNext"></button></div><div class="emby-scroller"><div class="itemsContainer scrollSlider">${[...'abc'].map(id => card(id)).join('')}</div></div></div>` });
  Object.defineProperty(h.window.HTMLElement.prototype, 'offsetWidth', { get() { return this.classList.contains('je-hidden') ? 0 : 200; } });
  const pressed = [];
  for (const button of h.document.querySelectorAll('button')) button.addEventListener('click', () => { pressed.push(button.classList[1]); });
  h.hc.hideItem(entry('c')); h.frames(); await h.settle();
  assert.equal(h.shown(h.document.querySelector('[data-id=c]')), false);
  for (const button of h.document.querySelectorAll('.emby-scrollbuttons-button')) button.click();
  assert.deepEqual(pressed, ['btnPrev', 'btnNext']);
});

/**
 * Rows of Jellyfin's as a mouse gets them (elements/emby-scroller, lib/scroller): 900 wide, 400 for each title that can be seen. Jellyfin
 * measures one when its own box changes, and shows the arrows by what it measured then: `stands` says the end it knows and the true one.
 */
function measured(h) {
  const observers = new Set();
  h.window.ResizeObserver = class {
    sizes = new Map();
    constructor(tell) { this.tell = tell; observers.add(this); }
    observe(element) { this.sizes.set(element, 0); }
    unobserve(element) { this.sizes.delete(element); }
    disconnect() { this.sizes.clear(); }
  };
  const ends = [...h.document.querySelectorAll('.emby-scroller')].map(row => {
    const strip = row.firstElementChild, width = () => row.closest('.hide') ? 0 : 900;
    const end = () => width() && Math.max(900, 400 * strip.querySelectorAll('.card:not(.je-hidden)').length);
    Object.defineProperty(row, 'clientWidth', { get: width });
    Object.defineProperties(strip, { offsetWidth: { get: width }, scrollWidth: { get: end } });
    const known = { end: end(), times: 0 };
    row.getScrollEventName = () => 'scrollanimate';
    row.getScrollSize = () => known.end;
    row.scroller = { reload() { known.end = end(); known.times++; } };
    return { known, end };
  });
  /** The browser lays the page out, and tells of the boxes that are another size since. */
  const layout = () => {
    for (const { tell, sizes } of observers) {
      const other = [...sizes.keys()].filter(element => element.clientWidth !== sizes.get(element));
      for (const element of other) sizes.set(element, element.clientWidth);
      if (other.length) tell(other.map(target => ({ target })));
    }
  };
  return { times: () => ends.map(({ known }) => known.times),
    async stands() { for (let i = 0; i < 2; i++) { h.frames(); await h.settle(); layout(); } return ends.map(({ known, end }) => [known.end, end()]); } };
}
const strip = (ids, surface = 'latest') => `<div class="verticalSection ${surface}"><h2 class="sectionTitle">${surface}</h2><div class="emby-scroller"><div class="itemsContainer scrollSlider">${ids.map(id => card(id)).join('')}</div></div></div>`;

test('a row of Jellyfin\'s is measured again when a title of it is hidden or shown again: its arrows go when the rest fits, and come back', async t => {
  const h = setup(t, { items: { x: entry('x') }, html: strip(['a', 'b', 'c']) + strip(['d', 'e', 'f']) }), rows = measured(h);
  await h.show('#/home');
  assert.deepEqual([await rows.stands(), rows.times()], [[[1200, 1200], [1200, 1200]], [0, 0]], 'nothing in them is hidden');
  h.hc.hideItem(entry('a'));
  assert.deepEqual(await rows.stands(), [[900, 900], [1200, 1200]]);
  h.hc.unhideItem('a');
  assert.deepEqual(await rows.stands(), [[1200, 1200], [1200, 1200]]);
  assert.equal(rows.times()[1], 0, 'the other row stays as it is');
});

test('a title hidden and shown again on other pages: the row on Home is right each time somebody comes back to it', async t => {
  const h = setup(t, { items: { x: entry('x') }, html: `<div class="mainAnimatedPage page" id="indexPage">${strip(['a', 'b', 'c'])}</div><div class="mainAnimatedPage page hide" id="itemDetailPage"></div>` }), rows = measured(h);
  const [home, other] = h.document.querySelectorAll('.mainAnimatedPage');
  const go = async address => { for (const page of [home, other]) page.classList.toggle('hide', (page === home) !== (address === '#/home')); await h.show(address); return rows.stands(); };
  await go('#/home');
  await go('#/details?id=a');
  h.hc.hideItem(entry('a')); await rows.stands();
  assert.deepEqual(await go('#/home'), [[900, 900]]);
  await go('#/hidden-content');
  h.hc.unhideItem('a'); await rows.stands();
  assert.deepEqual(await go('#/home'), [[1200, 1200]]);
});

for (const list of ['on', 'off']) test(`a removal from Continue Watching that the server refuses: the row ends where its titles end again (hidden list ${list})`, async t => {
  const answer = deferred();
  const h = setup(t, { initialize: list === 'on', html: strip(['a', 'b', 'c'], 'continuewatching'), answer: request => request.url.includes('/hide/a') ? answer.promise : null }), rows = measured(h);
  await h.show('#/home');
  const removed = h.JE.internals.features.removeFromHomeSurface('a', 'continuewatching', h.document.querySelector('[data-id=a]'));
  assert.deepEqual(await rows.stands(), [[900, 900]]);
  answer.reject(new Error('it is gone'));
  assert.equal(await removed, false);
  assert.deepEqual(await rows.stands(), [[1200, 1200]]);
});

test('Jellyfin draws a row anew, and the title that was hidden in it is not there any more: the row ends where its titles end', async t => {
  const h = setup(t, { items: { x: entry('x') }, html: strip(['a', 'b', 'c']) }), rows = measured(h);
  await h.show('#/home');
  h.hc.hideItem(entry('a'));
  assert.deepEqual(await rows.stands(), [[900, 900]]);
  h.document.querySelector('.itemsContainer').innerHTML = card('b') + card('c') + card('d');
  assert.deepEqual(await rows.stands(), [[1200, 1200]]);
});
