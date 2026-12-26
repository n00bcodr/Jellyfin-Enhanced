import { createHarness } from './harness.mjs';
import { manifestModules, rawGroups } from './eval-reads.mjs';

/** JE's pages with an address of their own, as their tests drive them. */
export const PAGES = {
  calendar: {
    group: 'calendar-page', flag: 'CalendarPageEnabled', link: '.je-nav-calendar-item', watcher: 'calendar', address: '#/calendar',
    entry: ['arr/calendar/calendar-page-styles.js', 'arr/calendar/calendar-page-entry.js'],
    theme: 'je-calendar-theme-colors', show: JE => JE.calendarPage.showPage(),
    start: JE => JE.initializeCalendarPage(), startEntry: JE => JE.internals.calendarPage.initializeEntry()
  },
  requests: {
    group: 'requests-page', flag: 'DownloadsPageEnabled', link: '.je-nav-downloads-item', watcher: 'downloads', address: '#/downloads',
    entry: ['arr/requests/requests-page-styles.js', 'arr/requests/requests-page-entry.js'],
    theme: 'je-downloads-theme-colors', show: JE => JE.downloadsPage.showPage(),
    start: JE => JE.initializeDownloadsPage(), startEntry: JE => JE.internals.requestsPage.initializeEntry()
  },
  hiddenContent: {
    group: 'hidden-content-page', flag: 'HiddenContentEnabled', link: '.je-nav-hidden-content-item', watcher: 'hidden-content', address: '#/hidden-content',
    entry: ['enhanced/hiddencontent/hidden-content-page-entry.js', 'enhanced/hiddencontent/hidden-content-page-styles.js'],
    start: JE => JE.initializeHiddenContentPage(), startEntry: JE => JE.internals.hiddenContentPage.initializeEntry()
  },
  recommendations: {
    group: 'recommendations', flag: 'RecommendationsPageEnabled', link: '.je-nav-recommendations-item', watcher: 'recommendations', address: null,
    entry: ['jellyseerr/recommendations/recommendations-styles.js', 'jellyseerr/recommendations/recommendations-entry.js'],
    start: () => {}, startEntry: () => {}
  },
  bookmarks: {
    group: 'bookmarks-library', flag: 'BookmarksEnabled', link: '.je-nav-bookmarks-item', watcher: 'bookmarks', address: '#/bookmarks',
    entry: ['enhanced/bookmarks/bookmarks-library-entry.js'],
    start: () => {}, startEntry: () => {}
  }
};

export const groupModules = id => rawGroups().find(group => group.id === id).modules;
export const manifest = manifestModules();
export const inManifestOrder = files => [...files].sort((a, b) => manifest.indexOf(a) - manifest.indexOf(b));
/** The core modules the pages' start-up uses: navigation, session, lifecycle, the body observer, the UI kit, helpers. */
const CORE = ['core/navigation.js', 'core/session.js', 'core/lifecycle.js', 'core/dom-observer.js', 'core/ui-kit.js', 'enhanced/helpers.js'];
export const TITLES = { calendar_title: 'Kalender', requests_requests: 'Anfragen', hidden_content_manage_title: 'Versteckt', recommendations_title: 'Empfehlungen', bookmarks_library_title: 'Lesezeichen' };
/** The other JE links already in the drawer: Hidden Content goes after Calendar, the Bookmarks library after Hidden Content. */
export const DRAWER = '<div class="mainDrawer-scrollContainer"><div class="jellyfinEnhancedSection"><h3 class="sidebarHeader">Jellyfin Enhanced</h3>'
  + '<a class="navMenuOption" id="jellyfinEnhancedSettingsLink"></a></div></div>';

/**
 * A realm with the core modules and every page enabled and standalone.
 * @param {import('node:test').TestContext} t
 * @param {{ siblings?: string, loading?: string }} [options] `siblings`: extra links already in the JE drawer section;
 *   `loading`: a group the loader reports as asked for (the page's own, when it loads with its entry group);
 *   `JE`: more of JE's namespace.
 */
export function realm(t, { siblings = '', loading = null, JE = {} } = {}) {
  const config = Object.fromEntries(Object.values(PAGES).map(page => [page.flag, true]));
  const h = createHarness({
    html: `${DRAWER.replace('</div></div>', `${siblings}</div></div>`)}<div class="mainAnimatedPages"><div class="page mainAnimatedPage" id="home"></div></div>`,
    JE: { pluginConfig: config, t: key => TITLES[key] || key, translations: {}, userConfig: { settings: {}, bookmark: { bookmarks: {} } }, currentSettings: {},
      escapeHtml: value => String(value ?? ''), hiddenContent: { isLoadOk: () => false, refresh: () => new Promise(() => {}) }, bookmarks: {}, icon: () => '', IconName: {}, state: { activeShortcuts: {} },
      // A page that shows asks for its data, which never arrives here.
      core: { api: { plugin: () => new Promise(() => {}), manager: {} } },
      // plugin.js's asset URLs, which the Requests and Calendar modules read as they load.
      cdn: { selfhst: file => `http://jellyfin.test/cdn/selfhst/${file}` }, ...JE } });
  t.after(() => h.close());
  for (const file of CORE) h.load(file);
  if (loading) h.JE.loader = { state: () => ({ [loading]: 'loading' }), openPage: async (id, show) => { show()?.(); return true; }, prefetch() {}, ensure() {} };
  const watchers = [];
  const onSidebarRebuilt = h.JE.helpers.onSidebarRebuilt;
  h.JE.helpers.onSidebarRebuilt = (id, selector, inject) => { watchers.push([id, selector]); return onSidebarRebuilt(id, selector, inject); };
  return { ...h, watchers };
}
