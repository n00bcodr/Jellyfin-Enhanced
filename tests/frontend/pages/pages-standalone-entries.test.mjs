import test from 'node:test';
import assert from 'node:assert/strict';
import { deferred, plain } from '../helpers/harness.mjs';
import { rawGroups } from '../helpers/eval-reads.mjs';
import { TAB_MODULES, bootLoader, until } from '../helpers/loader-harness.mjs';
import { DRAWER, PAGES, TITLES, groupModules, inManifestOrder, manifest, realm } from '../helpers/standalone-pages.mjs';

// JE's pages with their own address (Bookmarks library, Hidden Content, Recommendations, Requests, Calendar), delivered
// standalone behind a sidebar link, load when they are opened. Until then each page's entry group (its *-entry.js
// stand-in and, but for Bookmarks, its CSS module) does what the page's own start-up did at boot: the same sidebar link in the same place, the
// same sidebar watcher, the same CSS at the same moment, the same interception of the page's address. Once the page has
// loaded they keep the link and the address, and follow the settings (pages-live-delivery.test.mjs). These tests
// compare a drawer with the entry alone and one with the page's modules too, then drive the entries through the real loader (client/src/bootstrap/loader/, built into js/plugin.js).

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
    page.startEntry(real.JE);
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
    } else if (name === 'bookmarks') {
      assert.deepEqual(entryStyles, [], 'its CSS comes with the page');
      assert.match(realStyles.map(([, text]) => text).join(''), /\.je-bookmarks-wrapper/);
    } else {
      assert.deepEqual(entryStyles, realStyles);
      assert.ok(entryStyles.length > 0, `${name}: the page CSS is injected`);
    }
  });

  // Reading the theme makes the browser style the whole page there and then: it waits until the page is opened.
  if (page.theme) test(`${name}: the theme is read when the page opens, not while JE starts`, async t => {
    let reads = 0;
    const themer = { getThemeVariables: () => { reads++; return { primaryAccent: 'rgb(1, 2, 3)' }; } };
    const entry = realm(t);
    entry.JE.themer = themer;
    for (const file of page.entry) entry.load(file);
    page.startEntry(entry.JE);
    const real = realm(t, { loading: page.group });
    real.JE.themer = themer;
    for (const file of inManifestOrder(groupModules(page.group).concat(groupModules(`${page.group}-entry`)))) real.load(file);
    page.start(real.JE);
    assert.equal(reads, 0, 'neither the stand-in nor the page itself reads it at the start');
    assert.equal(real.document.getElementById(page.theme), null);
    page.show(real.JE);
    assert.ok(reads > 0);
    assert.match(real.document.getElementById(page.theme).textContent, /rgb\(1, 2, 3\) !important/);
  });

  // Upstream compares the two functions' source; here both read the page's one description (standalone.ts), and what
  // they do with each address is compared.
  if (page.address) test(`${name}: the stand-in intercepts exactly the addresses the page does`, async t => {
    const kept = (h, address) => {
      let seen = 0;
      const count = () => { seen++; };
      h.window.addEventListener('hashchange', count);
      const event = new h.window.HashChangeEvent('hashchange', { newURL: `http://jellyfin.test/web/index.html${address}`, cancelable: true });
      h.window.dispatchEvent(event);
      h.window.removeEventListener('hashchange', count);
      return { prevented: event.defaultPrevented, reachedTheRouter: seen === 1 };
    };
    const addresses = [page.address, `${page.address}?tab=1`, '#/home', '#/details?id=1', '#/', `#/x${page.address.slice(2)}`];
    const real = realm(t, { loading: page.group });
    for (const file of inManifestOrder(groupModules(page.group).concat(groupModules(`${page.group}-entry`)))) real.load(file);
    page.startEntry(real.JE);
    page.start(real.JE);
    const entry = realm(t);
    const opened = [];
    entry.JE.loader = { state: () => ({}), openPage: async id => { opened.push(id); return true; }, prefetch() {} };
    for (const file of page.entry) entry.load(file);
    page.startEntry(entry.JE);
    // Both have started once their link is there (the Bookmarks library looks on a timer).
    await until(() => real.document.querySelector(page.link) && entry.document.querySelector(page.link), `${name}: no sidebar link`);
    const byPage = addresses.map(address => kept(real, address));
    assert.deepEqual(addresses.map(address => kept(entry, address)), byPage);
    const taken = byPage.filter(result => !result.reachedTheRouter).length;
    assert.ok(byPage[0].prevented && taken < addresses.length);
    assert.deepEqual(opened, Array(taken).fill(page.group), 'each address it keeps opens the page');
    // Back to the page from an entry a window over it had: the router does not hear it, the window does.
    const heard = [];
    for (const type of ['popstate', 'je:popstate']) entry.window.addEventListener(type, event => { heard.push([type, event.state]); });
    entry.window.history.replaceState(null, '', page.address);
    entry.window.dispatchEvent(new entry.window.PopStateEvent('popstate', { state: { of: 'the page' } }));
    assert.deepEqual(plain(heard), [['je:popstate', { of: 'the page' }]]);
  });

  // The header's arrow and a remote's Back are a Back of Jellyfin's router, which was there before JE. It ends with the step the
  // router hears of, and every title and link it is asked for afterwards waits for that. (Here, as in Firefox and Safari, what
  // listens on the window in the capture phase comes before it; in Chromium what was there first does.)
  if (page.address) test(`${name}: Jellyfin's router hears of the step back to it, and the window is told of that step once`, async t => {
    const h = realm(t), { window } = h, router = [], told = [], opened = [];
    window.addEventListener('popstate', () => { router.push(window.location.hash); });
    h.JE.loader = { state: () => ({}), openPage: async id => { opened.push(id); return true; }, prefetch() {} };
    for (const file of page.entry) h.load(file);
    page.startEntry(h.JE);
    await until(() => h.document.querySelector(page.link), `${name}: no sidebar link`);
    for (const type of ['popstate', 'je:popstate', 'hashchange', 'je:hashchange']) window.addEventListener(type, () => { told.push(type); });
    window.history.replaceState(null, '', page.address);
    window.history.pushState(null, '', '#/details?id=1');
    window.history.back();
    await until(() => told.includes('je:hashchange'), `${name}: the step back was not told`);
    assert.deepEqual(router, [page.address], 'its Back never ends: nothing it is asked for opens any more');
    assert.deepEqual([told, new Set(opened)], [['je:popstate', 'je:hashchange'], new Set([page.group])]);
  });
}

// Each page gives back the view it covered when it closes. From one of JE's pages to the next, that is Jellyfin's view
// behind both: a JE page that has been left was brought back over whatever came after it, and nothing closed it again.
// The Display settings of the modern layout are the one view of Jellyfin without the class of the others.
test('after a walk through any two or three of the pages, only the Jellyfin page gone to is on the screen', async t => {
  const h = realm(t);
  const groups = Object.values(PAGES).flatMap(page => [...groupModules(page.group), ...groupModules(`${page.group}-entry`)]);
  for (const file of inManifestOrder([...new Set(groups)])) h.load(file);
  h.JE.internals.recommendationsPage.renderInto = async () => {}; // (Seerr is not there.)
  h.JE.loader = { state: () => Object.fromEntries(Object.values(PAGES).map(page => [page.group, 'ready'])), openPage: async (id, show) => { show()(); return true; }, prefetch() {} };
  for (const page of Object.values(PAGES)) { page.startEntry(h.JE); page.start(h.JE); }
  await until(() => Object.values(PAGES).every(page => h.document.querySelector(page.link)), 'a sidebar link is missing');
  const views = h.document.querySelector('.mainAnimatedPages');
  const visible = () => [...h.document.querySelectorAll('.mainAnimatedPage:not(.hide), #displayPreferencesPage:not(.hide)')].map(page => page.id);
  // Jellyfin's router: a new view for each address, in place of the one it showed last. It knows nothing of JE's pages.
  let shown = h.document.getElementById('home');
  const jellyfin = async id => {
    h.window.history.pushState({}, '', `#/${id}`);
    h.window.dispatchEvent(new h.window.PopStateEvent('popstate'));
    shown.remove();
    shown = h.document.createElement('div');
    shown.className = id === 'displayPreferencesPage' ? 'page' : 'page mainAnimatedPage';
    shown.id = id;
    views.append(shown);
    shown.dispatchEvent(new h.window.CustomEvent('viewshow', { bubbles: true, detail: { type: id } }));
    await new Promise(done => h.window.setTimeout(done, 0));
  };
  const names = Object.keys(PAGES);
  const walks = names.flatMap(a => names.filter(b => b !== a).flatMap(b => [[a, b], ...names.filter(c => c !== a && c !== b).map(c => [a, b, c])]));
  const wrong = [];
  for (const [from, walk] of [...walks.map(walk => ['home', walk]), ...names.map(name => ['displayPreferencesPage', [name]])]) {
    await jellyfin(from);
    for (const name of walk) {
      h.document.querySelector(PAGES[name].link).click();
      await new Promise(done => h.window.setTimeout(done, 0));
      if (visible().length !== 1) wrong.push(`${from} > ${walk.join(' > ')}: at ${name}: ${visible().join(' + ')}`);
    }
    h.window.history.pushState({}, '', `#/${from}`);
    h.window.dispatchEvent(new h.window.PopStateEvent('popstate'));
    if (visible().join() !== from) wrong.push(`${from} > ${walk.join(' > ')} and back: ${visible().join(' + ')}`);
    await jellyfin('details');
    if (visible().join() !== 'details') wrong.push(`${walk.join(' > ')} > a title: ${visible().join(' + ')}`);
    for (const left of h.document.querySelectorAll('.mainAnimatedPage[id^="je-"]')) left.classList.add('hide');
  }
  assert.deepEqual(wrong, []);
});

// Jellyfin shows its "Page not found" at their addresses, and beside it whatever it was still bringing when the address changed: the page
// of the address before (Home, the sign-in of a new browser), which comes by itself, before or after the page of JE's.
for (const [name, page] of Object.entries(PAGES)) for (const late of ['before', 'after']) {
  test(`${name}: opened by its address, it is alone on the screen when a page Jellyfin still brought comes ${late} it, and an address nobody knows is still not found`, async t => {
    const h = realm(t, { loading: page.group });
    const { window, document } = h, views = document.querySelector('.mainAnimatedPages');
    const settled = () => new Promise(done => { window.setTimeout(done, 0); });
    window.LibraryMenu = { setTitle: title => { document.title = title; } };
    document.addEventListener('pageshow', event => { document.title = event.target.getAttribute('data-title'); });
    const show = async (parent, id, title) => {
      const view = Object.assign(document.createElement('div'), { id, className: 'page mainAnimatedPage' });
      view.setAttribute('data-title', title);
      parent.append(view);
      for (const type of ['viewshow', 'pageshow']) view.dispatchEvent(new window.CustomEvent(type, { bubbles: true, detail: {} }));
      await settled();
      return view;
    };
    const go = async address => {
      window.history.pushState({}, '', address);
      window.dispatchEvent(new window.PopStateEvent('popstate'));
      await settled();
    };
    const visible = () => [...document.querySelectorAll('.mainAnimatedPage:not(.hide)')].map(view => view.id);
    document.getElementById('home').remove();
    window.history.replaceState({}, '', page.address ?? '#/recommendations');
    // The views of its router stand after those it brings by themselves.
    await show(views.parentElement.appendChild(document.createElement('div')), 'fallbackPage', 'Page not found');
    const comes = () => show(views, 'loginPage', 'Sign in');
    if (late === 'before') await comes();
    for (const file of inManifestOrder(groupModules(page.group).concat(groupModules(`${page.group}-entry`)))) {
      if (file.endsWith('recommendations-init.js')) h.JE.internals.recommendationsPage.renderInto = async () => {}; // It opens as it loads. (Seerr is not there.)
      h.load(file);
    }
    page.start(h.JE);
    await until(() => visible().some(id => id.startsWith('je-')), `${name} did not open`);
    if (late === 'after') await comes();
    assert.deepEqual(visible().map(id => (id.startsWith('je-') ? name : id)), [name]);
    // The router keeps its view from one unknown address to the next, and says nothing.
    await go('#/nowhere');
    await until(() => !visible().some(id => id.startsWith('je-')), `${name} did not close`);
    assert.deepEqual([visible(), document.title], [['fallbackPage'], 'Page not found']);
  });
}

test('Back from any standalone page restores the header and tab name of the Jellyfin view behind it without sending pageshow', async t => {
  const h = realm(t);
  h.document.body.insertAdjacentHTML('afterbegin', '<div class="skinHeader"><div class="headerLeft"><h3 class="pageTitle"></h3></div></div>');
  const heading = h.document.querySelector('.headerLeft .pageTitle');
  let serverName = 'My Server';
  // Mirror Jellyfin 12.4's libraryMenu.js title methods and pageshow listener.
  const libraryMenu = {
    setDefaultTitle() {
      heading.classList.add('pageTitleWithLogo', 'pageTitleWithDefaultLogo');
      heading.textContent = '';
      h.document.title = serverName;
    },
    setTitle(title) {
      if (title == null) { libraryMenu.setDefaultTitle(); return; }
      const text = title === '-' ? '' : title;
      heading.classList.remove('pageTitleWithLogo', 'pageTitleWithDefaultLogo');
      heading.textContent = text;
      h.document.title = text || serverName;
    }
  };
  h.window.LibraryMenu = libraryMenu;
  h.document.addEventListener('pageshow', event => {
    const title = event.target.getAttribute?.('data-title');
    if (title) libraryMenu.setTitle(title);
    else if (event.target.classList?.contains('standalonePage')) libraryMenu.setDefaultTitle();
  });

  const groups = Object.values(PAGES).flatMap(page => [...groupModules(page.group), ...groupModules(`${page.group}-entry`)]);
  for (const file of inManifestOrder([...new Set(groups)])) h.load(file);
  h.JE.internals.recommendationsPage.renderInto = async () => {};
  h.JE.loader = { state: () => Object.fromEntries(Object.values(PAGES).map(page => [page.group, 'ready'])), openPage: async (id, show) => { show()(); return true; }, prefetch() {} };
  for (const page of Object.values(PAGES)) { page.startEntry(h.JE); page.start(h.JE); }
  await until(() => Object.values(PAGES).every(page => h.document.querySelector(page.link)), 'a sidebar link is missing');

  const views = h.document.querySelector('.mainAnimatedPages');
  let shown = h.document.getElementById('home');
  let restoredPageshows = 0;
  const openJellyfinView = async ({ id, hash, dataTitle, setTitle }) => {
    h.window.history.pushState({}, '', hash);
    h.window.dispatchEvent(new h.window.PopStateEvent('popstate'));
    shown.remove();
    shown = h.document.createElement('div');
    shown.className = 'page mainAnimatedPage';
    shown.id = id;
    if (dataTitle != null) shown.setAttribute('data-title', dataTitle);
    shown.addEventListener('pageshow', () => { restoredPageshows++; });
    views.append(shown);
    setTitle();
    shown.dispatchEvent(new h.window.CustomEvent('viewshow', { bubbles: true, detail: { type: id } }));
    await new Promise(done => h.window.setTimeout(done, 0));
    restoredPageshows = 0;
  };
  const state = () => ({
    title: h.document.title,
    header: heading.textContent,
    logo: heading.classList.contains('pageTitleWithLogo'),
    defaultLogo: heading.classList.contains('pageTitleWithDefaultLogo'),
    pageshows: restoredPageshows
  });
  const backTo = async hash => {
    h.window.history.pushState({}, '', hash);
    h.window.dispatchEvent(new h.window.PopStateEvent('popstate'));
    await new Promise(done => h.window.setTimeout(done, 0));
  };

  // Every standalone page over a named view (Movies), Home (logo + server name, no data-title) and a dynamic-title view (UserProfile).
  const cases = [
    { id: 'moviesPage', hash: '#/movies', dataTitle: 'Movies', setTitle: () => libraryMenu.setTitle('Movies'), expected: { title: 'Movies', header: 'Movies', logo: false, defaultLogo: false, pageshows: 0 } },
    { id: 'indexPage', hash: '#/home', dataTitle: null, setTitle: () => libraryMenu.setDefaultTitle(), expected: { title: serverName, header: '', logo: true, defaultLogo: true, pageshows: 0 } },
    { id: 'userProfilePage', hash: '#/userprofile', dataTitle: 'Profile', setTitle: () => libraryMenu.setTitle('real-admin'), expected: { title: 'real-admin', header: 'real-admin', logo: false, defaultLogo: false, pageshows: 0 } }
  ];
  for (const host of cases) {
    for (const [name, page] of Object.entries(PAGES)) {
      await openJellyfinView(host);
      h.document.querySelector(page.link).click();
      await new Promise(done => h.window.setTimeout(done, 0));
      assert.notEqual(h.document.title, host.expected.title, `${name} over ${host.id} replaced the tab title`);
      await backTo(host.hash);
      assert.deepEqual(state(), host.expected, `Back from ${name} to ${host.id}`);
    }
  }

  // A walk through two JE pages keeps the underlying Jellyfin view's name, not the first JE page's.
  await openJellyfinView(cases[0]);
  h.document.querySelector(PAGES.calendar.link).click();
  await new Promise(done => h.window.setTimeout(done, 0));
  h.document.querySelector(PAGES.requests.link).click();
  await new Promise(done => h.window.setTimeout(done, 0));
  await backTo('#/movies');
  assert.deepEqual(state(), cases[0].expected, 'Back after Calendar -> Requests restores Movies');

  // A view that sets a newer name while the JE page is open keeps it on Back.
  await openJellyfinView({ id: 'userProfilePage', hash: '#/userprofile', dataTitle: 'Profile', setTitle: () => libraryMenu.setTitle('Profile') });
  h.document.querySelector(PAGES.calendar.link).click();
  await new Promise(done => h.window.setTimeout(done, 0));
  libraryMenu.setTitle('real-admin');
  await backTo('#/userprofile');
  assert.deepEqual(state(), { title: 'real-admin', header: 'real-admin', logo: false, defaultLogo: false, pageshows: 0 }, 'newer title set while JE page was open is kept');

  // If the server name changed while a JE page was open over Home, Back picks up the fresh server name.
  await openJellyfinView(cases[1]);
  h.document.querySelector(PAGES.calendar.link).click();
  await new Promise(done => h.window.setTimeout(done, 0));
  serverName = 'Renamed Server';
  await backTo('#/home');
  assert.deepEqual(state(), { title: 'Renamed Server', header: '', logo: true, defaultLogo: true, pageshows: 0 }, 'Home restores the current server name');
});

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
  return bootLoader(t, { manifest, groups: rawGroups(), real: [...TAB_MODULES, ...ENTRY_FILES, 'enhanced/bookmarks/bookmarks-library-styles.js'], modules: SHOW, translations: TITLES,
    html: `${DRAWER}<div class="mainAnimatedPages"><div class="page mainAnimatedPage" id="home"></div></div>`, publicConfig, ...options });
}
const shows = boot => boot.log.filter(entry => entry.startsWith('show:'));
const click = (boot, selector, type = 'click') => boot.document.querySelector(selector).dispatchEvent(new boot.window.MouseEvent(type, { bubbles: type === 'click', cancelable: true }));

test('stock Bookmarks: the library\'s stand-in loads at boot, its CSS and the library itself when its link is clicked', async t => {
  const boot = standalone(t, { BookmarksEnabled: true });
  await boot.booted();
  assert.deepEqual(boot.asked, ['core,bookmarks-library-entry']);
  const styled = () => boot.document.head.textContent.includes('.je-bookmarks-wrapper');
  assert.ok(!styled(), 'nothing of the library that nobody has opened yet');
  await until(() => boot.document.querySelector('.je-nav-bookmarks-item'), 'no Bookmarks link');
  click(boot, '.je-nav-bookmarks-item');
  await until(() => shows(boot).length === 1, 'the library did not show');
  assert.deepEqual(boot.asked, ['core,bookmarks-library-entry', 'bookmarks,bookmarks-library']);
  assert.ok(styled(), 'its CSS is there before it shows');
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
  assert.equal(boot.asked.at(-1), page.group);
  assert.deepEqual(shows(boot), [`show:${page.group.replace('-page', '')}`]);
  // An address that is not the page's goes on to the router as before.
  boot.window.location.hash = '#/details?id=1';
  await until(() => router.length === 1);
});

test('a page that could not be loaded is said once: by a toast after its link, at its own address by the view that waits for it', async t => {
  const boot = standalone(t, { CalendarPageEnabled: true }, { translations: { ...TITLES, page_load_failed: 'Could not load this.', page_waits_for_jellyfin: 'Jellyfin is not answering.' },
    bundle: ids => (ids?.includes('calendar-page') ? { fail: true } : undefined), file: () => 'error', expectedConsoleErrors: [/Failed to load script 'arr\/calendar\//] });
  await boot.booted();
  const toasts = [];
  boot.plugin.toast = message => { toasts.push(message); };
  await until(() => boot.document.querySelector('.je-nav-calendar-item'), 'no Calendar link');
  click(boot, '.je-nav-calendar-item');
  await until(() => toasts.length === 1, 'the failed load was not said');
  assert.deepEqual(toasts, ['Could not load this.']);

  // The address typed or gone back to: Jellyfin's router, which was there first, has shown its "Page not found".
  const view = boot.document.createElement('div');
  view.id = 'fallbackPage';
  view.innerHTML = '<div><h1>Page not found</h1></div>';
  boot.document.querySelector('.mainAnimatedPages').append(view);
  boot.window.location.hash = '#/calendar';
  await until(() => view.textContent.includes('Jellyfin is not answering.'), 'the page does not say that it waits');
  await boot.plugin.loader.settled();
  await new Promise(resolve => boot.window.setTimeout(resolve, 0));
  assert.equal(toasts.length, 1, 'not said a second time on top of it');
});

test('of two pages pressed one after the other that cannot be loaded, the last one is said', async t => {
  const late = deferred();
  const boot = standalone(t, { CalendarPageEnabled: true, DownloadsPageEnabled: true }, { translations: { ...TITLES, page_load_failed: 'Could not load this.' }, file: () => 'error', expectedConsoleErrors: [/Failed to load script/],
    bundle: ids => (ids?.includes('requests-page') ? { hold: late.promise, fail: true } : ids?.includes('calendar-page') ? { fail: true } : undefined) });
  await boot.booted();
  const toasts = [], { loader } = boot.plugin;
  boot.plugin.toast = message => { toasts.push(message); };
  await until(() => boot.document.querySelector('.je-nav-calendar-item') && boot.document.querySelector('.je-nav-downloads-item'), 'no links');
  click(boot, '.je-nav-calendar-item');
  click(boot, '.je-nav-downloads-item');
  await until(() => !loader.state()['calendar-page'], 'the page pressed first is still loading');
  assert.deepEqual([toasts, loader.state()['requests-page']], [[], 'loading'], 'nobody waits for the first one any more');
  late.resolve();
  await until(() => toasts.length, 'the failed load was not said');
  assert.deepEqual(toasts, ['Could not load this.']);
});

for (const address of ['#/calendar', '#/calendar?from=mail']) test(`a second page pressed while ${address} waits for Jellyfin is said to have failed`, async t => {
  let away = false;
  const boot = standalone(t, { CalendarPageEnabled: true, DownloadsPageEnabled: true }, { translations: { ...TITLES, page_load_failed: 'Could not load this.', page_waits_for_jellyfin: 'Jellyfin is not answering.' },
    bundle: () => (away ? { fail: true } : undefined), file: () => (away ? 'error' : 'ok'), expectedConsoleErrors: [/Failed to load script '/] });
  await boot.booted();
  const toasts = [], settled = async () => { for (let i = 0; i < 3; i++) { await boot.plugin.loader.settled(); await new Promise(resolve => boot.window.setTimeout(resolve, 0)); } };
  boot.plugin.toast = message => { toasts.push(message); };
  await until(() => boot.document.querySelector('.je-nav-downloads-item'), 'no link');
  away = true;
  boot.document.querySelector('.mainAnimatedPages').insertAdjacentHTML('beforeend', '<div id="fallbackPage"><div><h1>Page not found</h1></div></div>');
  boot.window.location.hash = address;
  await until(() => boot.document.querySelector('#fallbackPage .je-page-wait')?.textContent.includes('Jellyfin is not answering.'), 'the page does not say that it waits');
  await settled();
  assert.deepEqual(toasts, [], 'the page at the address says it itself');
  click(boot, '.je-nav-downloads-item');
  await until(() => toasts.length, 'nothing says that Requests did not open');
  await settled();
  assert.deepEqual(toasts, ['Could not load this.']);
});

test('the pointer reaching a link starts loading its page without showing it; the click then shows it at once', async t => {
  const boot = standalone(t, { DownloadsPageEnabled: true });
  await boot.booted();
  await until(() => boot.document.querySelector('.je-nav-downloads-item'));
  click(boot, '.je-nav-downloads-item', 'pointerenter');
  await boot.plugin.loader.settled();
  assert.deepEqual(boot.asked, ['core,requests-page-entry', 'requests-page']);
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
  assert.deepEqual(boot.asked.slice(1), ['seerr,seerr-discovery,recommendations']);
});

test('a page delivered by Plugin Pages loads at boot; its stand-in adds a link only until that plugin has drawn its own', async t => {
  const boot = standalone(t, { CalendarPageEnabled: true, CalendarUsePluginPages: true }, { hasPluginPages: true });
  boot.window.PluginPages = { populateSidebar() {} };
  await boot.booted();
  assert.deepEqual(boot.asked, ['core,calendar-page-entry,calendar-page']);
  assert.deepEqual(boot.log.filter(entry => entry.startsWith('init:')), ['init:calendar']);
  assert.ok(boot.document.querySelector('.je-nav-calendar-item'), 'nowhere else yet');
  boot.document.querySelector('.mainDrawer-scrollContainer').insertAdjacentHTML('beforeend',
    '<div class="pluginMenuOptions"><a is="emby-linkbutton" data-itemid="Jellyfin.Plugin.JellyfinEnhanced.CalendarPage"></a></div>');
  await until(() => !boot.document.querySelector('.je-nav-calendar-item'), 'both links are there');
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
  await boot.plugin.loader.settled();
  assert.deepEqual(boot.asked, ['core,bookmarks-library-entry', 'bookmarks,bookmarks-library']);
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
  assert.deepEqual(boot.asked.slice(1), ['seerr,seerr-discovery,recommendations']);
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
  const boot = standalone(t, publicConfig, { hasPluginPages: true });
  await boot.booted();
  // Recommendations is after seerr-discovery, which was part of the Seerr group before.
  assert.deepEqual(boot.asked, ['core,seerr-api,seerr-styles,seerr,seerr-discovery,recommendations-entry,recommendations']);
  assert.ok(boot.plugin.recommendationsPage, 'the page is there for the Plugin Pages wrapper');
  assert.ok(boot.document.querySelector('.je-nav-recommendations-item'), 'its link is there: nothing says that Plugin Pages has it');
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
