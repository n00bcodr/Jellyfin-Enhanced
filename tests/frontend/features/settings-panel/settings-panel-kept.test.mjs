import test from 'node:test';
import assert from 'node:assert/strict';
import { createHarness, deferred } from '../../helpers/harness.mjs';
import { contractValue } from '../../contracts/fixtures.mjs';
import { liveFixture } from '../../helpers/live.mjs';
import { advance, settle } from '../../helpers/runtime/clock.mjs';
import { pressEnter } from '../../helpers/window-keys.mjs';

// What opening the settings panel, moving about in it and closing it cost: elements built, requests, saves.

const flush = () => new Promise(resolve => setImmediate(resolve));

/** The real dialog host over the real settings save path: two sections, a switch that shows a setting, a number and a search. */
function panelHarness(t, phone = false) {
  const requests = [], live = liveFixture(), userChanged = [];
  let revision = 1;
  const h = createHarness({
    html: '<button id="opener">open</button>',
    JE: {
      pluginConfig: { HelpPanelAutocloseDelay: 60000 }, userConfig: { settings: { isAdmin: false, autoPauseEnabled: false }, settingsRevision: 'r1', shortcuts: { Shortcuts: [] } },
      currentSettings: {}, t: key => key, toast() {}, keyListener() {}, initializeShortcuts() {}, state: { activeShortcuts: { x: '1' } }, live: live.live,
      session: { getEpoch: () => 1, onUserChange: (_name, callback) => { userChanged.push(callback); } },
      themer: { getThemeVariables: () => ({ panelBg: '#000', secondaryBg: '#111', primaryAccent: '#0af', altAccent: '#222', blur: '0px', textColor: '#fff', logo: '' }) },
    },
    apiClient: { ajax: async request => { requests.push(request); await h.answers?.(request); if (request.url.includes('shortcuts.json')) return { Shortcuts: [] }; return request.type === 'POST' ? { Revision: `r${++revision}` } : contractValue('RevisionedSettingsResponse', { Revision: `r${revision}`, Settings: { IsAdmin: false } }); } },
    globals: { matchMedia: () => ({ get matches() { return phone; }, addEventListener() {}, removeEventListener() {} }) },
  });
  t.after(() => h.close());
  for (const file of ['contracts/bootstrap.js', 'core/lifecycle.js', 'core/ui-kit.js', 'enhanced/config.js']) h.load(file);
  h.JE.currentSettings = h.JE.loadSettings();
  h.JE.escapeHtml = h.JE.core.ui.escapeHtml;
  h.JE.core.dom ??= { afterNextPaint: callback => { h.window.setTimeout(callback, 20); } };
  h.JE.loader = { ensure: async () => {} };
  h.window.Element.prototype.getClientRects = function () { return [{ width: 1, height: 1 }]; };
  h.load('enhanced/settingspanel/ui-panel.js');
  const ui = h.JE.internals.enhancedUi, closers = [];
  ui.buildPanelHtml = () => `<div class="panel-header"><div id="jePanelTitle">JE</div><button id="closeSettingsPanel">x</button></div>
    <div class="je-panel-dock"><select id="jePanelSection"></select></div><div class="je-panel-body"><nav class="je-panel-nav"><input id="jePanelSearch"><ul id="jePanelSearchResults" hidden></ul><div class="je-panel-nav-items"></div></nav><div class="je-panel-main"><button id="jePanelBack"></button>
    <section class="je-pane" data-pane="player"><h3 class="je-pane-title">Player</h3><input type="checkbox" id="autoPauseToggle"${h.JE.currentSettings.autoPauseEnabled ? ' checked' : ''}><input id="delay" type="number" value="5"><input type="checkbox" id="elsewhere"${h.elsewhere ? ' checked' : ''}><button class="shortcut-key" data-action="OpenSearch">/</button><button>Manage (${h.count ?? 0})</button></section>${h.JE.spoilerBlur?.buildSettingsHtml({ presetBoxBackground: '#111', toggleAccentColor: '#0af' }) ?? ''}
    <section class="je-pane" data-pane="ui"><h3 class="je-pane-title">Interface</h3></section></div></div>`;
  ui.wireMiscSettingsControls = ctx => { h.ctx = ctx; ctx.onClose(() => closers.push('down')); h.wired?.(ctx); };
  const posts = () => requests.filter(r => r.type === 'POST').map(r => JSON.parse(r.data).Settings);
  const on = id => h.document.getElementById(id), panel = () => on('jellyfin-enhanced-panel');
  return Object.assign(h, { live, userChanged, requests, closers, posts, on, panel,
    /** A phone that is turned: upright it shows the sections as a list, sideways next to the open one. */
    turn(upright) { phone = upright; },
    section: slug => panel().querySelector(`[data-tab="${slug}"]`), shown: () => panel().querySelector('.je-pane.active').dataset.pane,
    fire: (target, type) => target.dispatchEvent(new h.window.Event(type, { bubbles: true })),
    async open() { await h.JE.showEnhancedPanel(); await flush(); return panel(); },
    async shut() { on('closeSettingsPanel').click(); await flush(); assert.equal(panel(), null); } });
}

test('a panel opened again is the one that was closed: nothing of it is built a second time', async t => {
  const h = panelHarness(t);
  const first = await h.open();
  h.section('ui').click();
  h.on('jePanelSearch').value = 'pla';
  h.fire(h.on('jePanelSearch'), 'input');
  assert.equal(h.section('ui').style.display, 'none');
  first.style.transform = 'none'; first.style.left = '31px';
  await h.shut();
  assert.deepEqual(h.closers, [], 'a closed panel is not taken down');
  assert.equal(h.document.getElementById('jePanelSheet'), null);
  h.on('opener').focus();
  assert.equal(await h.open(), first);
  // As a new one opens: on the section used last, in the middle, with nothing in the search.
  assert.deepEqual([h.shown(), h.on('jePanelSearch').value, h.section('ui').style.display, first.style.left, first.style.transform], ['ui', '', '', '50%', 'translate(-50%, -50%)']);
  assert.equal(h.document.activeElement, first);
  h.document.dispatchEvent(new h.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  assert.equal(h.panel(), null);
  assert.equal(h.document.activeElement.id, 'opener');
});

test('on a TV the first control has the focus, never the whole panel, from which a remote reaches nothing', async t => {
  const h = panelHarness(t), focused = () => h.document.activeElement.id;
  h.document.documentElement.classList.add('layout-tv');
  for (const time of ['the first time', 'opened again']) {
    h.on('opener').focus();
    const panel = await h.open();
    assert.equal(focused(), 'closeSettingsPanel', time);
    assert.ok(panel.classList.contains('focuscontainer'), 'its arrows stay in the panel');
    const held = new h.window.KeyboardEvent('keydown', { key: 'Enter', repeat: true, bubbles: true, cancelable: true });
    h.document.activeElement.dispatchEvent(held);
    assert.equal(held.defaultPrevented, true, 'the key that opened it, held too long, does not press that control');
    // A key that was set, for example, gives the focus to the panel.
    h.section('ui').focus();
    panel.focus();
    assert.equal(focused(), 'closeSettingsPanel');
    await h.shut();
    assert.equal(focused(), 'opener');
  }
});

// (Like Firefox, the browser of these tests sends no "blur" when what has the focus leaves the page. Chromium sends one.)
test('on a TV the subtitle position is not held any more when the settings were left with Back and are opened again', async t => {
  const h = panelHarness(t);
  h.document.documentElement.classList.add('layout-tv');
  // The section itself, not this file's stand-in.
  for (const file of ['tags/rating-sources.js', 'enhanced/icons.js', 'enhanced/helpers.js', 'enhanced/player/subtitles.js', 'enhanced/settingspanel/ui-panel-settings.js', 'enhanced/settingspanel/ui-panel-template.js']) h.load(file);
  Object.assign(h.JE.currentSettings, { subtitleHorizontalPosition: 50, subtitleVerticalPosition: 90 });
  const press = (key, keyCode) => { h.document.activeElement.dispatchEvent(new h.window.KeyboardEvent('keydown', { key, keyCode, bubbles: true, cancelable: true })); };
  const first = await h.open();
  h.on('subtitlePositionGrid').focus();
  press('Enter', 13); press('Escape', 27);
  assert.equal(h.panel(), null);
  assert.equal(await h.open(), first, 'the same panel is shown again');
  h.on('subtitlePositionGrid').focus();
  press('ArrowDown', 40);
  assert.equal(h.JE.currentSettings.subtitleVerticalPosition, 90, 'the arrow leads on to the next control');
});

test('OK held too long on Close does not press what opened the panel', async t => {
  const h = panelHarness(t);
  let pressed = 0;
  h.on('opener').addEventListener('click', () => { pressed++; });
  h.on('opener').focus();
  await h.open();
  h.on('closeSettingsPanel').focus();
  pressEnter(h);
  assert.deepEqual([h.panel(), h.document.activeElement.id], [null, 'opener']);
  pressEnter(h, true);
  assert.equal(pressed, 0);
});

// Typing Japanese, for example: the first Escape gives up the word being written. (229: the input method has the key. Safari sends it after the word has ended.)
for (const [browser, isComposing] of [['Chrome and Firefox', true], ['Safari', false]]) test(`Escape that only gives up a word an input method is writing leaves the settings and their search open (${browser})`, async t => {
  const h = panelHarness(t);
  await h.open();
  search(h);
  const escape = given => { h.document.activeElement.dispatchEvent(new h.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true, ...given })); };
  const seen = () => [!!h.panel(), h.on('jePanelSearch').value];
  escape({ keyCode: 229, isComposing });
  assert.deepEqual(seen(), [true, 'interf']);
  escape({ keyCode: 27 });
  assert.notDeepEqual(seen(), [true, 'interf'], 'the next Escape is the page\'s again');
});

/** Back on a TV: the keys of remotes, and a step back in the history, which the browsers of TVs and some apps take instead. */
const BACKS = [['Escape', { key: 'Escape' }], ['the key of an LG remote', { key: 'GoBack', keyCode: 461 }], ['the key of a Samsung remote', { key: 'Unidentified', keyCode: 10009 }], ['a step in the history', null]];

/** Home, a film's page and the settings over it, with Jellyfin's own answer to a Back that nobody took. */
async function panelOverFilm(t, layout = 'tv') {
  const h = panelHarness(t, layout === 'mobile'), { window, document } = h, { history } = window;
  document.documentElement.classList.add(`layout-${layout}`);
  for (const file of ['ui-panel-shortcut-editor.js', 'ui-entry-points.js']) h.load(`enhanced/settingspanel/${file}`);
  for (const address of ['#/home', '#/details?id=1']) history.pushState({ idx: history.length }, '', address);
  window.addEventListener('keydown', event => { if (!event.defaultPrevented) history.back(); });
  h.on('opener').focus();
  await h.open();
  const press = (key, repeat = false) => (key ? document.activeElement.dispatchEvent(new window.KeyboardEvent('keydown', { ...key, repeat, bubbles: true, cancelable: true })) : history.back());
  return Object.assign(h, { history, press,
    async back(key) { press(key); await advance(600); return h.where(); },
    where: () => [window.location.hash, h.panel() ? 'settings' : 'page', document.activeElement.className || document.activeElement.id || 'nothing'] });
}

for (const [name, key] of BACKS) test(`on a TV the first Back (${name}) lets go of the key being set, the next closes the settings, and only then the page is left`, async t => {
  const h = await panelOverFilm(t);
  h.document.querySelector('.shortcut-key').focus();
  assert.deepEqual(await h.back(key), ['#/details?id=1', 'settings', 'closeSettingsPanel']);
  assert.equal(h.JE.state.activeShortcuts.OpenSearch, undefined, 'Back is no key to be set');
  h.on('delay').focus();
  assert.deepEqual(await h.back(key), ['#/details?id=1', 'page', 'opener']);
  assert.equal((await h.back(key))[0], '#/home');
});

for (const [from, key] of [['the field', BACKS[1][1]], ['a result', BACKS[1][1]], ['a result, a step in the history', null]]) test(`on a TV the first Back (from ${from}) ends the search of the settings, and the next closes them`, async t => {
  const h = await panelOverFilm(t), box = h.on('jePanelSearch');
  h.ctx.registerSearch({ pane: 'ui', search: () => [{ label: 'Colour', path: 'Interface', run() {} }] });
  box.value = 'interf';
  h.fire(box, 'input');
  const result = h.on('jePanelSearchResults').querySelector('button');
  (from === 'the field' ? box : result).focus();
  assert.deepEqual(await h.back(key), ['#/details?id=1', 'settings', from === 'the field' ? 'jePanelSearch' : 'tab-button active']);
  assert.deepEqual([box.value, h.on('jePanelSearchResults').hidden, h.section('player').style.display], ['', true, '']);
  assert.deepEqual(await h.back(key), ['#/details?id=1', 'page', 'opener']);
});

test("on a phone the browser's Back goes from a section to the list of sections, then closes the settings, and only then leaves the page", async t => {
  const h = await panelOverFilm(t, 'mobile'), open = () => (h.panel() ? h.panel().querySelector('.je-pane-open') ? 'a section' : 'the list of sections' : 'page');
  h.section('ui').click();
  for (const next of ['the list of sections', 'page']) assert.deepEqual([(await h.back(null))[0], open()], ['#/details?id=1', next]);
  assert.equal(h.document.activeElement.id, 'opener');
  await h.open();
  await h.shut();
  await settle();
  assert.equal((await h.back(null))[0], '#/home', 'closed with their button they leave no step behind');
});

/**
 * The steps in the history a page adds, each with whether a press came before it since the last step back. The Back button of
 * a browser passes over the others and may leave the site; `history.back()` does not, so no test sees that. (Escape is no press.)
 */
function stepsAdded(h) {
  const { window, history } = h, { pushState } = history, added = [];
  let pressed = false;
  window.addEventListener('popstate', () => { pressed = false; }, true);
  for (const type of ['click', 'keydown', 'input']) window.addEventListener(type, event => { if (event.key !== 'Escape') pressed = true; }, true);
  history.pushState = function (...step) { added.push(pressed ? 'by a press' : 'by itself'); return pushState.apply(this, step); };
  return added;
}

const search = h => { const box = h.on('jePanelSearch'); h.fire(box, 'click'); box.focus(); box.value = 'interf'; h.fire(box, 'input'); };
const twoQuickBacks = async h => { h.window.addEventListener('popstate', () => { h.history.back(); }, { once: true }); await h.back(null); };
/** A window as the tag settings draw them, opened from a section. */
function innerWindow(h) {
  h.section('player').focus();
  h.panel().insertAdjacentHTML('beforeend', '<div class="je-inner" role="dialog" aria-modal="true" tabindex="-1"></div>');
  const inside = h.panel().lastElementChild;
  inside.addEventListener('keydown', event => { if (event.key !== 'Escape') return; event.stopPropagation(); inside.remove(); });
  h.section('player').click();
  return inside;
}
/** What lies over the list of sections, or over the page, in the settings; and how many Backs it takes. */
const LAYERS = [
  ['mobile', 'a section', 1, h => { h.section('ui').click(); }],
  ['mobile', 'a key being set in a section', 2, h => { h.section('player').click(); h.document.querySelector('.shortcut-key').focus(); }],
  ['mobile', 'the search', 1, search],
  ['tv', 'the search', 1, search],
  ['tv', 'a window inside', 1, h => { innerWindow(h).focus(); }],
  ['mobile', 'a window over a section with the search open', 3, h => { search(h); innerWindow(h).focus(); }],
];
for (const [layout, name, over, go] of LAYERS) test(`${layout === 'tv' ? 'on a TV' : 'on a phone'} ${name} in the settings has its step in the history from the press that opened it, and Back adds none`, async t => {
  const h = await panelOverFilm(t, layout), added = stepsAdded(h);
  go(h);
  for (let left = over; left >= 0; left--) assert.deepEqual((await h.back(null)).slice(0, 2), ['#/details?id=1', left ? 'settings' : 'page']);
  assert.deepEqual(added, Array(over).fill('by a press'));
  assert.equal((await h.back(null))[0], '#/home', 'and none is left behind');
});

/** What lies over the page, from the top. */
const over = h => !h.panel() ? 'page' : [h.document.querySelector('.je-inner') && 'window', h.on('jePanelSearch').value && 'search', h.panel().querySelector('.je-pane-open') && 'section', 'settings'].filter(Boolean).join(', ');
for (const [name, first, ways] of [
  ['a window, the section, the settings', () => {}, ['window, section, settings', 'section, settings', 'settings', 'page']],
  ['a window, the search, the section, the settings', search, ['window, search, section, settings', 'search, section, settings', 'section, settings', 'settings', 'page']],
]) test(`on a phone each Back closes what is on top, wherever the focus is: ${name}`, async t => {
  const h = await panelOverFilm(t, 'mobile'), seen = [];
  first(h);
  innerWindow(h);
  h.panel().focus(); // A tap beside the window.
  seen.push(over(h));
  while (h.panel()) { await h.back(null); h.panel()?.focus(); seen.push(over(h)); }
  assert.deepEqual(seen, ways);
  assert.equal((await h.back(null))[0], '#/home');
});

test('on a phone the list of sections has one step in the history, also in a panel that was closed in a section and is shown again', async t => {
  const h = await panelOverFilm(t, 'mobile'), first = h.panel();
  h.section('ui').click();
  await h.shut();
  await settle();
  const added = stepsAdded(h);
  h.on('opener').click();
  assert.equal(await h.open(), first);
  assert.deepEqual(added, ['by a press']);
});

test('on a phone turned upright with the settings open Back goes from the section to the list of sections, and only then closes them', async t => {
  const h = await panelOverFilm(t, 'mobile');
  await h.shut();
  await settle();
  h.turn(false);
  await h.open();
  h.turn(true);
  assert.ok(h.panel().querySelector('.je-pane-open'));
  assert.deepEqual((await h.back(null)).slice(0, 2), ['#/details?id=1', 'settings']);
  assert.equal(h.panel().querySelector('.je-pane-open'), null);
  assert.deepEqual((await h.back(null)).slice(0, 2), ['#/details?id=1', 'page']);
  assert.equal((await h.back(null))[0], '#/home');
});

for (const [name, leave, left = '#/details?id=1'] of [
  ['the arrow above it and one Back', async h => { h.on('jePanelBack').click(); await settle(); await h.back(null); }],
  ['Close', async h => { h.on('closeSettingsPanel').click(); await settle(); }],
  ['two quick Backs', twoQuickBacks],
  ['two Backs that the browser takes as one', async h => { h.history.go(-2); await advance(600); }],
  ['a link to another page', async h => { h.on('closeSettingsPanel').click(); h.history.pushState({}, '', '#/hidden-content'); await settle(); await h.back(null); }],
]) test(`on a phone nothing of the settings stays in the history after a section was left with ${name}`, async t => {
  const h = await panelOverFilm(t, 'mobile');
  h.section('ui').click();
  await leave(h);
  assert.deepEqual(h.where().slice(0, 2), [left, 'page']);
  assert.equal((await h.back(null))[0], '#/home');
});

test('on a TV two quick Backs that are steps in the history close the search and the settings, and the page behind them stays', async t => {
  const h = await panelOverFilm(t);
  search(h);
  await twoQuickBacks(h);
  assert.deepEqual(h.where().slice(0, 2), ['#/details?id=1', 'page']);
  assert.equal((await h.back(null))[0], '#/home');
});

test('a page that is loaded anew with a section of the settings open on a phone has none of their steps in its history any more', async t => {
  const h = panelHarness(t, true), { history } = h.window;
  for (const [address, state] of [['#/home', {}], ['#/movies', {}], ['#/movies', { jeSettings: 1 }], ['#/movies', { jeSettings: 2 }]]) history.pushState(state, '', address);
  h.load('enhanced/settingspanel/ui-entry-points.js');
  await settle();
  history.back();
  await settle();
  assert.equal(h.window.location.hash, '#/home', 'the first Back leaves the page');
});

test('on a TV Back held too long closes the settings and not the page behind them', async t => {
  const h = await panelOverFilm(t), [, key] = BACKS[1];
  h.press(key);
  h.press(key, true);
  await advance(600);
  h.press(key, true);
  await settle();
  assert.deepEqual(h.where(), ['#/details?id=1', 'page', 'opener']);
});

test('on a TV the settings leave no step of their own in the history: closed with their button, or for another page', async t => {
  const h = await panelOverFilm(t);
  await h.shut();
  await settle();
  assert.equal((await h.back(null))[0], '#/home');
  h.history.pushState({}, '', '#/movies');
  await h.open();
  h.on('closeSettingsPanel').click();
  h.history.pushState({}, '', '#/hidden-content');
  await settle();
  assert.equal(h.where()[0], '#/hidden-content', 'the page opened with the same press stays');
  assert.equal((await h.back(null))[0], '#/movies');
  assert.equal((await h.back(null))[0], '#/home');
});

/** A page of Jellyfin's that it leaves by itself, one step back, when nothing plays any more; and what plays there. */
for (const [name, address, playing] of [['a film', '#/video', '<div class="videoPlayerContainer"><video></video></div>'], ['the music', '#/queue', '<audio class="mediaPlayerAudio hide" src="blob:song"></audio>']]) test(`on a TV Back over ${name} closes the settings and not the page, and when ${name} is over under them the page is left`, async t => {
  const h = await panelOverFilm(t), { document } = h;
  h.JE.core.navigation = { onNavigate(run) { const heard = () => { if (h.window.location.hash !== address) run(); }; h.window.addEventListener('popstate', heard); return () => h.window.removeEventListener('popstate', heard); } };
  await h.shut();
  h.history.pushState({}, '', address);
  document.body.insertAdjacentHTML('beforeend', playing);
  await h.open();
  document.querySelector('.shortcut-key').focus();
  assert.deepEqual((await h.back(null)).slice(0, 2), [address, 'settings'], 'what is on top is closed first');
  assert.deepEqual((await h.back(null)).slice(0, 2), [address, 'page']);
  await h.open();
  // As Jellyfin ends them: the film's player is taken out of the page, the one for music stays, empty.
  document.querySelector('.videoPlayerContainer')?.remove();
  document.querySelector('audio')?.removeAttribute('src');
  document.querySelector('.shortcut-key').focus();
  assert.deepEqual((await h.back(null)).slice(0, 2), ['#/details?id=1', 'page'], 'Jellyfin goes back only once');
  assert.equal((await h.back(null))[0], '#/home', 'and no press is lost afterwards');
});

test('on a phone that controls another device Back closes the settings over the remote control page and not the page', async t => {
  const h = await panelOverFilm(t, 'mobile');
  await h.shut();
  h.history.pushState({}, '', '#/queue'); // What plays is elsewhere: nothing in this page plays it.
  await h.open();
  assert.deepEqual((await h.back(null)).slice(0, 2), ['#/queue', 'page']);
  assert.equal((await h.back(null))[0], '#/details?id=1');
});

test('a page that is loaded anew with the settings open on a TV has not their step in its history any more', async t => {
  const h = panelHarness(t), { history } = h.window;
  for (const address of ['#/home', '#/movies']) history.pushState({}, '', address);
  history.pushState({ jeSettings: true }, '', '#/movies');
  h.load('enhanced/settingspanel/ui-entry-points.js');
  await settle();
  history.back();
  await settle();
  assert.equal(h.window.location.hash, '#/home', 'the first Back leaves the page');
});

test('a page opened from the settings on a TV and then loaded anew: each Back goes one page further back', async t => {
  const h = panelHarness(t), { history } = h.window;
  for (const [address, state] of [['#/home', {}], ['#/movies', {}], ['#/movies', { jeSettings: true }], ['#/hidden-content', {}]]) history.pushState(state, '', address);
  h.load('enhanced/settingspanel/ui-entry-points.js');
  const passed = [];
  for (let press = 0; press < 2; press++) { history.back(); await settle(); passed.push(h.window.location.hash); }
  assert.deepEqual(passed, ['#/movies', '#/home']);
});

/** How often something goes back over steps by itself. */
function waysBack({ history }) {
  const { go } = history, ways = [];
  history.go = function (by) { ways.push(by); return go.call(this, by); };
  return ways;
}

test('two quick Backs on a slow page, which hears of both only on a step the settings left behind, go back over that step once', async t => {
  const h = panelHarness(t), { history } = h.window, { HashChangeEvent } = h.window;
  for (const [address, state] of [['#/home', {}], ['#/movies', {}], ['#/movies', { jeSettings: 1 }], ['#/hidden-content', {}], ['#/details?id=1', {}]]) history.pushState(state, '', address);
  h.load('enhanced/settingspanel/ui-entry-points.js');
  history.go(-2);
  const ways = waysBack({ history });
  h.window.addEventListener('popstate', () => { h.window.dispatchEvent(new HashChangeEvent('hashchange')); }, { once: true });
  await settle();
  assert.deepEqual([h.window.location.hash, ways], ['#/movies', [-1]]);
});

test('two quick Backs that the browser takes as one, out of the settings to a step they left behind on an earlier page, go back over that step once', async t => {
  const h = await panelOverFilm(t, 'mobile');
  await h.shut();
  await settle();
  for (const [address, state] of [['#/details?id=1', { jeSettings: 1 }], ['#/hidden-content', {}]]) h.history.pushState(state, '', address);
  h.JE.core.navigation = { onNavigate(run) { h.window.addEventListener('hashchange', run); return () => h.window.removeEventListener('hashchange', run); } };
  await h.open();
  const ways = waysBack(h);
  h.history.go(-2);
  await settle();
  assert.deepEqual([h.where().slice(0, 2), ways], [['#/details?id=1', 'page'], [-2, -1]]);
});

test("after a browser's Forward to steps of the settings on a phone no Back is lost", async t => {
  const h = await panelOverFilm(t, 'mobile');
  h.section('ui').click();
  for (let press = 0; press < 2; press++) await h.back(null);
  for (let press = 0; press < 2; press++) { h.history.forward(); await advance(600); }
  assert.deepEqual(h.where().slice(0, 2), ['#/details?id=1', 'page']);
  assert.equal((await h.back(null))[0], '#/home');
});

/**
 * One of Jellyfin's menus, as MUI draws it: open, it hides the page behind it from a screen reader. A press in it closes
 * it, and only when that press has ended the focus goes back to its button and the page is shown again.
 */
function menuOfJellyfin(h, { id, button, inside }) {
  const { document } = h, menu = Object.assign(document.createElement('div'), { id });
  menu.innerHTML = `<div class="MuiBackdrop-root"></div><div>${inside}</div>`;
  document.body.append(menu);
  let hid = [];
  menu.addEventListener('click', () => {
    queueMicrotask(() => {
      for (const link of menu.querySelectorAll('a')) link.focus = () => {}; // It is not on the screen any more.
      button.focus();
      for (const element of hid) element.removeAttribute('aria-hidden');
    });
  });
  return { menu, open() {
    hid = [...document.body.children].filter(element => element !== menu && !element.hasAttribute('aria-hidden'));
    for (const element of hid) element.setAttribute('aria-hidden', 'true');
    for (const link of menu.querySelectorAll('a')) delete link.focus;
  } };
}

for (const [name, entry, inside] of [
  ['the account menu', 'jellyfinEnhancedUserMenuLink', '<a href="#/mypreferencesmenu">Settings</a>'],
  ['the side drawer', 'jellyfinEnhancedSettingsLink', '<div class="libraryMenuOptions"></div>'],
]) test(`opened from ${name}, the panel hides the page from a screen reader and gives the focus back to the menu's button, each time`, async t => {
  const h = panelHarness(t), button = h.on('opener'), { menu, open } = menuOfJellyfin(h, { id: 'app-user-menu', button, inside }), looks = [];
  h.JE.helpers = { debounce: run => run, onBodyMutation: (_name, run) => { looks.push(run); }, getSidebarContainer: () => menu.lastChild };
  h.load('enhanced/settingspanel/ui-entry-points.js');
  h.JE.addPluginMenuButton(); h.JE.addUserMenuLink();
  for (const run of looks) run();
  const seen = [], look = () => `${h.document.activeElement === button ? 'the button' : h.document.activeElement.id} has the focus, the page is ${button.hasAttribute('aria-hidden') ? 'hidden' : 'shown'}`;
  for (let time = 0; time < 3; time++) {
    open();
    h.on(entry).focus();
    h.on(entry).click();
    await settle();
    const opened = look();
    h.document.activeElement.dispatchEvent(new h.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    assert.equal(h.panel(), null);
    seen.push({ opened, closed: look() });
  }
  assert.deepEqual(seen, Array(3).fill({ opened: 'jellyfin-enhanced-panel has the focus, the page is hidden', closed: 'the button has the focus, the page is shown' }));
});

test('OK held too long on the entry in the account menu does not open that menu again while the panel is on its way', async t => {
  const h = panelHarness(t), button = h.on('opener'), { open } = menuOfJellyfin(h, { id: 'app-user-menu', button, inside: '<a href="#/mypreferencesmenu">Settings</a>' });
  let pressed = 0;
  button.addEventListener('click', () => { pressed++; });
  h.JE.helpers = { debounce: run => run, onBodyMutation() {} };
  h.load('enhanced/settingspanel/ui-entry-points.js');
  h.JE.addUserMenuLink();
  open();
  h.on('jellyfinEnhancedUserMenuLink').focus();
  h.on('jellyfinEnhancedUserMenuLink').click();
  await Promise.resolve();
  assert.deepEqual([h.panel(), h.document.activeElement], [null, button], 'the menu is closed, the panel not there yet');
  pressEnter(h, true);
  assert.equal(pressed, 0);
  await settle();
  assert.ok(h.panel().contains(h.document.activeElement));
});

test('two quick presses on the entry in the account menu open the panel, and the second does not close it again', async t => {
  const h = panelHarness(t), { open } = menuOfJellyfin(h, { id: 'app-user-menu', button: h.on('opener'), inside: '<a href="#/mypreferencesmenu">Settings</a>' });
  h.JE.helpers = { debounce: run => run, onBodyMutation() {} };
  h.load('enhanced/settingspanel/ui-entry-points.js');
  h.JE.addUserMenuLink();
  await h.open();
  await h.shut();
  open();
  const entry = h.on('jellyfinEnhancedUserMenuLink');
  entry.click(); entry.click();
  await settle();
  assert.ok(h.panel());
});

test('presses on an entry while the code of the settings is on its way open them once, and one after that failed asks again', async t => {
  const h = panelHarness(t), { showEnhancedPanel } = h.JE, asked = [];
  h.JE.helpers = { debounce: run => run, onBodyMutation: (_name, run) => run(), getSidebarContainer: () => h.document.querySelector('.drawer') };
  h.document.body.insertAdjacentHTML('beforeend', '<div class="drawer"></div>');
  h.load('enhanced/settingspanel/ui-entry-points.js');
  h.JE.addPluginMenuButton();
  /** What the loader leaves in its place (bootstrap/loader/group-triggers.ts): it makes each call once the code is there. */
  const standIn = Object.assign(() => { const code = deferred(); asked.push(code); return code.promise.then(() => h.JE.showEnhancedPanel === standIn ? undefined : h.JE.showEnhancedPanel()); }, { jeLazyGroup: 'settings' });
  h.JE.showEnhancedPanel = standIn;
  const press = async () => { h.on('jellyfinEnhancedSettingsLink').click(); await advance(200); };
  await press(); await press();
  h.JE.showEnhancedPanel = showEnhancedPanel;
  for (const code of asked) code.resolve();
  await settle();
  assert.ok(h.panel(), 'the second press did not close them again');
  await h.shut(); await press();
  assert.ok(h.panel());
  await h.shut();
  h.JE.showEnhancedPanel = standIn; asked.length = 0;
  await press();
  asked[0].resolve(); await settle();
  await press();
  assert.equal(asked.length, 2, 'the code did not come: the next press asks for it again');
});

test('a panel opened again never shows what is not set any more', async t => {
  const h = panelHarness(t);
  /** What happens while the panel is closed, or as it closes, makes the next one a new one. */
  const makesNew = async (what, { before, after } = {}) => {
    const old = await h.open(), down = h.closers.length;
    before?.();
    await h.shut();
    await after?.();
    assert.notEqual(await h.open(), old, what);
    assert.equal(h.closers.length, down + 1, `${what}: the old one is taken down, once`);
    assert.equal(h.on('autoPauseToggle').checked, h.JE.currentSettings.autoPauseEnabled, what);
    await h.shut();
  };
  await makesNew('a setting changed with a key', { after() { h.JE.currentSettings.autoPauseEnabled = true; } });
  await makesNew('a change on another device', { after() { h.JE.currentSettings.autoPauseEnabled = false; h.live.change({ settings: ['autoPauseEnabled'] }); } });
  await makesNew('what the administrator changed', { after() { h.live.change({ config: ['RandomButtonEnabled'] }); } });
  await makesNew('another language', { after() { h.live.change({ words: true }); } });
  await makesNew('a number typed and not taken over', { before() { h.on('delay').value = '17'; h.fire(h.on('delay'), 'input'); } });
  await makesNew('a new key that is waited for', { before() { h.document.querySelector('.shortcut-key').focus(); } });
  const answer = deferred();
  await makesNew('a save that is not answered yet', {
    before() { h.answers = request => (request.type === 'POST' ? answer.promise : undefined); void h.JE.saveUserSettings('settings.json', { ...h.JE.currentSettings, autoPauseEnabled: false }); void h.JE.saveUserSettings('settings.json', h.JE.currentSettings); },
    async after() { answer.resolve(); h.answers = undefined; await flush(); },
  });
  await makesNew('a switch that is not one of the settings, changed on another device while the panel is open', { before() { h.elsewhere = true; } });
  await makesNew('a number that changed on another device while the panel is open', { before() { h.count = 3; } });
  await makesNew('a list that could not be loaded', { before() { h.ctx.incomplete(); } });
  await makesNew('a list that turns out not to load after the panel was closed', { after() { h.ctx.incomplete(); } });
  const now = h.window.Date.now;
  await makesNew('a panel that is an hour old', { before() { h.window.Date.now = () => now() + 61 * 60000; } });
  h.window.Date.now = now;
  await makesNew('another user', { after() { for (const changed of h.userChanged) changed(); } });
});

test('on a phone the section used last can be chosen again in the picker of a panel that is opened again', async t => {
  const h = panelHarness(t, true), state = () => [h.on('jePanelSection').value, h.panel().querySelector('.je-panel-body').classList.contains('je-pane-open')];
  const first = await h.open();
  assert.deepEqual(state(), ['player', false]);
  h.on('jePanelSection').value = 'ui';
  h.fire(h.on('jePanelSection'), 'change');
  assert.deepEqual(state(), ['ui', true]);
  await h.shut();
  assert.equal(await h.open(), first);
  assert.deepEqual(state(), ['player', false], 'the list of sections, as in a new panel');
});

test('a setting changed in the panel stays as it was left when the panel is opened again', async t => {
  const h = panelHarness(t);
  const first = await h.open();
  h.on('autoPauseToggle').checked = true;
  h.JE.currentSettings.autoPauseEnabled = true;
  await h.JE.saveUserSettings('settings.json', h.JE.currentSettings);
  await h.shut();
  assert.equal(await h.open(), first);
  assert.equal(h.on('autoPauseToggle').checked, true);
});

/** What another tab or device has stored arrives here, as the loader takes it over and tells it. */
function elsewhere(h, settings) {
  h.live.change({ settings: [...h.JE.adoptSettings({ settings: { ...h.JE.userConfig.settings, ...settings }, settingsRevision: `other-${JSON.stringify(settings)}` })] });
}
/** A press on the switch, as the section answers it. */
function press(h, on) {
  h.on('autoPauseToggle').checked = h.JE.currentSettings.autoPauseEnabled = on;
  return h.JE.saveUserSettings('settings.json', h.JE.currentSettings);
}

test('what was set in the open panel and is taken back in another tab goes back in the panel', async t => {
  const h = panelHarness(t), box = () => h.on('autoPauseToggle').checked;
  await h.open();
  for (const start of [false, true]) {
    await press(h, !start);
    elsewhere(h, { autoPauseEnabled: start });
    assert.deepEqual([h.JE.currentSettings.autoPauseEnabled, box()], [start, start]);
    elsewhere(h, { autoPauseEnabled: !start });
    assert.equal(box(), !start, 'and follows from then on');
  }
  // Under a save that is on its way the press stands, and is stored over what the other one saved.
  const answer = deferred();
  h.answers = request => (request.type === 'POST' ? answer.promise : undefined);
  const saved = press(h, true);
  elsewhere(h, { autoPauseEnabled: false });
  assert.deepEqual([h.live.retry(), box()], [0, true]);
  answer.resolve(); h.answers = undefined;
  await saved;
  assert.deepEqual([h.live.retry(), box(), h.posts().at(-1).AutoPauseEnabled ?? h.posts().at(-1).autoPauseEnabled], [0, true, true]);
  elsewhere(h, { autoPauseEnabled: false });
  assert.equal(box(), false);
});

test('a switch whose save was refused follows the next change of another tab', async t => {
  const h = panelHarness(t), box = () => h.on('autoPauseToggle').checked;
  await h.open();
  h.expectConsoleError(/Failed to save settings.json/);
  h.answers = request => { if (request.type === 'POST') throw { status: 500 }; };
  await press(h, true);
  assert.equal(box(), true, 'it goes along with the next save');
  elsewhere(h, { autoPauseEnabled: true });
  elsewhere(h, { autoPauseEnabled: false });
  assert.deepEqual([h.JE.currentSettings.autoPauseEnabled, box()], [false, false]);
});

test('the keys can be changed in the next panel when they arrive after the panel was closed', async t => {
  const h = panelHarness(t), answer = deferred();
  delete h.JE.userConfig.shortcuts;
  h.answers = request => (request.url.includes('shortcuts.json') ? answer.promise : undefined);
  const first = await h.open();
  await h.shut();
  answer.resolve();
  await flush();
  assert.notEqual(await h.open(), first);
});

test('a panel that waits for a number to be typed before it shows newer keys is not opened again, nor opens by itself', async t => {
  const h = panelHarness(t), answer = deferred();
  delete h.JE.userConfig.shortcuts;
  h.answers = request => (request.url.includes('shortcuts.json') ? answer.promise : undefined);
  const first = await h.open();
  h.fire(h.on('delay'), 'input');
  answer.resolve();
  await flush();
  assert.equal(h.panel(), first, 'not under the hand');
  h.fire(h.on('delay'), 'change');
  await h.shut();
  await advance(5000);
  assert.equal(h.panel(), null);
  assert.notEqual(await h.open(), first);
});

test('the Spoiler Guard switches still save when the panel is opened again on another page', async t => {
  const h = panelHarness(t), prefs = { HideRatings: null }, saved = [];
  delete h.JE.session; // The real one.
  for (const file of ['navigation', 'session', 'lifecycle']) h.load(`core/${file}.js`);
  Object.assign(h.JE, { icon: () => '', IconName: {} });
  h.JE.pluginConfig.SpoilerBlurEnabled = true;
  h.JE.internals.spoilerGuard = { getUserPrefs: () => ({ ...prefs }), whenLoaded: async () => {}, isLoadOk: () => true, isStateLoaded: () => true, async setUserPrefs(next) { saved.push(next); await h.stored?.promise; Object.assign(prefs, next); } };
  h.load('enhanced/spoilerguard/settings-tab.js');
  h.JE.spoilerBlur = h.JE.internals.spoilerGuard;
  const box = () => h.on('sbPrefHideRatings');
  const flip = async () => { box().checked = !box().checked; h.fire(box(), 'change'); await flush(); await flush(); };
  const first = await h.open();
  await h.shut();
  h.window.location.hash = '#/details?id=2';
  h.window.dispatchEvent(new h.window.HashChangeEvent('hashchange'));
  await flush();
  assert.equal(await h.open(), first, 'a page change does not take the kept panel away');
  await flip();
  assert.deepEqual([saved.length, prefs.HideRatings, box().checked, box().disabled], [1, false, false, false]);
  // Closed before the server has answered: the next panel shows what is stored, and its switches can be used.
  h.stored = deferred();
  await flip();
  await h.shut();
  h.stored.resolve();
  await flush();
  await h.open();
  assert.deepEqual([prefs.HideRatings, box().checked, box().disabled], [null, true, false]);
  // Refused while the panel was closed: the kept one shows the switch as it was pressed, so it is not shown again.
  h.stored = deferred();
  await flip();
  assert.equal(box().checked, false);
  await h.shut();
  h.expectConsoleError(/preference save failed/);
  h.stored.reject(new Error('refused'));
  await flush(); await flush();
  await h.open();
  assert.deepEqual([prefs.HideRatings, box().checked, box().disabled], [null, true, false]);
});

test('walking through the sections saves nothing until the panel closes, and then once', async t => {
  const h = panelHarness(t);
  await h.open();
  for (const slug of ['ui', 'player', 'ui', 'player', 'ui']) { h.section(slug).click(); await flush(); }
  assert.deepEqual(h.posts(), []);
  await h.shut();
  assert.deepEqual(h.posts().map(settings => settings.LastOpenedTab ?? settings.lastOpenedTab), ['ui']);
  await h.open();
  h.section('player').click();
  h.JE.currentSettings.autoPauseEnabled = true;
  await h.JE.saveUserSettings('settings.json', h.JE.currentSettings);
  await h.shut();
  assert.equal(h.posts().length, 2, 'a change that is saved has the section with it');
});

test('a section asks for what only it shows when somebody goes for it, once in each opening', async t => {
  const h = panelHarness(t), asked = [];
  h.JE.currentSettings.lastOpenedTab = 'player';
  h.wired = ctx => { ctx.whenWanted('ui', () => asked.push('ui')); ctx.whenWanted('player', () => asked.push('player')); };
  await h.open();
  assert.deepEqual(asked, ['player']);
  h.fire(h.section('ui'), 'pointerdown');
  h.section('ui').click();
  h.section('player').click();
  assert.deepEqual(asked, ['player', 'ui']);
  await h.shut();
  await h.open();
  assert.deepEqual(asked, ['player', 'ui', 'player']);
});

test('the letters typed in one go look through the panel once', async t => {
  const h = panelHarness(t), seen = [];
  h.wired = ctx => ctx.registerSearch({ pane: 'ui', begin: () => seen.push('begin'), end: () => seen.push('end'), search: query => { seen.push(query); return query.startsWith('co') ? [{ label: 'Colour', path: 'Interface', run() {} }] : []; } });
  await h.open();
  const box = h.on('jePanelSearch');
  box.focus();
  for (const text of ['c', 'co', 'col']) { box.value = text; h.fire(box, 'input'); }
  assert.equal(h.on('jePanelSearchResults').querySelectorAll('button').length, 1);
  box.blur();
  assert.deepEqual(seen, ['begin', 'c', 'co', 'col'], 'the letters still stand there');
  h.panel().querySelector('.je-pane').append('A list that came late.');
  await flush();
  await advance(150);
  assert.deepEqual(seen.splice(0), ['begin', 'c', 'co', 'col', 'end', 'begin', 'col']);
  await h.shut();
  assert.deepEqual(seen, ['end'], 'a closed panel is not looked through');
});
