// Remove from Continue Watching / Next Up in jellyfin-web's item menu and its multi-select menu,
// through the real entry point: JE.initializeEnhancedScript (events.js) registers the action-sheet
// subscriber on the real shared body observer, and the real removal modules inject the rows.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHarness } from '../helpers/harness.mjs';
import { checkWindow } from '../helpers/window-keys.mjs';

const RESUME = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const NEXT = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
const SHEET_SELECTOR = '.actionSheet, .actionSheetScroller, .dialogContainer';

/** A jellyfin-web card with its ⋮ button and multi-select checkbox. */
const card = (id, ticks) => `<div class="card" data-id="${id}"${ticks ? ' data-positionticks="1200000000"' : ''}><div class="cardBox"><label><input type="checkbox" class="chkItemSelect"></label><button is="paper-icon-button-light" data-action="menu" class="cardOverlayButton">⋮</button><div class="cardText">Title ${id.slice(0, 4)}</div></div></div>`;

// Native home rows: Continue Watching is a playback-monitored row whose cards carry a position;
// Next Up's heading links to the Next Up list.
const HOME = `<div class="homePage">
  <div class="verticalSection section1"><h2 class="sectionTitle">Continue Watching</h2><div class="itemsContainer" data-monitor="videoplayback,markplayed">${card(RESUME, true)}</div></div>
  <div class="verticalSection section2"><a href="#/list?type=nextup"><h2 class="sectionTitle">Next Up</h2></a><div class="itemsContainer">${card(NEXT, false)}</div></div>
</div>`;

function setup(t, settings) {
  const h = createHarness({
    html: HOME,
    url: 'http://jellyfin.test/web/index.html#/home',
    JE: {
      pluginConfig: { DisableAllShortcuts: true }, currentSettings: settings, state: {},
      t: key => key, isVideoPage: () => false,
      injectGlobalStyles() {}, addPluginMenuButton() {}, addUserMenuLink() {}, addRandomButton() {}, addUserPreferencesLink() {}, applySavedStylesWhenReady() {},
    },
  });
  t.after(() => h.close());
  h.load('core/dom-observer.js');
  h.JE.helpers = {
    onBodyMutation: (id, fn, options) => h.JE.core.dom.onBodyMutation(id, fn, options),
    createObserver: (id, fn, target, config) => h.JE.core.dom.createObserver(id, fn, target, config),
    throttle: fn => fn,
  };
  h.load('enhanced/homeremoval/features-remove-home.js');
  h.load('enhanced/homeremoval/features-remove-multiselect.js');
  h.load('enhanced/events.js');
  h.JE.initializeEnhancedScript();

  // Every query for the action-sheet selectors: the scan the subscriber runs over each batch.
  const scans = [];
  const proto = h.window.Element.prototype;
  for (const name of ['matches', 'querySelector', 'closest']) {
    const original = proto[name];
    proto[name] = function (selector) { if (selector === SHEET_SELECTOR) scans.push(name); return original.call(this, selector); };
  }
  const frame = () => new Promise(resolve => h.window.requestAnimationFrame(() => setTimeout(resolve, 0)));
  const settle = async () => { await new Promise(resolve => setTimeout(resolve, 0)); await frame(); await frame(); };
  const press = id => h.document.querySelector(`.card[data-id="${id}"] [data-action="menu"]`)
    .dispatchEvent(new h.window.MouseEvent('mousedown', { bubbles: true, cancelable: true }));
  /** jellyfin-web's actionSheet.show: the sheet is built detached, then its dialog container goes into <body>. */
  const openSheet = (rows) => {
    const container = h.document.createElement('div');
    container.className = 'dialogContainer';
    container.innerHTML = `<div class="focuscontainer dialog actionSheet opened"><div class="actionSheetContent"><div class="actionSheetScroller scrollY">${rows.map(id => `<button is="emby-button" type="button" class="listItem listItem-button actionSheetMenuItem" data-id="${id}"><div class="listItemBody actionsheetListItemBody"><div class="listItemBodyText actionSheetItemText">${id}</div></div></button>`).join('')}</div></div></div>`;
    h.document.body.append(container);
    return container;
  };
  const closeSheets = () => h.document.querySelectorAll('.dialogContainer').forEach(el => el.remove());
  const rowIds = sheet => [...sheet.querySelectorAll('.actionSheetMenuItem')].map(el => el.getAttribute('data-id'));
  return { ...h, scans, settle, press, openSheet, closeSheets, rowIds };
}

const ITEM_ROWS = ['resume', 'play', 'addtoplaylist', 'markplayed'];
const MULTI_ROWS = ['selectall', 'addtocollection', 'markplayed', 'refresh'];

test('tags drawn on posters do not have the player, the header and the rating boxes looked through; anything else on the page does', async t => {
  const h = setup(t, {}); let looks = 0, ratings = 0;
  h.JE.addRandomButton = () => { looks++; };
  Object.assign(h.JE.pluginConfig, { ColoredRatingsEnabled: true });
  h.JE.cdn = { url: (_source, file) => `/cdn/${file}` };
  h.load('extras/colored-ratings.js'); h.JE.initializeColoredRatings();
  await h.settle(); looks = 0;
  const query = h.document.querySelectorAll.bind(h.document);
  h.document.querySelectorAll = selector => { if (selector === '.mediaInfoOfficialRating') ratings++; return query(selector); };
  const box = h.document.querySelector('.card .cardBox');
  for (let i = 0; i < 10; i++) { box.append(h.document.createElement('span')); await h.settle(); }
  await new Promise(resolve => setTimeout(resolve, 150));
  assert.deepEqual([looks, ratings], [0, 0]);
  h.document.body.insertAdjacentHTML('beforeend', '<div class="mediaInfoOfficialRating">PG</div>'); await h.settle();
  await new Promise(resolve => setTimeout(resolve, 150));
  assert.deepEqual([looks, ratings], [1, 1]);
  assert.equal(h.document.querySelector('.mediaInfoOfficialRating').getAttribute('rating'), 'PG');
});

test('with Remove on, the item menus of Continue Watching and Next Up get their Remove row', async t => {
  const h = setup(t, { removeContinueWatchingEnabled: true });
  h.press(RESUME);
  const resumeSheet = h.openSheet(ITEM_ROWS); await h.settle();
  assert.deepEqual(h.rowIds(resumeSheet), ['resume', 'remove-continue-watching', 'play', 'addtoplaylist', 'markplayed']);
  assert.equal(resumeSheet.querySelector('[data-id="remove-continue-watching"]').dataset.jeSurface, 'continuewatching');
  h.closeSheets();
  h.press(NEXT);
  const nextSheet = h.openSheet(ITEM_ROWS); await h.settle();
  const row = nextSheet.querySelector('[data-id="remove-continue-watching"]');
  assert.equal(row.dataset.jeSurface, 'nextup');
  assert.equal(row.textContent, 'remove_from_next_up');
});

test('with Remove on, the multi-select menu gets Remove without any item menu press', async t => {
  const h = setup(t, { removeContinueWatchingEnabled: true });
  h.document.querySelector(`.card[data-id="${RESUME}"] .chkItemSelect`).checked = true;
  const sheet = h.openSheet(MULTI_ROWS); await h.settle();
  assert.deepEqual(h.rowIds(sheet), ['selectall', 'addtocollection', 'markplayed', 'refresh', 'je-multiselect-remove']);
});

test('the question of the multi-select Remove is a dialog that has the keyboard, holds it and gives it back', async t => {
  const h = setup(t, { removeContinueWatchingEnabled: true });
  h.load('core/ui-kit.js');
  for (const box of h.document.querySelectorAll('.chkItemSelect')) box.checked = true;
  const sheet = h.openSheet(MULTI_ROWS); await h.settle();
  const opener = h.document.createElement('button'); h.document.body.append(opener);
  const { back } = await checkWindow(h, { opener, open: async () => { sheet.querySelector('[data-id="je-multiselect-remove"]').click(); await h.settle(); opener.isConnected; },
    find: () => h.document.querySelector('.je-remove-confirm-overlay') });
  back();
});

test('A of a controller in the Xbox app, held too long on Remove for several titles, does not answer the question; the next press does', async t => {
  const h = setup(t, { removeContinueWatchingEnabled: true });
  h.load('core/ui-kit.js');
  // Jellyfin's keyboardNavigation.js: this number presses what has the focus, each time it comes.
  h.window.addEventListener('keydown', event => { if (event.keyCode === 195) h.document.activeElement.click(); });
  const key = repeat => h.document.activeElement.dispatchEvent(new h.window.KeyboardEvent('keydown', { key: 'Unidentified', keyCode: 195, repeat, bubbles: true, cancelable: true }));
  for (const box of h.document.querySelectorAll('.chkItemSelect')) box.checked = true;
  const sheet = h.openSheet(MULTI_ROWS); await h.settle();
  sheet.querySelector('[data-id="je-multiselect-remove"]').click(); await h.settle();
  const question = () => h.document.querySelector('.je-remove-confirm-overlay');
  key(true); key(true); await h.settle();
  assert.ok(question());
  key(false); await h.settle();
  assert.equal(question(), null);
});

test('with Remove off (the default), no menu gets a Remove row and batches are not scanned', async t => {
  const h = setup(t, { removeContinueWatchingEnabled: false });
  h.press(RESUME);
  const sheet = h.openSheet(ITEM_ROWS); await h.settle();
  assert.deepEqual(h.rowIds(sheet), ITEM_ROWS);
  h.closeSheets(); await h.settle();
  h.document.querySelector(`.card[data-id="${RESUME}"] .chkItemSelect`).checked = true;
  const multi = h.openSheet(MULTI_ROWS); await h.settle();
  assert.deepEqual(h.rowIds(multi), MULTI_ROWS);
  // A page build is the common batch: nothing walks it for a sheet.
  h.scans.length = 0;
  const page = h.document.createElement('div');
  page.innerHTML = `<div class="itemsContainer">${card('cccccccccccccccccccccccccccccccc', false).repeat(50)}</div>`;
  h.document.body.append(page); await h.settle();
  assert.deepEqual(h.scans, []);
});

test('turning Remove on without a reload applies from the next menu, and off again removes nothing open', async t => {
  const h = setup(t, { removeContinueWatchingEnabled: false });
  h.press(RESUME);
  const before = h.openSheet(ITEM_ROWS); await h.settle();
  assert.equal(before.querySelector('[data-id="remove-continue-watching"]'), null);
  h.closeSheets();
  // The panel toggle writes the live settings object.
  h.JE.currentSettings.removeContinueWatchingEnabled = true;
  h.press(RESUME);
  const after = h.openSheet(ITEM_ROWS); await h.settle();
  assert.ok(after.querySelector('[data-id="remove-continue-watching"]'));
  h.JE.currentSettings.removeContinueWatchingEnabled = false;
  after.querySelector('.actionSheetScroller').append(h.document.createElement('div')); await h.settle();
  assert.ok(after.querySelector('[data-id="remove-continue-watching"]'), 'an open sheet keeps its row, as before');
  h.closeSheets();
  h.press(RESUME);
  const off = h.openSheet(ITEM_ROWS); await h.settle();
  assert.equal(off.querySelector('[data-id="remove-continue-watching"]'), null);
});

test('a user switch follows the incoming user\'s Remove setting', async t => {
  const h = setup(t, { removeContinueWatchingEnabled: true });
  // plugin.js resets the settings to {} at once, then loads the next user's.
  h.JE.currentSettings = {};
  h.press(RESUME);
  const reset = h.openSheet(ITEM_ROWS); await h.settle();
  assert.equal(reset.querySelector('[data-id="remove-continue-watching"]'), null);
  h.closeSheets();
  h.JE.currentSettings = { removeContinueWatchingEnabled: true };
  h.press(RESUME);
  const next = h.openSheet(ITEM_ROWS); await h.settle();
  assert.ok(next.querySelector('[data-id="remove-continue-watching"]'));
});

test('a multi-select menu opened while the incoming user\'s settings load gets Remove when they land before the frame', async t => {
  const h = setup(t, { removeContinueWatchingEnabled: false });
  // Sign-in as a user with Remove on: plugin.js has reset the settings to {} and is fetching theirs.
  h.JE.currentSettings = {};
  h.document.querySelector(`.card[data-id="${RESUME}"] .chkItemSelect`).checked = true;
  const sheet = h.openSheet(MULTI_ROWS);
  // The observer has seen the sheet; the settings arrive before the next animation frame.
  await new Promise(resolve => setTimeout(resolve, 0));
  h.JE.currentSettings = { removeContinueWatchingEnabled: true };
  await h.settle();
  assert.deepEqual(h.rowIds(sheet), [...MULTI_ROWS, 'je-multiselect-remove']);
});

test('with the settings not loaded yet, batches are still scanned as before', async t => {
  const h = setup(t, {});
  h.scans.length = 0;
  const page = h.document.createElement('div');
  page.innerHTML = `<div class="itemsContainer">${card('cccccccccccccccccccccccccccccccc', false)}</div>`;
  h.document.body.append(page); await h.settle();
  assert.ok(h.scans.length > 0);
});
