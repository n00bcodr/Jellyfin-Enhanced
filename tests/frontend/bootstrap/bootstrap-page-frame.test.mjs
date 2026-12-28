import test from 'node:test';
import assert from 'node:assert/strict';
import { bootLoader, TAB_MODULES, until } from '../helpers/loader-harness.mjs';
import { deferred } from '../helpers/harness.mjs';

// One of JE's pages pressed before its code has come (client/src/bootstrap/loader/page-frame.ts): its name and blocks stand
// on the screen at once, over the view that was there, and are gone before the page itself shows.

const GROUPS = [{ id: 'calendar-page', modules: ['fake/calendar-page-1.js'] }, { id: 'requests-page', modules: ['fake/requests-page-1.js'] }];
const SILENT = 'Jellyfin is not answering.';

/** Home, reached from a film, with the code of both pages in the test's hands. As the pages do, they show themselves as their code runs if the address is theirs. */
async function atHome(t, { fails = false, starts, reachable } = {}) {
  const code = { 'calendar-page': deferred(), 'requests-page': deferred() }, seen = [], shown = new Set(), told = [];
  const show = (name, address) => JE => {
    JE[name] = { showPage() {
      if (shown.has(name)) return;
      shown.add(name);
      if (boot.window.location.hash !== address) boot.window.history.pushState({}, '', address);
      seen.push(name);
    } };
    starts?.(boot.document);
    if (boot.window.location.hash === address) JE[name].showPage();
  };
  const boot = bootLoader(t, { manifest: [...TAB_MODULES, ...GROUPS.flatMap(group => group.modules)], groups: GROUPS, real: TAB_MODULES,
    modules: { 'fake/calendar-page-1.js': show('calendarPage', '#/calendar'), 'fake/requests-page-1.js': show('downloadsPage', '#/downloads') },
    publicConfig: { CalendarPageEnabled: true, DownloadsPageEnabled: true, CalendarUseNativeTab: true, DownloadsUseNativeTab: true },
    url: 'http://jellyfin.test/web/index.html#/details?id=1', translations: { calendar_title: 'Kalender', requests_requests: 'Anfragen', page_waits_for_jellyfin: SILENT },
    html: '<div class="mainAnimatedPages"><div class="page mainAnimatedPage" id="indexPage"><button>A film</button></div></div>',
    expectedConsoleErrors: fails ? [/Failed to load script 'fake\//] : [], file: () => (fails ? 'error' : 'ok'),
    reachable, bundle: ids => { const page = ids?.find(id => code[id]); return page && { hold: code[page].promise, fail: fails }; } });
  const { document } = boot;
  const frames = () => [...document.querySelectorAll('.je-page-frame')];
  // (Visibility alone lets a part show that is `visible` by itself, as Jellyfin's column of letters.)
  const covered = () => [...document.querySelectorAll('.mainAnimatedPage')].filter(view => { const { visibility, opacity } = boot.window.getComputedStyle(view); return visibility === 'hidden' && opacity === '0'; });
  await boot.booted();
  boot.window.history.pushState({ idx: 7 }, '', '#/home');
  boot.plugin.core.navigation.onNavigate(() => { told.push(boot.window.location.hash); });
  const pages = { calendar: ['calendar-page', () => boot.plugin.calendarPage?.showPage], requests: ['requests-page', () => boot.plugin.downloadsPage?.showPage] };
  const address = () => boot.window.location.hash;
  /** The address after a step back. */
  const back = async () => {
    const arrived = new Promise(resolve => { boot.window.addEventListener('popstate', () => resolve(address()), { once: true }); });
    boot.window.history.back();
    return arrived;
  };
  return { boot, code, seen, told, frames, covered, address, back, open: name => boot.plugin.loader.openPage(...pages[name]) };
}

test('a page pressed before its code has come: its name and blocks at once, then the page over the view that was there', async t => {
  const h = await atHome(t);
  const home = h.boot.document.getElementById('indexPage'), before = home.outerHTML;
  const opening = h.open('calendar');
  assert.equal(h.frames().length, 1, 'in the frame after the press');
  assert.equal(h.frames()[0].querySelector('h1').textContent, 'Kalender');
  assert.ok(h.frames()[0].querySelectorAll('.je-skeleton-block').length > 3);
  assert.deepEqual(h.covered(), [home]);
  assert.equal(h.address(), '#/calendar', 'a step back leads to the view it covers, not past it');
  assert.deepEqual(h.told, [], 'which the features of that view hear of when the page is there');
  h.code['calendar-page'].resolve();
  assert.equal(await opening, true);
  assert.deepEqual([h.seen, h.told], [['calendarPage'], ['#/calendar']]);
  assert.deepEqual([h.frames().length, h.covered().length], [0, 0], 'the page finds the screen as it was');
  assert.equal(home.outerHTML, before, 'nothing was done to the view behind it');

  const again = h.open('calendar');
  assert.equal(h.frames().length, 0, 'its code is there: no frame');
  await again;
  assert.equal(await h.back(), '#/home');
});

test('a page that shows itself as its code runs hides the view of Jellyfin, not the frame in front of it', async t => {
  // As the pages do at their own address: Jellyfin has put its "Page not found" there meanwhile.
  const h = await atHome(t, { starts: document => document.querySelector('.mainAnimatedPage:not(.hide)')?.classList.add('hide') });
  const home = h.boot.document.getElementById('indexPage'), opening = h.open('calendar');
  home.classList.add('hide');
  const notFound = h.boot.document.createElement('div');
  notFound.className = 'page mainAnimatedPage';
  home.parentElement.append(notFound);
  h.code['calendar-page'].resolve();
  assert.equal(await opening, true);
  assert.ok(notFound.classList.contains('hide'));
});

test('the last page pressed has the frame, and whoever goes elsewhere meanwhile is not kept from it', async t => {
  const h = await atHome(t);
  const first = h.open('calendar'), second = h.open('requests');
  assert.deepEqual(h.frames().map(frame => frame.querySelector('h1').textContent), ['Anfragen']);
  h.code['calendar-page'].resolve();
  assert.equal(await first, null, 'which is no failure');
  assert.equal(h.frames().length, 1, 'the page pressed first takes nothing away');
  h.boot.window.location.hash = '#/details?id=7';
  await until(() => !h.frames().length);
  assert.equal(h.covered().length, 0);
  h.code['requests-page'].resolve();
  assert.equal(await second, null);
  assert.deepEqual(h.seen, []);
});

test('a page pressed while another is coming takes its place: a step back leads to the view under both', async t => {
  const h = await atHome(t);
  h.code['requests-page'].resolve();
  await h.boot.plugin.loader.ensure('requests-page');
  const coming = h.open('calendar');
  // JE's links in the menu are buttons, not a way out: the page they open has the last word.
  h.boot.document.body.insertAdjacentHTML('beforeend', '<a class="je-nav-downloads-item" href="#"></a>');
  h.boot.document.querySelector('.je-nav-downloads-item').addEventListener('click', event => event.preventDefault());
  h.boot.document.querySelector('.je-nav-downloads-item').click();
  assert.equal(h.frames().length, 1);
  await h.open('requests');
  assert.deepEqual([h.frames().length, h.address(), h.seen], [0, '#/downloads', ['downloadsPage']]);
  h.code['calendar-page'].resolve();
  assert.equal(await coming, null);
  assert.deepEqual(h.seen, ['downloadsPage']);
  assert.equal(await h.back(), '#/home');
});

const press = selector => h => { h.boot.document.querySelector(selector).click(); };
for (const [how, leave, typed] of [
  ['presses Home where Home was the address already', press('.home')],
  ['presses a tab of Home', press('.emby-tab-button')],
  ['presses a tab of Home after the page was opened by its address', press('.emby-tab-button'), true],
  ['presses one of JE\'s tabs in the header', press('#je-native-tabs-group button')],
  ['goes back', h => h.back()],
  ['goes back from the address they had opened', h => h.back(), true]
]) {
  test(`whoever ${how} has the view back at once, and the page does not come after them`, async t => {
    const h = await atHome(t), { document, window } = h.boot;
    document.body.insertAdjacentHTML('beforeend', '<div class="skinHeader"><a class="home" href="#/home"></a><button class="emby-tab-button">Favorites</button><div id="je-native-tabs-group"><button></button></div></div>');
    // The pages' entries keep their address from Jellyfin's router, and so from JE's navigation.
    const kept = [];
    const keep = event => { if (h.address() === '#/calendar') { event.stopImmediatePropagation(); kept.push(event.type); } };
    for (const type of ['popstate', 'hashchange']) window.addEventListener(type, keep, true);
    if (typed) {
      window.location.hash = '#/calendar';
      await until(() => kept.includes('hashchange'));
    }
    const opening = h.open('calendar');
    assert.equal(h.frames().length, 1);
    await leave(h);
    await until(() => !h.frames().length);
    assert.deepEqual([h.covered().length, h.address()], [0, '#/home']);
    h.code['calendar-page'].resolve();
    assert.equal(await opening, null);
    assert.deepEqual([h.seen, h.told, h.frames().length], [[], [], 0]);
  });
}

for (const [how, told, again] of [['', false], [' that JE has heard of', true], [', while the view underneath says that it shows', true, true]]) {
  test(`a tab of Home pressed while two pages are coming, one opened by its address${how}, leads to neither`, async t => {
    const h = await atHome(t), { document, window } = h.boot;
    document.body.insertAdjacentHTML('beforeend', '<button class="emby-tab-button">Favorites</button>');
    if (told) window.location.hash = '#/calendar'; else window.History.prototype.pushState.call(window.history, {}, '', '#/calendar');
    if (told) await until(() => h.told.includes('#/calendar'));
    const both = [h.open('calendar'), h.open('requests')];
    assert.equal(h.address(), '#/downloads');
    if (again) document.dispatchEvent(new window.Event('viewshow'));
    document.querySelector('.emby-tab-button').click();
    assert.deepEqual([h.frames().length, h.address()], [0, '#/home']);
    for (const code of Object.values(h.code)) code.resolve();
    assert.deepEqual([await Promise.all(both), h.seen], [[null, null], []]);
  });
}

test('in a browser that cannot take a listener away by a signal, a press after the page is there leaves it alone', async t => {
  const h = await atHome(t), { document } = h.boot, add = document.addEventListener;
  document.addEventListener = (type, listener, options) => add.call(document, type, listener, options?.signal ? { capture: options.capture } : options);
  const opening = h.open('calendar');
  h.code['calendar-page'].resolve();
  assert.equal(await opening, true);
  document.body.insertAdjacentHTML('beforeend', '<a class="out" href="http://sonarr.test/" target="_blank"></a>');
  const link = document.querySelector('.out');
  link.addEventListener('click', event => event.preventDefault());
  link.click();
  assert.equal(h.address(), '#/calendar');
});

test('the name stands below Jellyfin\'s header with the tabs of Home', async t => {
  const h = await atHome(t), header = h.boot.document.createElement('div');
  header.className = 'skinHeader';
  header.getBoundingClientRect = () => ({ bottom: 101.5 });
  h.boot.document.body.prepend(header);
  const opening = h.open('calendar');
  assert.equal(h.frames()[0].style.paddingTop, '102px');
  h.code['calendar-page'].resolve();
  await opening;
});

test('a page whose code cannot be had gives the view back; a server that stays silent is named', async t => {
  const h = await atHome(t, { fails: true });
  const silence = [], real = h.boot.window.setTimeout;
  h.boot.window.setTimeout = (callback, delay, ...rest) => (delay === 3000 ? silence.push(callback) : real(callback, delay, ...rest));
  t.after(() => { h.boot.window.setTimeout = real; });
  const opening = h.open('calendar');
  assert.equal(h.frames()[0].querySelector('p').textContent, '');
  silence.pop()();
  assert.equal(h.frames()[0].querySelector('p').textContent, SILENT);
  h.code['calendar-page'].resolve();
  const landed = new Promise(resolve => { h.boot.window.addEventListener('popstate', resolve, { once: true }); });
  assert.equal(await opening, false);
  assert.deepEqual([h.frames().length, h.covered().length, h.address()], [0, 0, '#/home']);
  await landed;
  assert.deepEqual([h.boot.window.history.state, h.told], [{ idx: 7 }, []]);
  assert.equal(await h.back(), '#/details?id=1', 'nothing is left of the page to go back through');
});

for (const [when, comes, asked] of [['its code is still on its way', false, 1], ['it is there', true, 0]]) test(`a slow page is not said to wait for Jellyfin, which is asked itself: ${asked} time(s) when ${when}`, async t => {
  let asks = 0;
  const h = await atHome(t, { reachable: () => { asks++; return true; } });
  const timers = [], real = h.boot.window.setTimeout;
  h.boot.window.setTimeout = (callback, delay, ...rest) => (delay === 3000 || delay === 1500 ? timers.push({ callback, delay }) : real(callback, delay, ...rest));
  t.after(() => { h.boot.window.setTimeout = real; });
  const opening = h.open('calendar'), sentence = h.frames()[0].querySelector('p');
  if (comes) { h.code['calendar-page'].resolve(); await opening; }
  for (const { callback } of timers.sort((a, b) => a.delay - b.delay)) { callback(); await new Promise(resolve => { setTimeout(resolve); }); }
  if (!comes) assert.equal(sentence.textContent, '');
  assert.equal(asks, asked);
});
