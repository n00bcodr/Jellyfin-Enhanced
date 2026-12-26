import test from 'node:test';
import assert from 'node:assert/strict';
import { bootLoader, TAB_MODULES } from '../helpers/loader-harness.mjs';
import { bootstrapFixture, USER_A } from '../contracts/fixtures.mjs';

// The menus of Plugin Pages and Custom Tabs on a page that stays open (client/src/bootstrap/loader/plugin-menus.ts,
// docs/rewrite/live.md). Both plugins' scripts are modelled on Plugin Pages 3.0 and Custom Tabs 0.3: what they draw, when,
// and what they keep.
const wait = ms => new Promise(resolve => { setTimeout(resolve, ms); });
const CALENDAR = { Id: 'Jellyfin.Plugin.JellyfinEnhanced.CalendarPage', Url: '/JellyfinEnhanced/calendarPage', DisplayText: 'Calendar' };
const OTHER = { Id: 'Other.Page', Url: '/Other/page', DisplayText: 'Other' };
const marker = name => ({ Title: name, ContentHtml: `<div class="jellyfinenhanced ${name}"></div>` });

/** `const PluginPages` of its inject.js, with the drawer drawn. */
function pluginPages(window, server) {
  const { document } = window;
  window.PluginPages = { populateSidebar() {
    server.asked.push('drawn anew');
    if (!server.pages.length) return;
    document.querySelectorAll('[data-plugin-pages=true]').forEach(link => link.remove());
    document.querySelector('.pluginMenuOptions').innerHTML = server.pages.map(page => `<a href="#/userpluginsettings.html?pageUrl=${page.Url}" data-itemid="${page.Id}" data-plugin-pages="true">${page.DisplayText}</a>`).join('');
  } };
  document.querySelector('.pluginMenuOptions').innerHTML = '';
  window.PluginPages.populateSidebar();
}
/** `window.customTabsPlugin` of its inject.js. */
function customTabs(window, server, modern) {
  const { document } = window;
  const plugin = window.customTabsPlugin = {
    configs: null, configPromise: null, tabConfigs: {}, renderedTabs: new WeakSet(),
    isModernLayout: () => modern,
    getModernTabIndex() {
      const index = Number(/tab=(\d+)/.exec(window.location.hash)?.[1] ?? NaN) - 2;
      return index >= 0 && index < (this.configs?.length ?? 0) ? index : null;
    },
    init() {
      if (!modern) { if (!document.querySelector('[id^="customTabButton_"]')) this.createCustomTabs(server.tabs); this.renderTabContent(); return; }
      this.configPromise ??= Promise.resolve(server.tabs);
      this.configPromise.then(configs => { this.configs = configs; this.syncModern(); });
    },
    createCustomTabs(configs) {
      configs.forEach((config, i) => {
        document.querySelector('.emby-tabs-slider').insertAdjacentHTML('beforeend', `<button class="emby-tab-button emby-button" data-index="${i + 2}" id="customTabButton_${i}"><div class="emby-button-foreground">${config.Title}</div></button>`);
        this.tabConfigs[`customTab_${i}`] = config;
      });
    },
    renderTabContent() {
      for (const [id, config] of Object.entries(this.tabConfigs)) {
        const panel = document.getElementById(id);
        if (!panel || this.renderedTabs.has(panel)) continue;
        panel.innerHTML = config.ContentHtml;
        this.renderedTabs.add(panel);
      }
    },
    syncModern() {
      if (!this.configs?.length) return;
      this.configs.forEach((config, i) => { if (!document.getElementById(`customTabButton_${i}`)) document.querySelector('header').insertAdjacentHTML('beforeend', `<a id="customTabButton_${i}" href="#/home?tab=${i + 2}">${config.Title}</a>`); });
      const main = document.querySelector('main'), index = this.getModernTabIndex(), shown = main.querySelector('[id^="customTab_"]');
      main.classList.toggle('customTabActive', index !== null);
      if (shown?.id === `customTab_${index}`) return;
      shown?.remove();
      if (index !== null) main.insertAdjacentHTML('beforeend', `<div id="customTab_${index}">${this.configs[index].ContentHtml}</div>`);
    },
    removeInjectedTabs() {
      document.querySelectorAll('[id^="customTab"]').forEach(element => element.remove());
      document.querySelector('main').classList.remove('customTabActive');
      this.tabConfigs = {};
      this.renderedTabs = new WeakSet();
    }
  };
  window.addEventListener('hashchange', () => { if (modern) plugin.syncModern(); });
  plugin.init();
}

const home = panels => `<header></header><div class="mainDrawer-scrollContainer"><div class="pluginMenuOptions"></div></div>
  <div class="emby-tabs-slider"><button class="emby-tab-button" data-index="0"></button><button class="emby-tab-button" data-index="1"></button></div>
  <main><div class="tabContent pageTabContent is-active" id="homeTab" data-index="0"></div><div class="tabContent pageTabContent" id="favoritesTab" data-index="1"></div>${panels}</main>`;

async function open(t, { publicConfig = {}, pages, tabs, modern = false, hash = '#/home', real }) {
  const server = { publicConfig, pages: pages ?? [], tabs: tabs ?? [], config: 0, answers: 0, asked: [] };
  let say;
  const stamp = () => `1.2.3-build123,start.${server.config},start.0`;
  const page = bootLoader(t, {
    manifest: TAB_MODULES, groups: [], real, url: `http://jellyfin.test/web/index.html${hash}`,
    // (Its server part puts the classic layout's panels into Home's own markup.)
    html: home(tabs && !modern ? tabs.map((_, i) => `<div class="tabContent pageTabContent" id="customTab_${i}" data-index="${i + 2}"></div>`).join('') : ''),
    apiClient: { _sdk: { webSocket: { socket: { readyState: 1 }, onStatusChange() {} } }, subscribe(_types, callback) { say = callback; } },
    ajax(path) {
      const name = path.replace(/^\/(JellyfinEnhanced\/)?/, '');
      if (name !== 'bootstrap') server.asked.push(name);
      if (name === 'bootstrap') return bootstrapFixture({ UserId: USER_A, PublicConfig: { ...server.publicConfig }, HasPluginPages: !!pages, HasCustomTabs: !!tabs, Live: { Stamp: stamp(), Answers: `start.${server.answers}` }, ComponentScripts: TAB_MODULES, ComponentGroups: [] });
      if (name === 'CustomTabs/Config') return server.tabs;
      if (name === 'PluginPages/User') return { Items: server.pages, TotalRecordCount: server.pages.length, StartIndex: 0 };
      if (name === 'live') return stamp();
      throw new Error(`Unexpected endpoint ${path}`);
    }
  });
  const { window } = page, { document } = window;
  // Jellyfin's own strip: a press shows the panel of that index.
  document.querySelector('.emby-tabs-slider').addEventListener('click', event => {
    const index = event.target.closest('.emby-tab-button').dataset.index;
    document.querySelectorAll('.tabContent').forEach(panel => panel.classList.toggle('is-active', panel.dataset.index === index));
  });
  if (tabs) customTabs(window, server, modern);
  await page.booted();
  if (pages) pluginPages(window, server);
  await wait(2000);
  server.asked.length = 0;
  return Object.assign(page, { server,
    links: () => [...document.querySelectorAll('[data-plugin-pages]')].filter(link => window.getComputedStyle(link).display !== 'none').map(link => link.textContent),
    tabs: () => [...document.querySelectorAll('[id^="customTabButton_"]')].map(tab => tab.textContent),
    panels: () => [...document.querySelectorAll('main .tabContent[id^="customTab_"]')].map(panel => `${panel.dataset.index}:${panel.firstElementChild?.className ?? ''}`),
    active: () => [...document.querySelectorAll('.is-active')].map(panel => panel.id),
    /** An administrator saved: `publicConfig` differs, or only what the server works out (`answers`). */
    async save(publicConfig = null) {
      server.asked.length = 0;
      if (publicConfig) Object.assign(server.publicConfig, publicConfig); else server.answers++;
      server.config++;
      say({ Data: { JeLive: stamp() } });
      await wait(3000);
    } });
}

test('a page given to Plugin Pages gets its link in the drawer, and loses it when it is switched off or taken elsewhere', async t => {
  const page = await open(t, { pages: [OTHER], publicConfig: { CalendarPageEnabled: true, CalendarUsePluginPages: false } });
  assert.deepEqual(page.links(), ['Other']);
  page.server.pages = [OTHER, CALENDAR];
  await page.save({ CalendarUsePluginPages: true });
  assert.deepEqual(page.links(), ['Other', 'Calendar']);
  page.server.pages = [OTHER];
  await page.save({ CalendarUsePluginPages: false });
  assert.deepEqual(page.links(), ['Other']);
});

test('an old Plugin Pages lists a page until Jellyfin starts again: its link is gone all the same, and at once', async t => {
  const page = await open(t, { pages: [OTHER, CALENDAR], publicConfig: { CalendarPageEnabled: true, CalendarUsePluginPages: true } });
  assert.deepEqual(page.links(), ['Other', 'Calendar']);
  await page.save({ CalendarPageEnabled: false });
  assert.deepEqual(page.links(), ['Other']);
  const fresh = await open(t, { pages: [OTHER, CALENDAR], publicConfig: { CalendarPageEnabled: true, CalendarUsePluginPages: false } });
  assert.deepEqual(fresh.links(), ['Other']);
});

test('a page whose delivery the server does not tell comes and goes as that plugin lists it', async t => {
  const page = await open(t, { pages: [OTHER], publicConfig: { ActivityFeedEnabled: true } });
  const activity = { Id: 'Jellyfin.Plugin.JellyfinEnhanced.ActivityPage', Url: '/JellyfinEnhanced/activityPage', DisplayText: 'Activity' };
  page.server.pages = [OTHER, activity];
  await page.save();
  assert.deepEqual(page.links(), ['Other', 'Activity']);
  page.server.pages = [OTHER];
  await page.save();
  assert.deepEqual(page.links(), ['Other']);
  await page.save();
  assert.deepEqual(page.server.asked, ['PluginPages/User'], 'the same list draws nothing');
  await page.save({ ActivityFeedEnabled: false });
  await page.save();
  assert.deepEqual(page.server.asked, []);
});

test('the only page of Plugin Pages goes too, although that plugin draws nothing for an empty list', async t => {
  const page = await open(t, { pages: [CALENDAR], publicConfig: { CalendarPageEnabled: true, CalendarUsePluginPages: true } });
  page.server.pages = [];
  await page.save({ CalendarPageEnabled: false });
  assert.deepEqual(page.links(), []);
});

test('Plugin Pages is not asked for a change that is none of its own, nor before it has drawn anything', async t => {
  const page = await open(t, { pages: [CALENDAR], publicConfig: { CalendarPageEnabled: true, CalendarUsePluginPages: true } });
  await page.save({ ShowAwards: true });
  await page.save();
  assert.deepEqual(page.server.asked, []);
  page.document.querySelector('.pluginMenuOptions').remove();
  await page.save({ BookmarksUsePluginPages: true });
  assert.deepEqual(page.server.asked, []);
});

for (const modern of [false, true]) {
  const layout = modern ? 'modern' : 'classic';
  test(`${layout} layout: the tabs of Custom Tabs follow its list; what is unchanged is not drawn again`, async t => {
    const page = await open(t, { modern, tabs: [marker('mine')], publicConfig: { ActivityFeedEnabled: true, ActivityFeedUseCustomTabs: true } });
    const first = page.document.getElementById('customTabButton_0'), panel = page.document.getElementById('customTab_0')?.firstElementChild;
    page.server.tabs = [marker('mine'), marker('activity')];
    await page.save();
    assert.deepEqual(page.tabs(), ['mine', 'activity']);
    if (!modern) assert.deepEqual(page.panels(), ['2:jellyfinenhanced mine', '3:jellyfinenhanced activity']);
    assert.equal(page.document.getElementById('customTabButton_0'), first);
    assert.equal(page.document.getElementById('customTab_0')?.firstElementChild, panel);
    page.server.tabs = [marker('activity')];
    await page.save({ ActivityFeedUseCustomTabs: false });
    assert.deepEqual(page.tabs(), ['activity']);
    if (!modern) assert.deepEqual(page.panels(), ['2:jellyfinenhanced activity']);
    page.server.tabs = [];
    await page.save();
    assert.deepEqual([page.tabs(), page.panels()], [[], []]);
    await page.save();
    assert.deepEqual(page.server.asked, [], 'no tab of it is left, and no page of JE is meant for it');
  });
  test(`${layout} layout: the same list draws nothing`, async t => {
    const page = await open(t, { modern, tabs: [marker('mine')], publicConfig: { ActivityFeedEnabled: true, ActivityFeedUseCustomTabs: true } });
    const seen = [], watcher = new page.window.MutationObserver(records => seen.push(...records.filter(record => record.target.closest?.('header, main, .emby-tabs-slider'))));
    watcher.observe(page.document.body, { childList: true, subtree: true });
    page.server.tabs = structuredClone(page.server.tabs);
    await page.save();
    assert.deepEqual([page.server.asked, seen.length], [['CustomTabs/Config'], 0]);
  });
}

test('modern layout: whoever has a tab open that goes is taken to Home; one that stays is left alone', async t => {
  const page = await open(t, { modern: true, hash: '#/home?tab=3', tabs: [marker('mine'), marker('activity')], publicConfig: { ActivityFeedEnabled: true, ActivityFeedUseCustomTabs: true } });
  const main = page.document.querySelector('main'), open_ = page.document.getElementById('customTab_1');
  assert.ok(open_);
  page.server.tabs = [marker('other'), marker('activity')];
  await page.save();
  assert.equal(page.document.getElementById('customTab_1'), open_);
  assert.equal(page.window.location.hash, '#/home?tab=3');
  page.server.tabs = [];
  await page.save();
  assert.equal(page.window.location.hash, '#/home');
  assert.deepEqual([main.classList.contains('customTabActive'), page.document.querySelectorAll('[id^="customTab"]').length], [false, 0]);
});

test('classic layout: whoever has a tab open that goes is shown Home', async t => {
  const page = await open(t, { tabs: [marker('mine'), marker('activity')], publicConfig: { ActivityFeedEnabled: true, ActivityFeedUseCustomTabs: true } });
  page.document.getElementById('customTabButton_1').click();
  assert.deepEqual(page.active(), ['customTab_1']);
  page.server.tabs = [marker('other'), marker('activity')];
  await page.save();
  assert.deepEqual(page.active(), ['customTab_1']);
  page.server.tabs = [marker('other')];
  await page.save();
  assert.deepEqual(page.active(), ['homeTab']);
});

test('a tab of JE that goes while somebody has it open: Home is shown, and the address does not name its number, which another tab may get', async t => {
  const page = await open(t, { real: TAB_MODULES, publicConfig: { ActivityFeedEnabled: true, ActivityFeedUseNativeTab: true } });
  const { document, window } = page, went = [];
  const panel = document.createElement('div');
  Object.assign(panel, { id: 'activityPanel', className: 'tabContent pageTabContent', innerHTML: '<div class="jellyfinenhanced activity"></div>' });
  panel.dataset.index = '2';
  document.querySelector('main').append(panel);
  document.querySelectorAll('.tabContent').forEach(each => each.classList.toggle('is-active', each === panel));
  window.location.hash = '#/home?tab=2&jeTab=activity';
  await wait(100);
  window.addEventListener('hashchange', () => went.push(window.location.hash));
  await page.save({ ActivityFeedUseNativeTab: false });
  assert.deepEqual([page.active(), went], [['homeTab'], ['#/home']]);
});
