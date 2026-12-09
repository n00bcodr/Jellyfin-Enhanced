import test from 'node:test';
import assert from 'node:assert/strict';
import { createHarness, deferred } from '../helpers/harness.mjs';

async function until(fn) {
  const deadline = performance.now() + 3000;
  while (!fn() && performance.now() < deadline) await new Promise(resolve => setTimeout(resolve, 5));
  assert.ok(fn(), 'native tab reconciliation did not finish');
}
const home = `<div class="page" id="home"><div class="tabContent pageTabContent is-active" data-index="0"></div><div class="tabContent pageTabContent" data-index="1"></div></div>`;
function setup(t, { count = 0, hash = '#/home', configRequest, tv = false, nav } = {}) {
  const h = createHarness({ url: `http://jellyfin.test/web/index.html${hash}`, html: `<div is="emby-tabs"><div class="emby-tabs-slider"><button class="emby-tab-button emby-tab-button-active" data-index="0"></button><button class="emby-tab-button" data-index="1"></button></div></div>${home}`,
    JE: { pluginConfig: {}, hasCustomTabs: count > 0 || !!configRequest }, apiClient: { fetch: configRequest || (async () => Array(count).fill({})) } });
  t.after(() => h.close());
  Object.defineProperty(h.window.HTMLElement.prototype, 'offsetParent', { configurable: true, get() { return this.parentElement; } });
  if (tv) h.document.documentElement.classList.add('layout-tv');
  if (nav) h.window.NavigationHelper = nav;
  for (const file of ['core/navigation.js', 'core/lifecycle.js', 'core/dom-observer.js', 'core/ui-kit.js', 'enhanced/helpers.js', 'enhanced/native-tabs.js']) h.load(file);
  const tabs = h.document.querySelector('[is="emby-tabs"]');
  let refreshes = 0, selections = 0;
  tabs.refresh = () => refreshes++;
  tabs.selectedTabIndex = 0;
  tabs.selectedIndex = function(index) {
    if (index === undefined) return this.selectedTabIndex;
    selections++;
    this.dispatchEvent(new h.window.CustomEvent('beforetabchange', { detail: { selectedTabIndex: index } }));
    this.selectedTabIndex = index;
    h.document.querySelectorAll('.emby-tab-button')[index]?.classList.add('emby-tab-button-active');
    h.document.querySelector('#home').querySelectorAll('.tabContent')[index]?.classList.add('is-active');
  };
  const mountCounts = {};
  function register(id = 'requests') {
    h.JE.nativeTabs.register(id, `<${id}>`, panel => { mountCounts[id] = (mountCounts[id] || 0) + 1; panel.textContent = 'Mounted ' + id; });
  }
  const panel = (id = 'requests') => h.document.getElementById(`je-native-tab-panel-${id}`);
  const button = (id = 'requests') => h.document.getElementById(`je-native-tab-btn-${id}`);
  const reconcile = () => h.window.history.replaceState({}, '', h.window.location.href);
  return { ...h, tabs, register, panel, button, mountCounts, reconcile, get refreshes() { return refreshes; }, get selections() { return selections; } };
}

function assertAligned(h) {
  for (const selector of ['.emby-tabs-slider .emby-tab-button', '#home > .tabContent']) {
    const nodes = [...h.document.querySelectorAll(selector)];
    assert.deepEqual(nodes.map(node => Number(node.dataset.index)), nodes.map((_, index) => index));
  }
}

test('native tabs mount once, escape labels, and remain stable across duplicate registration and mutations', async t => {
  const h = setup(t); h.register(); h.register();
  await until(() => h.panel());
  const panel = h.panel(); const button = h.button();
  assert.equal(button.textContent, '<requests>'); assert.equal(button.querySelector('requests'), null);
  h.register(); panel.appendChild(h.document.createElement('span'));
  h.document.dispatchEvent(new h.window.CustomEvent('viewshow'));
  await until(() => h.refreshes === 1);
  assert.equal(h.panel(), panel); assert.equal(h.button(), button);
  assert.equal(h.mountCounts.requests, 1); assertAligned(h);
});

test('Custom Tabs count reserves positional slots before JE tabs', async t => {
  const h = setup(t, { count: 3 }); h.register(); h.register('calendar');
  await until(() => h.panel('calendar'));
  assert.equal(h.button().dataset.index, '5'); assert.equal(h.panel('calendar').dataset.index, '6');
  assert.equal(h.document.querySelectorAll('[id^="je-native-tab-reserved-btn-"]').length, 3);
  assertAligned(h);
});

test('late Custom Tabs DOM collision moves existing JE panels without remounting or losing content', async t => {
  const h = setup(t); h.register(); await until(() => h.panel());
  const original = h.panel();
  const foreignButton = h.document.createElement('button'); foreignButton.className = 'emby-tab-button'; foreignButton.dataset.index = '2';
  h.document.querySelector('.emby-tabs-slider').appendChild(foreignButton);
  const foreignPanel = h.document.createElement('div'); foreignPanel.className = 'tabContent pageTabContent'; foreignPanel.dataset.index = '2';
  h.document.querySelector('#home').appendChild(foreignPanel);
  await until(() => h.button().dataset.index === '3');
  assert.equal(h.panel(), original); assert.equal(h.mountCounts.requests, 1); assertAligned(h);
});

test('header-only external tab claims get placeholders to preserve positional selection', async t => {
  const h = setup(t); const external = h.document.createElement('a'); external.href = '#/home?tab=4'; h.document.body.appendChild(external);
  h.register(); await until(() => h.panel());
  assert.equal(h.button().dataset.index, '5'); assertAligned(h);
});

test('stable JE deep link rewrites stale index and clears partially selected host panels', async t => {
  const h = setup(t, { count: 2, hash: '#/home?tab=2&jeTab=requests' }); h.register();
  await until(() => h.panel()?.classList.contains('is-active'));
  assert.equal(h.window.location.hash, '#/home?tab=4&jeTab=requests');
  assert.equal(h.tabs.selectedIndex(), 4);
  assert.equal(h.document.querySelectorAll('.tabContent.is-active').length, 1);
  assert.equal(h.document.querySelectorAll('.emby-tab-button-active').length, 1);
});

test("a stale index is corrected without the address's other pairs (a Recommendations category, its filters) being lost", async t => {
  const h = setup(t, { count: 2, hash: '#/home?tab=2&jeTab=requests&jeCategory=trending&jeType=movies' }); h.register();
  await until(() => h.panel()?.classList.contains('is-active'));
  assert.equal(h.window.location.hash, '#/home?tab=4&jeTab=requests&jeCategory=trending&jeType=movies');
});

test("Home with only the Recommendations filters' fragment after it (a tab reached by clicking, then reloaded) is Home: the tabs are added", async t => {
  const h = setup(t, { hash: '#/home#jeType=movies' }); h.register();
  await until(() => h.panel());
  assert.ok(h.button());
});

test("a stale index is corrected with the Recommendations filters' fragment kept after the query", async t => {
  const h = setup(t, { count: 2, hash: '#/home?tab=2&jeTab=requests#jeCategory=trending&jeType=movies' }); h.register();
  await until(() => h.panel()?.classList.contains('is-active'));
  assert.equal(h.window.location.hash, '#/home?tab=4&jeTab=requests#jeCategory=trending&jeType=movies');
});

test('user selection consumes deep link so later mutations do not steal the chosen tab', async t => {
  const h = setup(t, { hash: '#/home?tab=2&jeTab=requests' }); h.register();
  await until(() => h.panel()?.classList.contains('is-active'));
  h.tabs.selectedIndex(1);
  h.panel().appendChild(h.document.createElement('span'));
  await until(() => h.tabs.selectedIndex() === 1);
  // Let the actual DOM observer and after-paint reconciliation complete.
  await new Promise(resolve => h.JE.core.dom.afterNextPaint(() => h.JE.core.dom.afterNextPaint(resolve)));
  assert.equal(h.tabs.selectedIndex(), 1); assert.equal(h.selections, 2);
});

// Back on Home, where Jellyfin would exit the app: on one of our tabs, or with the Recommendations category page open.
async function backSetup(t, { open = '', ownTab = true, ...options } = {}) {
  const h = setup(t, { hash: '#/home?tab=2&jeTab=requests', ...options }); h.register();
  await until(() => h.panel()?.classList.contains('is-active'));
  if (!ownTab) {
    h.panel().classList.remove('is-active');
    h.document.querySelector('.tabContent[data-index="0"]').classList.add('is-active');
  }
  h.document.body.insertAdjacentHTML('beforeend', open);
  const clicks = [];
  h.document.addEventListener('click', e => clicks.push(e.target.id || `tab ${e.target.dataset.index}`));
  const back = () => h.document.body.dispatchEvent(new h.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  return { ...h, clicks, back };
}
const CATEGORY = '<div id="je-recommendations-category-page"><button id="je-recommendations-category-back"></button></div>';

test('on the TV layout Back on one of our tabs selects Home, and on an open category page closes it, instead of leaving the app', async t => {
  let h = await backSetup(t, { tv: true });
  assert.equal(h.back(), false, 'Jellyfin does not see the key');
  assert.deepEqual(h.clicks, ['tab 0']);
  h = await backSetup(t, { tv: true, open: CATEGORY, ownTab: false });
  assert.equal(h.back(), false);
  assert.deepEqual(h.clicks, ['je-recommendations-category-back']);
});

test("on the TV layout Back is left to Jellyfin on its own tabs, where it can go back, and to windows that handle it", async t => {
  const cases = [
    { ownTab: false },
    { open: CATEGORY.replace('category-page"', 'category-page" class="hide"'), ownTab: false },
    { open: '<div class="je-more-info-modal"></div>' },
    { open: '<div class="dialogContainer"></div>' },
    { open: '<div id="jellyfin-enhanced-panel"></div>' },
    { open: '<div class="je-hide-confirm-overlay"></div>' },
    { open: '<div class="je-catchup"><div class="je-catchup-activity open"></div></div>' },
    { seerrDialog: true },
    { canGoBack: true },
    { handled: true }
  ];
  for (const { canGoBack, handled, seerrDialog, ...options } of cases) {
    const h = await backSetup(t, { tv: true, ...options });
    if (seerrDialog) h.document.body.classList.add('jellyseerr-modal-is-open');
    if (canGoBack) h.window.Emby = { Page: { canGoBack: () => true } };
    if (handled) h.document.body.addEventListener('keydown', e => e.preventDefault());
    assert.equal(h.back(), !handled, JSON.stringify(options));
    assert.deepEqual(h.clicks, []);
  }
  const docked = await backSetup(t, { tv: true, open: '<div class="je-catchup docked"><div class="je-catchup-activity open"></div></div>' });
  docked.back();
  assert.deepEqual(docked.clicks, ['tab 0'], 'a docked Catch Up panel is not a window over the page');
  const h = await backSetup(t);
  assert.equal(h.back(), true, 'other layouts unchanged');
  assert.deepEqual(h.clicks, []);
});

test("the Android app's Back selects Home from our tabs, closes our windows, and is the app's own elsewhere", async t => {
  let calls = 0;
  const nav = () => ({ goBack() { calls++; } });
  let h = await backSetup(t, { nav: nav() });
  h.window.NavigationHelper.goBack();
  assert.deepEqual(h.clicks, ['tab 0']);
  h = await backSetup(t, { nav: nav(), open: CATEGORY });
  h.window.NavigationHelper.goBack();
  assert.deepEqual(h.clicks, ['je-recommendations-category-back']);
  h = await backSetup(t, { nav: nav(), open: '<div class="je-more-info-modal"></div>' });
  let backs = 0; h.window.history.back = () => backs++;
  h.window.NavigationHelper.goBack();
  assert.equal(backs, 1); assert.deepEqual(h.clicks, []);
  assert.equal(calls, 0);
  h = await backSetup(t, { nav: nav(), ownTab: false });
  h.window.NavigationHelper.goBack();
  assert.equal(calls, 1); assert.deepEqual(h.clicks, []);
});

test('unregister removes button, panel and allows a clean future mount', async t => {
  const h = setup(t); h.register(); await until(() => h.panel());
  h.JE.nativeTabs.unregister('requests');
  assert.equal(h.panel(), null); assert.equal(h.button(), null);
  h.register(); await until(() => h.panel());
  assert.equal(h.mountCounts.requests, 2); assertAligned(h);
});

test('unknown Custom Tabs state waits for response and recovers from provider failure', async t => {
  const response = deferred(); const h = setup(t, { configRequest: () => response.promise }); h.register();
  await new Promise(resolve => h.JE.core.dom.afterNextPaint(() => h.JE.core.dom.afterNextPaint(resolve)));
  assert.equal(h.panel(), null);
  response.reject(new Error('plugin unavailable'));
  await until(() => h.panel()); assert.equal(h.button().dataset.index, '2'); assertAligned(h);
});

for (const fragment of ['', '#jeType=movies']) {
  test(`a tab the user picked stays picked when a jellyfin-web dialog opens over it (the deep link${fragment ? " with the filters' fragment" : ''})`, async t => {
    const link = '#/home?tab=2&jeTab=requests';
    const h = setup(t, { hash: link + fragment }); h.register();
    await until(() => h.panel()?.classList.contains('is-active'));
    const paints = async () => { for (let i = 0; i < 4; i++) await new Promise(resolve => h.JE.core.dom.afterNextPaint(resolve)); };
    await paints();
    // The user clicks Home (tab 0): the address stays as it was.
    h.tabs.selectedIndex(0);
    await paints();
    assert.equal(h.tabs.selectedIndex(), 0);
    // dialogHelper: an entry at the router's address (no fragment), the open dialogs in the router's state, and its DOM.
    h.window.history.pushState({ usr: { dialogs: ['dlg1'] }, key: 'k1', idx: 1 }, '', `http://jellyfin.test/web/index.html${link}`);
    const dialog = h.document.createElement('div');
    dialog.className = 'dialogContainer';
    h.document.body.appendChild(dialog);
    await paints();
    assert.equal(h.tabs.selectedIndex(), 0, 'still on the tab the user picked');
    // Closed by Back, then Forward onto its entry left behind (no dialog open): still the picked tab.
    dialog.remove();
    h.window.history.back();
    await until(() => !h.window.history.state?.usr);
    h.window.history.forward();
    await until(() => h.window.history.state?.usr?.dialogs);
    await paints();
    assert.equal(h.tabs.selectedIndex(), 0, 'still on the tab the user picked after Forward');
    assert.equal(h.window.location.hash, link + fragment);
    // A second dialog opened on that entry and closed.
    h.window.history.pushState({ usr: { dialogs: ['dlg1', 'dlg2'] }, key: 'k2', idx: 2 }, '', `http://jellyfin.test/web/index.html${link}`);
    h.document.body.appendChild(dialog);
    await paints();
    dialog.remove();
    h.window.history.back();
    await until(() => h.window.history.state?.key === 'k1');
    await paints();
    assert.equal(h.tabs.selectedIndex(), 0, 'still on the tab the user picked after a second dialog');
  });
}

