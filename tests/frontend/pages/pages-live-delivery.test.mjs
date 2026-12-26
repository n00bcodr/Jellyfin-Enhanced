import test from 'node:test';
import assert from 'node:assert/strict';
import { liveFixture } from '../helpers/live.mjs';
import { until } from '../helpers/loader-harness.mjs';
import { PAGES, TITLES, groupModules, inManifestOrder, realm } from '../helpers/standalone-pages.mjs';

// JE's pages with an address of their own (the Bookmarks library, Hidden Content, Recommendations, Requests, Calendar),
// on a page that is open while an administrator switches them off and on or moves them: to a Home tab, to Plugin Pages,
// back. Each is in exactly one place, and whoever has one open that is gone lands on Home, once.

const DELIVERY = { calendar: 'Calendar', requests: 'Downloads', hiddenContent: 'HiddenContent', recommendations: 'Recommendations', bookmarks: 'Bookmarks' };
const PLUGIN_PAGE = { calendar: 'CalendarPage', requests: 'DownloadsPage', hiddenContent: 'HiddenContentPage', recommendations: 'RecommendationsPage', bookmarks: 'BookmarksPage' };
const VIEW = { calendar: 'je-calendar-page', requests: 'je-downloads-page', hiddenContent: 'je-hidden-content-page', recommendations: 'je-recommendations-page', bookmarks: 'je-bookmarks-standalone-page' };
/** Their address opens them also while they are a tab; the others' then belongs to Jellyfin. */
const BESIDE_TAB = ['calendar', 'requests', 'recommendations'];

/** One page with its entry, standalone; `modules`: its own modules too, as once it has been opened. */
async function standing(t, name, { modules = true } = {}) {
  const page = PAGES[name], live = liveFixture(), opened = [], tabs = new Map();
  const h = realm(t, { JE: { live: live.live, nativeTabs: { register: (id, title, mount) => tabs.set(id, mount), unregister: id => tabs.delete(id) } } });
  h.JE.loader = {
    state: () => (modules ? { [page.group]: 'ready' } : {}), prefetch() {},
    openPage: async (id, resolveShow) => { opened.push(id); resolveShow()?.(); return true; }
  };
  for (const other of Object.keys(PAGES)) if (other !== name) h.JE.pluginConfig[PAGES[other].flag] = false;
  for (const file of inManifestOrder([...(modules ? groupModules(page.group) : []), ...groupModules(`${page.group}-entry`)])) h.load(file);
  if (modules && name === 'recommendations') h.JE.internals.recommendationsPage.renderInto = async () => {}; // (Seerr is not there.)
  page.startEntry(h.JE);
  if (modules) page.start(h.JE);
  const links = () => h.document.querySelectorAll(page.link).length;
  await until(() => links() === 1, `${name}: no sidebar link`);
  if (modules && name === 'bookmarks') await until(() => h.JE.internals.bookmarkLifetimes?.['library-run'], 'the library did not start');
  const core = h.JE.hiddenContent, addresses = [];
  h.window.addEventListener('hashchange', () => { addresses.push(h.window.location.hash); });
  const shown = () => { const view = h.document.getElementById(VIEW[name]); return !!view && !view.classList.contains('hide'); };
  const settle = () => new Promise(done => h.window.setTimeout(done, 0));
  return { ...h, page, live, opened, tabs, links, shown, addresses, settle,
    /** The administrator's save: some of the page's settings, by the end of their name (or its switch, `on`). */
    async save({ on, ...delivery }) {
      const values = Object.fromEntries(Object.entries(delivery).map(([key, value]) => [DELIVERY[name] + key, value]));
      if (on !== undefined) values[page.flag] = on;
      Object.assign(h.JE.pluginConfig, values);
      // Hidden Content's own module goes and comes with its switch, before anything else hears of the change.
      if (on !== undefined && name === 'hiddenContent') h.JE.hiddenContent = on ? core : undefined;
      live.change({ config: Object.keys(values) });
      await settle();
    },
    async open() { h.document.querySelector(page.link).click(); await settle(); assert.ok(shown(), `${name} did not open`); addresses.length = 0; },
    /** Whether going to the page's address opens it. */
    async opensByAddress() {
      if (!page.address) return shown();
      const before = opened.length;
      h.window.location.hash = page.address;
      await settle();
      return opened.length > before;
    } };
}

for (const name of Object.keys(PAGES)) {
  test(`${name}: switched off while it is open, it is left for Home once, and its link and its address are gone; switched on, there is one link again`, async t => {
    const h = await standing(t, name);
    await h.open();
    await h.save({ on: false });
    assert.equal(h.links(), 0);
    assert.equal(h.shown(), false);
    assert.equal(h.window.location.hash, '#/home');
    assert.deepEqual(h.addresses, ['#/home'], 'once');
    assert.equal(await h.opensByAddress(), false, 'its address is Jellyfin\'s now');
    h.window.location.hash = '#/home';
    await h.settle();
    await h.save({ on: true });
    await until(() => h.links() === 1, 'no link again');
    await h.open();
    await h.save({ on: true });
    assert.equal(h.links(), 1);
    assert.ok(h.shown(), 'a save that changes nothing leaves it open');
  });

  test(`${name}: its link follows the switch before the page was ever opened`, async t => {
    const h = await standing(t, name, { modules: false });
    await h.save({ on: false });
    assert.equal(h.links(), 0);
    // Jellyfin builds its drawer anew: the link does not come back with it.
    const section = h.document.querySelector('.jellyfinEnhancedSection'), rebuilt = section.cloneNode(true);
    section.replaceWith(rebuilt);
    await h.settle(); await h.settle();
    assert.equal(h.links(), 0);
    assert.equal(await h.opensByAddress(), false);
    h.window.location.hash = '#/home';
    await h.settle();
    await h.save({ on: true });
    assert.equal(h.links(), 1);
    assert.deepEqual(h.opened, [], 'nothing was loaded for it');
  });

  for (const tab of ['UseNativeTab', 'UseCustomTabs']) test(`${name}: moved to a Home tab (${tab}) and back, it has a link or the tab, never both`, async t => {
    const h = await standing(t, name);
    await h.open();
    await h.save({ [tab]: true });
    assert.equal(h.links(), 0);
    assert.equal(h.shown(), BESIDE_TAB.includes(name), 'the open page stays where its address still opens it');
    assert.deepEqual(h.addresses, BESIDE_TAB.includes(name) ? [] : ['#/home']);
    assert.equal([...h.document.head.querySelectorAll('style')].filter(style => /tabContent\.is-active/.test(style.textContent)).length, 1, 'the tab\'s style');
    await h.save({ [tab]: false });
    assert.equal(h.links(), 1);
    if (!h.shown()) await h.open();
    assert.ok(h.shown());
  });

  test(`${name}: given to Plugin Pages, its link stays until that plugin has one, and comes back with the page`, async t => {
    const h = await standing(t, name);
    h.window.PluginPages = { populateSidebar() {} };
    await h.save({ UsePluginPages: true });
    assert.equal(h.links(), 1, 'nowhere else yet');
    h.document.querySelector('.mainDrawer-scrollContainer').insertAdjacentHTML('beforeend',
      `<div class="pluginMenuOptions"><a is="emby-linkbutton" data-itemid="Jellyfin.Plugin.JellyfinEnhanced.${PLUGIN_PAGE[name]}"></a></div>`);
    await until(() => h.links() === 0, 'both links are there');
    assert.equal(await h.opensByAddress(), false);
    h.window.location.hash = '#/home';
    await h.settle();
    await h.save({ UsePluginPages: false });
    assert.equal(h.links(), 1);
    await h.open();
  });

  test(`${name}: on the modern layout Plugin Pages has its link in the menu of the user's picture: ours goes, and the address goes on working`, async t => {
    const h = await standing(t, name);
    h.window.PluginPages = { populateSidebar() {} };
    await h.save({ UsePluginPages: true });
    h.document.body.insertAdjacentHTML('beforeend', `<div id="app-user-menu"><a href="#/userpluginsettings.html?pageUrl=/JellyfinEnhanced/${PLUGIN_PAGE[name][0].toLowerCase()}${PLUGIN_PAGE[name].slice(1)}" data-plugin-pages="true"></a></div>`);
    await until(() => h.links() === 0, 'both links are there');
    if (h.page.address) assert.equal(await h.opensByAddress(), true);
    h.document.getElementById('app-user-menu').remove();
    await until(() => h.links() === 1, 'it is nowhere');
  });

  test(`${name}: its link takes over another language`, async t => {
    const h = await standing(t, name);
    const label = () => h.document.querySelector(`${h.page.link} .navMenuOptionText`).textContent, before = label();
    h.JE.t = key => `(${TITLES[key] ?? key})`;
    h.live.change({ words: true });
    assert.equal(label(), `(${before})`);
    assert.equal(h.links(), 1);
  });

  test(`${name}: open, its title takes over another language, in the header and the browser's tab too; behind another page, only on itself`, async t => {
    const h = await standing(t, name);
    h.document.body.insertAdjacentHTML('afterbegin', '<div class="headerLeft"><h3 class="pageTitle"></h3></div>');
    const heading = h.document.querySelector('.pageTitle'), title = () => h.document.getElementById(VIEW[name]).getAttribute('data-title');
    await h.open();
    const before = title();
    assert.ok(Object.values(TITLES).includes(before), `"${before}" is not a translation`);
    heading.textContent = h.document.title = before; // Jellyfin's libraryMenu.js does this as it shows a page.
    const say = language => { h.JE.t = key => `${language} ${TITLES[key] ?? key}`; h.live.change({ words: true }); };
    say('de');
    assert.deepEqual([title(), heading.textContent, h.document.title], Array(3).fill(`de ${before}`));
    heading.textContent = h.document.title = 'A movie';
    say('fr');
    assert.deepEqual([title(), heading.textContent, h.document.title], [`fr ${before}`, 'A movie', 'A movie']);
  });
}
