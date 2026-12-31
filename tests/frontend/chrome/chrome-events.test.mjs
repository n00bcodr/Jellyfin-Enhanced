// Core event wiring (enhanced/events.js): shortcuts, long press, visibility, remove context.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHarness, loadKeyCombo } from '../helpers/harness.mjs';
import { chromeJs } from './helpers.mjs';
import { everyPageCore } from '../helpers/every-page-core.mjs';
import { settle } from '../helpers/runtime/clock.mjs';

function events(t, { settings = {}, config = {}, video = true } = {}) {
  const calls = [];
  const record = name => (...args) => calls.push([name, ...args]);
  const h = createHarness({ html: `${video ? '<video></video>' : ''}<div class="card" data-id="item-1"><button data-action="menu"></button></div><input id="typing">`,
    JE: { pluginConfig: config, currentSettings: settings, state: { activeShortcuts: { GoToHome: 'H', CycleAudioTracks: 'A', JumpToPercentage: '5' } },
      t: key => key, toast: record('toast'), isVideoPage: () => true, showEnhancedPanel: record('panel'), cycleAudioTrack: record('audio'),
      jumpToPercentage: record('jump'), attachSeekTracker: record('seek'), detectCardSurface: () => 'Continue Watching',
      addRemoveButton: record('remove'), handleLongPressDown: record('down'), handleLongPressUp: record('up'),
      injectGlobalStyles: record('styles'), addPluginMenuButton() {}, addUserMenuLink() {}, addRandomButton() {}, applySavedStylesWhenReady() {},
      helpers: { createObserver() {}, throttle: fn => fn, onBodyMutation: (id, callback) => { if (id === 'action-sheets') calls.sheet = callback; if (id === 'player-controls') calls.controls = callback; } } } });
  t.after(() => h.close());
  // jsdom cannot create trusted events and the gesture listeners ignore untrusted ones,
  // so record the document listeners the module installs and call them with a trusted-shaped event.
  const listeners = [];
  const add = h.document.addEventListener.bind(h.document);
  h.document.addEventListener = (type, fn, options) => { listeners.push([type, fn]); return add(type, fn, options); };
  loadKeyCombo(h); h.load(chromeJs('enhanced/events.js'));
  const key = (name, init = {}, target = h.document.body) => { const e = new h.window.KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true, ...init }); target.dispatchEvent(e); return e; };
  const mouse = type => { const event = { type, isTrusted: true, button: 0, target: h.document.querySelector('video') }; for (const [name, fn] of listeners) if (name === type) fn(event); };
  return { ...h, calls, key, mouse, names: () => calls.map(([name]) => name) };
}

test('events: public facades keep stable identities and canonical shortcut matching', t => {
  const h = events(t);
  const listener = h.JE.keyListener;
  assert.equal(h.JE.internals.canonicalCombo('shift+ctrl+s'), 'shift+ctrl+s');
  assert.equal(h.JE.internals.canonicalCombo('Shift+Ctrl+s'), 'Ctrl+Shift+S');
  assert.equal(h.JE.internals.canonicalCombo(''), '');
  assert.equal(h.JE.internals.canonicalCombo(null), null);
  h.JE.initializeEnhancedScript();
  assert.equal(h.JE.keyListener, listener, 'ui-panel.js removes/re-adds this exact listener');
});

test('events: global and player shortcuts, typing guard, digits and the panel key', t => {
  const h = events(t);
  h.JE.initializeEnhancedScript();
  assert.equal(h.key('h').defaultPrevented, true);
  assert.equal(h.window.location.hash, '#/home.html');
  h.key('a'); h.key('7'); h.key('7', { ctrlKey: true });
  h.key('?');
  const typing = h.document.getElementById('typing'); typing.focus();
  h.key('a', {}, typing);
  assert.deepEqual(h.names(), ['styles', 'toast', 'audio', 'jump', 'panel']);
  assert.deepEqual(h.calls.find(([name]) => name === 'jump'), ['jump', 70]);
  typing.blur();
  for (const key of ['\u061f', '\uff1f']) assert.equal(h.key(key).defaultPrevented, true, 'the question mark of Arabic, Persian and Chinese keyboards');
  assert.deepEqual(h.names().slice(-2), ['panel', 'panel']);
  // Recorded before it opened the panel: one press does one thing, unless shortcuts are switched off.
  h.JE.state.activeShortcuts.GoToHome = '\u061f'; h.calls.length = 0;
  h.key('\u061f'); assert.deepEqual(h.names(), ['toast']);
  h.JE.pluginConfig.DisableAllShortcuts = true;
  h.key('\u061f'); assert.deepEqual(h.names(), ['toast', 'panel']);
});

test('events: the key for a random title opens one title however long it is held', async t => {
  const h = events(t, { video: false, settings: { randomButtonEnabled: true, randomIncludeMovies: true } }), opened = [];
  let now = Date.now();
  h.window.Date.now = () => now;
  const hold = (repeat = false) => { now += 400; h.key('r', { repeat }); return opened.length; };
  Object.assign(h.JE, { isVideoPage: () => false, core: { ...everyPageCore(), lifecycle: { register: () => ({ addListener() {}, track() {} }) } }, escapeHtml: text => text });
  h.JE.helpers.getHeaderButtonTray = () => h.document.body;
  h.JE.state.activeShortcuts.PlayRandomItem = 'R';
  h.window.ApiClient.ajax = async () => ({ Items: ['a', 'b', 'c', 'd'].map(Id => ({ Id, Type: 'Movie' })) });
  h.window.Emby = { Page: { show: path => opened.push(path) } };
  h.load('enhanced/features-random-button.js');
  h.JE.initializeEnhancedScript();
  h.JE.addRandomButton();
  hold();
  await new Promise(done => setImmediate(done));
  assert.equal(opened.length, 1);
  assert.equal(hold(), 2);
  for (let repeat = 0; repeat < 20; repeat++) assert.equal(hold(true), 2, 'titles are there, so each repeat would open one');
  assert.equal(hold(), 3, 'the next press');
});

// The bookmarks module loads with the player (the loader's "bookmarks" group) and may still be arriving just after
// playback starts.
test('events: the bookmark key pressed while the bookmarks group is still arriving opens the dialog once it has loaded', async t => {
  const h = events(t, { config: { BookmarksEnabled: true } });
  h.JE.state.activeShortcuts.BookmarkCurrentTime = 'B';
  const asked = [];
  let arrive;
  h.JE.loader = { ensure: ids => { asked.push([...ids]); return new Promise(resolve => { arrive = resolve; }); } };
  h.JE.initializeEnhancedScript();
  assert.equal(h.key('b').defaultPrevented, true);
  assert.deepEqual(asked, [['bookmarks']]);
  assert.deepEqual(h.calls.filter(([name]) => name === 'bookmark'), [], 'nothing to open yet');
  h.JE.bookmarks = { showModal: mode => h.calls.push(['bookmark', mode]) };
  arrive();
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.deepEqual(h.calls.filter(([name]) => name === 'bookmark'), [['bookmark', 'add']]);
  // Loaded already: the dialog opens at once and nothing is asked for.
  h.key('b');
  assert.equal(asked.length, 1);
  assert.equal(h.calls.filter(([name]) => name === 'bookmark').length, 2);
});

test('events: JE\'s player buttons go in with the batch that brings Jellyfin\'s controls, and with no other', t => {
  const h = events(t), added = html => { const box = h.document.createElement('div'); box.innerHTML = html; return [{ addedNodes: [h.document.createTextNode('0:01'), box] }]; };
  for (const name of ['addOsdSettingsButton', 'addSubtitleSyncButton', 'addPlayerButtons']) h.JE[name] = () => h.calls.push([name]);
  h.JE.initializeEnhancedScript();
  const before = h.calls.length, since = () => h.calls.slice(before).map(([name]) => name);
  h.calls.controls(added('<span class="osdPositionText"></span>'));
  assert.deepEqual(since(), []);
  h.calls.controls(added('<div class="videoOsdBottom"><button class="btnVideoOsdSettings"></button></div>'));
  assert.deepEqual(since(), ['addOsdSettingsButton', 'addSubtitleSyncButton', 'addPlayerButtons']);
});

test('events: with Bookmarks off the bookmark key asks the loader for nothing', t => {
  const h = events(t, { config: { BookmarksEnabled: false } });
  h.JE.state.activeShortcuts.BookmarkCurrentTime = 'B';
  const asked = [];
  h.JE.loader = { ensure: ids => { asked.push([...ids]); return Promise.resolve(); } };
  h.JE.initializeEnhancedScript();
  h.key('b');
  assert.deepEqual(asked, []);
});

test('events: Remove context is captured from the card menu only while the feature is enabled', t => {
  const h = events(t, { settings: { removeContinueWatchingEnabled: false } });
  h.JE.initializeEnhancedScript();
  const menu = h.document.querySelector('button[data-action="menu"]');
  menu.dispatchEvent(new h.window.MouseEvent('mousedown', { bubbles: true }));
  assert.equal(h.JE.state.removeContext, undefined);
  h.JE.currentSettings.removeContinueWatchingEnabled = true;
  menu.dispatchEvent(new h.window.MouseEvent('mousedown', { bubbles: true }));
  assert.equal(h.JE.state.removeContext.itemId, 'item-1');
  assert.equal(h.JE.state.removeContext.surface, 'Continue Watching');
});

/** Two posters in Continue Watching, and Jellyfin's menus for them. */
function continueWatching(t) {
  const h = events(t, { settings: { removeContinueWatchingEnabled: true } });
  h.JE.escapeHtml = text => text;
  h.load('enhanced/homeremoval/features-remove-home.js');
  h.JE.initializeEnhancedScript();
  const card = id => `<div class="card" data-id="${id}"><button data-action="menu"></button></div>`;
  h.document.body.insertAdjacentHTML('beforeend', `<div class="verticalSection continuewatching">${card('a')}${card('b')}</div><div id="sheets"></div>`);
  const send = (id, type, init = {}) => { h.document.querySelector(`.card[data-id="${id}"] button`).dispatchEvent(Object.assign(new h.window.MouseEvent(type, { bubbles: true }), init)); };
  const press = id => { send(id, 'mousedown'); send(id, 'click'); };
  /** Jellyfin's menu comes, or several in one moment: whose row the newest has. */
  const menu = (several = 1) => {
    h.document.getElementById('sheets').innerHTML = '<div class="actionSheet"><div class="actionSheetScroller"><button data-id="play"></button></div></div>'.repeat(several);
    h.JE.addRemoveButton();
    return h.document.querySelector('[data-id="remove-continue-watching"]')?.dataset.jeItemId ?? null;
  };
  return { ...h, send, press, menu };
}

test('events: no menu has Remove from Continue Watching for another title than its own, also when Jellyfin is slow to open it', t => {
  const { window, send, press, menu } = continueWatching(t), now = window.Date.now;
  let ahead = 0;
  window.Date.now = () => now() + ahead;
  press('a'); assert.equal(menu(), 'a');
  press('a'); press('b'); assert.equal(menu(), null, 'either menu can come first');
  press('a'); assert.equal(menu(), null, 'and the other one is still to come');
  ahead += 31000;
  press('a'); assert.equal(menu(), 'a', 'both have had their time');
  send('b', 'contextmenu', { pointerType: 'touch' });
  press('a'); assert.equal(menu(), 'a', 'a poster held with a finger brings no menu');
});

test('events: a press that brings no menu keeps Remove from Continue Watching from no other title', t => {
  const { document, send, press, menu } = continueWatching(t);
  send('a', 'contextmenu', { pointerType: 'mouse' });
  press('b'); assert.equal(menu(), 'b', 'a right-click on a computer with a touch screen begins Jellyfin\'s selection');
  send('a', 'mousedown');
  press('b'); assert.equal(menu(), 'b', 'the ⋮ was let go somewhere else');
  document.querySelector('.card[data-id="a"]').insertAdjacentHTML('beforeend', '<div class="itemSelectionPanel"></div>');
  send('a', 'click');
  press('b'); assert.equal(menu(), 'b', 'while posters are chosen a ⋮ chooses one more');
});

test('events: once both menus have come, opening one again has Remove from Continue Watching', t => {
  const { press, menu } = continueWatching(t);
  press('a'); press('b'); assert.equal(menu(2), null, 'both in one moment');
  press('b'); assert.equal(menu(), 'b');
  press('a'); press('b'); assert.deepEqual([menu(), menu()], [null, null], 'one after the other');
  press('b'); assert.equal(menu(), 'b');
});

const never = new Promise(() => {}), failed = Promise.reject(new Error('HTTP 500'));
failed.catch(() => {});
for (const [what, answer, first, again] of [
  ['could not be read', failed, 'b', 'b'],
  ['is still being read', never, 'b', 'b'],
  ['was read, but its menu never came', Promise.resolve({}), null, 'b'],
  ['is a playlist, for whose menu Jellyfin asks once more', Promise.resolve({}), null, null],
]) test(`events: after the ⋮ of a title that ${what}, another title's menu has ${first ? 'its' : 'no'} Remove from Continue Watching, and opened again ${again ? 'its' : 'none'}`, async t => {
  const { window, document, press, menu } = continueWatching(t), poster = document.querySelector('.card[data-id="a"]');
  if (what.startsWith('is a playlist')) poster.dataset.type = 'Playlist';
  // Jellyfin's own part of a press on a ⋮.
  const getItem = (user, id) => (id === 'a' ? answer : Promise.resolve({}));
  window.ApiClient.getItem = getItem;
  for (const card of document.querySelectorAll('.card')) card.querySelector('button').addEventListener('click', () => { window.ApiClient.getItem('me', card.dataset.id).catch(() => {}); });
  press('a'); await settle();
  press('b'); await settle();
  assert.equal(menu(), first);
  press('b'); await settle();
  assert.equal(menu(), again);
  // (The second before the page has got round to anything after the first.)
  press('a'); press('b'); await settle();
  assert.equal(window.ApiClient.getItem, getItem, 'nothing is listened to after the press');
});

test('events: a right-click that brings a menu counts as a press on a ⋮', t => {
  const { window, document, send, press, menu } = continueWatching(t), poster = document.querySelector('.card[data-id="a"]');
  // Jellyfin makes a remote's menu command of it.
  poster.addEventListener('contextmenu', () => { poster.dispatchEvent(new window.CustomEvent('command', { bubbles: true, detail: { command: 'menu' } })); });
  send('a', 'contextmenu', { pointerType: 'mouse' }); assert.equal(menu(), 'a');
  send('a', 'contextmenu', { pointerType: 'mouse' }); press('b'); assert.deepEqual([menu(), menu()], [null, null], 'either menu can come first');
});

// CHR-EVENTS-1: long-press listeners were installed only if the boot user had it enabled.
test('CHR-EVENTS-1 events: long press follows the signed-in user\'s current setting and live handlers', t => {
  const h = events(t, { settings: { longPress2xEnabled: false } });
  h.JE.initializeEnhancedScript();
  h.JE.currentSettings.longPress2xEnabled = true; // next user / settings panel toggle
  const replaced = [];
  h.JE.handleLongPressDown = () => replaced.push('down');
  h.mouse('mousedown');
  assert.deepEqual(replaced, ['down']);
});

// CHR-EVENTS-2: repeated initialization duplicated every listener.
test('CHR-EVENTS-2 events: repeated initialization does not duplicate gesture or visibility handling', t => {
  const h = events(t, { settings: { longPress2xEnabled: true, autoPipEnabled: true } });
  Object.defineProperty(h.document, 'pictureInPictureEnabled', { configurable: true, value: true });
  let hidden = false; Object.defineProperty(h.document, 'hidden', { configurable: true, get: () => hidden });
  const video = h.document.querySelector('video');
  Object.defineProperty(video, 'readyState', { value: 4 });
  let pip = 0; video.requestPictureInPicture = () => { pip++; return new Promise(() => {}); };
  h.JE.initializeEnhancedScript(); h.JE.initializeEnhancedScript();
  h.mouse('mousedown');
  assert.equal(h.names().filter(name => name === 'down').length, 1);
  hidden = true; h.document.dispatchEvent(new h.window.Event('visibilitychange'));
  assert.equal(pip, 1);
});

// CHR-EVENTS-3: blocked storage aborted the whole initialization.
test('CHR-EVENTS-3 events: blocked local storage does not prevent shortcuts from installing', t => {
  const h = events(t, { config: { ClearLocalStorageTimestamp: 5 } });
  Object.defineProperty(h.window, 'localStorage', { configurable: true, get() { throw new h.window.DOMException('denied', 'SecurityError'); } });
  try { h.JE.initializeEnhancedScript(); } catch { /* baseline throws here */ }
  h.key('?');
  assert.ok(h.names().includes('panel'));
});

// CHR-EVENTS-4: the auto-resume promise rejection (autoplay policy) escaped as an unhandled rejection.
test('CHR-EVENTS-4 events: a refused auto-resume is not an unhandled page error', async t => {
  const h = events(t, { settings: { autoPauseEnabled: true, autoResumeEnabled: true } });
  const video = h.document.querySelector('video');
  let paused = false, hidden = false;
  Object.defineProperty(video, 'paused', { get: () => paused });
  Object.defineProperty(h.document, 'hidden', { configurable: true, get: () => hidden });
  video.pause = () => { paused = true; };
  video.play = () => Promise.reject(new h.window.DOMException('blocked', 'NotAllowedError'));
  let unhandled = 0; h.window.addEventListener('unhandledrejection', event => { unhandled++; event.preventDefault(); });
  const count = () => unhandled++; process.on('unhandledRejection', count); t.after(() => process.off('unhandledRejection', count));
  h.JE.initializeEnhancedScript();
  hidden = true; h.document.dispatchEvent(new h.window.Event('visibilitychange'));
  hidden = false; h.document.dispatchEvent(new h.window.Event('visibilitychange'));
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(unhandled, 0);
  assert.equal(video.dataset.wasPlayingBeforeHidden, undefined);
});

test('events: action-sheet injection is frame-coalesced and gated on the Remove setting', async t => {
  const h = events(t, { settings: { removeContinueWatchingEnabled: true } });
  h.JE.initializeEnhancedScript();
  const sheet = h.document.createElement('div'); sheet.className = 'actionSheet';
  h.calls.sheet([{ target: h.document.body, addedNodes: [sheet] }]);
  h.calls.sheet([{ target: h.document.body, addedNodes: [sheet] }]);
  await new Promise(resolve => h.window.requestAnimationFrame(resolve));
  assert.equal(h.names().filter(name => name === 'remove').length, 1);
});

test('events: letters typed in an open list or menu pick an entry there and are not shortcuts', t => {
  const h = events(t);
  h.JE.initializeEnhancedScript(); h.calls.length = 0;
  const parts = h.document.createElement('div');
  // The dropdowns and menus of Jellyfin's dashboard and header (MUI): neither is a <select>.
  parts.innerHTML = `<div role="combobox" tabindex="0" id="closed"></div><ul role="listbox"><li role="option" tabindex="0" id="option"></li></ul>
    <ul role="menu"><li role="menuitem" tabindex="-1" id="entry"></li></ul>`;
  h.document.body.append(parts);
  for (const id of ['closed', 'option', 'entry']) {
    const field = h.document.getElementById(id); field.focus(); assert.ok(h.document.activeElement === field);
    for (const key of ['h', 'a', '7', '?']) assert.equal(h.key(key, {}, field).defaultPrevented, false, `${id} ${key}`);
  }
  assert.deepEqual(h.names(), []); assert.equal(h.window.location.hash, '#!/home');
  h.document.activeElement.blur(); assert.equal(h.key('h').defaultPrevented, true, 'with the menu left they work again');
});

test('events: ? pressed again, or held down, while the code of the settings is on its way asks for them once', async t => {
  const h = events(t); let arrive;
  const code = new Promise(resolve => { arrive = resolve; }), real = h.JE.showEnhancedPanel;
  h.JE.initializeEnhancedScript(); h.calls.length = 0;
  h.JE.showEnhancedPanel = Object.assign(() => code.then(real), { jeLazyGroup: 'settings' }); // What the loader leaves in its place.
  h.document.body.insertAdjacentHTML('beforeend', '<div class="drawer"></div>');
  Object.assign(h.JE.helpers, { debounce: run => run, onBodyMutation: (_name, run) => run(), getSidebarContainer: () => h.document.querySelector('.drawer') });
  h.load('enhanced/settingspanel/ui-entry-points.js');
  h.JE.addPluginMenuButton();
  h.key('?'); h.key('?'); h.key('?', { repeat: true });
  h.document.getElementById('jellyfinEnhancedSettingsLink').click(); await settle(); // Its own built file: it knows of the others all the same.
  h.JE.showEnhancedPanel = real; arrive(); await code; await null;
  assert.deepEqual(h.names(), ['panel'], 'a second call would close them again');
});

test('events: ? leaves a window that keeps the focus alone, and opens the settings everywhere else', t => {
  const h = events(t);
  h.JE.initializeEnhancedScript(); h.calls.length = 0;
  const parts = h.document.createElement('div');
  // Jellyfin's Filter and Sort (MUI) have the focus on their frame, around the list, or on a heading. Then a window of JE's, and the pause screen.
  parts.innerHTML = `<div role="presentation" class="MuiPopover-root MuiModal-root"><div tabindex="-1" id="frame"><button id="heading"></button><ul role="menu"></ul></div></div>
    <div role="dialog" aria-modal="true"><button id="own"></button></div><div role="dialog" aria-modal="true" id="pause-screen-overlay"><button id="paused"></button></div>`;
  h.document.body.append(parts);
  const press = (id, key = '?', from = id) => { h.document.getElementById(id).focus(); return h.key(key, {}, h.document.getElementById(from)).defaultPrevented; };
  for (const id of ['frame', 'heading', 'own']) for (const key of ['?', '\u061f', '\uff1f']) assert.equal(press(id, key), false, `${id} ${key}`);
  assert.deepEqual(h.names(), []);
  h.document.querySelector('.card button').id = 'page';
  assert.equal(press('page'), true, 'Jellyfin keeps closed menus in the page: they have no focus');
  assert.equal(press('page', '?', 'own'), true, 'a window that closes on this very press (the More menu) has given the focus back');
  assert.equal(press('paused'), true, 'the settings open over the pause screen');
  assert.deepEqual(h.names(), ['panel', 'panel', 'panel']);
});

test('events: a button that was off while it worked has the focus again afterwards, unless the user went on', async t => {
  const h = events(t);
  h.JE.initializeEnhancedScript();
  const [work, other] = ['work', 'other'].map(id => Object.assign(h.document.createElement('button'), { id }));
  h.document.body.append(work, other);
  const focus = () => h.document.activeElement.id || h.document.activeElement.tagName, wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  // A browser takes the focus from a control that is switched off; jsdom leaves it there.
  const press = (still = true) => { work.focus(); h.key('Enter', {}, work); work.blur(); work.disabled = still; };
  press(); await wait(230); assert.equal(focus(), 'BODY', 'nothing to give it to yet');
  work.disabled = false; await wait(20); assert.equal(focus(), 'work', 'given back');
  press(false); await wait(230); assert.equal(focus(), 'work', 'one that was quick');
  press(); await wait(230); other.focus(); work.disabled = false; await wait(20); assert.equal(focus(), 'other', 'not taken from where the user went');
  other.blur(); work.click(); await wait(230); assert.equal(focus(), 'BODY', 'a mouse needs none');
});

test('events: a keyboard with other letters has the shortcuts on the same keys', t => {
  const h = events(t);
  h.JE.initializeEnhancedScript();
  // What a browser reports for the key H (and Q) with a Russian, a Greek, a Hebrew and an Arabic layout.
  for (const [key, code] of [['р', 'KeyH'], ['η', 'KeyH'], ['י', 'KeyH'], ['ا', 'KeyH']]) assert.equal(h.key(key, { code }).defaultPrevented, true, key);
  // Some keys give a mark that belongs to a letter (Thai, Hindi), or more than one character (Adlam, outside the basic plane).
  for (const key of ['\u0e47', '\u094d', '\u{1e922}']) assert.equal(h.key(key, { code: 'KeyH' }).defaultPrevented, true, key);
  assert.equal(h.key('é', { code: 'KeyH' }).defaultPrevented, false, 'a Latin letter is what it says');
  assert.equal(h.key('Dead', { code: 'KeyH' }).defaultPrevented, false, 'the name of a key is no letter');
  assert.equal(h.key('р', { code: 'KeyH', ctrlKey: true }).defaultPrevented, false, 'Ctrl+H is another');
  // With Shift it is the shortcut with Shift, not the one of the letter alone.
  h.JE.state.activeShortcuts = { ...h.JE.state.activeShortcuts, SubtitleSync: 'Shift+S', SubtitleMenu: 'S', OpenSearch: 'Ctrl+Shift+K' };
  Object.assign(h.JE, { openTrackMenu: () => h.calls.push(['menu']), toggleSubtitleSync: () => h.calls.push(['sync']) }); h.calls.length = 0;
  for (const key of ['Ы', 'Σ', 'ד', '\u064d', '\u{1e905}']) h.key(key, { code: 'KeyS', shiftKey: true });
  assert.deepEqual(h.names(), ['sync', 'sync', 'sync', 'sync', 'sync']);
  assert.equal(h.key('Л', { code: 'KeyK', ctrlKey: true, shiftKey: true }).defaultPrevented, true, 'Ctrl+Shift+K');
  h.JE.state.activeShortcuts = { ...h.JE.state.activeShortcuts, GoToDashboard: 'р' }; h.calls.length = 0;
  h.key('р', { code: 'KeyH' }); assert.equal(h.window.location.hash, '#/dashboard', 'one recorded with that letter goes first');
});

test('events: a key of a game controller, which names no place on a keyboard, is heard without an error', t => {
  const h = events(t), press = key => { const event = Object.assign(new h.window.Event('keydown', { bubbles: true, cancelable: true }), { key }); h.document.body.dispatchEvent(event); return event; };
  h.JE.state.activeShortcuts.GoToHome = 'Enter';
  h.JE.initializeEnhancedScript();
  // As Jellyfin's own script for controllers sends them: a plain event with the key alone.
  assert.equal(press('ArrowDown').defaultPrevented, false);
  assert.equal(press('Enter').defaultPrevented, true, 'a shortcut on it works');
  assert.equal(h.window.location.hash, '#/home.html');
});

test('events: letters typed into a dropdown or an editable element are not shortcuts', t => {
  const h = events(t);
  h.JE.initializeEnhancedScript(); h.calls.length = 0;
  const select = h.document.createElement('select');
  const editable = Object.assign(h.document.createElement('div'), { tabIndex: 0 });
  Object.defineProperty(editable, 'isContentEditable', { value: true }); // jsdom has no contenteditable
  h.document.body.append(select, editable);
  for (const field of [select, editable]) {
    field.focus(); assert.ok(h.document.activeElement === field);
    for (const key of ['h', 'a', '7', '?']) assert.equal(h.key(key, {}, field).defaultPrevented, false, `${field.tagName} ${key}`);
  }
  assert.deepEqual(h.names(), []); assert.equal(h.window.location.hash, '#!/home');
  editable.blur(); assert.equal(h.key('h').defaultPrevented, true);
});

test('events: a word is finished in the field it was begun in when a script takes the focus', t => {
  const h = events(t); h.JE.initializeEnhancedScript();
  const field = h.document.getElementById('typing'), card = h.document.querySelector('.card button'), focused = () => h.document.activeElement;
  const type = () => h.key('w', {}, focused());
  let later = 0; const KeyboardEvent = h.window.KeyboardEvent;
  h.window.KeyboardEvent = class extends KeyboardEvent { get timeStamp() { return super.timeStamp + later; } };
  // Jellyfin's list page focuses its first card once its titles are there, also after the viewer went on to the search.
  h.window.location.hash = ''; field.focus(); type(); card.focus();
  assert.equal(h.key('h', {}, card).defaultPrevented, false, 'a letter of the word, not the shortcut for Home');
  assert.deepEqual([focused(), h.window.location.hash], [field, '']);
  card.focus(); h.key('?', {}, card);
  assert.deepEqual([focused(), h.names().includes('panel')], [field, false]);

  const leaves = {
    'the pointer': () => card.dispatchEvent(new h.window.Event('pointerdown', { bubbles: true })), 'Tab': () => h.key('Tab', {}, field), 'Enter': () => h.key('Enter', {}, field),
    'an arrow': () => h.key('ArrowDown', {}, field), 'a pause': () => { later += 10_001; }, 'a key with Ctrl': () => h.key('k', { ctrlKey: true }, field) };
  for (const [how, leave] of Object.entries(leaves)) {
    h.window.location.hash = ''; field.focus(); type(); leave(); card.focus();
    assert.equal(h.key('h', {}, card).defaultPrevented, true, `left with ${how}: shortcuts work`);
    assert.deepEqual([focused(), h.window.location.hash], [card, '#/home.html'], how);
  }
  h.window.location.hash = ''; field.focus(); type(); field.remove(); card.focus();
  assert.equal(h.key('h', {}, card).defaultPrevented, true, 'the field is gone');
});

test('events: a sign typed with AltGr keeps or restores the focused field when a list takes focus, while real shortcuts stay put', t => {
  const h = events(t); h.JE.initializeEnhancedScript();
  const field = h.document.getElementById('typing'), card = h.document.querySelector('.card button'), focused = () => h.document.activeElement;
  // Last sign before a list takes focus needed AltGr (Windows sends Ctrl+Alt, others Alt, alongside AltGraph).
  for (const [label, sign, init] of [
    ['Ctrl+Alt+AltGraph @', '@', { ctrlKey: true, altKey: true, modifierAltGraph: true }],
    ['Ctrl+Alt+AltGraph €', '€', { ctrlKey: true, altKey: true, modifierAltGraph: true }],
    ['Alt+AltGraph @', '@', { altKey: true, modifierAltGraph: true }],
    ['AltGraph {', '{', { modifierAltGraph: true }],
  ]) {
    h.window.location.hash = ''; field.focus();
    h.key(sign, init, field);
    card.focus();
    assert.equal(h.key('h', {}, card).defaultPrevented, false, `after ${label}: next letter stays in the field`);
    assert.deepEqual([focused(), h.window.location.hash], [field, ''], `after ${label}: focus returns to field`);
  }
  // Focus was already taken before an AltGr sign (including Windows' Control keydown ahead of AltGraph).
  for (const [label, prefix, sign, init] of [
    ['Windows Ctrl+Alt+AltGraph @', [['Control', { ctrlKey: true }], ['AltGraph', { ctrlKey: true, altKey: true, modifierAltGraph: true }]], '@', { ctrlKey: true, altKey: true, modifierAltGraph: true }],
    ['Alt+AltGraph €', [['Alt', { altKey: true, modifierAltGraph: true }]], '€', { altKey: true, modifierAltGraph: true }],
  ]) {
    h.window.location.hash = ''; field.focus(); h.key('w', {}, field); card.focus();
    for (const [k, more] of prefix) h.key(k, more, card);
    h.key(sign, init, card);
    assert.equal(focused(), field, `before ${label}: focus returns to field`);
  }
  // Real shortcuts (also on a Mac) stay what they are and end the word.
  for (const [label, key, init] of [
    ['Ctrl+C', 'c', { ctrlKey: true }],
    ['Ctrl+V', 'v', { ctrlKey: true }],
    ['Cmd+C', 'c', { metaKey: true }],
    ['Cmd+V', 'v', { metaKey: true }],
    ['Alt+ArrowLeft', 'ArrowLeft', { altKey: true }],
    ['Ctrl+Alt without AltGraph', 'c', { ctrlKey: true, altKey: true }],
    ['Alt without AltGraph', 'd', { altKey: true }],
    ['Meta with AltGraph', '@', { ctrlKey: true, altKey: true, metaKey: true, modifierAltGraph: true }],
  ]) {
    h.window.location.hash = ''; field.focus(); h.key('w', {}, field); card.focus();
    h.key(key, init, card);
    assert.equal(focused(), card, `${label} on card: does not steal focus back`);
    assert.equal(h.key('h', {}, card).defaultPrevented, true, `${label} on card: shortcuts work afterwards`);
    h.window.location.hash = ''; field.focus(); h.key('w', {}, field);
    h.key(key, init, field); card.focus();
    assert.equal(h.key('h', {}, card).defaultPrevented, true, `${label} in field: leaves the word`);
    assert.deepEqual([focused(), h.window.location.hash], [card, '#/home.html'], `${label} in field`);
  }
});

/** The search key pressed on a page that is not the search; `arrive` puts Jellyfin's page in, `hear` tells JE of it a moment later. */
function opening(t) {
  const h = events(t), waits = [], heard = [], behind = [];
  h.JE.state.activeShortcuts.OpenSearch = '/';
  h.document.body.insertAdjacentHTML('beforeend', '<button class="headerSearchButton"></button><input type="search" id="other-page">');
  h.JE.core = { dom: { waitForElement: (selector, { timeout, signal }) => new Promise(resolve => {
    waits.push({ timeout, signal, done: () => resolve(signal.aborted ? null : h.document.querySelector(selector)) }); }) } };
  h.JE.initializeEnhancedScript();
  h.document.addEventListener('keydown', event => behind.push(event.key));
  const slash = (init = {}, target) => h.key('/', { code: 'Slash', ...init }, target), type = word => [...word].forEach(letter => h.key(letter, {}, h.document.activeElement));
  const field = () => h.document.getElementById('searchTextInput');
  return { ...h, waits, heard, behind, slash, type, field,
    // Jellyfin's field has the focus as soon as its page is there.
    arrive() { h.document.body.insertAdjacentHTML('beforeend', '<div id="searchPage"><input type="text" id="searchTextInput"></div>'); field().addEventListener('input', () => heard.push(field().value)); field().focus(); },
    async hear() { waits.shift().done(); await new Promise(resolve => setTimeout(resolve, 0)); } };
}
const HOME = '#/home.html';

test('events: what is typed while the search is still opening goes into its field and is no shortcut', async t => {
  const h = opening(t);
  h.slash(); h.type('hax'); h.key('Backspace');
  assert.deepEqual(h.names(), ['styles', 'toast'], 'no letter was a shortcut');
  assert.notEqual(h.window.location.hash, HOME);
  assert.deepEqual(h.behind, [], 'Jellyfin\'s player, or a list that jumps to a letter, hears none of it');
  h.arrive(); await h.hear();
  assert.deepEqual([h.document.activeElement, h.heard], [h.field(), ['ha']]);
  // The page is open already: the field at once.
  h.field().blur(); h.slash();
  assert.deepEqual([h.document.activeElement, h.waits.length], [h.field(), 0]);
});

test('events: letters typed as the search page appears stand behind the ones before them', async t => {
  const h = opening(t);
  h.slash(); h.type('ma'); h.arrive(); h.type('t');
  assert.equal(h.field().value, 'mat', 'the field is there: nothing waits any longer');
  await h.hear();
  assert.equal(h.field().value, 'mat');
  // A letter that reached the field past the keys (a keyboard on the screen).
  const other = opening(t);
  other.slash(); other.type('ma'); other.arrive(); other.field().value = 't'; await other.hear();
  assert.equal(other.field().value, 'mat');
});

test('events: a search key held down or pressed twice writes nothing into the field', async t => {
  const h = opening(t);
  h.slash(); assert.equal(h.slash({ repeat: true }).defaultPrevented, true);
  h.slash(); h.arrive(); await h.hear();
  assert.equal(h.field().value, '');
  assert.equal(h.slash({}, h.field()).defaultPrevented, false, 'pressed in the field it is a letter');
  h.field().blur(); h.slash();
  assert.equal(h.slash({ repeat: true }, h.field()).defaultPrevented, true, 'on the open page too');
  h.key('a', { code: 'KeyA' }, h.field());
  assert.equal(h.slash({ repeat: true }, h.field()).defaultPrevented, false, 'let go in between');
  // Where the slash needs Shift, that key goes down first each time.
  const shifted = opening(t), slash7 = () => { shifted.key('Shift', { code: 'ShiftLeft', shiftKey: true }); shifted.key('/', { code: 'Digit7', shiftKey: true }); };
  slash7(); slash7(); shifted.arrive(); await shifted.hear();
  assert.equal(shifted.field().value, '');
  shifted.field().parentElement.remove(); slash7();
  [...'7 vs'].forEach(key => shifted.key(key, { code: key === '7' ? 'Digit7' : '' })); shifted.arrive(); await shifted.hear();
  assert.equal(shifted.field().value, '7 vs', 'the same key without Shift is a digit');
  // A letter in the middle of the words is one, also when it is the search key's.
  const other = opening(t);
  other.slash(); other.type('face'); other.slash(); other.type('off'); other.arrive(); await other.hear();
  assert.equal(other.field().value, 'face/off');
});

test('events: the search key and the words after it on a Thai, an Arabic and a Hindi keyboard', async t => {
  // What each keyboard gives on the key where others have the slash, held for a moment, and then the words.
  const thai = ['ฝ', [['น', 'KeyO'], ['\u0e49', 'KeyH'], ['\u0e33', 'KeyE']]], arabic = ['ظ', [['\u0644\u0627', 'KeyB'], ['ا', 'KeyH']]], hindi = ['य', [['क्ष', 'Digit7'], ['य', 'Slash'], ['\u094d', 'KeyD']]];
  for (const [search, words] of [thai, arabic, hindi]) {
    const h = opening(t), press = (key, code, init = {}) => h.key(key, { code, ...init });
    press(search, 'Slash');
    for (let i = 0; i < 2; i++) assert.equal(press(search, 'Slash', { repeat: true }).defaultPrevented, true);
    for (const [key, code] of words) press(key, code);
    assert.deepEqual([h.names(), h.behind], [['styles', 'toast'], []], 'the search opened once, and no key was a shortcut');
    h.arrive(); await h.hear();
    assert.equal(h.field().value, words.map(([key]) => key).join(''));
  }
  // The first letter of the words can be the one on the search key.
  const h = opening(t);
  assert.equal(h.key('ฦ', { code: 'Slash', shiftKey: true }).defaultPrevented, false, 'with Shift it is no slash on a Latin keyboard either');
  for (const [key, code] of [['ฝ', 'Slash'], ['ฝ', 'Slash'], ['น', 'KeyO']]) h.key(key, { code });
  h.arrive(); await h.hear();
  assert.equal(h.field().value, 'ฝน');
  // Escape or a click ends it, and the keys are shortcuts again.
  for (const leave of [other => other.key('Escape'), other => other.document.body.dispatchEvent(new other.window.Event('pointerdown', { bubbles: true }))]) {
    const other = opening(t);
    other.key('ฝ', { code: 'Slash' }); other.key('น', { code: 'KeyO' }); leave(other);
    other.key('\u0e49', { code: 'KeyH' });
    assert.equal(other.window.location.hash, HOME);
    other.arrive(); await other.hear();
    assert.deepEqual(other.heard, []);
  }
});

test('events: a page opened before the search that only now has loaded, or a menu that closes, takes no letters away; Option letters are letters', async t => {
  const h = opening(t);
  h.slash(); h.type('d'); h.window.history.pushState(null, '', '#/movies?topParentId=1'); h.type('un');
  h.window.dispatchEvent(new h.window.PopStateEvent('popstate')); h.type('e');
  h.key('ł', { altKey: true }); h.key('d', { altKey: true });
  h.arrive(); await h.hear();
  assert.equal(h.field().value, 'duneł');
});

test('events: signs typed with AltGr while search is opening go into its field while real shortcuts stay put', async t => {
  const h = opening(t);
  h.slash();
  h.key('Control', { ctrlKey: true });
  h.key('AltGraph', { ctrlKey: true, altKey: true, modifierAltGraph: true });
  for (const [label, key, init] of [
    ['Ctrl+Alt+AltGraph @', '@', { ctrlKey: true, altKey: true, modifierAltGraph: true }],
    ['Ctrl+Alt+AltGraph €', '€', { ctrlKey: true, altKey: true, modifierAltGraph: true }],
    ['Alt+AltGraph @', '@', { altKey: true, modifierAltGraph: true }],
    ['AltGraph {', '{', { modifierAltGraph: true }],
    ['Mac Option ł', 'ł', { altKey: true }],
  ]) {
    assert.equal(h.key(key, init).defaultPrevented, true, `${label}: kept for the search box`);
  }
  for (const [label, key, init] of [
    ['Ctrl+C', 'c', { ctrlKey: true }],
    ['Ctrl+V', 'v', { ctrlKey: true }],
    ['Cmd+C', 'c', { metaKey: true }],
    ['Cmd+V', 'v', { metaKey: true }],
    ['Alt+ArrowLeft', 'ArrowLeft', { altKey: true }],
    ['Ctrl+Alt without AltGraph', 'c', { ctrlKey: true, altKey: true }],
    ['Alt without AltGraph', 'd', { altKey: true }],
    ['Meta with AltGraph', '@', { ctrlKey: true, altKey: true, metaKey: true, modifierAltGraph: true }],
    ['AltGr+Backspace', 'Backspace', { ctrlKey: true, altKey: true, modifierAltGraph: true }],
    ['AltGr+ArrowLeft', 'ArrowLeft', { ctrlKey: true, altKey: true, modifierAltGraph: true }],
  ]) {
    assert.equal(h.key(key, init).defaultPrevented, false, `${label}: not captured`);
  }
  assert.deepEqual(h.names(), ['styles', 'toast'], 'no key triggered a shortcut');
  h.arrive(); await h.hear();
  assert.equal(h.field().value, '@€@{ł');
});

test('events: the letters are kept until the search page is there, or until somebody does something else', async t => {
  const h = opening(t);
  h.slash(); assert.ok(h.waits[0].timeout >= 10_000, 'the page is a script that comes late over a slow connection');
  const elsewhere = { 'Escape': () => h.key('Escape'), 'a click': () => h.document.body.dispatchEvent(new h.window.Event('pointerdown', { bubbles: true })),
    'the way back': () => { h.window.history.replaceState(null, '', '#/details?id=1'); h.window.dispatchEvent(new h.window.Event('hashchange')); }, 'a field': () => h.document.getElementById('other-page').focus() };
  for (const [how, leave] of Object.entries(elsewhere)) {
    h.document.activeElement.blur(); h.window.location.hash = ''; h.slash(); h.type('d'); leave();
    if (how !== 'a field') { h.key('h'); assert.equal(h.window.location.hash, HOME, `${how}: shortcuts work again`); }
    else assert.equal(h.key('h', {}, h.document.activeElement).defaultPrevented, false, 'the letter is for that field');
  }
  h.document.activeElement.blur(); h.arrive(); await h.hear();
  assert.deepEqual(h.heard, [], 'nothing of it comes back later');
});
