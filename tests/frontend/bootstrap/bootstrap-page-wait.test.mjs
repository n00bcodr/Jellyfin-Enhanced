import test from 'node:test';
import assert from 'node:assert/strict';
import { BOOT_MODULES, bootLoader, defines, until } from '../helpers/loader-harness.mjs';

// One of JE's own pages opened by its address while Jellyfin starts again (client/src/bootstrap/loader/page-wait.ts).
// Jellyfin's router knows none of these addresses and shows its "Page not found"; the page says instead that it waits.

const GROUPS = [
  { id: 'calendar-page-entry', modules: ['fake/calendar-page-entry-1.js'] },
  { id: 'calendar-page', after: ['calendar-page-entry'], modules: ['fake/calendar-page-1.js'] },
  { id: 'requests-page', modules: ['fake/requests-page-1.js'] },
  { id: 'hidden-content-page', modules: ['fake/hidden-content-page-1.js'] },
  { id: 'bookmarks', modules: ['fake/bookmarks-1.js'] },
  { id: 'bookmarks-library', after: ['bookmarks'], modules: ['fake/bookmarks-library-1.js'] }
];
const WAITING = 'Jellyfin is not answering.';

/** Jellyfin around the page: its header and the browser's tab, and its router at an address it does not know. */
function router({ window, document }) {
  // Its libraryMenu reads the title of the view each time one is shown, after "viewshow".
  document.addEventListener('pageshow', event => { document.title = event.target.getAttribute('data-title'); });
  /** Its page as jellyfin-web 12 draws it, which the browser may paint before the event says that it is shown. */
  const drawn = () => {
    document.querySelector('.skinBody').innerHTML = '<div id="fallbackPage" data-role="page" class="page mainAnimatedPage libraryPage" data-title="Page not found">'
      + '<div class="padded-left padded-right"><h1>Page not found</h1><p>This is not the page you are looking for.</p></div></div>';
  };
  const unseen = node => !!node && (window.getComputedStyle(node).display === 'none' || node.hidden || node.classList.contains('hide') || unseen(node.parentElement));
  return {
    drawn,
    /** The same, with that event. */
    notFound() {
      drawn();
      for (const type of ['viewshow', 'pageshow']) document.getElementById('fallbackPage').dispatchEvent(new window.CustomEvent(type, { bubbles: true }));
    },
    /** What the user can read. */
    read: () => [...document.querySelectorAll('#fallbackPage h1, #fallbackPage p')].filter(node => !unseen(node) && node.textContent).map(node => node.textContent)
  };
}

/** A page that has started, the server then away (`away`), and the loader's retry timers in the test's hands. */
async function started(t, { away = true } = {}) {
  // `silent`: no request is ever answered. `slow`: Jellyfin answers, and the page's code is still on its way.
  const server = { away: false, silent: false, slow: false };
  const real = [...BOOT_MODULES, 'core/ui-kit.js'];
  const boot = bootLoader(t, { manifest: [...real, ...GROUPS.flatMap(group => group.modules)], groups: GROUPS, real,
    modules: { 'fake/calendar-page-1.js': defines('initializeCalendarPage') },
    publicConfig: { CalendarPageEnabled: true, DownloadsPageEnabled: true, DownloadsUsePluginPages: false },
    html: '<div class="skinBody"></div>',
    translations: { calendar_title: 'Calendar', requests_requests: 'Requests', page_waits_for_jellyfin: WAITING },
    expectedConsoleErrors: away ? [/Failed to load script 'fake\//] : [],
    bundle: () => (server.away ? { fail: true } : server.silent || server.slow ? { hold: new Promise(() => {}) } : undefined), file: () => (server.away ? 'error' : 'ok'),
    reachable: () => (server.silent ? new Promise(() => {}) : !server.away) });
  await boot.booted();
  const timers = [], silence = [], setTimer = boot.window.setTimeout, clear = boot.window.clearTimeout, now = boot.window.Date.now;
  let clock = 0, ids = 0;
  boot.window.setTimeout = (callback, delay, ...rest) => {
    if (delay >= 4000) { timers.push({ callback, delay, id: --ids }); return ids; }
    return delay === 3000 || delay === 1500 ? silence.push({ callback, due: clock + delay }) : setTimer(callback, delay, ...rest);
  };
  boot.window.clearTimeout = id => { const at = timers.findIndex(timer => timer.id === id); if (at < 0) clear(id); else timers.splice(at, 1); };
  boot.window.Date.now = () => now() + clock;
  t.after(() => { boot.window.setTimeout = setTimer; boot.window.clearTimeout = clear; boot.window.Date.now = now; });
  server.away = away;
  return {
    boot, server, timers, ...router(boot),
    /** Time goes by. */
    pass(ms) { clock += ms; for (const timer of silence.splice(0)) if (timer.due <= clock) timer.callback(); else silence.push(timer); },
    /** The next retry's time has come. */
    async retry() {
      const timer = timers.shift();
      clock += timer.delay;
      timer.callback();
      await boot.plugin.loader.settled();
      await until(() => timers.length || !server.away);
    }
  };
}

test('a page opened by its address while Jellyfin is away says that it waits, asks every five seconds, and opens', async t => {
  const page = await started(t);
  const opening = page.boot.navigate('#/calendar');
  page.notFound();
  assert.deepEqual(page.read(), ['Calendar'], 'nothing is wrong yet: only its name');
  assert.ok(page.boot.document.querySelectorAll('.je-page-wait .je-skeleton-block').length > 3, 'and blocks where its rows will be');
  assert.equal(page.boot.document.title, 'Calendar', 'in the header and the browser\'s tab, too');
  await opening;
  assert.deepEqual(page.read(), ['Calendar', WAITING]);
  for (let i = 0; i < 4; i++) {
    assert.equal(page.timers.length, 1);
    assert.ok(page.timers[0].delay < 5200, `asked again after ${page.timers[0].delay} ms`);
    await page.retry();
    assert.deepEqual(page.read(), ['Calendar', WAITING], 'said once, and it stays');
  }
  page.server.away = false;
  await page.retry();
  assert.deepEqual(page.boot.log.filter(entry => entry.startsWith('init:')), ['init:initializeCalendarPage']);
  assert.equal(page.boot.document.querySelector('.je-page-wait'), null, 'the page is there: nothing is waited for');
});

test('a request that is never answered is said, too, once it has been silent for three seconds', async t => {
  const page = await started(t, { away: false });
  page.server.silent = true;
  page.boot.window.location.hash = '#/calendar';
  page.notFound();
  await until(() => page.boot.asked.includes('calendar-page'));
  assert.deepEqual(page.read(), ['Calendar']);
  page.pass(3000);
  assert.deepEqual(page.read(), ['Calendar', WAITING]);
});

test('a page that takes longer than that on a slow line, while Jellyfin answers, is not said to wait for it', async t => {
  const page = await started(t, { away: false });
  page.server.slow = true;
  page.boot.window.location.hash = '#/calendar';
  page.notFound();
  await until(() => page.boot.asked.includes('calendar-page'));
  page.pass(1500);
  await new Promise(resolve => { setTimeout(resolve); });
  page.pass(1500);
  assert.deepEqual(page.read(), ['Calendar']);
});

test('the address of another page of JE names that one, and an address nobody knows is still not found', async t => {
  const page = await started(t);
  const opening = page.boot.navigate('#/calendar');
  page.notFound();
  await opening;
  // Jellyfin keeps its view from one unknown address to the next, and says nothing about it.
  await page.boot.navigate('#/downloads');
  await until(() => page.read().length === 2);
  assert.deepEqual(page.read(), ['Requests', WAITING]);
  assert.equal(page.boot.document.title, 'Requests');
  await page.boot.navigate('#/nowhere');
  assert.deepEqual(page.read(), ['Page not found', 'This is not the page you are looking for.']);
  assert.equal(page.boot.document.getElementById('fallbackPage').getAttribute('data-title'), 'Page not found');
  assert.equal(page.boot.document.title, 'Page not found', 'the page that was waited for is no longer named in the header');
});

test('Jellyfin\'s view that comes after the address has changed is covered as well, and only while a page is waited for', async t => {
  const page = await started(t);
  await page.boot.navigate('#/calendar');
  page.notFound();
  assert.deepEqual(page.read(), ['Calendar', WAITING]);
  assert.equal(page.boot.document.title, 'Calendar');
  await page.boot.navigate('#/nowhere');
  page.notFound();
  assert.deepEqual(page.read(), ['Page not found', 'This is not the page you are looking for.']);
});

test('a page that is switched off is not found', async t => {
  const page = await started(t, { away: false });
  page.boot.plugin.pluginConfig.CalendarPageEnabled = false;
  await page.boot.navigate('#/calendar');
  page.notFound();
  assert.deepEqual(page.read(), ['Page not found', 'This is not the page you are looking for.']);
});

test('a page that is a Home tab and does not open at its address is not found; one that opens beside its tab is waited for', async t => {
  const page = await started(t);
  Object.assign(page.boot.plugin.pluginConfig, { HiddenContentEnabled: true, HiddenContentUseNativeTab: true, CalendarUseNativeTab: true });
  await page.boot.navigate('#/hidden-content');
  page.notFound();
  assert.deepEqual(page.read(), ['Page not found', 'This is not the page you are looking for.']);
  await page.boot.navigate('#/calendar');
  await until(() => page.read().length === 2);
  assert.deepEqual(page.read(), ['Calendar', WAITING]);
});

test('Jellyfin\'s "Page not found" that is kept out of sight stays as it is, and so does the title of what is shown', async t => {
  const page = await started(t);
  page.notFound();
  const { document } = page.boot, view = document.getElementById('fallbackPage'), before = view.outerHTML;
  view.classList.add('hide');
  document.title = 'Home';
  await page.boot.navigate('#/calendar');
  assert.equal(document.title, 'Home');
  view.classList.remove('hide');
  assert.equal(view.outerHTML.replace(' class=""', ''), before);
  // Shown again, it is the page that is waited for.
  page.notFound();
  assert.deepEqual(page.read(), ['Calendar', WAITING]);
});

test('a page that failed before is asked for at once when it is opened, however long the pause was', async t => {
  const page = await started(t);
  // The pointer over its link, on Home: each failure makes the pause longer, up to a minute.
  for (let i = 0; i < 5; i++) {
    page.boot.plugin.loader.prefetch('calendar-page');
    await page.boot.plugin.loader.settled();
    page.pass(i < 4 ? 60_000 : 1000);
  }
  page.server.away = false;
  await page.boot.navigate('#/calendar');
  assert.deepEqual(page.boot.log.filter(entry => entry.startsWith('init:')), ['init:initializeCalendarPage']);
});

test('the page that is waited for does not wait for the longer pause of another', async t => {
  const page = await started(t);
  page.boot.plugin.pluginConfig.DownloadsUsePluginPages = true; // needed on every page
  await page.boot.navigate('#/home');
  for (let i = 0; i < 3; i++) await page.retry();
  assert.ok(page.timers[0].delay > 30_000, `the other's pause: ${page.timers[0].delay} ms`);
  await page.boot.navigate('#/calendar');
  assert.equal(page.timers.length, 1);
  assert.ok(page.timers[0].delay < 5200, `asked again after ${page.timers[0].delay} ms`);
});

test('a page pressed at the address of a waiting one leaves it its name when it cannot be loaded', async t => {
  const page = await started(t);
  const opening = page.boot.navigate('#/calendar');
  page.notFound();
  await opening;
  assert.equal(await page.boot.plugin.loader.openPage('requests-page', () => null), false);
  assert.deepEqual([page.read()[0], page.boot.document.title], ['Calendar', 'Calendar']);
});

test('what a page that is waited for needs is there soon after the outage for whoever goes on to a video', async t => {
  const page = await started(t);
  page.boot.plugin.pluginConfig.BookmarksEnabled = true;
  await page.boot.navigate('#/bookmarks');
  for (let i = 0; i < 6; i++) await page.retry();
  page.server.away = false;
  const { loader } = page.boot.plugin;
  await page.boot.navigate('#/video');
  let waited = 0;
  while (loader.state().bookmarks !== 'ready') { assert.ok(page.timers.length, 'not asked for again'); waited += page.timers[0].delay; await page.retry(); }
  assert.ok(waited < 5200, `the player's bookmarks come after ${waited} ms`);
});

test('a long outage is asked about less often, leaves nothing behind, and is not asked about while nobody looks', async t => {
  const page = await started(t);
  await page.boot.navigate('#/calendar');
  let waited = 0, asked = 0;
  while (page.timers[0].delay < 5200) { waited += page.timers[0].delay; asked++; await page.retry(); assert.ok(asked < 40, 'still every five seconds'); }
  assert.ok(waited > 100_000 && waited < 150_000, `every five seconds for ${waited} ms`);
  assert.ok(page.timers[0].delay >= 30_000 && page.timers[0].delay <= 60_100, `then every ${page.timers[0].delay} ms`);
  const { document } = page.boot;
  assert.deepEqual([...document.head.querySelectorAll('script')].map(script => script.src).filter(src => /g=calendar-page&|\/fake\/calendar-page-1/.test(src)), []);

  let seen = 'hidden';
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => seen });
  const requests = page.boot.requests.length, { callback, delay } = page.timers.shift();
  page.pass(delay);
  callback();
  await page.boot.plugin.loader.settled();
  assert.equal(page.boot.requests.length, requests, 'nobody looks: not asked');
  page.server.away = false;
  seen = 'visible';
  document.dispatchEvent(new page.boot.window.Event('visibilitychange'));
  await page.boot.plugin.loader.settled();
  await until(() => page.boot.log.includes('init:initializeCalendarPage'));
});

/**
 * A new browser at `#/calendar`: the settings are there, JE's code is on its way until `arrive`. `seen` has what could be read as each module had run and
 * as the features began; `shows`: the page of JE's then takes the place of Jellyfin's, as the real one does.
 */
async function firstLoad(t, { enabled = true, shows = true, ran = () => {} } = {}) {
  let arrive;
  const real = [...BOOT_MODULES, 'core/ui-kit.js'], seen = [], code = new Promise(resolve => { arrive = resolve; });
  const boot = bootLoader(t, { manifest: [...real, ...GROUPS.flatMap(group => group.modules)], groups: GROUPS, real, url: 'http://jellyfin.test/web/index.html#/calendar', html: '<div class="skinBody"></div>',
    publicConfig: { CalendarPageEnabled: enabled }, translations: { calendar_title: 'Calendar', page_waits_for_jellyfin: WAITING }, bundle: () => ({ hold: code }),
    modules: { 'fake/calendar-page-1.js': JE => {
      JE.initializeCalendarPage = () => { seen.push(page.read()); if (shows) boot.document.getElementById('fallbackPage').classList.add('hide'); };
      ran(page);
    } },
    afterModule: () => { seen.push(page.read()); } });
  const page = { boot, seen, arrive, ...router(boot) };
  return page;
}
const asked = page => until(() => page.boot.asked.length, 'JE\'s code was not asked for');
const NAMED = [['Calendar']], NOT_FOUND = ['Page not found', 'This is not the page you are looking for.'];
const kinds = seen => [...new Set(seen.map(text => JSON.stringify(text)))].map(text => JSON.parse(text)).filter(text => text.length);

for (const [when, order, ran] of [
  ['before JE has its settings', async page => { page.notFound(); await asked(page); assert.deepEqual(page.read(), ['Calendar']); page.arrive(); }],
  ['while JE\'s code is on its way', async page => { await asked(page); page.drawn(); assert.deepEqual(page.read(), []); page.notFound(); assert.deepEqual(page.read(), ['Calendar']); page.arrive(); }],
  ['when JE\'s code has run and the page has not begun', async page => { await asked(page); page.arrive(); }, page => { page.notFound(); }]
]) test(`a first load of a page's address shows its name from the settings on, not Jellyfin's "Page not found", which comes ${when}`, async t => {
  const page = await firstLoad(t, { ran });
  await order(page);
  await page.boot.booted();
  assert.deepEqual(kinds(page.seen), NAMED);
  assert.equal(page.boot.document.querySelector('.je-page-wait'), null, 'nothing of it is left behind');
  // Jellyfin's view is as it was for whoever goes on to an address that nobody knows.
  page.boot.document.getElementById('fallbackPage').classList.remove('hide');
  await page.boot.navigate('#/nowhere');
  assert.deepEqual(page.read(), NOT_FOUND);
});

test('a first load of the address of a page that is switched off is not found all along, and so is one that is on and does not show itself', async t => {
  const off = await firstLoad(t, { enabled: false });
  off.notFound();
  await asked(off);
  assert.deepEqual(off.read(), NOT_FOUND);
  off.arrive();
  await off.boot.booted();
  assert.deepEqual([kinds([...off.seen, off.read()]), off.boot.document.title], [[NOT_FOUND], 'Page not found']);
  const kept = await firstLoad(t, { shows: false });
  kept.notFound();
  kept.arrive();
  await kept.boot.booted();
  assert.deepEqual(kept.read(), NOT_FOUND);
});
