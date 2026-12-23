import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createHarness, jsRoot, plain } from '../helpers/harness.mjs';
import { manifestModules, rawGroups } from '../helpers/eval-reads.mjs';
import { TAB_MODULES, bootLoader, until } from '../helpers/loader-harness.mjs';

// JE's pages with their own address (Bookmarks library, Hidden Content, Recommendations, Requests, Calendar), delivered
// standalone behind a sidebar link, load when they are opened. Until then each page's entry group (its CSS module and
// its *-entry.js stand-in) does what the page's own start-up did at boot: the same sidebar link in the same place, the
// same sidebar watcher, the same CSS at the same moment, the same interception of the page's address. These tests
// compare the stand-ins with the real pages' modules, then drive them through the real loader (js/plugin.js).

const PAGES = {
  calendar: {
    group: 'calendar-page', flag: 'CalendarPageEnabled', link: '.je-nav-calendar-item', watcher: 'calendar', address: '#/calendar',
    entry: ['arr/calendar/calendar-page-styles.js', 'arr/calendar/calendar-page-entry.js'],
    start: JE => JE.initializeCalendarPage(), startEntry: JE => JE.internals.calendarPage.initializeEntry(),
    show: JE => JE.calendarPage, real: 'arr/calendar/calendar-page-init.js'
  },
  requests: {
    group: 'requests-page', flag: 'DownloadsPageEnabled', link: '.je-nav-downloads-item', watcher: 'downloads', address: '#/downloads',
    entry: ['arr/requests/requests-page-styles.js', 'arr/requests/requests-page-entry.js'],
    start: JE => JE.initializeDownloadsPage(), startEntry: JE => JE.internals.requestsPage.initializeEntry(),
    show: JE => JE.downloadsPage, real: 'arr/requests/requests-page-init.js'
  },
  hiddenContent: {
    group: 'hidden-content-page', flag: 'HiddenContentEnabled', link: '.je-nav-hidden-content-item', watcher: 'hidden-content', address: '#/hidden-content',
    entry: ['enhanced/hiddencontent/hidden-content-page-entry.js', 'enhanced/hiddencontent/hidden-content-page-styles.js'],
    start: JE => JE.initializeHiddenContentPage(), startEntry: JE => JE.internals.hiddenContentPage.initializeEntry(),
    show: JE => JE.hiddenContentPage, real: 'enhanced/hiddencontent/hidden-content-page-nav.js'
  },
  recommendations: {
    group: 'recommendations', flag: 'RecommendationsPageEnabled', link: '.je-nav-recommendations-item', watcher: 'recommendations', address: null,
    entry: ['jellyseerr/recommendations/recommendations-styles.js', 'jellyseerr/recommendations/recommendations-entry.js'],
    start: () => {}, startEntry: () => {}, show: JE => JE.recommendationsPage, real: null
  },
  bookmarks: {
    group: 'bookmarks-library', flag: 'BookmarksEnabled', link: '.je-nav-bookmarks-item', watcher: 'bookmarks', address: '#/bookmarks',
    entry: ['enhanced/bookmarks/bookmarks-library-styles.js', 'enhanced/bookmarks/bookmarks-library-entry.js'],
    start: () => {}, startEntry: () => {}, show: JE => JE.internals.bookmarksLibrary, real: 'enhanced/bookmarks/bookmarks-library-page.js'
  }
};

const groupModules = id => rawGroups().find(group => group.id === id).modules;
const manifest = manifestModules();
const inManifestOrder = files => [...files].sort((a, b) => manifest.indexOf(a) - manifest.indexOf(b));
/** The core modules the pages' start-up uses: navigation, session, lifecycle, the body observer, the UI kit, helpers. */
const CORE = ['core/navigation.js', 'core/session.js', 'core/lifecycle.js', 'core/dom-observer.js', 'core/ui-kit.js', 'core/page-chrome.js', 'enhanced/helpers.js'];
const TITLES = { calendar_title: 'Kalender', requests_requests: 'Anfragen', hidden_content_manage_title: 'Versteckt', recommendations_title: 'Empfehlungen', bookmarks_library_title: 'Lesezeichen' };
/** The other JE links already in the drawer: Hidden Content goes after Calendar, the Bookmarks library after Hidden Content. */
const DRAWER = '<div class="mainDrawer-scrollContainer"><div class="jellyfinEnhancedSection"><h3 class="sidebarHeader">Jellyfin Enhanced</h3>'
  + '<a class="navMenuOption" id="jellyfinEnhancedSettingsLink"></a></div></div>';

/**
 * A realm with the core modules and every page enabled and standalone.
 * @param {import('node:test').TestContext} t
 * @param {{ siblings?: string, loading?: string }} [options] `siblings`: extra links already in the JE drawer section;
 *   `loading`: a group the loader reports as asked for (the page's own, when it loads with its entry group).
 */
function realm(t, { siblings = '', loading = null } = {}) {
  const config = Object.fromEntries(Object.values(PAGES).map(page => [page.flag, true]));
  const h = createHarness({
    html: `${DRAWER.replace('</div></div>', `${siblings}</div></div>`)}<div class="mainAnimatedPages"><div class="page mainAnimatedPage" id="home"></div></div>`,
    JE: { pluginConfig: config, t: key => TITLES[key] || key, translations: {}, userConfig: { settings: {}, bookmark: { bookmarks: {} } }, currentSettings: {},
      escapeHtml: value => String(value ?? ''), hiddenContent: {}, bookmarks: {}, icon: () => '', IconName: {}, state: { activeShortcuts: {} },
      // plugin.js's asset URLs, which the Requests and Calendar modules read as they load.
      cdn: { selfhst: file => `http://jellyfin.test/cdn/selfhst/${file}` } } });
  t.after(() => h.close());
  for (const file of CORE) h.load(file);
  if (loading) h.JE.loader = { state: () => ({ [loading]: 'loading' }), openPage() {}, ensure() {} };
  const watchers = [];
  const onSidebarRebuilt = h.JE.helpers.onSidebarRebuilt;
  h.JE.helpers.onSidebarRebuilt = (id, selector, inject) => { watchers.push([id, selector]); return onSidebarRebuilt(id, selector, inject); };
  return { ...h, watchers };
}
const styles = h => [...h.document.head.querySelectorAll('style')].map(style => [style.id, style.textContent]);
const section = h => h.document.querySelector('.jellyfinEnhancedSection').outerHTML;

for (const [name, page] of Object.entries(PAGES)) {
  test(`${name}: the stand-in adds the page's own sidebar link in its place, with the same sidebar watcher and the same CSS`, async t => {
    // The links a page is placed after, when they are there.
    const siblings = name === 'bookmarks' ? '<a class="je-nav-hidden-content-item"></a><a class="last"></a>'
      : name === 'hiddenContent' ? '<a class="je-nav-calendar-item"></a><a class="last"></a>' : '';
    // The page loads with its entry group, in one batch: the loader reports the page as asked for.
    const real = realm(t, { siblings, loading: page.group });
    for (const file of inManifestOrder(groupModules(page.group).concat(groupModules(`${page.group}-entry`)))) real.load(file);
    page.start(real.JE);
    const entry = realm(t, { siblings });
    for (const file of page.entry) entry.load(file);
    page.startEntry(entry.JE);
    await until(() => real.document.querySelector(page.link) && entry.document.querySelector(page.link), `${name}: no sidebar link`);
    assert.equal(section(entry), section(real));
    assert.deepEqual(entry.watchers, real.watchers);
    assert.deepEqual(entry.watchers.map(([id]) => id), [page.watcher]);
    const realStyles = styles(real);
    const entryStyles = styles(entry);
    if (name === 'recommendations') {
      // Only the page's global icon rule loads with the stand-in; the rest comes with the page, after the Seerr group's CSS.
      assert.deepEqual(entryStyles, realStyles.filter(([id]) => id === 'je-recommendations-icon-styles'));
      assert.match(entryStyles[0][1], /^\s*\.je-msym-rounded \{/);
      assert.doesNotMatch(realStyles.find(([id]) => id === 'je-recommendations-tile-styles')[1], /^\s*\.je-msym-rounded \{/m, 'the icon rule is not injected twice');
    } else {
      assert.deepEqual(entryStyles, realStyles);
      assert.ok(entryStyles.length > 0, `${name}: the page CSS is injected`);
    }
  });

  if (page.real) test(`${name}: the stand-in intercepts exactly the addresses the page does`, () => {
    // Same test, same calls: only the page's show function is replaced by opening it through the loader.
    const body = file => {
      const source = readFileSync(resolve(jsRoot, file), 'utf8');
      const match = source.match(/function interceptNavigation\(e\) \{\n([\s\S]*?)\n {2}\}\n/);
      assert.ok(match, `no interceptNavigation in ${file}`);
      return match[1];
    };
    assert.equal(body(page.entry.find(file => file.endsWith('-entry.js'))).replace('openPage();', 'showPage();'), body(page.real));
  });
}

test('the sidebar watcher puts the stand-in\'s link back when the drawer is rebuilt', async t => {
  const h = realm(t);
  for (const file of PAGES.calendar.entry) h.load(file);
  h.JE.internals.calendarPage.initializeEntry();
  const sectionEl = h.document.querySelector('.jellyfinEnhancedSection');
  const original = h.document.querySelector('.je-nav-calendar-item');
  sectionEl.remove();
  const rebuilt = h.document.createElement('div');
  rebuilt.className = 'jellyfinEnhancedSection';
  h.document.querySelector('.mainDrawer-scrollContainer').appendChild(rebuilt);
  await until(() => h.document.querySelector('.je-nav-calendar-item') && h.document.querySelector('.je-nav-calendar-item') !== original, 'the link was not put back');
  assert.equal(h.document.querySelectorAll('.je-nav-calendar-item').length, 1);
});

// --- Through the real loader: the stand-ins at boot, the page on intent. The pages' own modules are simulated by
// small bodies that publish the show function the stand-in opens (the real pages are compared above).

const SHOW = {
  'arr/calendar/calendar-page-init.js': (JE, boot) => { JE.calendarPage = { showPage: () => boot.log.push('show:calendar') }; JE.initializeCalendarPage = () => boot.log.push('init:calendar'); },
  'arr/requests/requests-page-init.js': (JE, boot) => { JE.downloadsPage = { showPage: () => boot.log.push('show:requests') }; JE.initializeDownloadsPage = () => boot.log.push('init:requests'); },
  'enhanced/hiddencontent/hidden-content-page-init.js': (JE, boot) => { JE.hiddenContentPage = { showPage: () => boot.log.push('show:hidden-content') }; JE.initializeHiddenContentPage = () => boot.log.push('init:hidden-content'); },
  'enhanced/hiddencontent/hidden-content-init.js': (JE, boot) => { JE.initializeHiddenContent = () => { JE.hiddenContent = {}; boot.log.push('init:hidden'); }; },
  'jellyseerr/recommendations/recommendations-init.js': (JE, boot) => { JE.recommendationsPage = { showPage: () => boot.log.push('show:recommendations') }; },
  'enhanced/bookmarks/bookmarks-library-page.js': (JE, boot) => { JE.internals.bookmarksLibrary.showPage = () => boot.log.push('show:bookmarks'); }
};
const ENTRY_FILES = Object.values(PAGES).flatMap(page => page.entry);

/** Boots the real loader with the real manifest and groups, the stand-ins and core for real, the pages simulated. */
function standalone(t, publicConfig, options = {}) {
  return bootLoader(t, { manifest, groups: rawGroups(), real: [...TAB_MODULES, ...ENTRY_FILES], modules: SHOW, translations: TITLES,
    html: `${DRAWER}<div class="mainAnimatedPages"><div class="page mainAnimatedPage" id="home"></div></div>`, publicConfig, ...options });
}
const shows = boot => boot.log.filter(entry => entry.startsWith('show:'));
const click = (boot, selector, type = 'click') => boot.document.querySelector(selector).dispatchEvent(new boot.window.MouseEvent(type, { bubbles: type === 'click', cancelable: true }));

test('stock Bookmarks: the library\'s CSS and stand-in load at boot, the library itself when its link is clicked', async t => {
  const boot = standalone(t, { BookmarksEnabled: true });
  await boot.booted();
  assert.deepEqual(boot.asked, ['core,bookmarks-library-entry']);
  assert.ok(boot.document.head.textContent.includes('.je-bookmarks-wrapper'), 'the library CSS is in the page from boot');
  await until(() => boot.document.querySelector('.je-nav-bookmarks-item'), 'no Bookmarks link');
  click(boot, '.je-nav-bookmarks-item');
  await until(() => shows(boot).length === 1, 'the library did not show');
  assert.deepEqual(boot.asked, ['core,bookmarks-library-entry', 'page-chrome,bookmarks,bookmarks-library']);
  assert.deepEqual(shows(boot), ['show:bookmarks']);
  // Loaded: the link opens it at once.
  click(boot, '.je-nav-bookmarks-item');
  assert.deepEqual(shows(boot), ['show:bookmarks', 'show:bookmarks']);
});

for (const [name, config, bootGroups] of [
  ['calendar', { CalendarPageEnabled: true }, 'core,calendar-page-entry'],
  ['requests', { DownloadsPageEnabled: true }, 'core,requests-page-entry'],
  ['hiddenContent', { HiddenContentEnabled: true }, 'core,hidden-content,hidden-content-page-entry']
]) test(`${name}: going to the page's address loads it, before Jellyfin's router sees the change, and shows it`, async t => {
  const page = PAGES[name];
  const boot = standalone(t, config);
  await boot.booted();
  assert.deepEqual(boot.asked, [bootGroups]);
  await until(() => boot.document.querySelector(page.link), 'no sidebar link');
  const router = [];
  boot.window.addEventListener('hashchange', () => router.push(boot.window.location.hash));
  boot.window.location.hash = page.address;
  await until(() => shows(boot).length === 1, 'the page did not show');
  assert.deepEqual(router, [], 'the change never reached a listener added after the stand-in');
  // The shared page chrome rides along with the pages that use it.
  assert.equal(boot.asked.at(-1).split(',').at(-1), page.group);
  assert.deepEqual(shows(boot), [`show:${page.group.replace('-page', '')}`]);
  // An address that is not the page's goes on to the router as before.
  boot.window.location.hash = '#/details?id=1';
  await until(() => router.length === 1);
});

test('the pointer reaching a link starts loading its page without showing it; the click then shows it at once', async t => {
  const boot = standalone(t, { DownloadsPageEnabled: true });
  await boot.booted();
  await until(() => boot.document.querySelector('.je-nav-downloads-item'));
  click(boot, '.je-nav-downloads-item', 'pointerenter');
  await boot.plugin.loader.settled();
  assert.deepEqual(boot.asked, ['core,requests-page-entry', 'page-chrome,requests-page']);
  assert.deepEqual(shows(boot), []);
  click(boot, '.je-nav-downloads-item');
  assert.deepEqual(shows(boot), ['show:requests']);
});

test('Recommendations: the stand-in loads at boot without the Seerr group; the link loads the page and Seerr, and shows it', async t => {
  const boot = standalone(t, { JellyseerrEnabled: true, RecommendationsPageEnabled: true });
  await boot.booted();
  assert.deepEqual(boot.asked, ['core,seerr-api,seerr-styles,recommendations-entry']);
  assert.ok(boot.document.getElementById('je-recommendations-icon-styles'));
  await until(() => boot.document.querySelector('.je-nav-recommendations-item'), 'no Recommendations link');
  click(boot, '.je-nav-recommendations-item');
  await until(() => shows(boot).length === 1, 'the page did not show');
  assert.deepEqual(boot.asked.slice(1), ['page-chrome,seerr,seerr-discovery,recommendations']);
});

test('a page delivered by Plugin Pages loads at boot and its stand-in adds nothing', async t => {
  const boot = standalone(t, { CalendarPageEnabled: true, CalendarUsePluginPages: true }, {
    data: id => ({ UserId: id, Version: '1.2.3', PublicConfig: { CalendarPageEnabled: true, CalendarUsePluginPages: true }, PrivateConfig: null,
      HasCustomTabs: false, HasPluginPages: true, UserSettings: { Settings: {} }, ComponentScripts: manifest, ComponentGroups: rawGroups() }) });
  await boot.booted();
  assert.deepEqual(boot.asked, ['core,page-chrome,calendar-page-entry,calendar-page']);
  assert.deepEqual(boot.log.filter(entry => entry.startsWith('init:')), ['init:calendar']);
  assert.equal(boot.document.querySelector('.je-nav-calendar-item'), null, 'the stand-in did not add a link (the simulated page adds none)');
  assert.equal(boot.document.getElementById('je-calendar-styles'), null, 'nor the CSS (the page\'s own start-up does)');
});

test('a Bookmarks placeholder that becomes active (a Custom Tabs tab made by hand) loads the library', async t => {
  const boot = standalone(t, { BookmarksEnabled: true });
  await boot.booted();
  const page = boot.document.createElement('div');
  page.className = 'page';
  page.innerHTML = '<div class="tabContent"><div class="sections bookmarks"></div></div>';
  boot.document.body.appendChild(page);
  for (let i = 0; i < 2; i++) await new Promise(done => boot.window.requestAnimationFrame(() => boot.window.setTimeout(done, 0)));
  assert.deepEqual(boot.asked, ['core,bookmarks-library-entry'], 'an inactive placeholder loads nothing');
  page.firstElementChild.classList.add('is-active');
  await until(() => boot.asked.length === 2, 'the active placeholder did not load the library');
  assert.deepEqual(boot.asked, ['core,bookmarks-library-entry', 'page-chrome,bookmarks,bookmarks-library']);
  assert.deepEqual(shows(boot), []);
  assert.deepEqual(plain(boot.plugin.loader.state()['bookmarks-library']), 'ready');
});

// --- What else the stand-ins keep as it was when these pages booted.

const styleIds = boot => [...boot.document.head.querySelectorAll('style')].map(style => style.id);
/** Spoiler Guard's start-up, reduced to what it does to the page's CSS (its real stylesheet module runs). */
const SPOILER_GUARD = { 'enhanced/spoilerguard/index.js': JE => { JE.spoilerBlur = { init: () => JE.internals.spoilerGuard.injectStyles() }; } };
const SEERR_STYLES = ['jellyseerr/ui/ui-styles.js', 'jellyseerr/moreinfo/more-info-modal-styles.js', 'enhanced/spoilerguard/styles.js'];

test('Recommendations standalone: the Seerr group\'s stylesheets still load at boot, ahead of the stage-6 sheets they share rules with', async t => {
  // At equal specificity the later sheet wins: More Info's download rows against the Requests page's, its
  // Spoiler Guard toggle against Spoiler Guard's own on-state. When Recommendations booted the Seerr group,
  // Seerr's sheets came first; they must not move behind those when Seerr loads with the page later.
  const boot = standalone(t, { JellyseerrEnabled: true, RecommendationsPageEnabled: true, DownloadsPageEnabled: true, SpoilerBlurEnabled: true },
    { real: [...TAB_MODULES, ...ENTRY_FILES, ...SEERR_STYLES], modules: { ...SHOW, ...SPOILER_GUARD } });
  await boot.booted();
  const atBoot = styleIds(boot);
  for (const later of ['je-spoiler-guard-styles', 'je-downloads-styles']) {
    assert.ok(atBoot.includes(later), `${later} was not injected`);
    for (const seerr of ['jellyseerr-styles', 'jellyseerr-season-styles', 'je-more-info-modal-styles']) {
      assert.ok(atBoot.indexOf(seerr) >= 0 && atBoot.indexOf(seerr) < atBoot.indexOf(later), `${seerr} is not ahead of ${later}: ${atBoot.join(', ')}`);
    }
  }
  assert.deepEqual(boot.asked, ['core,spoiler-guard,seerr-api,seerr-styles,recommendations-entry,requests-page-entry']);
  // Opening the page loads the rest of Seerr; the sheets stay where they are.
  await until(() => boot.document.querySelector('.je-nav-recommendations-item'), 'no Recommendations link');
  click(boot, '.je-nav-recommendations-item');
  await until(() => shows(boot).length === 1, 'the page did not show');
  assert.deepEqual(boot.asked.slice(1), ['page-chrome,seerr,seerr-discovery,recommendations']);
  assert.deepEqual(styleIds(boot).filter(id => atBoot.includes(id)), atBoot);
  assert.equal(boot.document.querySelectorAll('#je-more-info-modal-styles').length, 1);
});

test('Seerr without a standalone Recommendations page: its stylesheets load with it, on its own pages, as before', async t => {
  const boot = standalone(t, { JellyseerrEnabled: true, DownloadsPageEnabled: true }, { real: [...TAB_MODULES, ...ENTRY_FILES, ...SEERR_STYLES] });
  await boot.booted();
  assert.deepEqual(boot.asked, ['core,seerr-api,requests-page-entry']);
  assert.equal(boot.document.getElementById('je-more-info-modal-styles'), null);
  await boot.navigate('#/search.html?query=x');
  assert.deepEqual(boot.asked.slice(1), ['seerr-styles,seerr']);
  assert.ok(boot.document.getElementById('je-more-info-modal-styles'));
});

test('Recommendations with the Plugin Pages plugin installed loads at boot with Seerr, as before: the server does not say whether it is a Plugin Page', async t => {
  // The public config has no RecommendationsUsePluginPages, so Plugin Pages may show the page (its wrapper
  // waits only a few seconds for JE.recommendationsPage): it must be there from boot, as it always was.
  const publicConfig = { JellyseerrEnabled: true, RecommendationsPageEnabled: true };
  const boot = standalone(t, publicConfig, {
    data: id => ({ UserId: id, Version: '1.2.3', PublicConfig: { ...publicConfig }, PrivateConfig: null,
      HasCustomTabs: false, HasPluginPages: true, UserSettings: { Settings: {} }, ComponentScripts: manifest, ComponentGroups: rawGroups() }) });
  await boot.booted();
  // Recommendations is after seerr-discovery (#2's split), which the whole Seerr group held before.
  assert.deepEqual(boot.asked, ['core,page-chrome,seerr-api,seerr-styles,seerr,seerr-discovery,recommendations-entry,recommendations']);
  assert.ok(boot.plugin.recommendationsPage, 'the page is there for the Plugin Pages wrapper');
  assert.equal(boot.document.querySelector('.je-nav-recommendations-item'), null, 'the stand-in did not add a link (the simulated page adds none)');
});

const ALL_PAGES = { BookmarksEnabled: true, JellyseerrEnabled: true, RecommendationsPageEnabled: true, DownloadsPageEnabled: true, CalendarPageEnabled: true, HiddenContentEnabled: true };
const navOrder = boot => [...boot.document.querySelectorAll('.jellyfinEnhancedSection [class*="je-nav-"]')]
  .map(link => [...link.classList].find(name => name.startsWith('je-nav-')).replace(/^je-nav-|-item$/g, ''));

for (const [label, config, order] of [
  // The library's start-up looked 100 ms after it loaded, while the Seerr group that Recommendations booted was still running.
  ['with Recommendations standalone, first, as when Recommendations booted the Seerr group', ALL_PAGES, ['bookmarks', 'recommendations', 'downloads', 'calendar', 'hidden-content']],
  ['without it, after Hidden Content, on the library\'s own timer', { BookmarksEnabled: true, HiddenContentEnabled: true }, ['hidden-content', 'bookmarks']]
]) test(`the Bookmarks link ${label}; a rebuilt drawer gets the links back in the same order`, async t => {
  const boot = standalone(t, config);
  await boot.booted();
  await until(() => navOrder(boot).length === order.length, `expected ${order.length} links, have ${navOrder(boot).join(', ')}`);
  assert.deepEqual(navOrder(boot), order);
  // Jellyfin rebuilds the drawer: the sidebar watchers put the links back in the order they were registered in.
  boot.document.querySelector('.jellyfinEnhancedSection').remove();
  const rebuilt = boot.document.createElement('div');
  rebuilt.className = 'jellyfinEnhancedSection';
  boot.document.querySelector('.mainDrawer-scrollContainer').appendChild(rebuilt);
  await until(() => navOrder(boot).length === order.length, `the links were not put back: ${navOrder(boot).join(', ')}`);
  assert.deepEqual(navOrder(boot), order);
});
