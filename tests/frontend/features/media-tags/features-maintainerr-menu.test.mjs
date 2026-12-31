import test from 'node:test';
import assert from 'node:assert/strict';
import { createApiClient, createHarness } from '../../helpers/harness.mjs';
import { sharedWindow } from '../../helpers/shared-window.mjs';
import { rivalWindow } from '../../helpers/rival-window.mjs';
import { checkPhoneBack } from '../../helpers/window-keys.mjs';

const MOVIE = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const SERIES = 'cccccccccccccccccccccccccccccccc';
const EPISODE = 'dddddddddddddddddddddddddddddddd';
const SEASON = 'eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee';

/** A Jellyfin 12 card with its ⋮ button. */
const card = (id, type) => `<div class="card" data-id="${id}" data-type="${type}"><div class="cardBox"><button is="paper-icon-button-light" data-action="menu" class="cardOverlayButton">⋮</button><div class="cardText">t</div></div></div>`;

/** The rows over the real UI kit and DOM observer. The rows ship inside tags/tag-item-menu.js here (the bundle's load order is pinned), after the Media Tags row. */
function openPage() {
  const userChange = [], io = { epoch: 0 };
  const h = createHarness({
    JE: {
      pluginConfig: { MaintainerrActionsAvailable: true },
      t: (key, params) => params ? `${key}:${Object.values(params).join('|')}` : key,
      session: {
        onUserChange: (name, fn) => userChange.push(fn),
        createLease: () => { const epoch = io.epoch; return { epoch, isCurrent: () => io.epoch === epoch }; },
      },
    },
  });
  for (const file of ['enhanced/config.js', 'core/ui-kit.js', 'core/dom-observer.js', 'tags/tag-item-menu.js']) h.load(file);
  /** Another user signs in (the session's reset callbacks run, and earlier leases stop being current). */
  const switchUser = () => { io.epoch++; for (const fn of userChange) fn({ epoch: io.epoch }); };
  return Object.assign(h, { switchUser });
}

const page = sharedWindow({
  open: openPage,
  reset(h, { pluginConfig, html, url, client }) {
    h.switchUser();
    h.JE.pluginConfig = pluginConfig;
    h.window.ApiClient = createApiClient(client);
    if (url) h.window.history.replaceState(null, '', url);
    h.document.body.innerHTML = html;
  },
});

/**
 * The Maintainerr rows (upstream 481a10ee) for a user who just signed in, with the Jellyfin API mocked: the
 * current user, and the plugin's /maintainerr routes (state per item, and the actions).
 */
function setup(t, { admin = true, available = true, requests: requestsOn = false, provider = 'maintainerr', html = '', states = {}, fail = null, url, answer } = {}) {
  const requests = [], reads = [];
  const h = page(t, {
    url, html: html + '<div id="sheets"></div>',
    pluginConfig: { MaintainerrActionsAvailable: available, RemovalRequestsAvailable: requestsOn, LeavingSoonProvider: provider, ToastDuration: 1500 },
    client: {
      getCurrentUser: async () => ({ Policy: { IsAdministrator: admin } }),
      getItem: async (userId, id) => { reads.push(id); return { Id: id, Type: 'Movie', Name: 'Film', ProductionYear: 2019 }; },
      ajax: async ({ type, url, data }) => {
        const u = new URL(url);
        // Each removal tool has its own routes (upstream da0ea773): JellyfinEnhanced/maintainerr/... or /reclaimerr/....
        const tool = u.pathname.match(/^\/JellyfinEnhanced\/(maintainerr|reclaimerr)\//)?.[1];
        requests.push({ type, tool, path: u.pathname.replace(/^\/JellyfinEnhanced\/(maintainerr|reclaimerr)\//, ''), body: data ? JSON.parse(data) : null });
        const reject = (status, error, code) => { throw Object.assign(new Error('HTTP ' + status), { status, json: async () => ({ error, code }) }); };
        if (type === 'GET') {
          await answer;
          const id = u.pathname.split('/').pop();
          if (!(id in states)) reject(404);
          return { ItemId: id, Supported: true, ...states[id] };
        }
        if (fail) reject(fail.status, fail.error, fail.code);
        const body = JSON.parse(data);
        const state = states[body.itemId] || {};
        return { ItemId: body.itemId, Supported: true, Marked: u.pathname.endsWith('/mark') || u.pathname.endsWith('/postpone'), DeleteAt: state.DeleteAt ?? null };
      },
    },
  });
  const settle = async (n = 6) => { for (let i = 0; i < n; i++) await new Promise((resolve) => setTimeout(resolve, 0)); };
  const frame = () => new Promise((resolve) => h.window.requestAnimationFrame(() => resolve()));
  const $ = (sel) => h.document.querySelector(sel);
  const $$ = (sel) => Array.from(h.document.querySelectorAll(sel));
  const click = (el) => el.dispatchEvent(new h.window.MouseEvent('click', { bubbles: true, cancelable: true }));
  const openSheet = (rows) => {
    const sheet = h.document.createElement('div');
    sheet.className = 'dialog actionSheet';
    sheet.innerHTML = `<div class="actionSheetContent"><div class="actionSheetScroller scrollY">${rows.map((id) => `<button is="emby-button" type="button" class="listItem listItem-button actionSheetMenuItem" data-id="${id}"><span class="actionsheetMenuItemIcon material-icons add"></span><div class="listItemBody actionsheetListItemBody"><div class="listItemBodyText actionSheetItemText">${id}</div></div></button>`).join('')}</div></div>`;
    $('#sheets').appendChild(sheet);
    return sheet;
  };
  /** Press a ⋮ (a card's, or the element `selector` names), open Jellyfin's sheet and let the rows arrive. */
  const openFrom = async (selector, rows = ['addtocollection', 'share']) => {
    click($(selector));
    openSheet(rows);
    await frame();
    await settle();
  };
  const open = (id, rows) => openFrom(`.card[data-id="${id}"] [data-action="menu"]`, rows);
  const rowIds = () => $$('.actionSheetScroller [data-id^="je-maintainerr-"]').map((el) => el.dataset.id);
  const toasts = () => $$('.jellyfin-enhanced-toast').map((el) => el.textContent);
  return { ...h, requests, reads, settle, frame, $, $$, click, open, openFrom, openSheet, rowIds, toasts };
}

test('an administrator gets Mark for removal on an unlisted movie, before Share; Mark posts and offers Undo, which posts the opposite', async t => {
  const h = setup(t, { html: card(MOVIE, 'Movie'), states: { [MOVIE]: { Marked: false } } });
  await h.open(MOVIE);
  assert.deepEqual(h.rowIds(), ['je-maintainerr-mark']);
  const row = h.$('[data-id="je-maintainerr-mark"]');
  assert.equal(row.nextElementSibling.dataset.id, 'share');
  assert.equal(row.querySelector('.actionSheetItemText').textContent, 'maintainerr_mark');
  assert.deepEqual(h.requests.map(r => r.path), [`item/${MOVIE}`]);

  h.click(row);
  await h.settle();
  assert.deepEqual(h.requests.at(-1), { type: 'POST', tool: 'maintainerr', path: 'mark', body: { itemId: MOVIE } });
  assert.equal(h.toasts().length, 1);
  assert.ok(h.toasts()[0].startsWith('maintainerr_marked'), h.toasts()[0]);
  const undo = h.$('.jellyfin-enhanced-toast-action');
  assert.equal(undo.textContent, 'maintainerr_undo');
  h.click(undo);
  await h.settle();
  assert.deepEqual(h.requests.at(-1), { type: 'POST', tool: 'maintainerr', path: 'unmark', body: { itemId: MOVIE } });
  assert.ok(h.toasts().some(text => text.startsWith('maintainerr_kept')));
});

test('a listed item gets Keep and Postpone; Postpone opens a chooser whose day buttons and custom count post accordingly', async t => {
  const soon = Date.now() + 5 * 86400000 + 3600000;
  const h = setup(t, { html: card(SERIES, 'Series'), states: { [SERIES]: { Marked: true, DeleteAt: soon, CollectionId: 2 } } });
  await h.open(SERIES);
  assert.deepEqual(h.rowIds(), ['je-maintainerr-keep', 'je-maintainerr-postpone']);

  h.click(h.$('[data-id="je-maintainerr-postpone"]'));
  await h.settle();
  const dialog = h.$('.je-mt-dialog');
  assert.ok(dialog, 'the chooser opened');
  assert.match(dialog.querySelector('.je-mt-hint').textContent, /maintainerr_postpone_hint:(5|6)/);
  assert.deepEqual(Array.from(dialog.querySelectorAll('.je-mt-day')).map(b => b.textContent), ['maintainerr_postpone_plus_days:7', 'maintainerr_postpone_plus_days:14', 'maintainerr_postpone_plus_days:30', 'maintainerr_postpone_plus_days:90']);
  h.click(dialog.querySelectorAll('.je-mt-day')[1]);
  await h.settle();
  assert.equal(h.$('.je-mt-dialog'), null, 'the chooser closed');
  assert.deepEqual(h.requests.at(-1), { type: 'POST', tool: 'maintainerr', path: 'postpone', body: { itemId: SERIES, days: 14 } });

  // A custom count: out-of-range values stay in the dialog, a valid one posts.
  h.JE.removalMenu.postpone(SERIES, { Marked: true, DeleteAt: null }, null);
  const custom = h.$('.je-mt-dialog');
  assert.equal(custom.querySelector('.je-mt-hint'), null, 'no days-left line without a delete date');
  const input = custom.querySelector('.je-mt-input');
  input.value = '0';
  h.click(custom.querySelector('.je-mt-apply'));
  assert.ok(h.$('.je-mt-dialog'), 'zero days is not sent');
  input.value = '45';
  h.click(custom.querySelector('.je-mt-apply'));
  await h.settle();
  assert.deepEqual(h.requests.at(-1), { type: 'POST', tool: 'maintainerr', path: 'postpone', body: { itemId: SERIES, days: 45 } });

  // Escape and the close button close without a request (upstream fc9b58ea dropped Reset timer and Cancel).
  const before = h.requests.length;
  h.JE.removalMenu.postpone(SERIES, { Marked: true, DeleteAt: soon }, null);
  h.document.dispatchEvent(new h.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  assert.equal(h.$('.je-mt-dialog'), null);
  h.JE.removalMenu.postpone(SERIES, { Marked: true, DeleteAt: soon }, null);
  h.click(h.$('.je-mt-x'));
  assert.equal(h.$('.je-mt-dialog'), null);
  assert.equal(h.requests.length, before);

  // Keep posts unmark with Undo back to mark.
  await h.open(SERIES);
  h.click(h.$('[data-id="je-maintainerr-keep"]'));
  await h.settle();
  assert.deepEqual(h.requests.at(-1), { type: 'POST', tool: 'maintainerr', path: 'unmark', body: { itemId: SERIES } });
  assert.ok(h.toasts().at(-1).startsWith('maintainerr_kept'));
});

test('on a TV the arrows stay in the date window, the focus comes back to a button of it, and Back closes the window and nothing else', async t => {
  const h = setup(t, { html: '<button id="behind">x</button>' }), ui = h.JE.core.ui, { isTvLayout } = ui;
  ui.isTvLayout = () => true; t.after(() => { ui.isTvLayout = isTvLayout; });
  // How the remotes of Samsung, LG and of apps say Back, and a keyboard.
  for (const key of [{ key: 'Unidentified', keyCode: 10009 }, { key: 'Unidentified', keyCode: 461 }, { key: 'GoBack' }, { key: 'Escape' }]) {
    h.JE.removalMenu.postpone(SERIES, { Marked: true, DeleteAt: Date.now() + 5 * 86400000 }, h.$('#behind'));
    const dialog = h.$('.je-mt-dialog'), focused = () => h.document.activeElement;
    assert.ok(dialog.classList.contains('focuscontainer'), 'Jellyfin moves the focus among what is in here');
    assert.ok(focused().matches('.je-mt-day'));
    h.$('#behind').focus();
    assert.ok(dialog.contains(focused()) && focused() !== dialog, 'on a button: from the whole window no arrow reaches one');
    const held = new h.window.KeyboardEvent('keydown', { key: 'Enter', repeat: true, bubbles: true, cancelable: true }); focused().dispatchEvent(held);
    assert.ok(held.defaultPrevented, 'the key that opened it, held too long, does not press that button');
    let heard = 0; const behind = () => { heard++; }; h.window.addEventListener('keydown', behind);
    const event = new h.window.KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...key }); focused().dispatchEvent(event);
    h.window.removeEventListener('keydown', behind);
    assert.deepEqual([h.$('.je-mt-dialog'), event.defaultPrevented, heard, focused().id], [null, true, 0, 'behind'], JSON.stringify(key));
  }
});

test('OK held too long on Close of the date window does not press what opened it; letting go or clicking works at once', t => {
  const h = setup(t, { html: '<button id="behind">x</button>' });
  let now = Date.now();
  const realNow = h.window.Date.now;
  h.window.Date.now = () => now;
  t.after(() => { h.window.Date.now = realNow; });
  const opener = h.$('#behind');
  let clicks = 0;
  opener.addEventListener('click', () => { clicks++; });
  const press = (repeat = false) => {
    const event = new h.window.KeyboardEvent('keydown', { key: 'Enter', repeat, bubbles: true, cancelable: true });
    h.document.activeElement.dispatchEvent(event);
    if (!event.defaultPrevented) h.document.activeElement.click();
    return event;
  };
  h.JE.removalMenu.postpone(SERIES, { Marked: true, DeleteAt: now + 5 * 86400000 }, opener);
  now += 600;
  h.$('.je-mt-x').focus();
  press();
  assert.equal(h.$('.je-mt-dialog'), null);
  assert.equal(h.document.activeElement, opener);
  assert.equal(press(true).defaultPrevented, true, 'held Enter does not press the opener');
  assert.equal(clicks, 0);
  opener.dispatchEvent(new h.window.KeyboardEvent('keyup', { key: 'Enter', bubbles: true }));
  press();
  assert.equal(clicks, 1, 'letting go lets the next press work at once');
  h.JE.removalMenu.postpone(SERIES, { Marked: true, DeleteAt: now + 5 * 86400000 }, opener);
  now += 600;
  h.$('.je-mt-x').click();
  opener.click();
  assert.equal(clicks, 2, 'a pointer click works at once without keyup');
});

test('the removal date dialog has no Reset timer and no Cancel (upstream fc9b58ea): the close button and Escape close it, sending nothing', async t => {
  const soon = Date.now() + 5 * 86400000 + 3600000;
  for (const provider of ['maintainerr', 'reclaimerr']) {
    const h = setup(t, { provider, html: card(SERIES, 'Series'), states: { [SERIES]: { Marked: true, DeleteAt: soon, CollectionId: 2 } } });
    await h.open(SERIES);
    h.click(h.$('[data-id="je-maintainerr-postpone"]'));
    await h.settle();
    const before = h.requests.length;
    const dialog = h.$('.je-mt-dialog');
    assert.ok(dialog, `${provider}: the chooser opened`);
    assert.equal(dialog.querySelector('.je-mt-reset'), null, `${provider}: no Reset timer`);
    assert.equal(dialog.querySelector('.je-mt-cancel'), null, `${provider}: no Cancel`);
    assert.equal(dialog.querySelector('.je-mt-footer'), null, `${provider}: no footer row under the preview`);
    assert.ok(!dialog.textContent.includes('maintainerr_reset_timer') && !dialog.textContent.includes('maintainerr_cancel'), dialog.textContent);
    assert.equal(dialog.lastElementChild.className, 'je-mt-preview', `${provider}: the preview line ends the dialog`);
    h.click(dialog.querySelector('.je-mt-x'));
    assert.equal(h.$('.je-mt-dialog'), null, `${provider}: the close button closes it`);
    h.JE.removalMenu.postpone(SERIES, { Marked: true, DeleteAt: soon }, null);
    h.document.dispatchEvent(new h.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    assert.equal(h.$('.je-mt-dialog'), null, `${provider}: Escape closes it`);
    if (provider === 'reclaimerr') {
      h.JE.removalMenu.postpone(MOVIE, { Marked: false }, null, 'mark');
      const schedule = h.$('.je-mt-dialog');
      assert.equal(schedule.querySelector('.je-mt-cancel'), null, 'the schedule chooser has no Cancel either');
      assert.equal(schedule.querySelector('.je-mt-footer'), null);
      h.click(schedule.querySelector('.je-mt-x'));
      assert.equal(h.$('.je-mt-dialog'), null);
    }
    assert.equal(h.requests.length, before, `${provider}: closing sends nothing`);
  }
});

const VERSION_4K = '44444444444444444444444444444444';
const VERSION_HD = '55555555555555555555555555555555';
/** Jellyfin 12's detail page of MOVIE: its ⋮, the version picker (`.selectSource`, one option per media source) and other cards (More like this). */
const detailPage = (selected, cards = '') => '<div id="itemDetailPage" class="page"><div class="detailButtons"><button is="emby-button" class="btnMoreCommands detailButton">⋮</button></div>'
  + `<div class="trackSelections"><div class="selectContainer selectSourceContainer"><select is="emby-select" class="selectSource detailTrackSelect"><option value="${VERSION_4K}"${selected === VERSION_4K ? ' selected' : ''}>4K</option><option value="${VERSION_HD}"${selected === VERSION_HD ? ' selected' : ''}>1080p</option></select></div></div>`
  + `<div class="moreLikeThis">${cards}</div></div>`;

test('Mark from the detail page sends the version picked there; Keep\'s Undo and a card\'s menu send none', async t => {
  const h = setup(t, {
    url: `http://jellyfin.test/web/index.html#/details?id=${MOVIE}`,
    html: detailPage(VERSION_HD, card(SERIES, 'Series')),
    states: { [MOVIE]: { Marked: false }, [SERIES]: { Marked: false } },
  });
  await h.openFrom('#itemDetailPage .btnMoreCommands');
  assert.deepEqual(h.rowIds(), ['je-maintainerr-mark']);
  h.click(h.$('[data-id="je-maintainerr-mark"]'));
  await h.settle();
  assert.deepEqual(h.requests.at(-1), { type: 'POST', tool: 'maintainerr', path: 'mark', body: { itemId: MOVIE, mediaSourceId: VERSION_HD } });

  // The version is read when the row is pressed: the one picked on the page then. (Kept elsewhere meanwhile, so it can be marked again.)
  h.window.dispatchEvent(new h.window.Event('je-leaving-soon-changed'));
  h.$('.selectSource').value = VERSION_4K;
  h.$('#sheets').textContent = '';
  await h.openFrom('#itemDetailPage .btnMoreCommands');
  h.click(h.$('[data-id="je-maintainerr-mark"]'));
  await h.settle();
  assert.deepEqual(h.requests.at(-1), { type: 'POST', tool: 'maintainerr', path: 'mark', body: { itemId: MOVIE, mediaSourceId: VERSION_4K } });

  // A card's menu on the same page (More like this) is about another item: no version.
  h.$('#sheets').textContent = '';
  await h.open(SERIES);
  h.click(h.$('[data-id="je-maintainerr-mark"]'));
  await h.settle();
  assert.deepEqual(h.requests.at(-1), { type: 'POST', tool: 'maintainerr', path: 'mark', body: { itemId: SERIES } });

  // Keep was about the whole movie: its Undo puts that back, and is not about the version picked on the page.
  const k = setup(t, {
    url: `http://jellyfin.test/web/index.html#/details?id=${MOVIE}`,
    html: detailPage(VERSION_4K),
    states: { [MOVIE]: { Marked: true, CollectionId: 2 } },
  });
  await k.openFrom('#itemDetailPage .btnMoreCommands');
  k.click(k.$('[data-id="je-maintainerr-keep"]'));
  await k.settle();
  assert.deepEqual(k.requests.at(-1), { type: 'POST', tool: 'maintainerr', path: 'unmark', body: { itemId: MOVIE } });
  k.click(k.$('.jellyfin-enhanced-toast-action'));
  await k.settle();
  assert.deepEqual(k.requests.at(-1), { type: 'POST', tool: 'maintainerr', path: 'mark', body: { itemId: MOVIE, undo: true } });
});

/** Lets what is already known reach the page, without another frame or timer. */
const microtasks = async () => { for (let i = 0; i < 20; i++) await null; };

for (const [how, event] of [['the pointer', 'pointerover'], ['the focus', 'focusin']]) test(`${how} on a ⋮ asks for the title's state once, so its menu has the rows in the first frame`, async t => {
  const h = setup(t, { html: card(MOVIE, 'Movie') + card(EPISODE, 'Episode'), states: { [MOVIE]: { Marked: true, CollectionId: 2 } } });
  const reach = id => h.$(`.card[data-id="${id}"] [data-action="menu"]`).dispatchEvent(new h.window.Event(event, { bubbles: true }));
  reach(EPISODE);
  reach(MOVIE); reach(MOVIE);
  await h.settle();
  assert.deepEqual(h.requests.map(r => r.path), [`item/${MOVIE}`], 'asked before the press, and once');
  h.click(h.$(`.card[data-id="${MOVIE}"] [data-action="menu"]`));
  h.openSheet(['addtocollection', 'share']);
  await h.frame();
  await microtasks();
  assert.deepEqual(h.rowIds(), ['je-maintainerr-keep', 'je-maintainerr-postpone'], 'before the menu is painted');
  assert.equal(h.requests.length, 1, 'the press does not ask again');

  // Opened again soon after an action: what the action said.
  h.click(h.$('[data-id="je-maintainerr-keep"]'));
  await h.settle();
  h.$('#sheets').textContent = '';
  const asked = h.requests.length;
  await h.open(MOVIE);
  assert.deepEqual(h.rowIds(), ['je-maintainerr-mark'], 'the title was kept');
  assert.equal(h.requests.length, asked);
});

test('rows that come late move nothing in the open menu: they go to its end', async t => {
  let tell;
  const h = setup(t, { html: card(MOVIE, 'Movie'), states: { [MOVIE]: { Marked: false } }, answer: new Promise(resolve => { tell = resolve; }) });
  h.click(h.$(`.card[data-id="${MOVIE}"] [data-action="menu"]`));
  const sheet = h.openSheet(['addtocollection', 'share', 'refresh']);
  sheet.style.top = '700px';
  Object.defineProperty(sheet, 'offsetHeight', { get: () => sheet.querySelectorAll('.actionSheetMenuItem').length * 60 });
  await h.frame();
  await h.frame();
  await h.settle();
  const before = h.$$('.actionSheetMenuItem').map(row => row.dataset.id), top = sheet.style.top;
  assert.ok(!before.includes('je-maintainerr-mark'));
  tell();
  await h.settle();
  assert.deepEqual(h.$$('.actionSheetMenuItem').map(row => row.dataset.id), [...before, 'je-maintainerr-mark']);
  assert.equal(sheet.style.top, top, 'the menu stays where it is');
  assert.ok(parseFloat(sheet.style.maxHeight) > 0, 'and does not outgrow the screen');
});

test('on a TV the list is centred in a sheet as high as the screen: a late row does not make it higher', async t => {
  let tell;
  const h = setup(t, { html: card(MOVIE, 'Movie'), states: { [MOVIE]: { Marked: false } }, answer: new Promise(resolve => { tell = resolve; }) });
  h.click(h.$(`.card[data-id="${MOVIE}"] [data-action="menu"]`));
  const sheet = h.openSheet(['addtocollection', 'share', 'refresh']), scroller = sheet.querySelector('.actionSheetScroller');
  Object.defineProperty(scroller, 'offsetHeight', { get: () => scroller.querySelectorAll('.actionSheetMenuItem').length * 60 });
  await h.frame();
  await h.frame();
  await h.settle();
  const height = scroller.offsetHeight;
  tell();
  await h.settle();
  assert.equal(h.$$('.actionSheetMenuItem').at(-1).dataset.id, 'je-maintainerr-mark');
  assert.equal(scroller.style.maxHeight, `${height}px`);
});

test('a detail page says the type of its title itself: its ⋮ reads no item', async t => {
  const html = detailPage(VERSION_4K).replace('⋮</button>', `⋮</button><button class="btnPlaystate" data-id="${VERSION_4K}" data-type="Movie"></button>`);
  const h = setup(t, { url: `http://jellyfin.test/web/index.html#/details?id=${VERSION_4K}`, html, states: { [VERSION_4K]: { Marked: false } } });
  await h.openFrom('#itemDetailPage .btnMoreCommands');
  assert.deepEqual(h.rowIds(), ['je-maintainerr-mark']);
  assert.deepEqual(h.reads, []);
});

test('a season gets the rows too, from its card and from its own page; an episode still gets none', async t => {
  const h = setup(t, { html: card(SEASON, 'Season') + card(EPISODE, 'Episode'), states: { [SEASON]: { Marked: false }, [EPISODE]: { Marked: false } } });
  await h.open(SEASON);
  assert.deepEqual(h.rowIds(), ['je-maintainerr-mark']);
  h.click(h.$('[data-id="je-maintainerr-mark"]'));
  await h.settle();
  assert.deepEqual(h.requests.at(-1), { type: 'POST', tool: 'maintainerr', path: 'mark', body: { itemId: SEASON } });
  h.$('#sheets').textContent = '';
  const asked = h.requests.length;
  await h.open(EPISODE);
  assert.deepEqual(h.rowIds(), []);
  assert.equal(h.requests.length, asked, 'an episode is not asked about');

  // The season's own detail page (its type comes from the item read when ⋮ is pressed).
  const page = '<div id="itemDetailPage" class="page"><div class="detailButtons"><button is="emby-button" class="btnMoreCommands detailButton">⋮</button></div></div>';
  const p = setup(t, { url: `http://jellyfin.test/web/index.html#/details?id=${SEASON}`, html: page, states: { [SEASON]: { Marked: true, CollectionId: 10 } } });
  p.window.ApiClient.getItem = async (userId, id) => ({ Id: id, Type: 'Season' });
  await p.openFrom('#itemDetailPage .btnMoreCommands');
  assert.deepEqual(p.rowIds(), ['je-maintainerr-keep', 'je-maintainerr-postpone']);
});

test('no rows for non-administrators, with the actions off, on unsupported items, on other menus, or when the server does not know the item', async t => {
  const h1 = setup(t, { admin: false, html: card(MOVIE, 'Movie'), states: { [MOVIE]: {} } });
  await h1.open(MOVIE);
  assert.deepEqual(h1.rowIds(), []);
  assert.deepEqual(h1.requests, [], 'a non-administrator never asks the server');

  const h2 = setup(t, { available: false, html: card(MOVIE, 'Movie'), states: { [MOVIE]: {} } });
  await h2.open(MOVIE);
  assert.deepEqual(h2.rowIds(), []);
  assert.deepEqual(h2.requests, []);

  const h3 = setup(t, { html: card(EPISODE, 'Episode'), states: { [EPISODE]: {} } });
  await h3.open(EPISODE);
  assert.deepEqual(h3.rowIds(), []);
  assert.deepEqual(h3.requests, []);

  const h4 = setup(t, { html: card(MOVIE, 'Movie'), states: { [MOVIE]: {} } });
  await h4.open(MOVIE, ['sort-name', 'sort-date']);
  assert.deepEqual(h4.rowIds(), [], 'a sort menu is not an item menu');

  const h5 = setup(t, { html: card(MOVIE, 'Movie'), states: {} });
  await h5.open(MOVIE);
  assert.deepEqual(h5.rowIds(), [], 'a 404 (actions off on the server) adds nothing');
});

test('a long press that begins choosing several posters puts no row for the first of them into the menu of them all', async t => {
  const h = setup(t, { html: card(MOVIE, 'Movie') + card(SERIES, 'Series'), states: { [MOVIE]: { Marked: false }, [SERIES]: { Marked: true } } });
  for (const id of [MOVIE, SERIES]) {
    h.$(`.card[data-id="${id}"]`).dispatchEvent(new h.window.MouseEvent('contextmenu', { bubbles: true, cancelable: true })); // Jellyfin opens no menu for it
    const bulk = h.openSheet(['selectall', 'addtocollection', 'addtoplaylist', 'refresh']);
    await h.frame(); await h.settle();
    assert.deepEqual(h.rowIds(), []);
    bulk.remove();
  }
  await h.open(MOVIE);
  assert.deepEqual(h.rowIds(), ['je-maintainerr-mark'], 'its own menu has the row');
});

test('a poster that was held puts no row into the menu of the song that is playing', async t => {
  for (const [press, rows] of [['.btnToggleContextMenu', []], [`.card[data-id="${MOVIE}"]`, ['je-maintainerr-mark']]]) {
    const h = setup(t, { html: `${card(MOVIE, 'Movie')}<button class="btnToggleContextMenu"></button>`, states: { [MOVIE]: { Marked: false } } });
    h.$(`.card[data-id="${MOVIE}"]`).dispatchEvent(new h.window.MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    h.click(h.$(press));
    h.openSheet(['shuffle', 'instantmix', 'addtoplaylist', 'share']);
    await h.frame(); await h.settle();
    assert.deepEqual(h.rowIds(), rows, press);
  }
});

// Held or right-clicked, the ⋮ of a film's page brings no menu; pressed, it or a poster's may still wait for the server.
for (const [type, press] of [['contextmenu', '#itemDetailPage .btnMoreCommands'], ['click', '#itemDetailPage .btnMoreCommands'], ['click', '.card [data-action="menu"]']]) test(`a film's ⋮ whose menu never came puts no row into the menu of the song that is playing (${type} on ${press})`, async t => {
  for (const song of [false, true]) {
    const h = setup(t, { html: `${detailPage(VERSION_HD)}${card(MOVIE, 'Movie')}<button class="btnToggleContextMenu"></button>`, url: `http://jellyfin.test/web/index.html#/details?id=${MOVIE}`, states: { [MOVIE]: { Marked: false } } });
    h.$(press).dispatchEvent(new h.window.MouseEvent(type, { bubbles: true, cancelable: true }));
    if (song) h.click(h.$('.btnToggleContextMenu'));
    h.openSheet(['shuffle', 'instantmix', 'addtoplaylist', 'share']);
    await h.frame(); await h.settle();
    assert.deepEqual(h.rowIds(), song ? [] : ['je-maintainerr-mark']);
  }
});

test('a refused action shows the server\'s reason and offers no Undo', async t => {
  const h = setup(t, { html: card(MOVIE, 'Movie'), states: { [MOVIE]: { Marked: false } }, fail: { status: 400, error: 'No Maintainerr manual collection is on this item\'s library (the movie collections are: Leaving Soon (Movies)).' } });
  await h.open(MOVIE);
  h.click(h.$('[data-id="je-maintainerr-mark"]'));
  await h.settle();
  assert.deepEqual(h.toasts(), ['maintainerr_failed:No Maintainerr manual collection is on this item\'s library (the movie collections are: Leaving Soon (Movies)).']);
  assert.equal(h.$('.jellyfin-enhanced-toast-action'), null);
});

test('who is not told why a removal request failed reads a whole sentence of their own language', async t => {
  for (const [code, sentence] of [['removal_request_failed', 'reclaimerr_request_failed'], ['removal_request_refused', 'reclaimerr_request_refused']]) {
    const h = setup(t, { admin: false, available: false, requests: true, provider: 'reclaimerr', html: card(MOVIE, 'Movie'), states: { [MOVIE]: { Marked: false, canRequest: true } }, fail: { status: 502, error: 'not for you', code } });
    await h.open(MOVIE);
    h.click(h.$('[data-id="je-maintainerr-request"]'));
    await h.settle();
    assert.deepEqual(h.toasts(), [sentence]);
  }
});

test('a user switch while an action is on its way shows the next user nothing, and asks again whether they are an administrator', async t => {
  let release;
  const h = setup(t, { html: card(MOVIE, 'Movie'), states: { [MOVIE]: { Marked: false } } });
  await h.open(MOVIE);
  const ajax = h.window.ApiClient.ajax;
  h.window.ApiClient.ajax = (request) => request.type === 'POST' ? new Promise((resolve) => { release = () => resolve(ajax(request)); }) : ajax(request);
  h.click(h.$('[data-id="je-maintainerr-mark"]'));
  await h.settle();
  h.switchUser();
  release();
  await h.settle();
  assert.deepEqual(h.toasts(), [], 'no toast about the previous user\'s action');
  h.window.ApiClient.ajax = ajax;
  // The next user is asked for again: a non-administrator gets no rows.
  h.window.ApiClient.getCurrentUser = async () => ({ Policy: { IsAdministrator: false } });
  h.$('#sheets').textContent = '';
  const before = h.requests.length;
  await h.open(MOVIE);
  assert.deepEqual(h.rowIds(), []);
  assert.equal(h.requests.length, before, 'a non-administrator never asks the server');
});

// Reclaimerr (upstream da0ea773): its own routes, exact days, and removal requests for anyone signed in.

test('the removal actions are published as JE.removalMenu, with JE.maintainerrMenu the same object', t => {
  const h = setup(t, {});
  assert.ok(h.JE.removalMenu);
  assert.equal(h.JE.maintainerrMenu, h.JE.removalMenu);
  assert.equal(typeof h.JE.removalMenu.act, 'function', 'the Leaving soon page runs the same actions');
  assert.equal(h.JE.removalMenu.ROWS.request, 'je-maintainerr-request');
});

test('a non-administrator gets Request removal only when removal requests are on and the item is not marked; it posts to request', async t => {
  const h = setup(t, { admin: false, available: false, requests: true, provider: 'reclaimerr', html: card(MOVIE, 'Movie'), states: { [MOVIE]: { Marked: false, canRequest: true } } });
  await h.open(MOVIE);
  assert.deepEqual(h.rowIds(), ['je-maintainerr-request']);
  assert.equal(h.$('[data-id="je-maintainerr-request"] .actionSheetItemText').textContent, 'reclaimerr_request');
  h.click(h.$('[data-id="je-maintainerr-request"]'));
  await h.settle();
  assert.deepEqual(h.requests.at(-1), { type: 'POST', tool: 'reclaimerr', path: 'request', body: { itemId: MOVIE } });
  assert.ok(h.toasts().some(text => text.startsWith('reclaimerr_requested')), h.toasts().join(','));
});

test('a non-administrator gets no row when requests are off, or the item is already marked', async t => {
  const off = setup(t, { admin: false, available: true, requests: false, html: card(MOVIE, 'Movie'), states: { [MOVIE]: { Marked: false, canRequest: true } } });
  await off.open(MOVIE);
  assert.deepEqual(off.rowIds(), []);
  assert.deepEqual(off.requests, [], 'nothing is asked of the server');
  const marked = setup(t, { admin: false, available: false, requests: true, provider: 'reclaimerr', html: card(SERIES, 'Series'), states: { [SERIES]: { Marked: true, canRequest: true } } });
  await marked.open(SERIES);
  assert.deepEqual(marked.rowIds(), []);
  const refused = setup(t, { admin: false, available: false, requests: true, provider: 'reclaimerr', html: card(MOVIE, 'Movie'), states: { [MOVIE]: { Marked: false, canRequest: false } } });
  await refused.open(MOVIE);
  assert.deepEqual(refused.rowIds(), [], 'the server says this user may not request');
});

test('with Reclaimerr, Mark opens the schedule chooser: a day button or an exact date posts the date, and there is no reset', async t => {
  const h = setup(t, { provider: 'reclaimerr', html: card(MOVIE, 'Movie'), states: { [MOVIE]: { Marked: false } } });
  await h.open(MOVIE);
  h.click(h.$('[data-id="je-maintainerr-mark"]'));
  await h.settle();
  assert.deepEqual(h.requests.map(r => r.path), [`item/${MOVIE}`], 'nothing is marked until a day is chosen');
  assert.ok(h.requests.every(r => r.tool === 'reclaimerr'), 'Reclaimerr is addressed through its own routes');
  const dialog = h.$('.je-mt-dialog');
  assert.equal(dialog.querySelector('.je-mt-titletext').textContent, 'reclaimerr_schedule_title');
  assert.equal(dialog.querySelector('.je-mt-reset'), null, 'no timer reset when scheduling');
  const before = Date.now();
  h.click(dialog.querySelectorAll('.je-mt-day')[2]); // +30
  await h.settle();
  const posted = h.requests.at(-1);
  assert.equal(posted.path, 'mark');
  assert.equal(posted.body.itemId, MOVIE);
  const days = (new Date(posted.body.date).getTime() - before) / 86400000;
  assert.ok(days > 29.9 && days < 30.1, String(days));
  assert.ok(h.toasts().at(-1).startsWith('maintainerr_marked'));
  assert.equal(h.$('.jellyfin-enhanced-toast-action')?.textContent, 'maintainerr_undo', 'a schedule can be undone (unmark cancels it)');

  h.JE.removalMenu.postpone(MOVIE, { Marked: false }, null, 'mark');
  const again = h.$('.je-mt-dialog');
  again.querySelector('.je-mt-date').value = '2030-01-15';
  h.click(again.querySelector('.je-mt-applydate'));
  await h.settle();
  const exact = h.requests.at(-1);
  assert.equal(exact.path, 'mark');
  assert.equal(new Date(exact.body.date).getFullYear(), 2030);
  assert.equal(new Date(exact.body.date).getMonth(), 0);
  assert.equal(new Date(exact.body.date).getDate(), 15);
});

test('with Reclaimerr, Postpone can send an exact date, and Keep offers no Undo', async t => {
  const h = setup(t, { provider: 'reclaimerr', html: card(SERIES, 'Series'), states: { [SERIES]: { Marked: true, DeleteAt: Date.now() + 5 * 86400000, CollectionId: 2 } } });
  await h.open(SERIES);
  h.click(h.$('[data-id="je-maintainerr-postpone"]'));
  await h.settle();
  const dialog = h.$('.je-mt-dialog');
  assert.equal(dialog.querySelector('.je-mt-reset'), null, 'no timer reset for postpone either (upstream fc9b58ea)');
  const date = dialog.querySelector('.je-mt-date');
  assert.ok(date.min > new Date().toISOString().slice(0, 10), 'a cleanup candidate only moves later than its deadline');
  date.value = '2031-06-01';
  h.click(dialog.querySelector('.je-mt-applydate'));
  await h.settle();
  const posted = h.requests.at(-1);
  assert.equal(posted.tool, 'reclaimerr');
  assert.equal(posted.path, 'postpone');
  assert.equal(new Date(posted.body.date).getFullYear(), 2031);
  assert.equal(posted.body.days, undefined);

  h.$('#sheets').textContent = '';
  await h.open(SERIES);
  h.click(h.$('[data-id="je-maintainerr-keep"]'));
  await h.settle();
  assert.deepEqual(h.requests.at(-1), { type: 'POST', tool: 'reclaimerr', path: 'unmark', body: { itemId: SERIES } });
  assert.equal(h.$('.jellyfin-enhanced-toast-action'), null, 'marking again would not undo a Reclaimerr keep');
});

test('with Reclaimerr the postpone row is a date change and the chooser carries the Reclaimerr logo', async t => {
  const h = setup(t, { provider: 'reclaimerr', html: card(SERIES, 'Series'), states: { [SERIES]: { Marked: true, DeleteAt: Date.now() + 5 * 86400000, CollectionId: 2 } } });
  h.JE.cdn = { url: (bucket, file) => `https://cdn.test/${bucket}/${file}` };
  await h.open(SERIES);
  assert.equal(h.$('[data-id="je-maintainerr-postpone"] .actionSheetItemText').textContent, 'reclaimerr_change_date');
  h.click(h.$('[data-id="je-maintainerr-postpone"]'));
  await h.settle();
  assert.equal(h.$('.je-mt-titletext').textContent, 'reclaimerr_change_date');
  assert.equal(h.$('.je-mt-logo').getAttribute('src'), 'https://cdn.test/selfhst/svg/reclaimerr.svg');
});

test('a removal request that is already waiting says so (mine or someone else\'s) instead of failing', async t => {
  for (const [waiting, key] of [['mine', 'maintainerr_already_requested_mine'], ['other', 'maintainerr_already_requested']]) {
    const h = setup(t, { admin: false, available: false, requests: true, provider: 'reclaimerr', html: card(MOVIE, 'Movie'), states: { [MOVIE]: { Marked: false, canRequest: true } } });
    const ajax = h.window.ApiClient.ajax;
    h.window.ApiClient.ajax = async (opts) => (opts.type === 'POST' ? { ItemId: MOVIE, Supported: true, Marked: false, AlreadyRequested: waiting } : ajax(opts));
    await h.open(MOVIE);
    h.click(h.$('[data-id="je-maintainerr-request"]'));
    await h.settle();
    assert.deepEqual(h.toasts(), [key], waiting);
  }
});

test('the change-date dialog shows the current day and previews the day a choice would set', async t => {
  const soon = Date.now() + 5 * 86400000;
  const h = setup(t, { provider: 'reclaimerr', html: card(SERIES, 'Series'), states: { [SERIES]: { Marked: true, DeleteAt: soon, CollectionId: 2 } } });
  h.JE.removalMenu.postpone(SERIES, { Marked: true, DeleteAt: soon }, null);
  const dialog = h.$('.je-mt-dialog');
  assert.ok(dialog.querySelector('.je-mt-when').textContent.length > 0, 'the current day is shown');
  const preview = dialog.querySelector('.je-mt-preview');
  assert.equal(preview.textContent, '');
  const week = dialog.querySelector('.je-mt-day');
  week.dispatchEvent(new h.window.MouseEvent('mouseenter', { bubbles: true }));
  assert.match(preview.textContent, /^reclaimerr_new_date:/);
  week.dispatchEvent(new h.window.MouseEvent('mouseleave', { bubbles: true }));
  assert.equal(preview.textContent, '');
  const days = dialog.querySelector('.je-mt-input');
  days.value = '10';
  days.dispatchEvent(new h.window.Event('input', { bubbles: true }));
  assert.match(preview.textContent, /^reclaimerr_new_date:/);
  h.click(dialog.querySelector('.je-mt-x'));
  assert.equal(h.$('.je-mt-dialog'), null, 'the close button closes it');
});

test('a done action tells the Leaving soon page to reload; a failed one does not', async t => {
  const h = setup(t, { html: card(MOVIE, 'Movie'), states: { [MOVIE]: { Marked: false } } });
  let changed = 0;
  h.window.addEventListener('je-leaving-soon-changed', () => { changed++; });
  await h.JE.removalMenu.act('mark', { itemId: MOVIE }, 'maintainerr_marked', null);
  assert.equal(changed, 1);
  const failing = setup(t, { html: card(MOVIE, 'Movie'), states: { [MOVIE]: { Marked: false } }, fail: { status: 502, error: 'Maintainerr: timed out' } });
  let failed = 0;
  failing.window.addEventListener('je-leaving-soon-changed', () => { failed++; });
  await failing.JE.removalMenu.act('mark', { itemId: MOVIE }, 'maintainerr_marked', null);
  assert.equal(failed, 0);
});

test('with Reclaimerr, the copies of a series are asked for once, as Mark is about to be pressed', async t => {
  const h = setup(t, { provider: 'reclaimerr', html: card(SERIES, 'Series'), states: { [SERIES]: { Marked: false }, copies: { copies: [{ id: 1, name: 'Sonarr' }, { id: 2, name: 'Sonarr 4K' }], guess: 2 } } });
  await h.open(SERIES);
  const row = h.document.querySelector('[data-id="je-maintainerr-mark"]'), asked = () => h.requests.filter(r => r.path.endsWith('/copies')).length;
  for (const [type, clientX] of [['pointerenter', 40], ['pointermove', 41], ['pointerleave', 42]]) row.dispatchEvent(new h.window.MouseEvent(type, { clientX }));
  await new Promise(resolve => setTimeout(resolve, 100)); assert.equal(asked(), 0, 'the pointer only crossed it');
  row.dispatchEvent(new h.window.Event('pointerdown')); await h.settle(); assert.equal(asked(), 1);
  row.click(); await h.settle();
  assert.ok(h.document.querySelector('.je-mt-copy')); assert.equal(asked(), 1);
});
test('with Reclaimerr, marking a series kept in two Sonarr copies asks which copy, preselecting its own (upstream 253bdf78)', async t => {
  const copies = [{ id: 1, name: 'Sonarr', path: '/tv/Show' }, { id: 2, name: 'Sonarr 4K', path: '/tv4k/Show' }];
  // The harness answers a GET by its last path segment: item/<id>/copies reads states.copies.
  const h = setup(t, { provider: 'reclaimerr', html: card(SERIES, 'Series'), states: { [SERIES]: { Marked: false }, copies: { copies, guess: 2 } } });
  await h.open(SERIES);
  h.click(h.$('[data-id="je-maintainerr-mark"]'));
  await h.settle();
  assert.deepEqual(h.requests.map(r => r.path), [`item/${SERIES}`, `item/${SERIES}/copies`]);
  const select = h.$('.je-mt-dialog .je-mt-copy');
  assert.deepEqual([...select.options].map(o => [o.value, o.textContent]), [['1', 'Sonarr'], ['2', 'Sonarr 4K'], ['all', 'reclaimerr_copy_all']]);
  assert.equal(select.value, '2');
  h.click(h.$('.je-mt-dialog').querySelectorAll('.je-mt-day')[2]);
  await h.settle();
  assert.deepEqual(h.requests.at(-1).body.copyIds, [2]);

  // No copy shown to be this one: a day sends nothing until one (or all) is chosen.
  h.JE.removalMenu.postpone(SERIES, { Marked: false }, null, 'mark', undefined, { copies, guess: null });
  const dialog = h.$('.je-mt-dialog');
  const choose = dialog.querySelector('.je-mt-copy');
  assert.equal(choose.value, '');
  assert.equal(choose.options[0].textContent, 'reclaimerr_copy_choose');
  const sent = h.requests.length;
  h.click(dialog.querySelectorAll('.je-mt-day')[2]);
  await h.settle();
  assert.equal(h.requests.length, sent);
  assert.equal(h.document.activeElement, choose);
  choose.value = 'all';
  h.click(dialog.querySelectorAll('.je-mt-day')[2]);
  await h.settle();
  assert.equal(h.requests.at(-1).body.allCopies, true);
  assert.equal(h.requests.at(-1).body.copyIds, undefined);

  // A movie, or a series kept once, asks for no copy.
  h.JE.removalMenu.postpone(SERIES, { Marked: false }, null, 'mark', undefined, { copies: copies.slice(0, 1), guess: null });
  assert.equal(h.$('.je-mt-dialog .je-mt-copy'), null);
});

for (const [zone, now] of [['America/Los_Angeles', '2026-11-20T20:00:00-08:00'], ['Pacific/Auckland', '2026-11-20T08:00:00+13:00']]) test(`the exact-day field offers local days Reclaimerr takes, and starts on one, in ${zone}`, async t => {
  const was = process.env.TZ;
  process.env.TZ = zone;
  t.after(() => { process.env.TZ = was; });
  const h = setup(t, { provider: 'reclaimerr' }), start = Date.parse(now), realNow = h.window.Date.now;
  h.window.Date.now = () => start;
  t.after(() => { h.window.Date.now = realNow; });
  const open = (state, mode) => { h.JE.removalMenu.postpone(SERIES, state, null, mode); return h.$('.je-mt-date'); };

  const scheduled = open({ Marked: true, DeleteAt: start + 3 * 86400000, CollectionId: -4 });
  assert.deepEqual([scheduled.min, scheduled.value], ['2026-11-21', '2026-11-23'], 'tomorrow can be picked');
  assert.equal(open({ Marked: false }, 'mark').value, '2026-12-20');

  // A cleanup candidate only moves later than its deadline, here in the afternoon of the 25th.
  const deadline = new Date(2026, 10, 25, 15).getTime();
  const candidate = open({ Marked: true, DeleteAt: deadline, CollectionId: 2 });
  assert.deepEqual([candidate.min, candidate.value], ['2026-11-26', '2026-11-26']);
  candidate.value = '2026-11-25';
  h.click(h.$('.je-mt-applydate'));
  await h.settle();
  assert.equal(h.requests.length, 0, 'a day it refuses is not sent');
  assert.ok(h.$('.je-mt-dialog'), 'and the dialog stays');
  candidate.value = candidate.min;
  h.click(h.$('.je-mt-applydate'));
  await h.settle();
  assert.ok(Date.parse(h.requests.at(-1).body.date) > deadline);
});

test('the day chooser goes with its page and its user, and keeps the focus while it is open', async t => {
  const h = setup(t, { provider: 'reclaimerr', html: '<button id="behind">page</button>' });
  const open = () => { h.JE.removalMenu.postpone(SERIES, { Marked: false }, h.$('#behind'), 'mark'); return h.$('.je-mt-dialog'); };
  const tab = (shiftKey = false) => {
    const event = new h.window.KeyboardEvent('keydown', { key: 'Tab', shiftKey, bubbles: true, cancelable: true });
    h.document.activeElement.dispatchEvent(event);
    return event.defaultPrevented;
  };
  const dialog = open(), first = dialog.querySelector('.je-mt-x'), last = dialog.querySelector('.je-mt-applydate');
  last.focus();
  assert.equal(tab(), true); assert.equal(h.document.activeElement, first);
  assert.equal(tab(true), true); assert.equal(h.document.activeElement, last);
  dialog.querySelector('.je-mt-input').focus();
  assert.equal(tab(), false, 'inside, Tab moves on by itself');
  h.$('#behind').focus();
  assert.ok(dialog.contains(h.document.activeElement), 'the page behind cannot take the focus');

  h.window.dispatchEvent(new h.window.Event('hashchange'));
  assert.equal(h.$('.je-mt-dialog'), null, 'another page');
  h.$('#behind').focus();
  assert.equal(h.document.activeElement.id, 'behind', 'closed, it lets go');
  open(); h.switchUser();
  assert.equal(h.$('.je-mt-dialog'), null, 'another user');
});

test('the day chooser does not fight over the focus with a menu that closes, and has it once the menu is gone', t => {
  const h = setup(t, { provider: 'reclaimerr', html: '<button id="behind">page</button>' });
  const menu = rivalWindow(h.document, h.$('#behind'));
  h.JE.removalMenu.postpone(SERIES, { Marked: false }, h.$('#behind'), 'mark');
  assert.ok(menu.answers < 10, `the menu had to take the focus back ${menu.answers} times`);
  menu.close();
  assert.ok(h.$('.je-mt-dialog').contains(h.document.activeElement), 'the day chooser has the focus');
});

// What removes a title must reach the one its window names, whatever comes late or changes meanwhile.
const COPIES = { copies: [{ id: 1, name: 'Sonarr' }, { id: 2, name: 'Sonarr 4K' }], guess: 2 };
const MEANWHILE = {
  'another page is open': h => { h.window.history.replaceState(null, '', '#/details?id=ffffffffffffffffffffffffffffffff'); h.window.dispatchEvent(new h.window.Event('hashchange')); },
  'another user is signed in': h => h.switchUser(),
  'another title\'s menu was asked for': h => h.click(h.$(`.card[data-id="${MOVIE}"] [data-action="menu"]`)),
  'the other tool is in use': h => { h.JE.pluginConfig = { ...h.JE.pluginConfig, LeavingSoonProvider: 'maintainerr' }; },
};
for (const [what, happens] of Object.entries(MEANWHILE)) for (const late of ['copies', 'name']) test(`the removal window of a show does not open when its ${late} came late and ${what}`, async t => {
  const h = setup(t, { provider: 'reclaimerr', html: card(SERIES, 'Series') + card(MOVIE, 'Movie'), states: { [SERIES]: { Marked: false }, [MOVIE]: { Marked: false }, copies: COPIES } });
  await h.open(SERIES);
  const { ajax, getItem } = h.window.ApiClient;
  let answer = null;
  const wait = ask => new Promise(resolve => { answer = () => resolve(ask()); });
  if (late === 'copies') h.window.ApiClient.ajax = o => (o.url.includes('/copies') ? wait(() => ajax(o)) : ajax(o));
  else h.window.ApiClient.getItem = (...of) => wait(() => getItem(...of));
  h.click(h.$('[data-id="je-maintainerr-mark"]'));
  await h.settle();
  assert.ok(answer, 'it is asked for');
  h.$('#sheets').textContent = '';
  happens(h);
  await h.settle();
  answer();
  await h.settle();
  assert.equal(h.$('.je-mt-dialog')?.textContent, undefined, 'no window');
  assert.deepEqual(h.requests.filter(r => r.type === 'POST'), []);
});

test('the removal window says which title it is about, and which version or season, in the words of the item whose id it sends', async t => {
  const named = () => h.$('.je-mt-name').textContent;
  const items = { [MOVIE]: { Type: 'Movie', Name: 'Film', ProductionYear: 2019 }, [SERIES]: { Type: 'Series', Name: 'Show', ProductionYear: 2010 }, [SEASON]: { Type: 'Season', Name: 'Season 2', SeriesName: 'Show', ProductionYear: 2012 } };
  const h = setup(t, {
    provider: 'reclaimerr', url: `http://jellyfin.test/web/index.html#/details?id=${MOVIE}`, html: detailPage(VERSION_4K, card(SERIES, 'Series') + card(SEASON, 'Season')),
    states: { [MOVIE]: { Marked: false }, [SERIES]: { Marked: true, CollectionId: -3, DeleteAt: Date.now() + 5 * 86400000 }, [SEASON]: { Marked: false }, copies: COPIES },
  });
  h.window.ApiClient.getItem = async (user, id) => ({ Id: id, ...items[id] });
  for (const [selector, row, name] of [
    ['#itemDetailPage .btnMoreCommands', 'mark', 'Film (2019) · 4K'],
    [`.card[data-id="${SERIES}"] [data-action="menu"]`, 'postpone', 'Show (2010)'],
    [`.card[data-id="${SEASON}"] [data-action="menu"]`, 'mark', 'Show · Season 2'],
  ]) {
    h.$('#sheets').textContent = '';
    await h.openFrom(selector);
    h.click(h.$(`[data-id="je-maintainerr-${row}"]`));
    await h.settle();
    assert.equal(named(), name);
    assert.ok(h.$(`#${h.$('.je-mt-dialog').getAttribute('aria-labelledby')}`).contains(h.$('.je-mt-name')), 'a screen reader says it with the window');
    h.click(h.$('.je-mt-x'));
  }
  assert.deepEqual(h.requests.filter(r => r.type === 'POST'), []);
});

test('a title that cannot be read gets no removal window, and is not marked without one, and the press says so', async t => {
  for (const provider of ['reclaimerr', 'maintainerr']) for (const getItem of [async (user, id) => ({ Id: id, Type: 'Movie' }), async () => { throw Object.assign(new Error('gone'), { status: 404 }); }]) {
    const h = setup(t, { provider, html: card(MOVIE, 'Movie'), states: { [MOVIE]: { Marked: false } } });
    h.window.ApiClient.getItem = getItem;
    await h.open(MOVIE);
    h.click(h.$('[data-id="je-maintainerr-mark"]'));
    await h.settle();
    assert.equal(h.$('.je-mt-dialog')?.textContent, undefined, 'no window');
    assert.equal(h.toasts().length, 1);
    assert.ok(h.toasts()[0].startsWith('maintainerr_failed'), h.toasts()[0]);
  }
});

test('an open removal window, a row and Undo keep to the tool and the user they were made for', async t => {
  const h = setup(t, { provider: 'reclaimerr', html: card(MOVIE, 'Movie') + card(SERIES, 'Series'), states: { [MOVIE]: { Marked: false }, [SERIES]: { Marked: true, CollectionId: 4 } } });
  const use = provider => { h.JE.pluginConfig = { ...h.JE.pluginConfig, LeavingSoonProvider: provider }; };
  const posts = () => h.requests.filter(r => r.type === 'POST'), posted = () => [posts().at(-1).tool, posts().at(-1).path];
  await h.open(MOVIE);
  h.click(h.$('[data-id="je-maintainerr-mark"]'));
  await h.settle();
  use('maintainerr');
  h.click(h.$('.je-mt-dialog').querySelector('.je-mt-day'));
  await h.settle();
  assert.deepEqual(posted(), ['reclaimerr', 'mark'], 'Reclaimerr refuses it: it is off');
  h.click(h.$('.jellyfin-enhanced-toast-action'));
  await h.settle();
  assert.deepEqual(posted(), ['reclaimerr', 'unmark']);

  h.$('#sheets').textContent = '';
  await h.open(SERIES);
  use('reclaimerr');
  h.click(h.$('[data-id="je-maintainerr-keep"]'));
  await h.settle();
  assert.deepEqual(posted(), ['maintainerr', 'unmark']);

  const undo = h.$$('.jellyfin-enhanced-toast-action').at(-1);
  h.$('#sheets').textContent = '';
  await h.open(SERIES);
  const sent = posts().length;
  h.switchUser();
  h.click(undo);
  for (const row of h.$$('.actionSheetScroller [data-id^="je-maintainerr-"]')) h.click(row);
  await h.settle();
  assert.equal(posts().length, sent, 'nothing is sent for the next user');
});

test('two titles whose ⋮ were pressed before the first menu came get no removal rows: either menu can come first', async t => {
  const h = setup(t, { html: card(MOVIE, 'Movie') + card(SERIES, 'Series'), states: { [MOVIE]: { Marked: false }, [SERIES]: { Marked: true } } });
  const press = id => h.click(h.$(`.card[data-id="${id}"] [data-action="menu"]`));
  const menu = async () => { h.$('#sheets').textContent = ''; h.openSheet(['addtocollection', 'share']); await h.frame(); await h.settle(); };
  press(MOVIE); press(SERIES);
  await menu();
  assert.deepEqual(h.rowIds(), []);
  await menu();
  assert.deepEqual(h.rowIds(), []);
  // Both have come: the next menu is its own title's again.
  h.$('#sheets').textContent = '';
  await h.open(MOVIE);
  assert.deepEqual(h.rowIds(), ['je-maintainerr-mark']);
});

test('a right-click counts as a press when a menu comes of it: Jellyfin makes a menu command of it, but on a computer with a touch screen a selection', async t => {
  for (const [brings, rows] of [[true, []], [false, ['je-maintainerr-keep', 'je-maintainerr-postpone']]]) {
    const h = setup(t, { html: card(MOVIE, 'Movie') + card(SERIES, 'Series'), states: { [MOVIE]: { Marked: false }, [SERIES]: { Marked: true } } }), poster = h.$(`.card[data-id="${MOVIE}"]`);
    if (brings) poster.addEventListener('contextmenu', () => { poster.dispatchEvent(new h.window.CustomEvent('command', { bubbles: true, detail: { command: 'menu' } })); });
    poster.dispatchEvent(new h.window.MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    await h.settle();
    await h.open(SERIES);
    assert.deepEqual(h.rowIds(), rows, `it brings a menu: ${brings}`);
  }
});

/** Jellyfin's own part of a card's ⋮: it reads the title in the press, and without an answer there is no menu. */
function jellyfinAsks(h, answers) {
  h.window.ApiClient.getItem = (user, id) => answers[id];
  for (const button of h.$$('.card [data-action="menu"]')) button.addEventListener('click', () => { h.window.ApiClient.getItem('me', button.closest('.card').dataset.id).catch(() => {}); });
}

test('a menu is told by whose title Jellyfin has read: a ⋮ it could not read, or is still reading, does not keep the rows from the other title', async t => {
  const KEEP = ['je-maintainerr-keep', 'je-maintainerr-postpone'], read = id => Promise.resolve({ Id: id });
  const failed = Promise.reject(Object.assign(new Error('HTTP 500'), { status: 500 }));
  failed.catch(() => {});
  for (const [what, first, second, menus] of [
    ['the first could not be read', failed, read(SERIES), [KEEP]],
    ['the first is still being read', new Promise(() => {}), read(SERIES), [KEEP]],
    ['the second is still being read: the first menu is the first title\'s', read(MOVIE), null, [[], KEEP]],
    ['both are read', read(MOVIE), read(SERIES), [[], []]],
  ]) {
    const h = setup(t, { html: card(MOVIE, 'Movie') + card(SERIES, 'Series'), states: { [MOVIE]: { Marked: false }, [SERIES]: { Marked: true } } });
    let answer = null;
    jellyfinAsks(h, { [MOVIE]: first, [SERIES]: second ?? new Promise(resolve => { answer = resolve; }) });
    for (const id of [MOVIE, SERIES]) h.click(h.$(`.card[data-id="${id}"] [data-action="menu"]`));
    await h.settle();
    for (const rows of menus) {
      h.$('#sheets').textContent = '';
      h.openSheet(['addtocollection', 'share']);
      // (Twice: the rows change the menu themselves, and it is looked at again while another one may come.)
      for (let look = 0; look < 2; look++) {
        await h.frame();
        await h.settle();
        assert.deepEqual(h.rowIds(), rows, what);
      }
      answer?.({ Id: SERIES });
      await h.settle();
    }
  }
});

test('a menu that never came keeps the rows away for its own 30 seconds, however many ⋮ are pressed meanwhile', async t => {
  const h = setup(t, { html: card(MOVIE, 'Movie') + card(SERIES, 'Series'), states: { [MOVIE]: { Marked: false }, [SERIES]: { Marked: false } } });
  const realNow = h.window.Date.now, start = Date.now(), rows = [];
  let now = start;
  h.window.Date.now = () => now;
  t.after(() => { h.window.Date.now = realNow; });
  h.click(h.$(`.card[data-id="${MOVIE}"] [data-action="menu"]`));
  for (const [i, second] of [2, 10, 18, 26, 34, 42].entries()) {
    now = start + second * 1000;
    h.$('#sheets').textContent = '';
    await h.open(i % 2 ? MOVIE : SERIES);
    rows.push(h.rowIds().length);
  }
  assert.deepEqual(rows, [0, 0, 0, 0, 1, 1]);
});

test('a menu that comes when another page is open gets no removal rows', async t => {
  for (const provider of ['maintainerr', 'reclaimerr']) {
    const h = setup(t, { provider, html: card(MOVIE, 'Movie'), states: { [MOVIE]: { Marked: false } } });
    h.click(h.$(`.card[data-id="${MOVIE}"] [data-action="menu"]`));
    MEANWHILE['another page is open'](h);
    h.openSheet(['addtocollection', 'share']);
    await h.frame();
    await h.settle();
    assert.deepEqual(h.rowIds(), [], provider);
  }
});

test('what was done names its title: Mark and its Undo, Keep, Postpone and a request', async t => {
  const says = async (h, button) => { h.click(button); await h.settle(); return h.toasts().at(-1); };
  let h = setup(t, { url: `http://jellyfin.test/web/index.html#/details?id=${MOVIE}`, html: detailPage(VERSION_4K), states: { [MOVIE]: { Marked: false } } });
  await h.openFrom('#itemDetailPage .btnMoreCommands');
  assert.match(await says(h, h.$('[data-id="je-maintainerr-mark"]')), /^maintainerr_marked.*Film \(2019\) · 4K/);
  assert.match(await says(h, h.$('.jellyfin-enhanced-toast-action')), /^maintainerr_kept.*Film \(2019\) · 4K/);

  const marked = { html: card(MOVIE, 'Movie'), states: { [MOVIE]: { Marked: true, DeleteAt: Date.now() + 5 * 86400000 } } };
  h = setup(t, marked);
  await h.open(MOVIE);
  assert.match(await says(h, h.$('[data-id="je-maintainerr-keep"]')), /^maintainerr_kept.*Film \(2019\)/);

  h = setup(t, marked);
  await h.open(MOVIE);
  h.click(h.$('[data-id="je-maintainerr-postpone"]'));
  await h.settle();
  assert.match(await says(h, h.$('.je-mt-day')), /^maintainerr_postponed.*Film \(2019\)/);

  h = setup(t, { provider: 'reclaimerr', admin: false, requests: true, html: card(MOVIE, 'Movie'), states: { [MOVIE]: { Marked: false, canRequest: true } } });
  await h.open(MOVIE);
  assert.match(await says(h, h.$('[data-id="je-maintainerr-request"]')), /^reclaimerr_requested.*Film \(2019\)/);
});

test('while the address is ahead of the page, the ⋮ of the title that is leaving the screen gets no removal rows', async t => {
  const stamped = id => detailPage(VERSION_4K).replace('⋮</button>', `⋮</button><button class="btnPlaystate" data-id="${id}" data-type="Movie"></button>`);
  for (const [shown, rows] of [[SERIES, []], [MOVIE, ['je-maintainerr-mark']]]) {
    const h = setup(t, { url: `http://jellyfin.test/web/index.html#/details?id=${MOVIE}`, html: stamped(shown), states: { [MOVIE]: { Marked: false }, [SERIES]: { Marked: false } } });
    await h.openFrom('#itemDetailPage .btnMoreCommands');
    assert.deepEqual(h.rowIds(), rows);
  }
});

test('the copy that was chosen is sent with the Reclaimerr that numbered it', async t => {
  const h = setup(t, { provider: 'reclaimerr', html: card(SERIES, 'Series'), states: { [SERIES]: { Marked: false }, copies: { ...COPIES, source: 'ab12' } } });
  await h.open(SERIES);
  h.click(h.$('[data-id="je-maintainerr-mark"]'));
  await h.settle();
  h.click(h.$('.je-mt-dialog').querySelector('.je-mt-day'));
  await h.settle();
  assert.deepEqual([h.requests.at(-1).body.copyIds, h.requests.at(-1).body.source], [[2], 'ab12']);
});

test('with more than one copy, the window and what was done name the one it is about: by its folder, and by its version', async t => {
  const says = async (h, button) => { h.click(button); await h.settle(); return h.toasts().at(-1); };
  // One of two entries of the film; without a version picked, Reclaimerr takes the film's own file.
  let h = setup(t, { provider: 'reclaimerr', html: card(MOVIE, 'Movie'), states: { [MOVIE]: { Marked: false, Copy: 'movies4k', Version: '2160p' } } });
  await h.open(MOVIE);
  h.click(h.$('[data-id="je-maintainerr-mark"]'));
  await h.settle();
  assert.equal(h.$('.je-mt-name').textContent, 'Film (2019) · 2160p · movies4k');
  assert.match(await says(h, h.$('.je-mt-day')), /^maintainerr_marked.*Film \(2019\) · 2160p · movies4k(maintainerr_undo)?$/);

  // Picked on the page: that one.
  h = setup(t, { provider: 'reclaimerr', url: `http://jellyfin.test/web/index.html#/details?id=${MOVIE}`, html: detailPage(VERSION_HD), states: { [MOVIE]: { Marked: false, Copy: 'movies4k', Version: '4K' } } });
  await h.openFrom('#itemDetailPage .btnMoreCommands');
  h.click(h.$('[data-id="je-maintainerr-mark"]'));
  await h.settle();
  assert.equal(h.$('.je-mt-name').textContent, 'Film (2019) · 1080p · movies4k');
  h.click(h.$('.je-mt-x'));

  // Maintainerr is asked by the press: its answer says which version leaves.
  h = setup(t, { html: card(MOVIE, 'Movie'), states: { [MOVIE]: { Marked: false } } });
  const { ajax } = h.window.ApiClient;
  h.window.ApiClient.ajax = async o => ({ ...await ajax(o), ...(o.type === 'POST' ? { Version: '1080p' } : {}) });
  await h.open(MOVIE);
  assert.match(await says(h, h.$('[data-id="je-maintainerr-mark"]')), /^maintainerr_marked.*Film \(2019\) · 1080p(maintainerr_undo)?$/);
  assert.match(await says(h, h.$('.jellyfin-enhanced-toast-action')), /^maintainerr_kept.*Film \(2019\)(maintainerr_undo)?$/);

  // The Leaving Soon page knows the title: the window adds which copy it is.
  h = setup(t, { provider: 'reclaimerr', states: { [SERIES]: { Marked: true, CollectionId: -3, Copy: 'tv4k' } } });
  h.JE.removalMenu.postpone(SERIES, { Marked: true, DeleteAt: Date.now() + 5 * 86400000, Name: 'Show (2010)', Tool: 'reclaimerr' }, null);
  await h.settle();
  assert.equal(h.$('.je-mt-name').textContent, 'Show (2010) · tv4k');
  assert.match(await says(h, h.$('.je-mt-day')), /^maintainerr_postponed.*Show \(2010\) · tv4k(maintainerr_undo)?$/);
});

test('what was done, its Undo and a failure name the copy that was sent, not the one whose menu was opened', async t => {
  // The menu of the 4K entry. Where the copy cannot be told, somebody has to choose.
  for (const guess of [2, null]) for (const [chosen, label, sent] of [['1', 'Sonarr', { copyIds: [1] }], ['2', 'Sonarr 4K', { copyIds: [2] }], ['all', 'reclaimerr_copy_all', { allCopies: true }]]) {
    const h = setup(t, { provider: 'reclaimerr', html: card(SERIES, 'Series'), states: { [SERIES]: { Marked: false, Copy: 'tv4k' }, copies: { ...COPIES, guess } } });
    const name = `Film (2019) · ${label}`, open = async () => { h.$('#sheets').textContent = ''; await h.open(SERIES); h.click(h.$('[data-id="je-maintainerr-mark"]')); await h.settle(); };
    const choose = value => { const select = h.$('.je-mt-copy'); select.value = value; select.dispatchEvent(new h.window.Event('change', { bubbles: true })); };
    await open();
    assert.equal(h.$('.je-mt-name').textContent, 'Film (2019) · tv4k');
    choose(chosen);
    assert.equal(h.$('.je-mt-name').textContent, name, 'the window follows the choice');
    // By a number of days; the other way is the exact date.
    if (guess) h.click(h.$('.je-mt-day'));
    else h.click(h.$('.je-mt-applydate'));
    await h.settle();
    const { copyIds, allCopies } = h.requests.at(-1).body;
    assert.deepEqual(copyIds ? { copyIds } : { allCopies }, sent);
    assert.deepEqual(h.toasts(), [`maintainerr_marked${name}maintainerr_undo`]);
    const undo = h.$('.jellyfin-enhanced-toast-action');
    h.click(undo);
    await h.settle();
    assert.equal(h.requests.at(-1).path, 'unmark');
    assert.equal(h.toasts().at(-1), `maintainerr_kept${name}`);

    h.window.ApiClient.ajax = (ajax => async o => { if (o.type === 'POST') throw Object.assign(new Error('HTTP 400'), { status: 400, json: async () => ({ error: 'It is off.' }) }); return ajax(o); })(h.window.ApiClient.ajax);
    h.click(undo);
    await h.settle();
    assert.equal(h.toasts().at(-1), `maintainerr_failed:It is off.${name}`, 'Undo');
    await open();
    choose(chosen);
    h.click(h.$('.je-mt-day'));
    await h.settle();
    assert.equal(h.toasts().at(-1), `maintainerr_failed:It is off.${name}`);
  }

  // Nothing chosen: the copy the window came with is what is sent and said.
  const h = setup(t, { provider: 'reclaimerr', html: card(SERIES, 'Series'), states: { [SERIES]: { Marked: false, Copy: 'tv4k' }, copies: COPIES } });
  await h.open(SERIES);
  h.click(h.$('[data-id="je-maintainerr-mark"]'));
  await h.settle();
  h.click(h.$('.je-mt-day'));
  await h.settle();
  assert.deepEqual([h.requests.at(-1).body.copyIds, h.toasts()], [[2], ['maintainerr_markedFilm (2019) · Sonarr 4Kmaintainerr_undo']]);
});

test('a title that Maintainerr took no notice of is not called marked, and has no Undo', async t => {
  const h = setup(t, { html: card(MOVIE, 'Movie'), states: { [MOVIE]: { Marked: false } } }), { ajax } = h.window.ApiClient;
  h.window.ApiClient.ajax = async o => ({ ...await ajax(o), ...(o.type === 'POST' ? { Marked: false, Problem: 'It is not on the list.' } : {}) });
  await h.open(MOVIE);
  h.click(h.$('[data-id="je-maintainerr-mark"]'));
  await h.settle();
  assert.deepEqual(h.toasts(), ['maintainerr_failed:It is not on the list.']);
  assert.equal(h.$('.jellyfin-enhanced-toast-action'), null);
  // It can be marked again.
  h.$('#sheets').textContent = '';
  await h.open(MOVIE);
  assert.deepEqual(h.rowIds(), ['je-maintainerr-mark']);
});

test('Jellyfin\'s reads are listened to only for somebody who has the removal rows, and no longer than that', async t => {
  const PEOPLE = {
    'no tool': [{ available: false }, false],
    'an administrator': [{}, true],
    'somebody who may ask for removals': [{ admin: false, provider: 'reclaimerr', requests: true }, true],
    'somebody who may not': [{ admin: false }, false],
  };
  for (const [who, [options, listens]] of Object.entries(PEOPLE)) for (const type of ['Movie', 'Episode']) {
    const h = setup(t, { ...options, html: card(MOVIE, type), states: { [MOVIE]: { Marked: false } } }), client = h.window.ApiClient, own = client.getItem;
    h.click(h.$(`.card[data-id="${MOVIE}"] [data-action="menu"]`));
    await h.settle();
    assert.equal(client.getItem !== own, listens, `${who}, ${type}`);
    h.switchUser();
    assert.equal(client.getItem, own, `${who}, ${type}: signed out`);
  }

  // Somebody else has wrapped it since: theirs stays, and reads as before.
  const h = setup(t, { html: card(MOVIE, 'Movie'), states: { [MOVIE]: { Marked: false } } }), client = h.window.ApiClient;
  h.click(h.$(`.card[data-id="${MOVIE}"] [data-action="menu"]`));
  const inner = client.getItem, outer = client.getItem = (user, id) => inner.call(client, user, id);
  h.switchUser();
  assert.equal(client.getItem, outer);
  assert.equal((await client.getItem('me', MOVIE)).Name, 'Film');
});

test('switching the removal tool off takes the listening off again', async t => {
  let feature;
  const h = createHarness({ JE: { pluginConfig: { MaintainerrActionsAvailable: true }, t: key => key, live: { switched(one) { if (one.name === 'removal-menu') feature = one; return () => {}; } } } });
  t.after(() => h.close?.());
  for (const file of ['enhanced/config.js', 'core/ui-kit.js', 'core/dom-observer.js', 'tags/tag-item-menu.js']) h.load(file);
  h.document.body.innerHTML = card(MOVIE, 'Movie');
  const client = h.window.ApiClient = createApiClient({ getCurrentUser: async () => ({ Policy: { IsAdministrator: true } }), getItem: async (user, id) => ({ Id: id }), ajax: async () => ({ Supported: true }) }), own = client.getItem;
  const undo = [];
  feature.start(done => { undo.push(done); });
  h.document.querySelector('[data-action="menu"]').click();
  assert.notEqual(client.getItem, own);
  for (const done of undo.reverse()) done();
  assert.equal(client.getItem, own);
});

test('on a phone Back closes the window that asks for the days of a postponement, and the page stays', async t => {
  const h = setup(t);
  await checkPhoneBack(h, { open: async () => { h.JE.removalMenu.postpone(SERIES, { Marked: true, DeleteAt: null }, null); await h.settle(); }, find: () => h.$('.je-mt-dialog') });
});
