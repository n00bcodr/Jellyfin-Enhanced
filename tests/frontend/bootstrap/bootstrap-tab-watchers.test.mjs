import test from 'node:test';
import assert from 'node:assert/strict';
import { createHarness } from '../helpers/harness.mjs';
import { keptFixture, liveFixture, unreadYet } from '../helpers/live.mjs';

// The Home tab watchers (JE.helpers.observeTabContainers, enhanced/helpers.js) and what they wake: each page's
// *-custom-tab mount, the Bookmarks library and native-tabs.js's borrowed backdrop. A watcher queries its
// placeholders once per flush; a callback that asks for it (passMatches) is handed that query instead of making
// its own. The page loader's own watcher (client/src/bootstrap/loader/group-triggers.ts) is covered in bootstrap-loader-groups.test.mjs.

const WATCHER_MODULES = ['core/navigation.js', 'core/lifecycle.js', 'core/dom-observer.js', 'core/ui-kit.js', 'enhanced/helpers.js'];
const homePage = marker => `<div class="mainAnimatedPages"><div class="page" id="indexPage">`
  + `<div class="tabContent pageTabContent is-active" data-index="0"></div>`
  + `<div class="tabContent pageTabContent" data-index="2"><div class="${marker}"></div></div></div></div>`;

async function until(predicate, message = 'the tab watcher did not reach the expected state') {
  const deadline = performance.now() + 3000;
  while (!predicate() && performance.now() < deadline) await new Promise(resolve => setTimeout(resolve, 5));
  assert.ok(predicate(), message);
}

/** JE's after-paint turns; a body change reaches a watcher's callback in two of them. */
async function paints(h, count = 4) {
  for (let i = 0; i < count; i++) await new Promise(resolve => h.JE.core.dom.afterNextPaint(resolve));
}

/** Counts the page's document-wide queries (querySelectorAll or querySelector) by selector, from now on. */
function countQueries(h, method = 'querySelectorAll') {
  const counts = new Map();
  const original = h.document[method];
  h.document[method] = function (selector) {
    counts.set(selector, (counts.get(selector) || 0) + 1);
    return original.call(this, selector);
  };
  return {
    of: selector => counts.get(selector) || 0,
    matching: predicate => [...counts].filter(([selector]) => predicate(selector)).reduce((sum, [, count]) => sum + count, 0),
    reset: () => counts.clear()
  };
}

/** Records each observeTabContainers call (the modules start theirs from a readiness timer). */
function watchRegistrations(h) {
  const registrations = [];
  const observe = h.JE.helpers.observeTabContainers;
  h.JE.helpers.observeTabContainers = (...args) => { registrations.push(args); return observe(...args); };
  return registrations;
}

const selectorOf = marker => '.' + marker.split(' ').join('.');
const sameNodes = (list, other) => !!list && list.length === other.length && Array.prototype.every.call(list, (node, index) => node === other[index]);

test('a tab watcher hands the callback that asks for it the placeholders it has just queried, and nothing to the others', async t => {
  const h = createHarness({ JE: { pluginConfig: {} }, html: '<div class="page" id="indexPage"><div class="tabContent is-active">'
    + '<div class="marker" id="first"></div></div><div class="tabContent"><div class="marker" id="second"></div></div></div>' });
  t.after(() => h.close());
  for (const file of WATCHER_MODULES) h.load(file);
  const plainCalls = [];
  const passed = [];
  h.JE.helpers.observeTabContainers('test-plain-watcher', '.marker', function () { plainCalls.push(arguments.length); });
  h.JE.helpers.observeTabContainers('test-passing-watcher', '.marker', (matches) => {
    passed.push({ list: matches instanceof h.window.NodeList, ids: Array.from(matches || [], node => node.id),
      current: sameNodes(matches, h.document.querySelectorAll('.marker')) });
  }, { passMatches: true });
  await until(() => plainCalls.length === 1 && passed.length === 1);
  assert.deepEqual(plainCalls, [0], 'a callback that did not ask is called as before, with nothing');
  assert.deepEqual(passed, [{ list: true, ids: ['first', 'second'], current: true }]);

  // A placeholder added later is in the next flush's list, and a class-only tab switch flushes with the current one.
  const third = h.document.createElement('div');
  third.className = 'marker';
  third.id = 'third';
  h.document.querySelectorAll('.tabContent')[1].appendChild(third);
  await until(() => passed.length === 2);
  h.document.querySelectorAll('.tabContent')[1].classList.add('is-active');
  await until(() => passed.length === 3);
  await paints(h);
  assert.deepEqual(passed.slice(1), [{ list: true, ids: ['first', 'second', 'third'], current: true }, { list: true, ids: ['first', 'second', 'third'], current: true }]);
  assert.deepEqual(plainCalls, [0, 0, 0]);
});

// Every page module that mounts into a Home tab placeholder ([module, placeholder class, config, the page API it
// waits for, its render call, and when it is shown again on returning to Home: 'at once' (watchTabPage in
// features/shared/tab-container.ts also listens for the address) or 'next paint']).
const PAGE_TABS = [
  ['arr/calendar/calendar-custom-tab.js', 'jellyfinenhanced calendar', { CalendarPageEnabled: true, CalendarUseCustomTabs: true }, 'calendarPage', 'renderForCustomTab', 'at once'],
  ['arr/requests/requests-custom-tab.js', 'jellyfinenhanced requests', { DownloadsPageEnabled: true, DownloadsUseCustomTabs: true }, 'downloadsPage', 'renderForCustomTab', 'at once'],
  ['enhanced/catchup/catchup-custom-tab.js', 'jellyfinenhanced catchup', { CatchUpEnabled: true, CatchUpUseCustomTabs: true }, 'catchUpPage', 'renderPage', 'at once'],
  ['enhanced/hiddencontent/hidden-content-custom-tab.js', 'jellyfinenhanced hidden-content', { HiddenContentEnabled: true, HiddenContentUseCustomTabs: true }, 'hiddenContentPage', 'renderForCustomTab', 'at once'],
  ['extras/activity-custom-tab.js', 'jellyfinenhanced activity', { ActivityFeedEnabled: true, ActivityFeedUseCustomTabs: true }, 'activityPage', 'renderForCustomTab', 'at once'],
  ['extras/leavingsoon-custom-tab.js', 'jellyfinenhanced leavingsoon', { LeavingSoonPageEnabled: true, LeavingSoonPageUseCustomTabs: true }, 'leavingSoonPage', 'renderForCustomTab', 'at once'],
  ['jellyseerr/recommendations/recommendations-custom-tab.js', 'jellyfinenhanced recommendations', { RecommendationsPageEnabled: true, RecommendationsUseCustomTabs: true }, 'recommendationsPage', 'renderForCustomTab', 'next paint']
];

/**
 * Loads one page's tab module on Home with its placeholder in a hidden tab, and waits until its watcher has
 * started and settled. `show()` makes the placeholder's tab the active one (a class-only change, as jellyfin-web's);
 * `shown`: it is that before the module runs.
 */
async function bootPageTab(t, { file, marker, JE, page = {}, before = [], shown = false }) {
  let user = 'user-a';
  const h = createHarness({ url: 'http://jellyfin.test/web/index.html#/home', html: homePage(marker), JE: { ...JE, ...page },
    apiClient: { getCurrentUserId: () => user, setAuthenticationInfo: (_token, id) => { user = id; } } });
  t.after(() => h.close());
  for (const name of WATCHER_MODULES) h.load(name);
  const registrations = watchRegistrations(h);
  const placeholder = h.document.querySelector(selectorOf(marker));
  const show = () => {
    h.document.querySelector('[data-index="0"]').classList.remove('is-active');
    placeholder.parentElement.classList.add('is-active');
  };
  if (shown) show();
  for (const name of [...before, file]) h.load(name);
  // The Leaving Soon tab ships in the item menu's output with its page: the test's page API replaces the real one.
  Object.assign(h.JE, page);
  await until(() => registrations.length === 1, `${file} never started its tab watcher`);
  assert.equal(registrations[0][1], selectorOf(marker));
  await paints(h);
  /** An unrelated DOM change, and the paints its watcher flush needs. */
  const unrelatedChange = async () => { h.document.body.appendChild(h.document.createElement('span')); await paints(h); };
  return { ...h, placeholder, show, unrelatedChange };
}

/** The page a tab mounts: its render calls and its polling stops are recorded. */
const pageApi = (api, render, renders, stops) => ({ [api]: { [render]: element => renders.push(element), injectStyles() {}, handleEventClick() {}, stopPolling() { stops.push(true); }, pause() { stops.push(true); } } });

/** What every tab module reads besides its page (the Recommendations tab gives up a mount through its page's internals). */
const tabJE = config => ({ pluginConfig: { ...config }, t: key => key, hiddenContent: {}, internals: { recommendationsPage: { disposeRender() {} } } });

for (const [file, marker, config, api, render, remounts] of PAGE_TABS) {
  test(`${file} mounts only once its Home tab is shown, and again on returning to Home, on what it had drawn`, async t => {
    const renders = [];
    const stops = [];
    const h = await bootPageTab(t, { file, marker, JE: tabJE(config), page: pageApi(api, render, renders, stops) });
    assert.equal(renders.length, 0, 'not while its tab is hidden');
    await h.unrelatedChange();
    assert.equal(renders.length, 0);
    h.show();
    await until(() => renders.length === 1);
    await paints(h);
    assert.equal(renders[0].parentElement, h.placeholder);
    await h.unrelatedChange();
    assert.equal(renders.length, 1, 'an unrelated change does not remount it');

    // Away from Home and back. What listens for the address is given no list then: it looks the placeholder up itself.
    h.window.location.hash = '#/details?id=1';
    await new Promise(resolve => h.window.addEventListener('hashchange', resolve, { once: true }));
    await paints(h);
    assert.equal(stops.length, api === 'downloadsPage' || api === 'activityPage' || api === 'leavingSoonPage' ? 1 : 0);
    let rendersAtReturn = null;
    h.window.addEventListener('hashchange', () => { rendersAtReturn = renders.length; }, { once: true });
    h.window.location.hash = '#/home';
    await until(() => rendersAtReturn !== null);
    assert.equal(rendersAtReturn, remounts === 'at once' ? 2 : 1);
    await paints(h);
    assert.equal(renders.length, 2);
    assert.equal(renders[1].parentElement, h.placeholder);
    // The page still holds what it drew (the Recommendations page belongs to features/seerr and mounts anew).
    if (api !== 'recommendationsPage') assert.equal(renders[1], renders[0]);
  });

  // (The Recommendations page waits on its own: pages-recommendations-kept.test.mjs.)
  if (api !== 'recommendationsPage') test(`${file}: a tab that is on screen before its code is drawn once the browser has been read, unless it was left`, async t => {
    for (const left of [false, true]) {
      const renders = [], kept = unreadYet(keptFixture());
      const h = await bootPageTab(t, { file, marker, JE: { ...tabJE(config), live: { ...liveFixture().live, kept } }, page: pageApi(api, render, renders, []), shown: true });
      await h.unrelatedChange();
      assert.equal(renders.length, 0, 'what the page showed last is still being read');
      if (left) h.window.location.hash = '#/movies';
      await paints(h);
      kept.read();
      await paints(h);
      assert.deepEqual(renders.map(child => child.parentElement === h.placeholder), left ? [] : [true]);
    }
  });

  test(`${file}: after a change of the Spoiler Guard nothing of before is left in the tab while it is not on screen`, async t => {
    const renders = [];
    const h = await bootPageTab(t, { file, marker, JE: tabJE(config), page: pageApi(api, render, renders, []) });
    const change = () => { h.window.dispatchEvent(new h.window.CustomEvent('je:spoiler-state-changed')); };
    const look = async shown => {
      h.document.querySelector('[data-index="0"]').classList.toggle('is-active', !shown);
      h.placeholder.parentElement.classList.toggle('is-active', shown);
      if (!shown) await paints(h);
    };
    const drawn = async count => { await look(true); await until(() => renders.length === count); await paints(h); renders[count - 1].textContent = 'Who did it'; };
    await drawn(1);
    await look(false);
    assert.match(h.placeholder.textContent, /Who did it/, 'kept while nothing changed');
    change();
    assert.equal(h.placeholder.textContent, '', 'its tab would show it for a moment when it is opened');
    await drawn(2);
    change();
    assert.match(h.placeholder.textContent, /Who did it/, 'on screen it is not emptied under the settings');
    await look(false);
    assert.equal(h.placeholder.textContent, '', 'but as soon as it is left');
    await drawn(3);
    assert.equal(renders.length, 3);
  });

  test(`${file}: another user signing in empties the tab at once and mounts it for them`, async t => {
    const renders = [];
    const JE = tabJE(config);
    // Every page API draws the signed-in user's rows; what is on screen is the tab's to take down.
    const page = { [api]: { injectStyles() {}, handleEventClick() {}, stopPolling() {}, pause() {}, [render]: element => {
      const user = h.window.ApiClient.getCurrentUserId();
      renders.push(user);
      element.textContent = `rows of ${user}`;
    } } };
    const h = await bootPageTab(t, { file, marker, JE, page, before: ['core/session.js'] });
    h.show();
    await until(() => renders.length === 1);
    await paints(h);
    assert.equal(h.placeholder.textContent, 'rows of user-a');
    let atSwitch = null;
    h.document.addEventListener('je:user-changed', () => { atSwitch = h.placeholder.textContent; });
    h.window.ApiClient.setAuthenticationInfo('token-b', 'user-b');
    assert.equal(atSwitch, '', 'nothing of the former user is left before the new one is signed in');
    await paints(h);
    assert.deepEqual(renders, ['user-a', 'user-b']);
    assert.equal(h.placeholder.textContent, 'rows of user-b');
  });

  test(`${file}: each DOM change on Home queries its placeholders once, the watcher's query`, async t => {
    const renders = [];
    const h = await bootPageTab(t, { file, marker, JE: tabJE(config), page: pageApi(api, render, renders, []) });
    const queries = countQueries(h);
    await h.unrelatedChange();
    assert.equal(queries.of(selectorOf(marker)), 1, 'its tab hidden');
    h.show();
    await until(() => renders.length === 1);
    await paints(h);
    queries.reset();
    await h.unrelatedChange();
    assert.equal(queries.of(selectorOf(marker)), 1, 'its tab shown and mounted');
  });
}

const BOOKMARKS = { file: 'enhanced/bookmarks/bookmarks-library-init.js', marker: 'sections bookmarks', before: ['page', 'render', 'items', 'modals', 'replacements'].map(name => `enhanced/bookmarks/bookmarks-library-${name}.js`) };
const bookmarksJE = () => ({ pluginConfig: { BookmarksEnabled: true, BookmarksUseCustomTabs: true }, t: key => key, bookmarks: {},
  userConfig: { bookmark: { bookmarks: {} } }, internals: { bookmarksLibrary: { isPluginPagesActive: () => false } } });

test('after a change of the spoiler guard a page in a Home tab is drawn anew, not shown as it was left', async t => {
  const [file, marker, config, api, render] = PAGE_TABS.find(([, , , name]) => name === 'activityPage');
  const renders = [];
  const h = await bootPageTab(t, { file, marker, JE: tabJE(config), page: pageApi(api, render, renders, []) });
  h.show(); await until(() => renders.length === 1);
  renders[0].textContent = 'Who did it';
  h.window.dispatchEvent(new h.window.CustomEvent('je:spoiler-state-changed'));
  assert.equal(renders[0].textContent, 'Who did it', 'the page on screen is not emptied under the settings');
  h.window.location.hash = '#/movies'; await paints(h);
  h.window.location.hash = '#/home'; await until(() => renders.length === 2);
  assert.notEqual(renders[1], renders[0]);
  assert.doesNotMatch(h.placeholder.textContent, /Who did it/);
});

test('the Bookmarks library mounts only once its Home tab is shown, and takes a bookmark change onto the page that is there', async t => {
  const h = await bootPageTab(t, { ...BOOKMARKS, JE: bookmarksJE() });
  const rendered = () => h.placeholder.querySelector('.je-bookmarks-wrapper');
  assert.equal(rendered(), null, 'not while its tab is hidden');
  await h.unrelatedChange();
  assert.equal(rendered(), null);
  h.show();
  await until(() => !!rendered());
  await paints(h);
  const first = rendered();
  await h.unrelatedChange();
  assert.equal(rendered(), first, 'an unrelated change does not render it again');
  assert.doesNotMatch(h.placeholder.textContent, /The long take/);
  h.JE.userConfig.bookmark.bookmarks = { one: { itemId: 'film', mediaType: 'movie', timestamp: 60, label: 'The long take' } };
  h.document.dispatchEvent(new h.window.CustomEvent('je-bookmarks-updated'));
  await until(() => /The long take/.test(h.placeholder.textContent));
  assert.equal(rendered(), first, 'changed in place, not rendered again');
});

test('the Bookmarks library: each DOM change queries its placeholders once, the watcher\'s query', async t => {
  const h = await bootPageTab(t, { ...BOOKMARKS, JE: bookmarksJE() });
  const selector = selectorOf(BOOKMARKS.marker);
  const queries = countQueries(h);
  await h.unrelatedChange();
  assert.equal(queries.of(selector), 1, 'its tab hidden');
  h.show();
  await until(() => !!h.placeholder.querySelector('.je-bookmarks-wrapper'));
  await paints(h);
  queries.reset();
  await h.unrelatedChange();
  assert.equal(queries.of(selector), 1, 'its tab shown and rendered');
});

/** Home with a JE page as the active tab, and native-tabs.js, which borrows a library backdrop for it. */
async function bootBackdrop(t) {
  const h = createHarness({ url: 'http://jellyfin.test/web/index.html#/home', JE: { pluginConfig: {} },
    html: '<div class="backgroundContainer"></div><div class="backdropContainer"></div><div class="mainAnimatedPages"><div class="page" id="indexPage">'
      + '<div class="tabContent pageTabContent is-active" data-index="0"><div class="jellyfinenhanced calendar"></div></div></div></div>',
    apiClient: { getItems: async () => ({ Items: [{ Id: 'item-1', BackdropImageTags: ['tag-1'] }] }),
      getImageUrl: (id, options) => `http://jellyfin.test/Items/${id}/Images/${options.type}?tag=${options.tag}` } });
  t.after(() => h.close());
  for (const name of [...WATCHER_MODULES, 'enhanced/native-tabs.js']) h.load(name);
  const background = h.document.querySelector('.backgroundContainer');
  const borrowed = () => h.document.querySelector('.backdropContainer .je-backdrop');
  const shown = () => !!borrowed() && background.classList.contains('withBackdrop');
  await until(shown, 'Home with a JE page shown borrows a backdrop');
  /** Leaves Home for a details page; jellyfin-web keeps Home in the document, hidden. */
  const leaveHome = async () => {
    h.window.location.hash = '#/details?id=1';
    await until(() => !borrowed() && !background.classList.contains('withBackdrop'), 'leaving Home gives the backdrop back');
    h.document.getElementById('indexPage').classList.add('hide');
    h.document.querySelector('.mainAnimatedPages').appendChild(h.document.createElement('div'));
    await paints(h);
  };
  const returnHome = async () => {
    h.document.getElementById('indexPage').classList.remove('hide');
    h.window.location.hash = '#/home';
    await until(shown, 'back on Home it is borrowed again');
  };
  return { ...h, borrowed, shown, leaveHome, returnHome };
}

test('the backdrop borrowed for a JE page on Home goes when Home is left and comes back with Home', async t => {
  const h = await bootBackdrop(t);
  assert.match(h.borrowed().style.backgroundImage, /Items\/item-1\/Images\/Backdrop\?tag=tag-1/);
  await h.leaveHome();
  assert.equal(h.borrowed(), null);
  await h.returnHome();
  assert.equal(h.document.querySelectorAll('.je-backdrop').length, 1);
});

test("Jellyfin's own backdrop, left from Home, is behind the borrowed one on a JE page and has its z-index back off it", async t => {
  const h = await bootBackdrop(t), native = Object.assign(h.document.createElement('div'), { className: 'backdropImage displayingBackdropImage' });
  native.style.zIndex = '1';
  h.document.querySelector('.backdropContainer').prepend(native);
  await until(() => native.style.zIndex === 'auto', 'as low as ours on a JE page');
  assert.ok(native.compareDocumentPosition(h.borrowed()) & h.window.Node.DOCUMENT_POSITION_FOLLOWING, 'ours comes after it, so it paints on top');
  h.window.location.hash = '#/details?id=1';
  await until(() => !h.borrowed() && native.style.zIndex === '1', 'its own z-index is back');
});

test('off Home, a DOM change does not look for a JE page on the hidden Home page', async t => {
  const h = await bootBackdrop(t);
  const queries = countQueries(h, 'querySelector');
  const pageQueries = () => queries.matching(selector => selector.includes('#indexPage'));
  await h.leaveHome();
  assert.equal(pageQueries(), 0);
  await h.returnHome();
  assert.ok(pageQueries() >= 1, 'on Home it still does');
});
