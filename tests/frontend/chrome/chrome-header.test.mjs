// Native Home tabs and the adaptive header tray: identity-scoped caches and lifecycle.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHarness, deferred } from '../helpers/harness.mjs';
import { chromeJs, until } from './helpers.mjs';
import { advance } from '../helpers/runtime/clock.mjs';
import { checkPhoneBack, pressEnter } from '../helpers/window-keys.mjs';

const strip = '<div is="emby-tabs"><div class="emby-tabs-slider"><button class="emby-tab-button emby-tab-button-active" data-index="0"></button><button class="emby-tab-button" data-index="1"></button></div></div>';
const homePage = '<div class="page" id="indexPage"><div class="tabContent pageTabContent is-active" data-index="0"></div><div class="tabContent pageTabContent" data-index="1"></div></div>';

function tabs(t, { hash = '#/home', configs = async () => [], items, html = strip + homePage } = {}) {
  let user = 'user-a', server = 'server-a';
  const requests = [], itemCalls = [], queries = [];
  const h = createHarness({ url: `http://jellyfin.test/web/index.html${hash}`, JE: { pluginConfig: {} },
    html: `<div class="backgroundContainer"></div><div class="backdropContainer"></div>${html}`,
    apiClient: { getCurrentUserId: () => user, serverId: () => server,
      fetch: request => { requests.push(server); return configs(server, request); },
      getItems: (userId, query) => { itemCalls.push(userId); queries.push(query); return items ? items(userId, query) : Promise.resolve({ Items: [] }); },
      getImageUrl: (id, options) => `http://jellyfin.test/Items/${id}/Images/${options.type}?tag=${options.tag}` } });
  t.after(() => h.close());
  Object.defineProperty(h.window.HTMLElement.prototype, 'offsetParent', { configurable: true, get() { return this.parentElement; } });
  for (const file of ['core/navigation.js', 'core/lifecycle.js', 'core/dom-observer.js', 'core/ui-kit.js', 'enhanced/helpers.js']) h.load(file);
  h.load(chromeJs('enhanced/native-tabs.js'));
  const tabsEl = h.document.querySelector('[is="emby-tabs"]') ?? h.document.createElement('div');
  tabsEl.refresh = () => {};
  tabsEl.selectedTabIndex = 0;
  tabsEl.selectedIndex = function(index) {
    if (index === undefined) return this.selectedTabIndex;
    this.dispatchEvent(new h.window.CustomEvent('beforetabchange', { detail: { selectedTabIndex: index } }));
    this.selectedTabIndex = index;
    h.document.querySelectorAll('.emby-tab-button')[index]?.classList.add('emby-tab-button-active');
    h.document.querySelector('#indexPage').querySelectorAll('.tabContent')[index]?.classList.add('is-active');
  };
  const reconcile = () => h.window.history.replaceState({}, '', h.window.location.href);
  return { ...h, requests, itemCalls, queries, reconcile, signIn(nextUser, nextServer = server) { user = nextUser; server = nextServer; },
    button: id => h.document.getElementById(`je-native-tab-btn-${id}`), panel: id => h.document.getElementById(`je-native-tab-panel-${id}`) };
}

// CHR-TABS-1 (Custom Tabs count): a reply for the previous server must not place the next server's tabs.
test('CHR-TABS-1 native tabs: a Custom Tabs count from the previous server is discarded after a server switch', async t => {
  const first = deferred();
  const h = tabs(t, { hasCustom: true, configs: server => server === 'server-a' ? first.promise : Promise.resolve([]) });
  h.JE.hasCustomTabs = true;
  h.JE.nativeTabs.register('requests', 'Requests', () => {});
  await until(() => h.requests.length === 1);
  h.signIn('user-b', 'server-b');
  h.document.querySelector('.emby-tabs-slider').replaceWith(Object.assign(h.document.createElement('div'), { className: 'emby-tabs-slider',
    innerHTML: '<button class="emby-tab-button emby-tab-button-active" data-index="0"></button><button class="emby-tab-button" data-index="1"></button>' }));
  h.reconcile();
  await until(() => h.requests.length === 2, 'the signed-in server is asked for its own count');
  first.resolve([{}, {}, {}]);
  await until(() => h.button('requests'));
  await new Promise(resolve => h.JE.core.dom.afterNextPaint(() => h.JE.core.dom.afterNextPaint(resolve)));
  assert.equal(h.button('requests').dataset.index, '2');
  assert.equal(h.document.querySelectorAll('[id^="je-native-tab-reserved-"]').length, 0);
});

// CHR-TABS-1 (backdrop): a random backdrop from one account's library must not decorate the next account's page.
test('CHR-TABS-1 native tabs: the borrowed backdrop is re-read for the signed-in account', async t => {
  const items = userId => Promise.resolve({ Items: [{ Id: `${userId}-movie`, BackdropImageTags: ['tag'] }] });
  const h = tabs(t, { hash: '#/home?tab=2&jeTab=requests', items });
  h.JE.nativeTabs.register('requests', 'Requests', panel => { panel.innerHTML = '<div class="jellyfinenhanced"></div>'; });
  const image = () => h.document.querySelector('.je-backdrop')?.style.backgroundImage || '';
  await until(() => image().includes('user-a-movie'), 'first account backdrop');
  h.signIn('user-b');
  h.document.querySelector('.backgroundContainer').classList.remove('withBackdrop'); // Jellyfin clears it on a tab change
  await until(() => h.itemCalls.length === 2 && image().includes('user-b-movie'), 'second account backdrop');
  assert.deepEqual(h.itemCalls, ['user-a', 'user-b']);
});

test('CHR-TABS-1 native tabs: an in-flight backdrop lookup for the previous account is not applied', async t => {
  const pending = deferred();
  const h = tabs(t, { hash: '#/home?tab=2&jeTab=requests', items: userId => userId === 'user-a' ? pending.promise : Promise.resolve({ Items: [] }) });
  h.JE.nativeTabs.register('requests', 'Requests', panel => { panel.innerHTML = '<div class="jellyfinenhanced"></div>'; });
  await until(() => h.itemCalls.length === 1);
  h.signIn('user-b');
  pending.resolve({ Items: [{ Id: 'user-a-movie', BackdropImageTags: ['tag'] }] });
  h.reconcile();
  await until(() => h.itemCalls.length === 3, 'the signed-in account is asked, for films and for shows');
  await new Promise(resolve => h.JE.core.dom.afterNextPaint(() => h.JE.core.dom.afterNextPaint(resolve)));
  assert.equal(h.document.querySelector('.je-backdrop'), null);
  assert.equal(h.document.querySelector('.backgroundContainer').classList.contains('withBackdrop'), false);
});

test('CHR-TABS-2 native tabs: a failing tab mount is contained and later tabs still mount', async t => {
  const h = tabs(t);
  h.expectConsoleError(/"Broken" failed to mount/);
  h.JE.nativeTabs.register('broken', 'Broken', () => { throw new Error('boom'); });
  h.JE.nativeTabs.register('calendar', 'Calendar', panel => { panel.textContent = 'ok'; });
  await until(() => h.panel('calendar')?.textContent === 'ok');
  assert.equal(h.button('calendar').dataset.index, '3');
});

test('native tabs: hidden strip buttons get a header-tray deep link with the stable id', async t => {
  const h = tabs(t);
  Object.defineProperty(h.window.HTMLElement.prototype, 'offsetParent', { configurable: true, get() { return this.classList.contains('emby-tab-button') ? null : this.parentElement; } });
  const tray = h.document.createElement('div'); h.document.body.appendChild(tray);
  h.JE.helpers.getHeaderButtonTray = () => tray;
  h.JE.nativeTabs.register('requests', 'Requests', () => {}, 'assignment');
  await until(() => h.document.getElementById('je-native-tab-link-requests'));
  const link = h.document.getElementById('je-native-tab-link-requests');
  assert.equal(link.textContent, 'assignment');
  link.click();
  await until(() => h.window.location.hash === '#/home?tab=2&jeTab=requests');
  h.JE.nativeTabs.unregister('requests');
  assert.equal(h.document.getElementById('je-native-tabs-group'), null);
});

const toolbar = '<header class="MuiAppBar-root"><div class="MuiToolbar-root"><div class="tray"></div></div></header>';
const LINKS = '[id^="je-native-tab-link-"]';
/** A page opened by its address: Home has not been drawn, in the layout whose header is Material UI's. */
function elsewhere(t, options) {
  const h = tabs(t, { hash: '#/details?id=1', html: `${toolbar}<div class="page itemDetailPage"></div>`, ...options });
  Object.defineProperty(h.window.HTMLElement.prototype, 'offsetParent', { configurable: true, get() { return this.classList.contains('emby-tab-button') ? null : this.parentElement; } });
  const tray = h.document.querySelector('.tray');
  h.JE.helpers.getHeaderButtonTray = () => tray;
  for (const id of ['calendar', 'requests']) h.JE.nativeTabs.register(id, id, () => {}, 'assignment');
  return { ...h, links: () => [...h.document.querySelectorAll(LINKS)].map(link => link.title),
    settled: () => new Promise(resolve => h.JE.core.dom.afterNextPaint(() => h.JE.core.dom.afterNextPaint(resolve))) };
}

test('native tabs: a film opened by its address has the links in the header before Home was ever drawn, and they open their tab', async t => {
  const h = elsewhere(t);
  await until(() => h.links().length === 2);
  assert.deepEqual(h.links(), ['calendar', 'requests']);
  // Another plugin has the first tab behind Jellyfin's own two, and shows it when the address names its number.
  const shown = [];
  h.window.addEventListener('hashchange', () => { if (/[?&]tab=2&/.test(h.window.location.hash)) shown.push(h.window.location.hash); });
  const link = h.document.getElementById('je-native-tab-link-calendar');
  link.click();
  await until(() => h.window.location.hash.endsWith('&jeTab=calendar'));
  // Home is drawn now: the address gets the number that JE's tab has there.
  h.document.querySelector('.itemDetailPage').remove();
  h.document.body.insertAdjacentHTML('beforeend', strip.replace('data-index="1"></button>', 'data-index="1"></button><button class="emby-tab-button" data-index="2"></button>') + homePage);
  await until(() => h.window.location.hash === '#/home?tab=3&jeTab=calendar');
  assert.deepEqual(shown, [], "the other plugin's tab was not shown in between");
  assert.deepEqual(h.links(), ['calendar', 'requests'], 'the same two links');
  assert.equal(h.document.getElementById('je-native-tab-link-calendar'), link);
});

test('native tabs: no links on another page where Home shows the tabs themselves, nor on the dashboard, which looks the same in every layout', async t => {
  const legacy = elsewhere(t, { html: '<div class="skinHeader"><div class="headerRight tray"></div></div><div class="page itemDetailPage"></div>' });
  // The dashboard's class is not there yet when its header is, and still there when the next page has the address.
  const coming = elsewhere(t, { hash: '#/dashboard' }), leaving = elsewhere(t);
  leaving.document.body.classList.add('dashboardDocument');
  for (const h of [legacy, coming, leaving]) { await h.settled(); await h.settled(); assert.deepEqual(h.links(), []); }
  // Home was drawn, and its tabs can be seen: the dashboard opened after it has no links either.
  const seen = tabs(t, { html: toolbar + strip + homePage });
  seen.JE.helpers.getHeaderButtonTray = () => seen.document.querySelector('.tray');
  seen.JE.nativeTabs.register('requests', 'Requests', () => {}, 'assignment');
  await until(() => seen.button('requests'));
  seen.window.location.hash = '#/details?id=1';
  await until(() => seen.window.location.hash === '#/details?id=1');
  await new Promise(resolve => seen.JE.core.dom.afterNextPaint(() => seen.JE.core.dom.afterNextPaint(resolve)));
  assert.equal(seen.document.querySelectorAll(LINKS).length, 0);
});

// While the player is open the page has no header, and the tray with the links is off the page.
test('native tabs: a link whose header is away has the new name, or is gone, when the header is back', async t => {
  const h = tabs(t);
  Object.defineProperty(h.window.HTMLElement.prototype, 'offsetParent', { configurable: true, get() { return this.classList.contains('emby-tab-button') ? null : this.parentElement; } });
  const tray = h.document.createElement('div'); h.document.body.appendChild(tray);
  h.JE.helpers.getHeaderButtonTray = () => (tray.isConnected ? tray : null);
  h.JE.headerActions = { find: id => tray.querySelector(`#${id}`) };
  for (const id of ['requests', 'calendar']) h.JE.nativeTabs.register(id, id, () => {}, 'assignment');
  await until(() => tray.querySelectorAll('button').length === 2);
  tray.remove();
  h.JE.nativeTabs.register('requests', 'Anfragen', () => {});
  h.JE.nativeTabs.unregister('calendar');
  h.document.body.appendChild(tray);
  assert.deepEqual([...tray.querySelectorAll('button')].map(link => link.title), ['Anfragen']);
  tray.remove();
  h.JE.nativeTabs.unregister('requests');
  assert.equal(tray.children.length, 0);
});

/** One tab whose strip button is hidden, with its header link; `prepared` lists what its page was told. */
async function linked(t, options) {
  const h = tabs(t, options), prepared = [];
  Object.defineProperty(h.window.HTMLElement.prototype, 'offsetParent', { configurable: true, get() { return this.classList.contains('emby-tab-button') ? null : this.parentElement; } });
  const tray = h.document.createElement('div'); h.document.body.appendChild(tray);
  h.JE.helpers.getHeaderButtonTray = () => tray;
  h.JE.nativeTabs.register('requests', 'Requests', panel => { panel.innerHTML = '<div class="place"></div>'; }, 'assignment', opened => { prepared.push(opened); });
  await until(() => h.document.getElementById('je-native-tab-link-requests'));
  return { ...h, prepared, link: h.document.getElementById('je-native-tab-link-requests'), blocks: () => h.panel('requests').querySelector('.place').childElementCount };
}

// The router draws its header anew before it selects a tab: the tab is shown first, and the address follows the frame.
test('native tabs: pressing the link shows the tab with blocks for its page in the same turn; the address follows', async t => {
  const h = await linked(t);
  h.link.dispatchEvent(new h.window.Event('pointerenter'));
  assert.deepEqual(h.prepared, [false], 'the resting pointer has the page got ready');
  h.link.click();
  assert.deepEqual(h.prepared, [false, true]);
  assert.ok(h.panel('requests').classList.contains('is-active'));
  assert.ok(h.blocks() > 0, 'not an empty page');
  assert.equal(h.window.location.hash, '#/home');
  await until(() => h.window.location.hash === '#/home?tab=2&jeTab=requests');
});
test('native tabs: a page that is there already is not covered by blocks', async t => {
  const h = await linked(t), place = h.panel('requests').querySelector('.place');
  place.innerHTML = '<p>drawn</p>';
  h.link.click();
  assert.equal(place.innerHTML, '<p>drawn</p>');
});
test('native tabs: from another page the link goes to the address, and the router builds Home', async t => {
  const h = await linked(t);
  h.window.location.hash = '#/details?id=1';
  h.link.click();
  assert.equal(h.window.location.hash, '#/home?tab=2&jeTab=requests');
  assert.equal(h.panel('requests').classList.contains('is-active'), false);
});

function header(t, ResizeObserver = class { observe() {} unobserve() {} disconnect() {} }) {
  let reset, signedIn = true, css = 0;
  const h = createHarness({ html: '<div class="headerTop"><div class="headerRight"></div></div>',
    JE: { t: key => key, session: { getUserId: () => signedIn ? 'user' : null, onUserChange: (_, callback) => { reset = callback; } } },
    globals: { ResizeObserver } });
  t.after(() => h.close());
  h.JE.helpers = { getHeaderRightContainer: () => h.document.querySelector('.headerRight'), onBodyMutation() {}, addCSS() { css++; } };
  Object.defineProperty(h.window.HTMLElement.prototype, 'clientWidth', { configurable: true, get() { return this.classList.contains('headerTop') ? 120 : 40; } });
  h.window.HTMLElement.prototype.getClientRects = function() { return [this.getBoundingClientRect()]; };
  h.window.HTMLElement.prototype.getBoundingClientRect = function() { return { left: 0, right: 40, top: 0, bottom: 40, width: 40, height: 40 }; };
  h.window.HTMLDialogElement.prototype.close = function() { this.removeAttribute('open'); this.dispatchEvent(new h.window.Event('close')); };
  h.window.HTMLDialogElement.prototype.show = function() { this.setAttribute('open', ''); this.querySelector('[autofocus]').focus(); };
  h.load('core/navigation.js');
  h.load(chromeJs('enhanced/header-actions.js'));
  return { ...h, css: () => css, logout() { signedIn = false; reset(); } };
}

test('header actions: the More dialog opens from the launcher, forwards to originals, and closes on a user switch', async t => {
  const h = header(t);
  const tray = h.JE.headerActions.getTray();
  assert.equal(h.JE.headerActions.getTray(), tray);
  assert.equal(h.css(), 1, 'stylesheet and global listeners are installed once');
  for (const id of ['randomItemButton', 'calendar', 'requests']) {
    const button = h.document.createElement('button'); button.id = id; button.className = 'headerButton'; button.title = id; tray.appendChild(button);
  }
  await until(() => h.document.querySelectorAll('.je-launcher-action').length > 0);
  const launcher = h.document.getElementById('je-header-launcher');
  launcher.click();
  const panel = h.document.getElementById('je-header-launcher-panel');
  assert.ok(panel.open);
  assert.equal(launcher.getAttribute('aria-expanded'), 'true');
  // One that works keeps the focus and is not `disabled`; here it looks off all the same.
  const calendar = () => h.document.querySelector('[data-je-header-action="calendar"]').disabled, original = h.document.getElementById('calendar');
  original.setAttribute('aria-disabled', 'true'); await until(calendar);
  original.removeAttribute('aria-disabled'); await until(() => !calendar());
  let opened = 0; h.document.getElementById('requests').addEventListener('click', () => opened++);
  h.document.querySelector('[data-je-header-action="requests"]').click();
  assert.equal(opened, 1);
  assert.equal(panel.open, false);
  launcher.click();
  h.logout();
  assert.equal(panel.open, false);
  assert.equal(launcher.getAttribute('aria-expanded'), 'false');
  assert.equal(h.JE.headerActions.getTray(), null);
});

test('header actions: the More dialog closes before what was chosen in it; approaching a button prepares its page', async t => {
  const h = header(t), tray = h.JE.headerActions.getTray(), order = [];
  for (const id of ['randomItemButton', 'je-native-tab-link-requests', 'calendar']) { // the first stays in the header
    const button = h.document.createElement('button'); button.id = id; button.className = 'headerButton'; button.title = id; tray.appendChild(button);
    button.addEventListener('click', () => order.push(`${id}, ${h.document.getElementById('je-header-launcher-panel').open ? 'dialog open' : 'dialog closed'}`));
    button.addEventListener('pointerdown', () => order.push(`${id} prepares`));
  }
  await until(() => h.document.querySelectorAll('.je-launcher-action').length === 2);
  for (const id of ['je-native-tab-link-requests', 'calendar']) {
    h.document.getElementById('je-header-launcher').click();
    const button = h.document.querySelector(`[data-je-header-action="${id}"]`);
    button.dispatchEvent(new h.window.Event('pointerdown', { bubbles: true })); button.click();
    assert.equal(h.document.getElementById('je-header-launcher-panel').open, false);
  }
  assert.deepEqual(order, ['je-native-tab-link-requests prepares', 'je-native-tab-link-requests, dialog closed', 'calendar prepares', 'calendar, dialog closed']);
});

/** The open More menu of three actions, a page behind it, and what its keys and presses do. */
async function menu(t) {
  const h = header(t), tray = h.JE.headerActions.getTray(), $ = selector => h.document.querySelector(selector);
  h.document.body.insertAdjacentHTML('beforeend', '<main><button id="poster"></button></main><div id="own" aria-hidden="true"></div>');
  for (const id of ['randomItemButton', 'calendar', 'requests']) {
    const button = h.document.createElement('button'); button.id = id; button.className = 'headerButton'; button.title = id; tray.appendChild(button);
  }
  await until(() => h.document.querySelectorAll('.je-launcher-action').length === 2);
  h.window.HTMLElement.prototype.getClientRects = function() { return this.closest('[hidden]') ? [] : [this.getBoundingClientRect()]; };
  const more = $('#je-header-launcher'), panel = $('#je-header-launcher-panel');
  more.focus(); more.click();
  const heard = [];
  for (const type of ['pointerdown', 'mousedown', 'click', 'keydown']) h.document.body.addEventListener(type, event => heard.push(event.key ?? type));
  const press = (key, more = {}) => {
    const event = new h.window.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...more });
    h.document.activeElement.dispatchEvent(event);
    return event.defaultPrevented;
  };
  const focused = () => { const active = h.document.activeElement; return active.id || active.dataset.jeHeaderAction || active.className.split(' ').pop(); };
  const closed = () => {
    assert.equal(panel.open, false);
    assert.equal(more.getAttribute('aria-expanded'), 'false');
    assert.equal(focused(), 'je-header-launcher');
    assert.equal($('#je-launcher-sheet'), null);
    assert.deepEqual([...h.document.querySelectorAll('body > [aria-hidden]')].map(element => element.id), ['own'], 'hidden from a screen reader is only what was so before');
  };
  return { ...h, $, more, panel, heard, press, focused, closed };
}

test('header actions: on a phone Back closes the More menu and the page stays', async t => {
  const h = await menu(t); h.press('Escape'); h.closed();
  await checkPhoneBack(h, { open: () => h.more.click(), find: () => h.panel.open ? h.panel : null, opens: () => h.$('.je-launcher-action').click() });
});

test('header actions: behind the More menu the page has neither the pointer nor the focus nor the screen reader; a press beside it closes it alone', async t => {
  const h = await menu(t);
  assert.ok(h.panel.open);
  assert.equal(h.focused(), 'je-launcher-close');
  assert.equal(h.panel.previousElementSibling.id, 'je-launcher-sheet');
  assert.ok([...h.document.body.children].every(element => element === h.panel || element.id === 'je-launcher-sheet' || element.getAttribute('aria-hidden') === 'true'));
  h.$('#poster').focus();
  assert.equal(h.focused(), 'je-launcher-close', 'a script of the page cannot take the focus');
  h.$('#poster').click();
  assert.deepEqual([h.panel.open, h.heard.splice(0)], [true, ['click']], 'what a script clicks goes through: that is how JE\'s keys open the search');
  for (const type of ['pointerdown', 'mousedown', 'click']) {
    assert.ok(h.panel.open);
    h.$('#je-launcher-sheet').dispatchEvent(new h.window.MouseEvent(type, { bubbles: true, cancelable: true }));
  }
  h.closed();
  assert.deepEqual(h.heard, []);
  h.$('#poster').focus(); h.$('#poster').click();
  assert.deepEqual([h.focused(), h.heard], ['poster', ['click']], 'closed, it lets go of the page');
});

test('header actions: Tab goes round in the More menu, Escape and the Back of a remote close it and nothing else', async t => {
  const h = await menu(t);
  assert.ok(h.press('Tab', { shiftKey: true }));
  assert.equal(h.focused(), 'requests');
  assert.ok(h.press('Tab'));
  assert.equal(h.focused(), 'je-launcher-close');
  assert.equal(h.press('Tab'), false, 'in between the browser moves it');
  h.heard.length = 0;
  for (const key of ['Escape', 'GoBack']) {
    assert.ok(h.press(key));
    h.closed();
    h.more.click();
  }
  assert.deepEqual(h.heard.filter(one => one !== 'click'), []);
  for (const key of ['\u061f', '\uff1f', '?']) {
    assert.equal(h.press(key), false);
    h.closed();
    h.more.click();
  }
  assert.ok(h.heard.includes('?'), 'the key that opens the settings closes the menu first and goes on');
  h.window.history.pushState({}, '', '#/search');
  h.closed();
});

test('header actions: the arrows of a remote lead past the ends of the More menu, where Jellyfin moves them; a keyboard\'s stay in it', async t => {
  const h = await menu(t), root = h.document.documentElement.classList, at = id => h.$(`[data-je-header-action="${id}"]`).focus();
  const taken = () => { at('calendar'); const up = h.press('ArrowUp'); at('requests'); return [up, h.press('ArrowDown')]; };
  assert.deepEqual(taken(), [true, true], 'a keyboard has Tab to go on with');
  root.add('layout-tv');
  assert.deepEqual(taken(), [false, false], 'up to Close, down to Next page');
  assert.equal(h.focused(), 'requests', 'JE moves nothing itself');
  assert.equal(h.press('ArrowUp'), true); assert.equal(h.focused(), 'calendar', 'between two buttons all is as before');
  assert.equal(h.press('ArrowLeft'), true, 'nothing of the menu is beside them');
});

test("header actions: Android's Back closes the More menu, and is the page's again when it is closed", async t => {
  const watchers = [];
  const h = await menu(t);
  h.press('Escape');
  h.window.CloseWatcher = class { constructor() { watchers.push(this); } destroy() { this.destroyed = true; } };
  h.more.click();
  watchers[0].onclose();
  h.closed();
  h.more.click(); h.press('Escape');
  assert.deepEqual(watchers.map(one => one.destroyed), [true, true]);
});

test('header actions: OK held too long on Close does not open the More menu again; letting go or clicking works at once', async t => {
  const h = await menu(t);
  const activate = (repeat = false) => {
    const event = new h.window.KeyboardEvent('keydown', { key: 'Enter', repeat, bubbles: true, cancelable: true });
    h.document.activeElement.dispatchEvent(event);
    if (!event.defaultPrevented) h.document.activeElement.click();
    return event;
  };
  assert.equal(h.focused(), 'je-launcher-close');
  activate();
  h.closed();
  assert.equal(activate(true).defaultPrevented, true, 'held Enter does not reopen the More menu');
  assert.equal(h.panel.open, false);
  h.document.activeElement.dispatchEvent(new h.window.KeyboardEvent('keyup', { key: 'Enter', bubbles: true }));
  activate();
  assert.equal(h.panel.open, true, 'letting go opens it again at once');
  h.$('.je-launcher-close').click();
  h.more.click();
  assert.equal(h.panel.open, true, 'a pointer click works at once without keyup');
});

test('header actions: OK held too long on More does not close the menu it opened, and on Next page it opens nothing there', async t => {
  const h = await menu(t), started = [];
  for (const id of ['calendar', 'requests']) h.$(`#${id}`).addEventListener('click', () => started.push(id));
  h.press('Escape');
  h.closed();
  const measured = h.window.HTMLElement.prototype.getBoundingClientRect; // One action fills a page.
  h.window.HTMLElement.prototype.getBoundingClientRect = function () { return this.matches('.je-launcher-action') ? { left: 0, right: 0, top: 0, bottom: 400, width: 0, height: 400 } : measured.call(this); };
  pressEnter(h);
  assert.deepEqual([h.panel.open, h.focused()], [true, 'je-launcher-close']);
  pressEnter(h, true);
  assert.equal(h.panel.open, true, 'the key that opened it does not press Close');
  h.$('[data-next]').focus();
  pressEnter(h);
  assert.equal(h.focused(), 'requests', 'the first action of the next page has the focus');
  pressEnter(h, true);
  assert.deepEqual([h.panel.open, started], [true, []]);
});

test('header actions: somebody else who closes the More menu leaves the page free', async t => {
  const h = await menu(t);
  h.panel.close();
  h.more.focus();
  h.closed();
});

test('header actions: More is shown to be measured once, not again for every page with another title; again when the buttons change size', async t => {
  let resized;
  const h = header(t, class { constructor(callback) { resized = callback; } observe() {} unobserve() {} disconnect() {} });
  Object.defineProperty(h.window.HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => 1000 }); // room for all
  const tray = h.JE.headerActions.getTray(), launcher = h.document.getElementById('je-header-launcher');
  const button = h.document.createElement('button'); button.id = 'calendar'; button.className = 'headerButton'; tray.append(button);
  let shown = 0, width = 40;
  button.getBoundingClientRect = () => ({ width, height: 40, left: 0, top: 0, right: width, bottom: 40 });
  const setProperty = launcher.style.setProperty.bind(launcher.style);
  launcher.style.setProperty = (name, value, priority) => { if (name === 'display' && value !== 'none') shown++; setProperty(name, value, priority); };
  await until(() => tray.dataset.ready === 'true');
  assert.equal(shown, 1);
  // The browser reports a size: the button's once it is laid out, then the titles of three pages.
  for (let i = 0; i < 4; i++) { resized([]); await advance(40); }
  assert.equal(shown, 1, 'a page title says nothing about More');
  width = 48; resized([]); await advance(40);
  assert.equal(shown, 2, 'a theme with larger buttons does');
  assert.equal(launcher.style.display, 'none');
});

// Engines before Chrome 88 (older Tizen and webOS TVs) throw a SyntaxError for :is() in querySelector.
test('native tabs: the borrowed backdrop is found without an :is() selector', async t => {
  const items = userId => Promise.resolve({ Items: [{ Id: `${userId}-movie`, BackdropImageTags: ['tag'] }] });
  const h = tabs(t, { hash: '#/home?tab=2&jeTab=requests', items });
  for (const proto of [h.window.Document.prototype, h.window.Element.prototype]) {
    const native = proto.querySelector;
    proto.querySelector = function (selector) {
      if (String(selector).includes(':is(')) throw new h.window.DOMException(`'${selector}' is not a valid selector.`, 'SyntaxError');
      return native.call(this, selector);
    };
  }
  h.JE.nativeTabs.register('requests', 'Requests', panel => { panel.innerHTML = '<div class="jellyfinenhanced"></div>'; });
  await until(() => (h.document.querySelector('.je-backdrop')?.style.backgroundImage || '').includes('user-a-movie'), 'the borrowed backdrop');
});

// Engines with native v0 custom elements (Chromium before 80) upgrade only an element created with its type, and the
// upgrade adds its classes then; an `is` set afterwards is ignored, which left JE's tab without emby-button and show-focus.
test('native tabs: the Home tab button is created with its type and keeps the classes its upgrade adds', async t => {
  const h = tabs(t);
  const create = h.document.createElement.bind(h.document);
  h.document.createElement = (tag, type) => {
    const element = create(tag);
    if (typeof type === 'string') { element.setAttribute('is', type); element.classList.add('emby-button', 'show-focus'); }
    return element;
  };
  h.JE.nativeTabs.register('requests', 'Requests', () => {});
  await until(() => h.button('requests'), 'the tab button');
  assert.equal(h.button('requests').getAttribute('is'), 'emby-button');
  assert.deepEqual([...h.button('requests').classList].sort(), ['emby-button', 'emby-tab-button', 'show-focus']);
});

// Films and shows together, or counted: Jellyfin goes through the whole library, for seconds in a large one, and just when
// the page that opened asks for its own data.
for (const only of ['Movie', 'Series']) {
  test(`native tabs: a backdrop is asked for one kind at a time and without a count (a library with ${only} alone)`, async t => {
    const h = tabs(t, { hash: '#/home?tab=2&jeTab=requests', items: async (_user, query) => ({ Items: query.IncludeItemTypes === only ? [{ Id: `the-${only}`, BackdropImageTags: ['tag'] }] : [] }) });
    h.JE.nativeTabs.register('requests', 'Requests', panel => { panel.innerHTML = '<div class="jellyfinenhanced"></div>'; });
    await until(() => (h.document.querySelector('.je-backdrop')?.style.backgroundImage || '').includes(`the-${only}`), 'the borrowed backdrop');
    assert.equal(h.queries.at(-1).IncludeItemTypes, only);
    assert.ok(h.queries.length <= 2 && h.queries.every(query => ['Movie', 'Series'].includes(query.IncludeItemTypes) && query.EnableTotalRecordCount === false));
  });
}

for (const [name, answer, asks] of [['has no backdrop', async () => ({ Items: [] }), 2], ['cannot be asked', async () => { throw new Error('offline'); }, 1]]) {
  test(`native tabs: a library that ${name} is not searched again on every change of the page`, async t => {
    const h = tabs(t, { hash: '#/home?tab=2&jeTab=requests', items: answer });
    h.JE.nativeTabs.register('requests', 'Requests', panel => { panel.innerHTML = '<div class="jellyfinenhanced"></div>'; });
    const asked = (...users) => users.flatMap(user => Array(asks).fill(user));
    await until(() => h.itemCalls.length === asks);
    const change = async () => { h.document.body.append(h.document.createElement('i')); await advance(400); };
    for (let i = 0; i < 5; i++) await change();
    assert.deepEqual(h.itemCalls, asked('user-a'));
    h.signIn('user-b'); await change(); await change();
    assert.deepEqual(h.itemCalls, asked('user-a', 'user-b'), 'the next account is asked at once');
    await advance(15 * 60 * 1000); await change();
    assert.deepEqual(h.itemCalls, asked('user-a', 'user-b', 'user-b'), 'and again after a while');
  });
}
