import test from 'node:test';
import assert from 'node:assert/strict';
import { createHarness, jsonResponse, plain } from '../../helpers/harness.mjs';
import { liveFixture } from '../../helpers/live.mjs';

const MOVIE = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const MOVIE2 = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
const SERIES = 'cccccccccccccccccccccccccccccccc';
const SEASON = 'eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee';
const EPISODE = 'dddddddddddddddddddddddddddddddd';
const BOXSET = 'ffffffffffffffffffffffffffffffff';

/** A Jellyfin 12 card with its ⋮ button. */
const card = (id, type) => `<div class="card" data-id="${id}"${type ? ` data-type="${type}"` : ''}><div class="cardBox"><button is="paper-icon-button-light" data-action="menu" class="cardOverlayButton">⋮</button><div class="cardText">t</div></div></div>`;

/**
 * The arr Search rows over the real UI kit, DOM observer and API client, with fetch faked
 * (`routes` by path after /JellyfinEnhanced) and the admin flag and loader stubbed.
 */
function setup(t, { config = {}, admin = true, html = '', url, routes = {}, dialogs = true, live } = {}) {
  const requests = [];
  const auth = { user: 'user-a' };
  const ensured = [];
  const opened = [];
  const itemLookups = [];
  const state = { admin };
  const h = createHarness({
    html: html + '<div id="sheets"></div>',
    url,
    JE: {
      pluginConfig: { ArrSearchEnabled: true, ArrSearchManageEnabled: true, ToastDuration: 1500, RadarrInstances: [{ Name: 'movies', Url: 'http://r', Enabled: true }], SonarrInstances: [{ Name: 'tv', Url: 'http://s', Enabled: true }], ...config },
      live: live?.live,
      t: (key, params) => params ? `${key}:${Object.values(params).join('|')}` : key,
      helpers: {
        isAdmin: () => state.admin,
        getItemCached: async (id) => { itemLookups.push(id); return { Id: id, Type: 'Movie' }; },
      },
      loader: {
        ensure: async (ids) => {
          ensured.push(ids);
          const P = h.JE.internals.arrSearch;
          if (dialogs) {
            P.openInteractive = (itemId, opener) => opened.push(['interactive', itemId, opener]);
            P.openManage = (itemId, opener) => opened.push(['manage', itemId, opener]);
          }
        },
      },
    },
    apiClient: { getCurrentUserId: () => auth.user },
    fetch: async (u, init = {}) => {
      const parsed = new URL(u);
      const path = parsed.pathname.replace(/^\/JellyfinEnhanced/, '');
      requests.push({ path, method: init.method || 'GET', body: init.body ? JSON.parse(init.body) : null });
      const route = routes[path];
      if (route === undefined) return jsonResponse({ error: 'no route' }, 404);
      const value = typeof route === 'function' ? await route() : route;
      return value instanceof Response ? value : jsonResponse(value);
    },
  });
  t.after(() => h.close());
  for (const file of ['enhanced/config.js', 'core/navigation.js', 'core/session.js', 'core/lifecycle.js', 'core/ui-kit.js', 'core/dom-observer.js', 'core/api-client.js', 'enhanced/homeremoval/features-remove-home.js', 'arr/search/arr-search-core.js', 'arr/search/arr-search-menu.js']) h.load(file);
  const settle = async (n = 6) => { for (let i = 0; i < n; i++) await new Promise(resolve => setTimeout(resolve, 0)); };
  const frame = () => new Promise(resolve => h.window.requestAnimationFrame(() => resolve()));
  const $ = sel => h.document.querySelector(sel);
  const $$ = sel => Array.from(h.document.querySelectorAll(sel));
  const click = (el, init = {}) => el.dispatchEvent(new h.window.MouseEvent('click', { bubbles: true, cancelable: true, ...init }));
  const sheetHtml = rows => `<div class="actionSheetContent"><div class="actionSheetScroller scrollY">${rows.map(id => `<button is="emby-button" type="button" class="listItem listItem-button actionSheetMenuItem" data-id="${id}"><span class="actionsheetMenuItemIcon material-icons add"></span><div class="listItemBody actionsheetListItemBody"><div class="listItemBodyText actionSheetItemText">${id}</div></div></button>`).join('')}</div></div>`;
  const openSheet = rows => {
    const sheet = h.document.createElement('div');
    sheet.className = 'dialog actionSheet';
    sheet.innerHTML = sheetHtml(rows);
    $('#sheets').appendChild(sheet);
    return sheet;
  };
  /** Rebuild the native rows of an existing sheet in place (jellyfin-web reusing the scroller). */
  const refill = (sheet, rows) => {
    const scroller = sheet.querySelector('.actionSheetScroller');
    for (const el of Array.from(scroller.querySelectorAll('.actionSheetMenuItem:not([data-id^="je-arr-"])'))) el.remove();
    scroller.insertAdjacentHTML('beforeend', sheetHtml(rows).replace(/^.*?scrollY">/, '').replace(/<\/div><\/div>$/, ''));
  };
  const closeSheets = () => { for (const el of $$('.actionSheet')) el.remove(); };
  /** Press a card's ⋮, open Jellyfin's sheet and let the rows arrive. */
  const open = async (id, rows = ['addtocollection', 'share']) => {
    click($(`.card[data-id="${id}"] [data-action="menu"]`));
    const sheet = openSheet(rows);
    await frame();
    await settle();
    return sheet;
  };
  const rowIds = () => $$('.actionSheetScroller [data-id^="je-arr-"]').map(el => el.dataset.id);
  const labels = () => $$('.actionSheetScroller [data-id^="je-arr-"] .actionSheetItemText').map(el => el.textContent);
  const shown = [], toast = h.JE.toast;
  h.JE.toast = (...args) => { const el = toast(...args); if (el) shown.push(el); return el; };
  /** In the order they came up (one that tells of a failure lies elsewhere in the page). */
  const toasts = () => shown.filter(el => el.isConnected).map(el => el.innerHTML);
  const switchUser = () => { auth.user += '-next'; h.JE.session.checkNow('test'); };
  return { ...h, requests, ensured, opened, itemLookups, state, settle, frame, $, $$, click, openSheet, refill, closeSheets, open, rowIds, labels, toasts, switchUser };
}

test('an administrator gets Search, Interactive Search and Manage on a movie, in that order before Share, without asking the server', async t => {
  const h = setup(t, { html: card(MOVIE, 'Movie') });
  await h.open(MOVIE, ['addtocollection', 'share']);
  assert.deepEqual(h.rowIds(), ['je-arr-search', 'je-arr-interactive', 'je-arr-manage']);
  assert.deepEqual(h.labels(), ['arr_search_action_search:Radarr', 'arr_search_action_interactive', 'arr_search_action_manage:Radarr']);
  assert.equal(h.$('[data-id="je-arr-manage"]').nextElementSibling.dataset.id, 'share');
  assert.ok(h.$$('[data-id^="je-arr-"]').every(row => row.dataset.jeItemId === MOVIE));
  assert.deepEqual(h.$$('[data-id^="je-arr-"] .material-icons').map(el => el.className.split(' ').at(-1)), ['search', 'travel_explore', 'dns']);
  assert.deepEqual(h.requests, [], 'gating is synchronous');
});

test('series get no Interactive Search; seasons and episodes get all three, for Sonarr', async t => {
  const h = setup(t, { html: card(SERIES, 'Series') + card(SEASON, 'Season') + card(EPISODE, 'Episode') });
  await h.open(SERIES);
  assert.deepEqual(h.rowIds(), ['je-arr-search', 'je-arr-manage']);
  assert.deepEqual(h.labels(), ['arr_search_action_search:Sonarr', 'arr_search_action_manage:Sonarr']);
  h.closeSheets();
  await h.open(SEASON);
  assert.deepEqual(h.rowIds(), ['je-arr-search', 'je-arr-interactive', 'je-arr-manage']);
  h.closeSheets();
  await h.open(EPISODE);
  assert.deepEqual(h.rowIds(), ['je-arr-search', 'je-arr-interactive', 'je-arr-manage']);
});

test('Manage off leaves two rows; Search off, a non-administrator or no usable instance leave none and ask nothing', async t => {
  const h1 = setup(t, { config: { ArrSearchManageEnabled: false }, html: card(MOVIE, 'Movie') });
  await h1.open(MOVIE);
  assert.deepEqual(h1.rowIds(), ['je-arr-search', 'je-arr-interactive']);

  const cases = [
    { config: { ArrSearchEnabled: false } },
    { admin: false },
    { config: { RadarrInstances: [] } },
    { config: { RadarrInstances: [{ Name: 'movies', Url: 'http://r', Enabled: false }] } },
    { config: { RadarrInstances: [{ Name: 'movies', Url: '   ', Enabled: true }] } },
  ];
  for (const options of cases) {
    const h = setup(t, { ...options, html: card(MOVIE, 'Movie') });
    await h.open(MOVIE);
    assert.deepEqual(h.rowIds(), [], JSON.stringify(options));
    assert.deepEqual(h.requests, []);
  }
});

test('other item types, other menus and the multi-select sheet get nothing', async t => {
  const h = setup(t, { html: card(BOXSET, 'BoxSet') + card(MOVIE2) + card(MOVIE, 'Movie') });
  await h.open(BOXSET);
  assert.deepEqual(h.rowIds(), []);
  h.closeSheets();
  await h.open(MOVIE2);
  assert.deepEqual(h.rowIds(), [], 'no type');
  h.closeSheets();
  await h.open(MOVIE, ['sort-name', 'sort-date']);
  assert.deepEqual(h.rowIds(), [], 'a sort menu is not an item menu');
  h.closeSheets();
  await h.open(MOVIE, ['selectall', 'addtocollection', 'refresh']);
  assert.deepEqual(h.rowIds(), [], 'the multi-select sheet is not an item menu');
});

test('the detail page ⋮ looks the type up (administrators only) and gets the rows', async t => {
  const html = `<div id="itemDetailPage"><button class="btnMoreCommands">⋮</button></div>`;
  const url = `http://jellyfin.test/web/index.html#!/details?id=${MOVIE}&serverId=s`;
  const h = setup(t, { html, url });
  h.click(h.$('.btnMoreCommands'));
  h.openSheet(['play', 'share']);
  await h.frame();
  await h.settle();
  assert.deepEqual(h.rowIds(), ['je-arr-search', 'je-arr-interactive', 'je-arr-manage']);
  assert.deepEqual(h.itemLookups, [MOVIE]);

  const n = setup(t, { html, url, admin: false });
  n.click(n.$('.btnMoreCommands'));
  n.openSheet(['play', 'share']);
  await n.frame();
  await n.settle();
  assert.deepEqual(n.rowIds(), []);
  assert.deepEqual(n.itemLookups, [], 'a non-administrator never looks the item up');
});

test('a keyboard-opened ⋮, a right-click and a TV remote\'s menu command capture the item too (U7)', async t => {
  const h = setup(t, { html: card(MOVIE, 'Movie') + card(SERIES, 'Series') });
  h.click(h.$(`.card[data-id="${MOVIE}"] [data-action="menu"]`), { detail: 0 });
  h.openSheet(['addtocollection', 'share']);
  await h.frame();
  await h.settle();
  assert.deepEqual(h.rowIds(), ['je-arr-search', 'je-arr-interactive', 'je-arr-manage']);
  h.closeSheets();

  h.$(`.card[data-id="${SERIES}"] .cardText`).dispatchEvent(new h.window.MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
  h.openSheet(['addtocollection', 'share']);
  await h.frame();
  await h.settle();
  assert.deepEqual(h.$$('[data-id^="je-arr-"]').map(r => r.dataset.jeItemId), [SERIES, SERIES]);
  h.closeSheets();

  h.$(`.card[data-id="${MOVIE}"]`).dispatchEvent(new h.window.CustomEvent('command', { bubbles: true, detail: { command: 'play' } }));
  h.openSheet(['addtocollection', 'share']);
  await h.frame();
  await h.settle();
  assert.deepEqual(h.rowIds(), [], 'another command captures nothing');
  h.closeSheets();
  h.$(`.card[data-id="${MOVIE}"]`).dispatchEvent(new h.window.CustomEvent('command', { bubbles: true, detail: { command: 'menu' } }));
  h.openSheet(['addtocollection', 'share']);
  await h.frame();
  await h.settle();
  assert.deepEqual(h.$$('[data-id^="je-arr-"]').map(r => r.dataset.jeItemId), [MOVIE, MOVIE, MOVIE]);
});

test('a poster that was held puts no row into the menu of the song that is playing', async t => {
  for (const [press, rows] of [['.btnToggleContextMenu', []], [`.card[data-id="${MOVIE}"]`, ['je-arr-search', 'je-arr-interactive', 'je-arr-manage']]]) {
    const h = setup(t, { html: `${card(MOVIE, 'Movie')}<button class="btnToggleContextMenu"></button>` });
    h.$(`.card[data-id="${MOVIE}"]`).dispatchEvent(new h.window.MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    h.click(h.$(press));
    h.openSheet(['shuffle', 'instantmix', 'addtoplaylist', 'share']);
    await h.frame();
    await h.settle();
    assert.deepEqual(h.rowIds(), rows, press);
  }
});

// Held or right-clicked, the ⋮ of a film's page brings no menu; pressed, it or a poster's may still wait for the server.
for (const [type, press] of [['contextmenu', '#itemDetailPage .btnMoreCommands'], ['click', '#itemDetailPage .btnMoreCommands'], ['click', '.card [data-action="menu"]']]) test(`a film's ⋮ whose menu never came puts no row into the menu of the song that is playing (${type} on ${press})`, async t => {
  for (const song of [false, true]) {
    const h = setup(t, { html: `<div id="itemDetailPage"><button class="btnMoreCommands">⋮</button></div>${card(MOVIE, 'Movie')}<button class="btnToggleContextMenu"></button>`, url: `http://jellyfin.test/web/index.html#!/details?id=${MOVIE}&serverId=s` });
    h.$(press).dispatchEvent(new h.window.MouseEvent(type, { bubbles: true, cancelable: true }));
    if (song) h.click(h.$('.btnToggleContextMenu'));
    h.openSheet(['shuffle', 'instantmix', 'addtoplaylist', 'share']);
    await h.frame();
    await h.settle();
    assert.deepEqual(h.rowIds(), song ? [] : ['je-arr-search', 'je-arr-interactive', 'je-arr-manage']);
  }
});

for (const [what, secondIsRead, menus] of [
  ['both titles are read: either menu can come first', true, [[], [], [MOVIE2]]],
  ['the second title is still being read: the first menu is the first title\'s', false, [[], [MOVIE2], [MOVIE2]]],
]) test(`two ⋮ pressed before a menu came: Search never stands in the menu of the other title (${what})`, async t => {
  const h = setup(t, { html: card(MOVIE, 'Movie') + card(MOVIE2, 'Movie') });
  let answer = () => {};
  const late = new Promise(resolve => { answer = resolve; });
  h.window.ApiClient.getItem = (user, id) => (secondIsRead || id === MOVIE ? Promise.resolve({}) : late);
  // Jellyfin's own part of a card's ⋮: it reads the title in the press, and its menu comes once that is answered.
  for (const button of h.$$('.card [data-action="menu"]')) button.addEventListener('click', () => { h.window.ApiClient.getItem('me', button.closest('.card').dataset.id); });
  const press = async id => { h.click(h.$(`.card[data-id="${id}"] [data-action="menu"]`)); await h.settle(); };
  await press(MOVIE);
  await press(MOVIE2);
  for (const [i, titles] of menus.entries()) {
    h.closeSheets();
    if (i === 2) await press(MOVIE2);
    h.openSheet(['addtocollection', 'share']);
    await h.frame();
    await h.settle();
    assert.deepEqual([...new Set(h.$$('[data-id^="je-arr-"]').map(row => row.dataset.jeItemId))], titles, `menu ${i + 1}`);
    answer({});
    await h.settle();
  }
});

/**
 * Jellyfin's own part of a press on a card: it reads the title in the press, and its menu comes once that is answered. A
 * right-click becomes a remote's menu command on the card, but on a computer with a touch screen it begins a selection.
 */
function jellyfinReads(h, { read = () => Promise.resolve({}), touchScreen = false } = {}) {
  h.window.ApiClient.getItem = (user, id) => read(id);
  for (const poster of h.$$('.card')) {
    const reads = () => { h.window.ApiClient.getItem('me', poster.dataset.id); };
    poster.querySelector('[data-action="menu"]').addEventListener('click', () => { if (!poster.classList.contains('chosen')) reads(); });
    poster.addEventListener('command', reads);
    if (!touchScreen) poster.addEventListener('contextmenu', () => { poster.dispatchEvent(new h.window.CustomEvent('command', { bubbles: true, detail: { command: 'menu' } })); });
  }
  return {
    dots: async id => { h.click(h.$(`.card[data-id="${id}"] [data-action="menu"]`)); await h.settle(); },
    rightClick: async id => { h.$(`.card[data-id="${id}"]`).dispatchEvent(new h.window.MouseEvent('contextmenu', { bubbles: true, cancelable: true })); await h.settle(); },
    /** Jellyfin's menus come, several in one moment: whose rows they have. */
    menu: async (several = 1) => {
      h.closeSheets();
      for (let i = 0; i < several; i++) h.openSheet(['addtocollection', 'share']);
      await h.frame();
      await h.settle();
      return [...new Set(h.$$('[data-id^="je-arr-"]').map(row => row.dataset.jeItemId))];
    },
  };
}

test('a right-click that brings no menu, on a computer with a touch screen, keeps the rows from no other title', async t => {
  const h = setup(t, { html: card(MOVIE, 'Movie') + card(MOVIE2, 'Movie') }), touch = jellyfinReads(h, { touchScreen: true });
  await touch.rightClick(MOVIE);
  await touch.dots(MOVIE2);
  assert.deepEqual(await touch.menu(), [MOVIE2]);
});

test('a ⋮ that only chooses its poster, while others are chosen, keeps the rows from no other title', async t => {
  // (The keyboard still reaches it.)
  const h = setup(t, { html: card(MOVIE, 'Movie') + card(MOVIE2, 'Movie') }), keys = jellyfinReads(h), poster = h.$(`.card[data-id="${MOVIE}"]`), box = poster.firstElementChild;
  const inside = box.innerHTML;
  box.insertAdjacentHTML('beforeend', '<div class="itemSelectionPanel"></div>');
  poster.classList.add('chosen');
  await keys.dots(MOVIE);
  box.innerHTML = inside;
  await keys.dots(MOVIE2);
  assert.deepEqual(await keys.menu(), [MOVIE2]);
});

for (const [what, several] of [['the other menu never came', 1], ['both came in one moment', 2]]) test(`after a menu that could be either of two titles', opening it again brings the rows (${what})`, async t => {
  const h = setup(t, { html: card(MOVIE, 'Movie') + card(MOVIE2, 'Movie') }), jellyfin = jellyfinReads(h);
  await jellyfin.dots(MOVIE);
  await jellyfin.dots(MOVIE2);
  assert.deepEqual(await jellyfin.menu(several), [], 'either can come first');
  for (const again of [MOVIE2, MOVIE2, MOVIE]) {
    await jellyfin.dots(again);
    assert.deepEqual(await jellyfin.menu(), [again], 'opened again');
  }
});

for (const [what, poster, twice = false] of [
  ['a title that JE reads too, faster than Jellyfin', card(MOVIE, 'Movie'), true],
  ['a title on the page of a playlist, for which Jellyfin asks once more', card(MOVIE, 'Movie').replace('<div ', '<div data-playlistid="p" ')],
  ['a playlist, for which it does so too', card(MOVIE, 'Playlist')],
]) test(`a menu that can still be on its way gets no rows of the title pressed after it (${what})`, async t => {
  const h = setup(t, { html: poster + card(MOVIE2, 'Movie') + card(SERIES, 'Series') });
  let answer = () => {}, reads = 0;
  const late = new Promise(resolve => { answer = resolve; });
  const jellyfin = jellyfinReads(h, { read: id => (twice && id === MOVIE && !reads++ ? late : Promise.resolve({})) });
  if (twice) h.$(`.card[data-id="${MOVIE}"] [data-action="menu"]`).addEventListener('click', () => { h.window.ApiClient.getItem('me', MOVIE); });
  await jellyfin.dots(SERIES);
  assert.deepEqual(await jellyfin.menu(), [SERIES], 'the first menu of the page');
  await jellyfin.dots(MOVIE);
  await jellyfin.dots(MOVIE2);
  assert.deepEqual(await jellyfin.menu(), [], 'either can come first');
  answer({});
  assert.deepEqual(await jellyfin.menu(), [], 'and the other one is still to come');
});

// Jellyfin reads the title of a page in the press on its own ⋮ too, and then asks who is signed in before the menu comes.
for (const [what, answer, menus] of [
  ['could not be read', () => Promise.reject(new Error('HTTP 500')), [[SEASON], [SEASON]]],
  ['is still being read', () => new Promise(() => {}), [[SEASON], [SEASON]]],
  ['was read: its menu can come before the season\'s, or after it', () => Promise.resolve({}), [[], []]],
]) test(`the ⋮ of a series' own page, then the one of a season on it (the series ${what})`, async t => {
  const h = setup(t, { html: `<div id="itemDetailPage"><button class="btnMoreCommands">⋮</button>${card(SEASON, 'Season')}</div>`, url: detailUrl(SERIES) });
  const jellyfin = jellyfinReads(h, { read: id => (id === SERIES ? answer() : Promise.resolve({})) }), more = h.$('.btnMoreCommands');
  more.addEventListener('click', () => { h.window.ApiClient.getItem('me', SERIES).catch(() => {}); });
  h.click(more);
  await h.settle();
  const seen = [];
  for (let i = 0; i < 2; i++) {
    await jellyfin.dots(SEASON);
    seen.push(await jellyfin.menu());
  }
  assert.deepEqual(seen, menus);
});

test('a right-click that brings a menu counts as a press on a ⋮: another title\'s first menu gets no rows', async t => {
  const h = setup(t, { html: card(MOVIE, 'Movie') + card(MOVIE2, 'Movie') }), jellyfin = jellyfinReads(h);
  await jellyfin.rightClick(MOVIE);
  await jellyfin.dots(MOVIE2);
  assert.deepEqual([await jellyfin.menu(), await jellyfin.menu()], [[], []]);
  await jellyfin.rightClick(MOVIE);
  assert.deepEqual(await jellyfin.menu(), [MOVIE]);
});

test('another part of JE that reads the title around the press, slower than Jellyfin does, keeps the rows from no menu', async t => {
  for (const when of ['in the press', 'in a task of its own right after it']) {
    const h = setup(t, { html: card(MOVIE, 'Movie') + card(MOVIE2, 'Movie') }), [first, second] = h.$$('.card [data-action="menu"]');
    let answered = true;
    const slow = () => { answered = false; h.window.ApiClient.getItem('me', MOVIE); answered = true; };
    h.window.ApiClient.getItem = () => (answered ? Promise.resolve({}) : new Promise(() => {}));
    first.addEventListener('click', () => { h.window.ApiClient.getItem('me', MOVIE); });
    // As the details page is read ahead, from the pointer going down.
    if (when === 'in the press') first.addEventListener('click', slow); else h.window.setTimeout(slow, 0);
    for (const [button, id] of [[first, MOVIE], [second, MOVIE2]]) {
      h.click(button);
      await h.settle();
      h.closeSheets();
      h.openSheet(['addtocollection', 'share']);
      await h.frame();
      await h.settle();
      assert.deepEqual(h.$$('[data-id^="je-arr-"]').map(row => row.dataset.jeItemId), [id, id, id], when);
    }
  }
});

test('a menu that comes over another page, or from the ⋮ of a title that is leaving the screen, gets no rows', async t => {
  const page = shown => `<div id="itemDetailPage"><button class="btnMoreCommands">⋮</button><button class="btnPlaystate" data-id="${shown}" data-type="Movie"></button></div>`;
  for (const [what, html, pressed, next, rows] of [
    ['another page is open by then', card(MOVIE, 'Movie'), '.card [data-action="menu"]', MOVIE, 0],
    ['the address is ahead of the page', page(MOVIE), '.btnMoreCommands', null, 0],
    ['the page is the one of the address', page(MOVIE2), '.btnMoreCommands', null, 3],
  ]) {
    const h = setup(t, { html, url: detailUrl(MOVIE2) });
    h.click(h.$(pressed));
    if (next) h.window.history.pushState({}, '', `#!/details?id=${next}`);
    h.openSheet(['play', 'share']);
    await h.frame();
    await h.settle();
    assert.equal(h.rowIds().length, rows, what);
  }
});

test('a sheet that opens more than five seconds after the ⋮ press gets nothing', async t => {
  const h = setup(t, { html: card(MOVIE, 'Movie') });
  const realNow = h.window.Date.now.bind(h.window.Date);
  h.click(h.$(`.card[data-id="${MOVIE}"] [data-action="menu"]`));
  h.window.Date.now = () => realNow() + 5001;
  h.openSheet(['addtocollection', 'share']);
  await h.frame();
  await h.settle();
  assert.deepEqual(h.rowIds(), []);
});

test('a reused sheet: A → B swaps the rows, the same item twice adds none, C (unsupported) clears them, a dropped row never acts on A (A3)', async t => {
  const h = setup(t, { html: card(MOVIE, 'Movie') + card(MOVIE2, 'Movie') + card(BOXSET, 'BoxSet'), routes: { '/arr/search/auto': { dispatched: [{ instanceName: 'movies' }], errors: [] } } });
  const sheet = await h.open(MOVIE);
  const rowA = h.$('[data-id="je-arr-search"]');
  assert.equal(rowA.dataset.jeItemId, MOVIE);

  h.click(h.$(`.card[data-id="${MOVIE2}"] [data-action="menu"]`));
  h.refill(sheet, ['addtocollection', 'share']);
  await h.frame();
  await h.settle();
  assert.deepEqual(h.$$('[data-id^="je-arr-"]').map(r => r.dataset.jeItemId), [MOVIE2, MOVIE2, MOVIE2]);
  assert.equal(rowA.isConnected, false);

  h.click(h.$(`.card[data-id="${MOVIE2}"] [data-action="menu"]`));
  h.refill(sheet, ['addtocollection', 'share']);
  await h.frame();
  await h.settle();
  assert.equal(h.rowIds().length, 3, 'no duplicates for the same item');

  // A row of A that a stale reference still holds does nothing.
  h.click(rowA);
  await h.settle();
  assert.deepEqual(h.requests, []);
  // B's own row acts on B.
  h.click(h.$('[data-id="je-arr-search"]'));
  await h.settle();
  assert.deepEqual(h.requests.map(r => r.body), [{ itemId: MOVIE2, instanceName: null }]);

  h.click(h.$(`.card[data-id="${BOXSET}"] [data-action="menu"]`));
  h.refill(sheet, ['addtocollection', 'share']);
  await h.frame();
  await h.settle();
  assert.deepEqual(h.rowIds(), [], 'an unsupported item clears the previous rows');

  // The reused scroller turning into a multi-select sheet is cleared without a fresh press.
  h.click(h.$(`.card[data-id="${MOVIE}"] [data-action="menu"]`));
  h.refill(sheet, ['addtocollection', 'share']);
  await h.frame();
  await h.settle();
  assert.equal(h.rowIds().length, 3);
  h.refill(sheet, ['selectall', 'addtocollection']);
  await h.frame();
  await h.settle();
  assert.deepEqual(h.rowIds(), []);
});

test('with Maintainerr and Media Tags rows in the sheet, the arr rows come first', async t => {
  const h = setup(t, { html: card(MOVIE, 'Movie') });
  await h.open(MOVIE, ['addtocollection', 'je-maintainerr-mark', 'je-media-tags', 'share']);
  const ids = h.$$('.actionSheetScroller [data-id]').map(el => el.dataset.id);
  assert.deepEqual(ids, ['addtocollection', 'je-arr-search', 'je-arr-interactive', 'je-arr-manage', 'je-maintainerr-mark', 'je-media-tags', 'share']);
});

test('Search waits for the sheet to close, posts once to every tracking instance and toasts the outcome, escaped', async t => {
  let answer = () => ({ dispatched: [{ instanceName: 'a' }, { instanceName: 'b' }], errors: [] });
  const h = setup(t, { html: card(MOVIE, 'Movie'), routes: { '/arr/search/auto': () => answer() } });
  const search = async () => {
    h.closeSheets();
    await h.open(MOVIE);
    h.click(h.$('[data-id="je-arr-search"]'));
    assert.equal(h.requests.length, h.requests.filter(r => r.path === '/arr/search/auto').length);
    await h.settle(10);
  };
  await h.open(MOVIE);
  h.click(h.$('[data-id="je-arr-search"]'));
  assert.deepEqual(h.requests, [], 'nothing before the sheet has closed');
  await h.settle(10);
  assert.deepEqual(h.requests, [{ path: '/arr/search/auto', method: 'POST', body: { itemId: MOVIE, instanceName: null } }]);
  assert.deepEqual(h.toasts(), ['arr_search_started:2']);

  h.JE.pluginConfig.DownloadsPageEnabled = true;
  await search();
  assert.equal(h.toasts().at(-1), 'arr_search_started_downloads:2');

  answer = () => ({ dispatched: [], errors: [{ instanceName: 'movies', reason: '<b>timeout</b>' }] });
  await search();
  assert.equal(h.toasts().at(-1), 'arr_search_none_started: movies: &lt;b&gt;timeout&lt;/b&gt;');

  answer = () => ({ dispatched: [], errors: [] });
  await search();
  assert.equal(h.toasts().at(-1), 'arr_search_not_tracked');

  answer = () => jsonResponse({}, 403);
  await search();
  assert.equal(h.toasts().at(-1), 'arr_search_error_forbidden');
  assert.equal(h.requests.filter(r => r.path === '/arr/search/auto').length, 5);
});

test('Interactive Search and Manage load the dialogs once per click, then open them for the item with the ⋮ as opener', async t => {
  const h = setup(t, { html: card(MOVIE, 'Movie') });
  await h.open(MOVIE);
  h.click(h.$('[data-id="je-arr-manage"]'));
  await h.settle();
  assert.deepEqual(plain(h.ensured), [['arr-search-dialogs']]);
  assert.equal(h.opened.length, 1);
  assert.equal(h.opened[0][0], 'manage');
  assert.equal(h.opened[0][1], MOVIE);
  assert.equal(h.opened[0][2], h.$(`.card[data-id="${MOVIE}"] [data-action="menu"]`));

  h.closeSheets();
  await h.open(MOVIE);
  h.click(h.$('[data-id="je-arr-interactive"]'));
  await h.settle();
  assert.deepEqual(h.opened.map(o => o[0]), ['manage', 'interactive']);

  // The public wrappers check the gates too.
  h.state.admin = false;
  assert.equal(await h.JE.arrSearch.openManage(MOVIE), false);
  assert.equal(h.opened.length, 2);
  assert.deepEqual(plain(Object.keys(h.JE.arrSearch).sort()), ['ROWS', 'inject', 'openInteractive', 'openManage', 'runAutoSearch']);
});

test('a Manage or Interactive click whose dialogs are still loading is dropped by a navigation, a newer ⋮ press or a Home tab switch (R1 S3, S7)', async t => {
  const h = setup(t, { html: card(MOVIE, 'Movie') + card(MOVIE2, 'Movie') });
  const ensure = h.JE.loader.ensure;
  let release = null;
  h.JE.loader.ensure = async (ids) => { await new Promise(resolve => { release = resolve; }); await ensure(ids); };
  const pick = async (row) => {
    release = null;
    await h.open(MOVIE);
    h.click(h.$(`[data-id="${row}"]`));
    h.closeSheets();
    await h.settle();
    assert.equal(typeof release, 'function', 'the dialogs are loading');
  };

  // Manage for A, then the user goes to B's page while the dialogs load.
  await pick('je-arr-manage');
  h.window.history.pushState({}, '', `#!/details?id=${MOVIE2}`);
  release();
  await h.settle();
  assert.deepEqual(h.opened, [], 'no Manage for A over B\'s page');

  // Interactive for A, then the ⋮ of another card is pressed while they load.
  h.window.history.pushState({}, '', '#!/home');
  await pick('je-arr-interactive');
  await h.open(MOVIE2);
  release();
  await h.settle();
  assert.deepEqual(h.opened, [], 'a newer ⋮ press cancels it');
  h.closeSheets();

  // S7: Manage or Interactive for A, then a Home tab switch (Favorites) while they load. jellyfin-web's emby-tabs
  // dispatches a non-bubbling beforetabchange on the tab strip, and a clicked tab leaves the address alone.
  const tabs = h.document.body.appendChild(h.document.createElement('div'));
  tabs.className = 'emby-tabs';
  for (const row of ['je-arr-interactive', 'je-arr-manage']) {
    await pick(row);
    tabs.dispatchEvent(new h.window.CustomEvent('beforetabchange', { detail: { selectedTabIndex: 1, previousIndex: 0 } }));
    release();
    await h.settle();
    assert.deepEqual(h.opened, [], `a tab switch cancels ${row}`);
  }

  // Left alone, it opens for A.
  await pick('je-arr-manage');
  release();
  await h.settle();
  assert.deepEqual(h.opened.map(o => [o[0], o[1]]), [['manage', MOVIE]]);
});

test('Search on an instance that did not answer in time says it may have started, escaped, not that it failed (contract 1)', async t => {
  let answer = { dispatched: [], errors: [{ instanceName: '<b>movies</b>', reason: 'no answer', outcomeUnknown: true }] };
  const h = setup(t, { html: card(MOVIE, 'Movie'), routes: { '/arr/search/auto': () => answer } });
  await h.open(MOVIE);
  h.click(h.$('[data-id="je-arr-search"]'));
  await h.settle(10);
  assert.deepEqual(h.toasts(), ['arr_search_outcome_unknown_on:&lt;b&gt;movies&lt;/b&gt;']);
  answer = jsonResponse({ error: 'No answer', outcomeUnknown: true }, 504);
  h.closeSheets();
  await h.open(MOVIE);
  h.click(h.$('[data-id="je-arr-search"]'));
  await h.settle(10);
  assert.equal(h.toasts().at(-1), 'arr_search_outcome_unknown');
  assert.equal(h.requests.filter(r => r.path === '/arr/search/auto').length, 2);
});

test('a user switch while the dialogs load opens nothing; a missing dialog reports an error', async t => {
  const h = setup(t, { html: card(MOVIE, 'Movie') });
  const ensure = h.JE.loader.ensure;
  h.JE.loader.ensure = async (ids) => { await ensure(ids); h.switchUser(); };
  await h.open(MOVIE);
  h.click(h.$('[data-id="je-arr-manage"]'));
  await h.settle();
  assert.equal(h.ensured.length, 1);
  assert.deepEqual(h.opened, []);

  const m = setup(t, { html: card(MOVIE, 'Movie'), dialogs: false });
  await m.open(MOVIE);
  m.click(m.$('[data-id="je-arr-interactive"]'));
  await m.settle();
  assert.deepEqual(m.toasts(), ['unknown_error']);
});

test('a user switch drops the captured item and closes an open dialog', async t => {
  const h = setup(t, { html: card(MOVIE, 'Movie') });
  h.click(h.$(`.card[data-id="${MOVIE}"] [data-action="menu"]`));
  const dialog = h.JE.internals.arrSearch.openDialog({ title: 'Manage' });
  h.switchUser();
  assert.equal(dialog.isActive(), false);
  assert.equal(h.$('.je-as-backdrop'), null);
  h.openSheet(['addtocollection', 'share']);
  await h.frame();
  await h.settle();
  assert.deepEqual(h.rowIds(), []);
  await new Promise(resolve => setTimeout(resolve, 30));
});

/** A detail page with its version selector (jellyfin-web's `.selectSource`) and ⋮. */
const detailPage = (options, { hidden = false } = {}) => `<div id="itemDetailPage" class="page${hidden ? ' hide' : ''}"><select class="selectSource">${options.map(([value, selected]) => `<option value="${value}"${selected ? ' selected' : ''}>v</option>`).join('')}</select><button class="btnMoreCommands">⋮</button></div>`;
const dashed = id => `${id.slice(0, 8)}-${id.slice(8, 12)}-${id.slice(12, 16)}-${id.slice(16, 20)}-${id.slice(20)}`;
const detailUrl = id => `http://jellyfin.test/web/index.html#!/details?id=${id}&serverId=s`;

test('the detail page ⋮ acts on the version selected in its own page\'s version selector, as jellyfin-web\'s More menu does (r4 S2)', async t => {
  // A cached detail page of another item is still in the document; the ⋮ pressed is the visible page's.
  const html = detailPage([[BOXSET, true]], { hidden: true }) + detailPage([[MOVIE, false], [dashed(MOVIE2), true]]);
  const h = setup(t, { html, url: detailUrl(MOVIE), routes: { '/arr/search/auto': { dispatched: [{ instanceName: 'movies' }], errors: [] } } });
  const press = async () => {
    h.closeSheets();
    h.click(h.$$('.btnMoreCommands')[1]);
    h.openSheet(['play', 'share']);
    await h.frame();
    await h.settle();
  };
  await press();
  assert.deepEqual(h.itemLookups, [MOVIE2], 'the type is the selected version\'s');
  assert.deepEqual(h.$$('[data-id^="je-arr-"]').map(r => r.dataset.jeItemId), [MOVIE2, MOVIE2, MOVIE2]);
  h.click(h.$('[data-id="je-arr-search"]'));
  await h.settle(10);
  assert.deepEqual(h.requests.map(r => r.body), [{ itemId: MOVIE2, instanceName: null }]);

  await press();
  h.click(h.$('[data-id="je-arr-manage"]'));
  await h.settle();
  assert.deepEqual(h.opened.map(o => [o[0], o[1]]), [['manage', MOVIE2]]);
});

test('a detail page that says the type of its title is not looked up: the rows are there in the first frame', async t => {
  const html = detailPage([[dashed(MOVIE), false], [dashed(MOVIE2), true]]).replace('<button class="btnMore', `<button class="btnPlaystate" data-id="${MOVIE}" data-type="Movie"></button><button class="btnMore`);
  const h = setup(t, { html, url: detailUrl(MOVIE) });
  h.click(h.$('.btnMoreCommands'));
  h.openSheet(['play', 'share']);
  await h.frame();
  for (let i = 0; i < 20; i++) await null;
  assert.deepEqual(h.$$('[data-id^="je-arr-"]').map(r => r.dataset.jeItemId), [MOVIE2, MOVIE2, MOVIE2]);
  assert.deepEqual(h.itemLookups, []);
});

test('without a selected version (no selector, an empty one, or the item\'s own single source) the detail page ⋮ acts on the route\'s item (r4 S2)', async t => {
  const pages = [
    `<div id="itemDetailPage"><button class="btnMoreCommands">⋮</button></div>`,
    `<div id="itemDetailPage"><select class="selectSource"></select><button class="btnMoreCommands">⋮</button></div>`,
    detailPage([[dashed(MOVIE), true]]),
  ];
  for (const html of pages) {
    const h = setup(t, { html, url: detailUrl(MOVIE) });
    h.click(h.$('.btnMoreCommands'));
    h.openSheet(['play', 'share']);
    await h.frame();
    await h.settle();
    assert.deepEqual(h.itemLookups, [MOVIE], html);
    assert.deepEqual(h.$$('[data-id^="je-arr-"]').map(r => r.dataset.jeItemId), [MOVIE, MOVIE, MOVIE], html);
  }
});

test('another version selected while the item or the dialogs load: no rows, and no dialog for the old version (r4 S2)', async t => {
  const html = detailPage([[MOVIE, false], [MOVIE2, true]]);
  const select = h => h.$('.selectSource');

  // The type lookup is still running when the admin picks another version.
  const a = setup(t, { html, url: detailUrl(MOVIE) });
  let releaseItem = null;
  const cached = a.JE.helpers.getItemCached;
  a.JE.helpers.getItemCached = async (id) => { await new Promise(resolve => { releaseItem = resolve; }); return cached(id); };
  a.click(a.$('.btnMoreCommands'));
  a.openSheet(['play', 'share']);
  await a.frame();
  await a.settle();
  assert.equal(typeof releaseItem, 'function', 'the item is loading');
  select(a).value = MOVIE;
  releaseItem();
  await a.settle();
  assert.deepEqual(a.rowIds(), [], 'no rows for a version no longer selected');

  // The dialogs are still loading when the admin picks another version.
  const b = setup(t, { html, url: detailUrl(MOVIE) });
  const ensure = b.JE.loader.ensure;
  let release = null;
  b.JE.loader.ensure = async (ids) => { await new Promise(resolve => { release = resolve; }); await ensure(ids); };
  b.click(b.$('.btnMoreCommands'));
  b.openSheet(['play', 'share']);
  await b.frame();
  await b.settle();
  assert.deepEqual(b.$$('[data-id^="je-arr-"]').map(r => r.dataset.jeItemId), [MOVIE2, MOVIE2, MOVIE2]);
  b.click(b.$('[data-id="je-arr-manage"]'));
  b.closeSheets();
  await b.settle();
  assert.equal(typeof release, 'function', 'the dialogs are loading');
  select(b).value = MOVIE;
  release();
  await b.settle();
  assert.deepEqual(b.opened, [], 'nothing opens for the version no longer selected');

  // Left alone, it opens for the selected version.
  select(b).value = MOVIE2;
  b.click(b.$('.btnMoreCommands'));
  b.openSheet(['play', 'share']);
  await b.frame();
  await b.settle();
  b.click(b.$('[data-id="je-arr-manage"]'));
  b.closeSheets();
  await b.settle();
  release();
  await b.settle();
  assert.deepEqual(b.opened.map(o => [o[0], o[1]]), [['manage', MOVIE2]]);
});

test('an administrator switches Manage or Search off or on: the rows of the open menu go, and the next menu has what is on', async t => {
  const live = liveFixture(), h = setup(t, { html: card(MOVIE, 'Movie'), live });
  const save = async values => { Object.assign(h.JE.pluginConfig, values); live.change({ config: Object.keys(values) }); await h.settle(); };
  await h.open(MOVIE);
  await save({ ArrSearchManageEnabled: false });
  assert.deepEqual(h.rowIds(), ['je-arr-search', 'je-arr-interactive']);
  await save({ ArrSearchEnabled: false });
  assert.deepEqual(h.rowIds(), []);
  h.closeSheets(); await h.open(MOVIE);
  assert.deepEqual(h.rowIds(), []);
  await save({ ArrSearchEnabled: true, ArrSearchManageEnabled: true });
  h.closeSheets(); await h.open(MOVIE);
  assert.deepEqual(h.rowIds(), ['je-arr-search', 'je-arr-interactive', 'je-arr-manage']);
  assert.deepEqual(h.requests, []);
});
test('a row about to be pressed asks ahead for its window; one the pointer only crosses, and Search, do not', async t => {
  const h = setup(t, { html: card(MOVIE, 'Movie') + card(MOVIE2, 'Movie'), routes: { '/arr/search/context': { kind: 'movie', service: 'radarr', name: 'A', hasIdentity: true, serviceConfigured: true, supportsInteractive: true, canManage: true, targets: [], addableInstances: [], errors: [], resolutionComplete: true }, '/arr/search/status': { items: [], errors: [], isComplete: true } } });
  const asked = () => h.requests.map(r => r.path.split('/').pop()).filter(path => path === 'context' || path === 'status');
  const send = (kind, type, clientX = 40, movementX = 0) => h.$(`[data-id="je-arr-${kind}"]`).dispatchEvent(Object.defineProperty(new h.window.MouseEvent(type, { clientX, clientY: 90 }), 'movementX', { value: movementX }));
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  await h.open(MOVIE);
  for (const kind of ['search', 'interactive', 'manage']) { send(kind, 'pointerenter'); send(kind, 'pointermove', 41); send(kind, 'pointerleave'); }
  send('search', 'pointerdown'); await wait(100);
  assert.deepEqual(asked(), []); assert.deepEqual(h.ensured, []);
  send('interactive', 'pointerenter'); send('interactive', 'pointermove'); await wait(100);
  assert.deepEqual(asked(), [], 'the menu opened under a pointer that nobody moves');
  send('interactive', 'pointermove', 41); await wait(100);
  assert.deepEqual(asked(), ['context']); assert.deepEqual(plain(h.ensured), [['arr-search-dialogs']]);
  send('manage', 'pointerdown'); await wait(20);
  assert.deepEqual(asked(), ['context', 'status'], 'the item is known already; the queue is not');
  h.closeSheets(); await h.open(MOVIE2);
  send('interactive', 'pointerenter'); send('interactive', 'pointermove', 40, 12); await wait(100);
  assert.equal(asked().length, 3, 'one movement brought the pointer there, and it rests');
  h.state.admin = false; send('manage', 'pointerdown'); await wait(20);
  assert.equal(asked().length, 3, 'the switches are asked at the press');
});
