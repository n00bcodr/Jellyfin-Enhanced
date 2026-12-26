import test from 'node:test';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { createHarness, plain, deferred } from '../helpers/harness.mjs';
import settingsMatrix from '../helpers/settings-matrix.cjs';
import { sharedWindow } from '../helpers/shared-window.mjs';
import { rivalWindow } from '../helpers/rival-window.mjs';

const KIDS = '22222222222222222222222222222222';
const MOVIE = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const SERIES = 'cccccccccccccccccccccccccccccccc';
const EPISODE = 'dddddddddddddddddddddddddddddddd';
const PERSON = 'eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee';

const ITEMS = {
  [MOVIE]: { Id: MOVIE, Name: 'Movie <b>One</b><img src=x onerror=alert(1)>', Type: 'Movie' },
  [SERIES]: { Id: SERIES, Name: 'Series One', Type: 'Series' },
  [EPISODE]: { Id: EPISODE, Name: 'Pilot', Type: 'Episode', SeriesId: 'cccccccc-cccc-cccc-cccc-cccccccccccc' },
  [PERSON]: { Id: PERSON, Name: 'Someone', Type: 'Person' },
};

/** A Jellyfin 12 card with its ⋮ button. */
const card = (id, type) => `<div class="card overflowPortraitCard" data-id="${id}" data-type="${type}"><div class="cardBox"><div class="cardScalable"><a class="cardImageContainer"></a><div class="cardOverlayContainer"><button is="paper-icon-button-light" data-action="menu" class="cardOverlayButton">⋮</button></div></div><div class="cardText">t</div></div></div>`;
const detailPage = '<div id="itemDetailPage" class="page"><div class="detailButtons"><button class="btnMoreCommands detailButton">⋮</button></div></div>';

/** What a page of one test is made of: the server's answers and what the page sent, showed and registered. */
const newState = ({ admin = false, tagData = (id) => ({ Id: id, Type: ITEMS[id]?.Type || 'Movie', LibraryId: KIDS, Genres: [] }) }) => ({
  admin, tagData, writes: [], toasts: [], requests: [], patches: [],
  io: { saveStatus: 200, user: 'user-a', server: 'server-a', epoch: 0, config: { TagLookItemOverrides: null }, conflict: 0 },
});

/** The menu and editor modules in a window whose Jellyfin answers from `at.now`, the state of the test at hand. */
function openPage(at) {
  const h = createHarness({
    html: '<div id="sheets"></div>',
    JE: {
      currentSettings: {},
      pluginConfig: {},
      t: (key, params) => params ? `${key}:${Object.values(params).join('|')}` : key,
      escapeHtml: (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'),
      // As config.js: a failure runs onError (unless its session ended) before it rejects.
      saveUserSettings: (file, doc, options = {}) => {
        const { io, writes } = at.now;
        return Promise.resolve(io.save ? io.save(doc) : io.saveStatus === 200 ? (writes.push(plain(doc)), undefined) : Promise.reject(Object.assign(new Error('Internal Server Error'), { status: io.saveStatus })))
          .catch(async (err) => { if (options.isCurrent && !options.isCurrent()) return; await options.onError?.(err); throw err; });
      },
      session: { onUserChange: (name, fn) => at.userChange.push(fn), getEpoch: () => at.now.io.epoch, getUserId: () => at.now.io.user },
    },
    apiClient: {
      getCurrentUserId: () => at.now.io.user,
      serverId: () => at.now.io.server,
      getUrl: (path, query) => `http://jellyfin.test/${path.replace(/^\//, '')}${query ? `?${new URLSearchParams(query)}` : ''}`,
      getItem: async (userId, id) => { at.now.requests.push(`item:${id}`); return ITEMS[id] ? { ...ITEMS[id] } : null; },
      getCurrentUser: async () => ({ Policy: { IsAdministrator: at.now.admin } }),
      getPluginConfiguration: async () => at.now.io.get ? at.now.io.get() : structuredClone(at.now.io.config),
      getScaledImageUrl: (id) => `http://jellyfin.test/Items/${id}/Images/Primary`,
      ajax: async ({ url: target, data }) => {
        const { io, requests, writes, patches, tagData } = at.now;
        requests.push(target);
        const u = new URL(target);
        if (u.pathname.includes('/JellyfinEnhanced/tag-data/')) return { Items: (await Promise.all(JSON.parse(data).map(tagData))).filter(Boolean) };
        if (u.pathname.endsWith('/JellyfinEnhanced/admin/configuration')) {
          const body = JSON.parse(data);
          patches.push(body);
          if (io.patch) return io.patch(body);
          if (io.conflict-- > 0) throw Object.assign(new Error('Conflict'), { status: 409 });
          const values = { ...body.Changes };
          const mutation = values.TagLookItemOverrides;
          if (mutation && !Array.isArray(mutation)) {
            const ids = new Set([...mutation.Remove, ...mutation.Set.map(e => e.ItemId)]);
            values.TagLookItemOverrides = [...(io.config.TagLookItemOverrides || []).filter(e => !ids.has(e.ItemId)), ...mutation.Set].sort((a,b) => b.LockedAt - a.LockedAt);
            if (!values.TagLookItemOverrides.length) values.TagLookItemOverrides = null;
          }
          io.config = { ...io.config, ...values };
          return { values };
        }
        if (u.pathname.includes('/user-settings/')) { writes.push(JSON.parse(data).Settings); return io.userSave?.() || {}; }
        throw new Error(`unexpected ${target}`);
      },
    },
  });
  for (const file of ['core/ui-kit.js', 'core/dom-observer.js', 'core/tag-renderer-base.js', 'core/tag-layout.js', 'core/tag-look.js', 'tags/tag-pipeline.js', 'enhanced/settingspanel/ui-panel-tag-preview.js', 'tags/tag-item-editor.js', 'tags/tag-item-menu.js']) h.load(file);
  return h;
}

const newPage = () => ({ now: newState({}), userChange: [] });
/** Tells the modules that the user changed: they close what is open and drop what they hold. */
const userChanged = (at) => { for (const fn of at.userChange) fn(); };
const shared = newPage();
const sharedPage = sharedWindow({
  open: () => { shared.userChange.length = 0; return openPage(shared); },
  leave: async () => { userChanged(shared); await new Promise((resolve) => setTimeout(resolve, 0)); },
});

/**
 * The item menu row and the item editor over the real layout controller,
 * tag look module and tag pipeline (batch mode: /tag-data), with the
 * Jellyfin API mocked: items, the current user, the user settings save,
 * the plugin configuration and the Media Tags field patch.
 * The modules are loaded once for the file; the page, the settings and the
 * server are each test's own. `own`: a window for this test alone, which
 * loads further modules.
 */
function setup(t, { settings = {}, plugin = {}, html = '', url, own = false, ...server } = {}) {
  const at = own ? newPage() : shared;
  const h = own ? openPage(at) : sharedPage(t);
  if (own) t.after(() => h.close());
  const state = at.now = newState(server);
  const { writes, toasts, requests, patches, io } = state;
  if (url) h.window.history.replaceState(null, '', url);
  h.document.body.innerHTML = html + '<div id="sheets"></div>';
  h.JE.currentSettings = { tagLayoutSettingsVersion: 1, tagLayout: 'corners', qualityTagsEnabled: true, genreTagsEnabled: true, ...settings };
  h.JE.pluginConfig = { ...plugin };
  h.JE.toast = (message) => toasts.push(message);
  userChanged(at);
  const settle = async (n = 3) => { for (let i = 0; i < n; i++) await new Promise((resolve) => setTimeout(resolve, 0)); };
  const frame = () => new Promise((resolve) => h.window.requestAnimationFrame(() => resolve()));
  const $ = (sel) => h.document.querySelector(sel);
  const click = (el) => el.dispatchEvent(new h.window.MouseEvent('click', { bubbles: true, cancelable: true }));
  const change = (el, value) => {
    if (el.type === 'checkbox' || el.type === 'radio') el.checked = value;
    else el.value = value;
    el.dispatchEvent(new h.window.Event('change', { bubbles: true }));
  };
  /** Jellyfin's actionsheet: the sheet markup with the given rows, as actionsheet.show() writes it. */
  const openSheet = (rows) => {
    const sheet = h.document.createElement('div');
    sheet.className = 'dialog actionSheet';
    sheet.innerHTML = `<div class="actionSheetContent"><div class="actionSheetScroller scrollY">${rows.map((id) => `<button is="emby-button" type="button" class="listItem listItem-button actionSheetMenuItem actionsheet-xlargeFont" data-id="${id}"><span class="actionsheetMenuItemIcon listItemIcon listItemIcon-transparent material-icons add" aria-hidden="true"></span><div class="listItemBody actionsheetListItemBody"><div class="listItemBodyText actionSheetItemText">${id}</div></div></button>`).join('')}</div></div>`;
    $('#sheets').appendChild(sheet);
    return sheet;
  };
  const row = () => $('[data-id="je-media-tags"]');
  return { ...h, writes, toasts, requests, patches, io, settle, frame, $, click, change, openSheet, row,
    switchUser() { userChanged(at); },
    editor: () => $('.je-tie'),
    async open(id, options) { const r = await h.JE.tagItemEditor.open(id, options); await settle(); return r; },
    checked: (name) => $(`.je-tie input[name$="${name}"]:checked`)?.value,
  };
}

const kidsRule = { id: 'kids', enabled: true, when: [{ field: 'library', value: KIDS }], layout: 'caption', density: 'compact', colourPreset: null, slots: null };

for (const maximum of [1, 2]) for (const server of [false, true]) test(`Flush item editor preserves saved single-chip caps (${maximum} logos, server=${server})`, async t => {
  const caps = { status: 9, ageRating: 0, logos: 8 };
  const look = { layout: 'corners', density: 'compact', edgeSpacing: 'flush', caps, lockedAt: 4 };
  const h = setup(t, { admin: server, html: card(MOVIE, 'Movie'),
    settings: server ? {} : { tagLayoutLocks: { [MOVIE]: look } },
    plugin: { LogoTagsMaxLogos: maximum, ...(server ? { TagLookItemOverrides: [{ ItemId: MOVIE, ...look }] } : {}) } });
  let saved;
  await h.open(MOVIE, server ? { mode: 'server', look, onSave: async value => { saved = value; return true; } } : undefined);
  for (const group of ['status', 'ageRating', 'logos', 'quality']) {
    const fixed = ['status', 'ageRating'].includes(group) || (group === 'logos' && maximum === 1);
    assert.equal(!!h.$(`.je-tie-group[data-group="${group}"] [data-tie-step]`), !fixed, group);
  }
  const L = h.JE.core.tagLayout, conf = L.resolveLayout(h.$('.je-tie-card'));
  assert.equal(conf.edge, 'flush');
  assert.equal(conf.caps.status, 1);
  assert.equal(conf.caps.ageRating, 1);
  assert.equal(conf.caps.logos, maximum === 1 ? 1 : 8);
  h.change(h.$('[data-tie-select="tagGap"]'), 'tight');
  h.click(h.$('[data-tie-save]'));
  await h.settle();
  assert.deepEqual(plain(server ? saved.caps : h.writes.at(-1).tagLayoutLocks[MOVIE].caps), caps);
});

test('every group row offers what the settings matrix declares for the item editor, and a note says where the rest is set', async t => {
  const h = setup(t, { own: true });
  for (const file of ['status-vocabulary', 'rating-sources', 'genretags', 'qualitytags', 'ratingtags', 'ageratingtags', 'languagetags', 'statustags']) h.load(`tags/${file}.js`);
  for (const group of ['Genre', 'Quality', 'Rating', 'AgeRating', 'Language', 'Status']) h.JE[`initialize${group}Tags`]();
  await h.open(MOVIE);
  const matrix = h.JE.core.tagSettingsMatrix, rows = [...h.document.querySelectorAll('.je-tie-groups [data-group]')];
  const failures = settingsMatrix.emptyDisclosures(h.document);
  assert.ok(rows.length >= 6, rows.map(row => row.dataset.group).join());
  const note = h.$('[data-je-scope-na="itemEditor"]')?.textContent ?? '';
  for (const row of rows) {
    const { group } = row.dataset;
    const offer = control => { const value = matrix.offers('itemEditor', group, control); return value === true || h.JE.t(value); };
    if (offer('enable') === true && !row.querySelector('input[data-tie-on]')) failures.push(`${group}: no include switch`);
    if (offer('position') === true && !row.querySelector('.je-tie-where input[type="radio"]')) failures.push(`${group}: no position`);
    const reason = row.querySelector('[data-je-limit-na]')?.textContent ?? '';
    if (offer('limit') === true ? !row.querySelector('.je-tie-cap button') : !reason.includes(offer('limit'))) failures.push(`${group}: limit ${offer('limit') === true ? '' : 'reason '}missing`);
    if (offer('scopes') !== true && !note.includes(offer('scopes'))) failures.push(`${group}: Where to show reason missing`);
  }
  assert.deepEqual(failures, []);
});

// ── The menu row ───────────────────────────────────────────────────────

test('the detail page ⋮ gets a native-looking Media Tags row before Share, which opens the editor for the page\'s item', async t => {
  const h = setup(t, { html: detailPage, url: `http://jellyfin.test/web/index.html#/details?id=${MOVIE}&serverId=s` });
  const opened = [];
  h.JE.tagItemEditor.open = (id, options) => { opened.push([id, options]); return Promise.resolve(true); };
  h.click(h.$('.btnMoreCommands'));
  assert.ok(h.requests.includes(`item:${MOVIE}`), 'the item type is read as the menu opens');
  h.openSheet(['addtocollection', 'edit', 'share']);
  await h.frame(); await h.settle();
  const row = h.row();
  assert.ok(row, 'the row is there');
  assert.equal(row.nextElementSibling.dataset.id, 'share', 'before Share');
  assert.equal(row.className, 'listItem listItem-button actionSheetMenuItem actionsheet-xlargeFont', 'the native rows\' classes');
  assert.equal(row.querySelector('.actionSheetItemText').textContent, 'common_media_tags');
  assert.ok(row.querySelector('.material-icons.local_offer'));
  h.click(row);
  await h.settle();
  assert.deepEqual(opened.map(([id]) => id), [MOVIE]);
  assert.equal(opened[0][1].opener, h.$('.btnMoreCommands'), 'focus goes back to ⋮');
});

test('the row loads the editor before it opens it, from the moment it is there: not for another user or page by then, and a load that fails says so', async t => {
  const h = setup(t, { html: card(MOVIE, 'Movie') }), asked = [], ahead = [], opened = [];
  const editor = h.JE.tagItemEditor, real = { open: editor.open, loader: h.JE.loader, session: h.JE.session };
  t.after(() => { h.JE.tagItemEditor = editor; editor.open = real.open; h.JE.loader = real.loader; h.JE.session = real.session; });
  h.JE.tagItemEditor.open = id => { opened.push(id); return Promise.resolve(true); };
  let epoch = 0, group;
  h.JE.session = { ...real.session, getEpoch: () => epoch };
  h.JE.loader = { ensure: (ids, options) => { if (options?.prefetch) { ahead.push(...ids); return Promise.reject(new Error('offline')); } asked.push(...ids); group = deferred(); return group.promise; } };
  const press = async () => {
    asked.length = 0;
    h.$('#sheets').replaceChildren();
    h.click(h.$(`[data-id="${MOVIE}"] [data-action="menu"]`));
    h.openSheet(['addtoplaylist', 'share']);
    await h.frame(); await h.settle();
    assert.deepEqual([ahead.splice(0), asked.splice(0)], [['tag-item-editor'], []], 'fetched while the menu is looked at');
    h.row().dispatchEvent(new h.window.Event('pointerdown'));
    assert.deepEqual(ahead.splice(0), ['settings-media-tags'], 'and what its preview needs when the finger comes down');
    h.click(h.row());
    await h.settle();
  };
  await press();
  assert.deepEqual([asked, opened], [['tag-item-editor'], []]);
  group.resolve(); await h.settle();
  assert.deepEqual(opened, [MOVIE]);
  await press();
  epoch++;
  group.resolve(); await h.settle();
  assert.deepEqual([opened.length, h.toasts], [1, []]);
  await press();
  group.reject(new Error('offline')); await h.settle();
  assert.deepEqual([opened.length, h.toasts], [1, ['panel_media_tags_load_failed']]);
  // The loader resolves all the same when the code did not arrive and was left for another time.
  await press();
  delete h.JE.tagItemEditor;
  group.resolve(); await h.settle();
  assert.deepEqual([opened.length, h.toasts.length], [1, 2]);
});

test('the editor opens whole and closes again when the code of its live preview did not arrive', async t => {
  const h = setup(t, { html: card(MOVIE, 'Movie') }), ui = h.JE.internals.enhancedUi, { bindTagPreviewInteraction } = ui;
  t.after(() => { ui.bindTagPreviewInteraction = bindTagPreviewInteraction; });
  delete ui.bindTagPreviewInteraction;
  assert.equal(await h.open(MOVIE), true);
  h.change(h.$('.je-tie input[value="bands"]'), true);
  h.click(h.$('[data-tie-save]'));
  await h.settle();
  assert.equal(h.writes.length, 1, 'its buttons work');
  assert.equal(h.editor(), null, 'nothing of it stays over the page');
});

test('a card ⋮ gets the row for its own item and type; a reused sheet swaps a stale row', async t => {
  const h = setup(t, { html: card(SERIES, 'Series') + card(MOVIE, 'Movie') });
  h.click(h.$(`[data-id="${SERIES}"] [data-action="menu"]`));
  const sheet = h.openSheet(['playallfromhere', 'addtoplaylist']);
  await h.frame(); await h.settle();
  assert.equal(h.row()?.dataset.jeItemId, SERIES);
  assert.equal(h.row().parentElement.lastElementChild, h.row(), 'at the end without Share');
  assert.ok(!h.requests.some((r) => r.startsWith('item:')), 'the card says its type');
  h.click(h.$(`[data-id="${MOVIE}"] [data-action="menu"]`));
  sheet.querySelector('.actionSheetScroller').appendChild(h.document.createElement('span'));
  await h.frame(); await h.settle();
  assert.equal(h.document.querySelectorAll('[data-id="je-media-tags"]').length, 1);
  assert.equal(h.row().dataset.jeItemId, MOVIE);
});

test('a library\'s poster, whose ⋮ is a drawing in the button, gets the row wherever the button is pressed', async t => {
  // Jellyfin's library pages (components/cardbuilder/Card, common/MoreVertIconButton): the pointer meets the svg or the path in it, no HTML element.
  const drawn = card(MOVIE, 'Movie').replace('⋮', '<svg class="MuiSvgIcon-root" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 8c1.1 0 2-.9 2-2s-.9-2-2-2"></path></svg>');
  const h = setup(t, { html: drawn });
  for (const pressed of ['', ' svg', ' path']) {
    h.click(h.$(`[data-id="${MOVIE}"] [data-action="menu"]${pressed}`));
    h.openSheet(['play', 'share']);
    await h.frame(); await h.settle();
    assert.equal(h.row()?.dataset.jeItemId, MOVIE, `pressed on the button${pressed && ', on its' + pressed}`);
    h.$('#sheets').replaceChildren();
  }
});

test('no row on other menus, for items without poster tags, with every tag off, or without a fresh ⋮ press', async t => {
  const h = setup(t, { html: card(MOVIE, 'Movie') + card(PERSON, 'Person') });
  // A sort menu: none of the item menu's rows.
  h.click(h.$(`[data-id="${MOVIE}"] [data-action="menu"]`));
  h.openSheet(['SortName', 'DateCreated']);
  await h.frame(); await h.settle();
  assert.equal(h.row(), null, 'not on a sort menu');
  h.$('#sheets').replaceChildren();
  // A person card.
  h.click(h.$(`[data-id="${PERSON}"] [data-action="menu"]`));
  h.openSheet(['addtoplaylist', 'share']);
  await h.frame(); await h.settle();
  assert.equal(h.row(), null, 'people have no poster tags');
  h.$('#sheets').replaceChildren();
  // Every tag type off.
  h.JE.currentSettings.qualityTagsEnabled = false;
  h.JE.currentSettings.genreTagsEnabled = false;
  h.click(h.$(`[data-id="${MOVIE}"] [data-action="menu"]`));
  h.openSheet(['addtoplaylist', 'share']);
  await h.frame(); await h.settle();
  assert.equal(h.row(), null, 'tags off');
  h.$('#sheets').replaceChildren();
  // A sheet nobody pressed ⋮ for (multi-select's menu, another feature's sheet).
  h.JE.currentSettings.qualityTagsEnabled = true;
  h.openSheet(['addtoplaylist', 'share']);
  await h.frame(); await h.settle();
  assert.equal(h.row(), null, 'no fresh item');
});

// ── The editor ─────────────────────────────────────────────────────────

test('the editor starts from the look the item has now, shows it live and keeps it only with Keep on', async t => {
  const h = setup(t, { settings: { tagLookRules: [kidsRule] } });
  assert.equal(await h.open(MOVIE), true);
  const dialog = h.editor();
  assert.ok(dialog, 'open');
  assert.equal(dialog.getAttribute('role'), 'dialog');
  assert.equal(dialog.getAttribute('aria-modal'), 'true');
  assert.match(h.$('.je-tie-title').textContent, /^tag_item_editor_title:Movie <b>One<\/b>/, 'the name is text');
  assert.equal(h.$('.je-tie-title b, .je-tie-title img'), null);
  assert.ok(h.$('.je-tie-title').textContent.includes('<img src=x onerror=alert(1)>'));
  assert.equal(h.$('.je-tie-card-title').textContent, ITEMS[MOVIE].Name);
  assert.equal(h.checked('Layout'), 'caption', 'the library rule\'s look (found through /tag-data)');
  assert.equal(h.checked('Density'), 'compact');
  assert.match(h.$('[data-tie-source]').textContent, /panel_media_tags_preview_source_rule:1/);
  assert.equal(h.$('[data-tie-everyone]'), null, 'no server-wide switch for a non-administrator');
  assert.equal(h.$('[data-tie-keep]').checked, false);
  assert.equal(h.$('.je-tie-scope'), null, 'a movie has no series choice');

  // Live: the sample card follows the draft.
  h.change(h.$('.je-tie input[value="bands"]'), true);
  await h.settle();
  assert.equal(h.JE.core.tagLayout.resolveLayout(h.$('.je-tie-card .je-tag-host')).layout, 'bands');
  assert.equal(h.$('[data-tie-status]').textContent, 'tag_item_editor_lock_save_hint', 'says Save will lock it');
  assert.equal(h.$('[data-tie-save]').textContent, 'tag_item_editor_lock_save');

  // "Lock & save for me": the edit is kept as the user's lock.
  h.click(h.$('[data-tie-save]'));
  await h.settle();
  assert.equal(h.writes.length, 1, 'one settings save');
  assert.equal(h.editor(), null);
  assert.match(h.toasts.join('|'), /tag_item_editor_kept/);
});

test('Cancel still leaves an edit unkept', async t => {
  const h = setup(t, { settings: { tagLookRules: [kidsRule] } });
  await h.open(MOVIE);
  h.change(h.$('.je-tie input[value="bands"]'), true);
  await h.settle();
  h.click(h.$('.je-tie-foot [data-tie-close]'));
  await h.settle();
  assert.equal(h.writes.length, 0);
  assert.equal(h.editor(), null);
});

test('Keep saves layout, density, every slot, hidden groups, Show up to, size, gap and edge spacing as the item\'s lock', async t => {
  const h = setup(t, { html: card(MOVIE, 'Movie'), settings: { tagGroupCaps: { genre: 3 } } });
  await h.open(MOVIE);
  h.change(h.$('.je-tie input[value="minimal"]'), true);
  h.change(h.$('.je-tie input[value="compact"]'), true);
  // Genre hidden, quality on the top slot, two languages… quality's Show up to: 2.
  h.change(h.$('.je-tie-group[data-group="genre"] [data-tie-on]'), false);
  h.change(h.$('.je-tie-group[data-group="quality"] input[value="top"]'), true);
  const fewer = h.$('.je-tie-group[data-group="quality"] [data-tie-step="-1"]');
  h.click(fewer); // All → 10
  for (let i = 0; i < 8; i++) h.click(h.$('.je-tie-group[data-group="quality"] [data-tie-step="-1"]'));
  assert.equal(h.$('.je-tie-group[data-group="quality"] output').textContent, '2');
  assert.equal(h.$('.je-tie-group[data-group="status"] [data-tie-step]'), null, 'status always shows one: no stepper');
  h.change(h.$('[data-tie-select="tagScale"]'), 'largest');
  h.change(h.$('[data-tie-select="tagGap"]'), 'tight');
  h.change(h.$('[data-tie-select="edge"]'), 'flush');
  h.change(h.$('[data-tie-keep]'), true);
  h.click(h.$('[data-tie-save]'));
  await h.settle();
  const lock = h.writes.at(-1).tagLayoutLocks[MOVIE];
  assert.equal(lock.layout, 'minimal');
  assert.equal(lock.density, 'compact');
  const slots = Object.fromEntries(lock.slots.map((s) => [s.group, s.slot]));
  assert.equal(Object.keys(slots).length, 9, 'the whole slot profile');
  assert.equal(slots.genre, 'off');
  assert.equal(slots.quality, 'top');
  assert.deepEqual(lock.caps, { quality: 2 });
  assert.deepEqual([lock.tagScale, lock.tagGap, lock.edgeSpacing, lock.scope], ['largest', 'tight', 'flush', null]);
  assert.deepEqual(h.toasts, ['tag_item_editor_kept:Movie &lt;b&gt;One&lt;/b&gt;&lt;img src=x onerror=alert(1)&gt;'], 'the toast is escaped');
  assert.equal(h.editor(), null);
  // The editor opens again on the kept look.
  await h.open(MOVIE);
  assert.equal(h.checked('Layout'), 'minimal');
  assert.equal(h.$('[data-tie-keep]').checked, true);
  assert.equal(h.$('[data-tie-select="edge"]').value, 'flush');
  assert.match(h.$('[data-tie-source]').textContent, /tag_item_editor_source_lock$/);
});

test('turning Keep off unlocks the item, with Undo', async t => {
  const h = setup(t, { settings: { tagLayoutLocks: { [MOVIE]: { layout: 'bands', density: 'full', lockedAt: 1 } } } });
  await h.open(MOVIE);
  assert.equal(h.$('[data-tie-keep]').checked, true);
  h.change(h.$('[data-tie-keep]'), false);
  h.click(h.$('[data-tie-save]'));
  await h.settle();
  assert.equal(h.writes.at(-1).tagLayoutLocks, null);
  const toast = h.$('.je-tie-toast');
  assert.match(toast.textContent, /tag_item_editor_unlocked:Movie <b>One<\/b>/);
  assert.ok(toast.closest('[aria-live="polite"]'), 'a screen reader hears it');
  assert.equal(toast.getAttribute('role'), null, 'once: from JE\'s line, not from the box as well');
  assert.equal(toast.querySelector('b'), null, 'text, never markup');
  h.click(toast.querySelector('button'));
  await h.settle();
  assert.equal(h.writes.at(-1).tagLayoutLocks[MOVIE].layout, 'bands', 'Undo puts the lock back');
  assert.equal(h.$('.je-tie-toast'), null);
});

test('an episode can keep its own look or move it to its series in one save; a series can keep it to its poster', async t => {
  const h = setup(t, { settings: { tagLayoutLocks: { [EPISODE]: { layout: 'bands', density: 'full', lockedAt: 1 } } } });
  await h.open(EPISODE);
  assert.equal(h.checked('Scope'), 'item', 'its own lock: this episode only');
  assert.equal(h.$('.je-tie-card').dataset.jeShape, 'landscape');
  h.change(h.$('.je-tie input[value="series"]'), true);
  h.click(h.$('[data-tie-save]'));
  await h.settle();
  assert.equal(h.writes.length, 1, 'one save');
  assert.deepEqual(Object.keys(h.writes[0].tagLayoutLocks), [SERIES], 'the series holds the look, the episode\'s own lock is gone');
  assert.equal(h.writes[0].tagLayoutLocks[SERIES].layout, 'bands');

  await h.open(EPISODE);
  assert.equal(h.checked('Scope'), 'series', 'it inherits its series\' look now');
  assert.match(h.$('[data-tie-source]').textContent, /tag_item_editor_source_lock_series/);
  h.click(h.$('[data-tie-close]'));

  await h.open(SERIES);
  assert.equal(h.checked('Scope'), 'series');
  h.change(h.$('.je-tie input[name$="Scope"][value="item"]'), true);
  h.click(h.$('[data-tie-save]'));
  await h.settle();
  assert.equal(h.writes.at(-1).tagLayoutLocks[SERIES].scope, 'item', 'the series poster only');
});

test('administrators also keep the look for everyone, through the field patch with the value read before', async t => {
  // The public config serves this administrator the series look it can see.
  const h = setup(t, { admin: true, plugin: { TagLookItemOverrides: [{ ItemId: SERIES, Layout: 'caption', Density: 'full', LockedAt: 4 }] } });
  h.io.config.TagLookItemOverrides = [{ ItemId: SERIES, Layout: 'caption', Density: 'full', LockedAt: 4 }];
  h.io.conflict = 1;
  await h.open(MOVIE);
  const everyone = h.$('[data-tie-everyone]');
  assert.ok(everyone, 'the server-wide switch');
  assert.equal(everyone.checked, false);
  h.change(h.$('.je-tie input[value="summary"]'), true);
  h.change(everyone, true);
  h.click(h.$('[data-tie-save]'));
  await h.settle(6);
  assert.equal(h.writes.length, 0, 'no personal lock');
  assert.equal(h.patches.length, 2, 'a conflict is read again and written once more');
  const last = h.patches.at(-1);
  assert.deepEqual(Object.keys(last.Changes), ['TagLookItemOverrides']);
  assert.deepEqual(last.Changes.TagLookItemOverrides.Expected, { [MOVIE]: null });
  assert.deepEqual(last.Changes.TagLookItemOverrides.Set.map((o) => [o.ItemId, o.Layout]), [[MOVIE, 'summary']]);
  assert.deepEqual(plain(h.JE.pluginConfig.TagLookItemOverrides.map((o) => o.ItemId)), [MOVIE, SERIES], 'the page uses it at once');
  assert.deepEqual(h.toasts, ['tag_item_editor_everyone_saved:Movie &lt;b&gt;One&lt;/b&gt;&lt;img src=x onerror=alert(1)&gt;']);

  // Off again removes it, with Undo.
  await h.open(MOVIE);
  assert.equal(h.$('[data-tie-everyone]').checked, true);
  assert.match(h.$('[data-tie-source]').textContent, /tag_item_editor_source_override$/);
  h.change(h.$('[data-tie-everyone]'), false);
  h.click(h.$('[data-tie-save]'));
  await h.settle(6);
  assert.deepEqual(h.patches.at(-1).Changes.TagLookItemOverrides.Remove, [MOVIE]);
  h.click(h.$('.je-tie-toast button'));
  await h.settle(6);
  assert.deepEqual(h.patches.at(-1).Changes.TagLookItemOverrides.Set.map((o) => [o.ItemId, o.Layout]), [[MOVIE, 'summary']]);
});

test('a look that could not be saved is taken back, and one sentence offers to send the same change again', async t => {
  const h = setup(t);
  h.io.saveStatus = 500;
  await h.open(MOVIE);
  h.change(h.$('.je-tie input[value="summary"]'), true);
  h.change(h.$('[data-tie-keep]'), true);
  h.click(h.$('[data-tie-save]'));
  assert.equal(h.editor(), null, 'closed at once');
  assert.equal(h.JE.core.tagLook.read().locks.get(MOVIE)?.layout, 'summary', 'and shown at once');
  await h.settle();
  assert.equal(h.JE.core.tagLook.read().locks.size, 0, 'taken back');
  assert.deepEqual([h.$('.je-tie-toast span').textContent, h.$('.je-tie-toast button').textContent, h.$('.je-tie-toast').getAttribute('role')], ['tag_item_editor_error', 'panel_media_tags_retry', 'alert']);
  assert.deepEqual(h.toasts, [], 'said once');
  h.io.saveStatus = 200;
  h.click(h.$('.je-tie-toast button'));
  await h.settle();
  assert.equal(h.writes.at(-1).tagLayoutLocks[MOVIE].layout, 'summary');
  assert.equal(h.$('.je-tie-toast'), null);
});

test('the look for everyone is on the cards before the server has it, goes when it was refused, and a later one is left alone', async t => {
  const h = setup(t, { admin: true }), look = h.JE.core.tagLook;
  const shown = id => look.normalizeItemOverrides(h.JE.pluginConfig.TagLookItemOverrides).get(id)?.layout ?? null;
  const first = deferred();
  h.io.patch = () => first.promise;
  const one = look.saveItemOverride(MOVIE, { layout: 'summary' });
  assert.equal(shown(MOVIE), 'summary');
  await h.settle();
  const two = look.saveItemOverride(SERIES, { layout: 'bands' }), three = look.saveItemOverride(EPISODE, { layout: 'minimal' });
  await h.settle();
  assert.equal(h.patches.length, 1, 'one after the other');
  first.resolve({ values: { TagLookItemOverrides: [{ ItemId: MOVIE, Layout: 'summary', LockedAt: 5 }] } });
  h.io.patch = body => {
    if (body.Changes.TagLookItemOverrides.Set[0].ItemId === SERIES) throw Object.assign(new Error('Internal Server Error'), { status: 500 });
    return { values: { TagLookItemOverrides: [{ ItemId: MOVIE, Layout: 'summary', LockedAt: 5 }, { ItemId: EPISODE, Layout: 'minimal', LockedAt: 9 }] } };
  };
  assert.equal(await one, true);
  assert.deepEqual([shown(SERIES), shown(EPISODE)], ['bands', 'minimal'], 'an answer does not take away what is still on its way');
  assert.deepEqual([await two, await three], [false, true]);
  assert.deepEqual([shown(MOVIE), shown(SERIES), shown(EPISODE)], ['summary', null, 'minimal']);
});

test('the window is there at once, with its title and Escape; the form follows when the item\'s data is there, not for another session', async t => {
  for (const switched of [false, true]) {
    const answer = deferred();
    const h = setup(t, { settings: { tagLookRules: [kidsRule] }, tagData: () => answer.promise, html: card(MOVIE, 'Movie') });
    h.$('.cardText').textContent = 'Movie on its card';
    const opening = h.JE.tagItemEditor.open(MOVIE);
    assert.equal(h.$('.je-tie-title').textContent, 'tag_item_editor_title:Movie on its card', 'in the press itself');
    assert.equal(h.editor().getAttribute('aria-busy'), 'true');
    assert.ok(h.editor().contains(h.document.activeElement));
    await h.settle();
    assert.deepEqual([h.$('.je-tie input'), h.$('[data-tie-save]').disabled], [null, true], 'no form before the data');
    if (switched) { h.io.user = 'user-b'; h.io.epoch += 1; }
    answer.resolve({ Id: MOVIE, Type: 'Movie', LibraryId: KIDS, Genres: [] });
    assert.equal(await opening, !switched);
    await h.settle();
    if (switched) {
      assert.equal(h.editor(), null, 'nothing for the incoming session');
    } else {
      assert.equal(h.checked('Layout'), 'caption');
      assert.deepEqual([h.editor().hasAttribute('aria-busy'), h.$('[data-tie-save]').disabled], [false, false]);
      assert.equal(h.$('.je-tie-title').textContent, `tag_item_editor_title:${ITEMS[MOVIE].Name}`);
      h.JE.tagItemEditor.close();
    }
  }
});

test('an item whose card has tags: the whole form is there before the server has answered anything', async t => {
  const h = setup(t, { own: true, html: card(MOVIE, 'Movie') });
  h.$('.cardImageContainer').setAttribute('aria-label', 'Movie One');
  h.$('.cardImageContainer').style.backgroundImage = 'url("http://jellyfin.test/on-the-card.jpg")';
  h.JE.tagPipeline.peekServerEntry = id => (id === MOVIE ? { Id: MOVIE, Type: 'Movie', Genres: [], LibraryId: KIDS } : null);
  const item = deferred();
  h.window.ApiClient.getItem = () => item.promise;
  const opened = h.JE.tagItemEditor.open(MOVIE, { opener: h.$('[data-action="menu"]') });
  await Promise.race([opened, h.settle(1)]);
  assert.equal(h.editor().hasAttribute('aria-busy'), false);
  assert.ok(h.checked('Layout'));
  assert.match(h.$('.je-tie-scalable').style.backgroundImage, /on-the-card/);
  h.change(h.$('.je-tie input[value="bands"]'), true);
  item.resolve({ ...ITEMS[MOVIE], Name: 'Movie One (Director\'s cut)', ImageTags: { Primary: 'x' } });
  await h.settle();
  assert.equal(h.$('.je-tie-title').textContent, 'tag_item_editor_title:Movie One (Director\'s cut)', 'the rest of what the item says');
  assert.match(h.$('.je-tie-scalable').style.backgroundImage, /Images\/Primary.*on-the-card/);
  assert.equal(h.checked('Layout'), 'bands', 'and what was changed meanwhile stays');
});

test('a step, a switch or opening a row draws that row only, and in it only what is different', async t => {
  const h = setup(t);
  await h.open(MOVIE);
  const rows = new Map([...h.document.querySelectorAll('.je-tie-group')].map(row => [row.dataset.group, row]));
  const quality = rows.get('quality'), [minus, output] = [quality.querySelector('[data-tie-step="-1"]'), quality.querySelector('output')];
  const records = [];
  const watcher = new h.window.MutationObserver(list => records.push(...list));
  watcher.observe(h.$('[data-tie-groups]'), { childList: true, attributes: true, characterData: true, subtree: true });
  const touched = async act => { records.length = 0; act(); await h.settle(); return [...new Set(records.map(({ target }) => (target.closest ? target : target.parentElement).closest('[data-group]')?.dataset.group ?? 'list'))]; };
  assert.deepEqual(await touched(() => h.click(minus)), ['quality']);
  assert.equal(output.textContent, '10');
  assert.ok(records.length <= 3, `${records.length} changes for one step`);
  assert.deepEqual(await touched(() => h.click(quality.querySelector('[data-tie-open]'))), ['quality']);
  assert.deepEqual((await touched(() => h.click(rows.get('genre').querySelector('[data-tie-open]')))).sort(), ['genre', 'quality'], 'one row open at a time');
  h.change(quality.querySelector('.je-tie-where input:not(:checked)'), true);
  assert.equal(quality.querySelectorAll('.je-tie-where input:checked').length, 1);
  h.change(h.$('.je-tie input[value="bands"]'), true);
  for (const [group, row] of rows) assert.equal(h.$(`.je-tie-group[data-group="${group}"]`), row, `${group} keeps its element in another layout`);
});

// The dialog's preview uses the settings panel's preview code (JE.internals.enhancedUi), which loads on demand: the
// "settings-media-tags" component group (client/src/bootstrap/loader/group-rules.ts).
test('the editor asks the loader for the Media Tags settings group alongside the item, and draws its form only once it has loaded', async t => {
  const h = setup(t, { html: card(MOVIE, 'Movie') });
  const asked = [];
  const group = deferred();
  h.JE.loader = { ensure: ids => { asked.push([...ids]); return group.promise; } };
  const opening = h.JE.tagItemEditor.open(MOVIE);
  await h.settle();
  assert.deepEqual(asked, [['settings-media-tags']]);
  assert.ok(h.requests.includes(`item:${MOVIE}`), 'the item is fetched meanwhile, not after');
  assert.equal(h.$('.je-tie input'), null, 'no form before the preview code is there');
  group.resolve();
  assert.equal(await opening, true);
  await h.settle();
  assert.ok(h.$('.je-tie input'), 'drawn once the group has loaded');
  assert.ok(h.$('.je-tie-card'), 'with its preview card');
});

// Every open attempt has its own identity: navigation, close() or another open while it waits cancels it.
test('navigating away while the editor waits for its item data opens nothing', async t => {
  const answer = deferred();
  const h = setup(t, { tagData: () => answer.promise, url: 'http://jellyfin.test/web/index.html#/home' });
  const opening = h.JE.tagItemEditor.open(MOVIE);
  await h.settle();
  assert.equal(h.JE.tagItemEditor.isOpening(), true);
  h.window.location.hash = '#/movies';
  await h.settle();
  assert.equal(h.JE.tagItemEditor.isOpening(), false);
  answer.resolve({ Id: MOVIE, Type: 'Movie', LibraryId: KIDS, Genres: [] });
  assert.equal(await opening, false);
  await h.settle();
  assert.equal(h.document.querySelectorAll('.je-tie-backdrop').length, 0, 'nothing over the destination page');
  assert.equal(h.JE.tagItemEditor.isOpen(), false);
});

test('close() before a pending open settles opens nothing', async t => {
  const answer = deferred();
  const h = setup(t, { tagData: () => answer.promise });
  const opening = h.JE.tagItemEditor.open(MOVIE);
  await h.settle();
  h.JE.tagItemEditor.close();
  answer.resolve({ Id: MOVIE, Type: 'Movie', LibraryId: KIDS, Genres: [] });
  assert.equal(await opening, false);
  await h.settle();
  assert.equal(h.document.querySelectorAll('.je-tie-backdrop').length, 0);
  assert.equal(h.JE.tagItemEditor.isOpen(), false);
  // The next open works as before.
  await h.open(MOVIE);
  assert.equal(h.document.querySelectorAll('.je-tie-backdrop').length, 1);
});

for (const order of ['first answers first', 'second answers first']) test(`overlapping opens leave one editor, the latest (${order})`, async t => {
  const pendingA = deferred(), pendingB = deferred();
  const h = setup(t, { tagData: id => id === MOVIE ? pendingA.promise : pendingB.promise });
  const openingA = h.JE.tagItemEditor.open(MOVIE);
  await h.settle();
  const openingB = h.JE.tagItemEditor.open(SERIES);
  await h.settle();
  const answers = [[pendingA, { Id: MOVIE, Type: 'Movie', LibraryId: KIDS, Genres: [] }], [pendingB, { Id: SERIES, Type: 'Series', LibraryId: KIDS, Genres: [] }]];
  if (order === 'second answers first') answers.reverse();
  for (const [pending, data] of answers) { pending.resolve(data); await h.settle(); }
  assert.equal(await openingA, false, 'the replaced attempt never mounts');
  assert.equal(await openingB, true);
  assert.equal(h.document.querySelectorAll('.je-tie-backdrop').length, 1);
  assert.equal(h.JE.tagItemEditor.isOpen(), true);
  h.JE.tagItemEditor.close();
  await h.settle();
  assert.equal(h.document.querySelectorAll('.je-tie-backdrop').length, 0, 'no orphaned editor after closing the current one');
  assert.equal(h.JE.tagItemEditor.isOpen(), false);
});

test('without the item data the editor says its current look is not known instead of guessing', async t => {
  const h = setup(t, { settings: { tagLookRules: [kidsRule] }, tagData: () => null });
  await h.open(MOVIE);
  assert.match(h.$('[data-tie-source]').textContent, /tag_item_editor_source_unknown/);
  assert.equal(h.checked('Layout'), 'corners', 'the user\'s default to start from');
});

test('items without poster tags do not open; Escape closes and gives focus back; a user switch closes it', async t => {
  const h = setup(t, { html: '<button id="opener">x</button>' });
  assert.equal(await h.open(PERSON), false);
  assert.equal(h.editor(), null);
  assert.deepEqual(h.toasts, ['tag_item_editor_unsupported']);

  const opener = h.$('#opener');
  opener.focus();
  await h.open(MOVIE, { opener });
  assert.ok(h.editor().contains(h.document.activeElement), 'focus inside');
  // Focus taken outside (Jellyfin's closing sheet restores its button) comes back.
  opener.focus();
  assert.ok(h.editor().contains(h.document.activeElement), 'focus kept inside');
  h.editor().dispatchEvent(new h.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  assert.equal(h.editor(), null);
  assert.equal(h.document.activeElement, opener);
  assert.equal(h.writes.length, 0);

  // A remote: its arrows stay in the window, OK held too long does not press the button that gets the focus from the
  // closing menu, and its Back closes the window and not the page behind.
  const ui = h.JE.core.ui, { isTvLayout } = ui; ui.isTvLayout = () => true; t.after(() => { ui.isTvLayout = isTvLayout; });
  await h.open(MOVIE, { opener });
  assert.ok(h.editor().classList.contains('focuscontainer'));
  opener.focus();
  assert.ok(h.document.activeElement.matches('.je-tie button'), 'on a TV on a button');
  const held = new h.window.KeyboardEvent('keydown', { key: 'Enter', repeat: true, bubbles: true, cancelable: true });
  h.document.activeElement.dispatchEvent(held);
  assert.ok(held.defaultPrevented);
  const back = new h.window.KeyboardEvent('keydown', { key: 'GoBack', bubbles: true, cancelable: true });
  h.document.activeElement.dispatchEvent(back);
  assert.deepEqual([h.editor(), back.defaultPrevented, h.document.activeElement], [null, true, opener]);

  await h.open(MOVIE);
  h.switchUser();
  assert.equal(h.editor(), null, 'closed for the incoming user');
});

test('OK held too long on Close of the item editor does not press what opened it; letting go or clicking works at once', async t => {
  const h = setup(t, { html: '<button id="opener">x</button>' });
  const opener = h.$('#opener');
  let clicks = 0;
  opener.addEventListener('click', () => { clicks++; });
  const press = (repeat = false) => {
    const event = new h.window.KeyboardEvent('keydown', { key: 'Enter', repeat, bubbles: true, cancelable: true });
    h.document.activeElement.dispatchEvent(event);
    if (!event.defaultPrevented) h.document.activeElement.click();
    return event;
  };
  opener.focus();
  await h.open(MOVIE, { opener });
  h.$('[data-tie-close]').focus();
  press();
  assert.equal(h.editor(), null);
  assert.equal(h.document.activeElement, opener);
  assert.equal(press(true).defaultPrevented, true, 'held Enter does not press the opener');
  assert.equal(clicks, 0);
  opener.dispatchEvent(new h.window.KeyboardEvent('keyup', { key: 'Enter', bubbles: true }));
  press();
  assert.equal(clicks, 1, 'letting go lets the next press work at once');
  await h.open(MOVIE, { opener });
  h.$('[data-tie-close]').click();
  opener.click();
  assert.equal(clicks, 2, 'a pointer click works at once without keyup');
});

test('the item editor does not fight over the focus with a menu that closes, and has it once the menu is gone', async t => {
  const h = setup(t, { html: '<button id="opener">x</button>' });
  const menu = rivalWindow(h.document, h.$('#opener'));
  await h.open(MOVIE, { opener: h.$('#opener') });
  assert.ok(menu.answers < 10, `the menu had to take the focus back ${menu.answers} times`);
  menu.close();
  assert.ok(h.editor().contains(h.document.activeElement), 'the editor has the focus');
});

test('the sample shows the item\'s real tags copied from its card on the page, in the draft look', async t => {
  const h = setup(t, { html: card(MOVIE, 'Movie') });
  const L = h.JE.core.tagLayout;
  const target = h.$(`[data-id="${MOVIE}"] .cardScalable`);
  L.ensureHost(target);
  const master = h.document.createElement('div');
  master.className = 'quality-overlay-container';
  master.innerHTML = '<div class="quality-overlay-label resolution">4K</div>';
  L.commitGroup(target, 'quality', master);
  await h.open(MOVIE);
  const sample = h.$('.je-tie-card .je-tag-host');
  assert.equal(sample.querySelectorAll('.quality-overlay-label').length, 1, 'the card\'s chip');
  assert.equal(h.$('[data-tie-note]').hidden, true);
  h.change(h.$('.je-tie input[value="caption"]'), true);
  await h.settle();
  assert.ok(h.$('.je-tie-card .je-tag-caption .quality-overlay-label'), 'in the caption strip');
  assert.equal(h.$(`[data-id="${MOVIE}"] .je-tag-host`).dataset.jeLayout, 'corners', 'the card itself is untouched until Save');
  h.click(h.$('[data-tie-close]'));
  assert.equal(h.$('.je-tie-card'), null);
});

test('server mode (the admin page) edits the server-wide look and hands it back without saving anything itself', async t => {
  const h = setup(t);
  const saved = [];
  await h.open(SERIES, { mode: 'server', look: { Layout: 'bands', Density: 'compact', Scope: 'item', LockedAt: 2 }, onSave: (look, target) => saved.push([plain(look), target]) });
  assert.equal(h.$('[data-tie-keep]'), null);
  assert.equal(h.$('[data-tie-everyone]'), null);
  assert.equal(h.checked('Layout'), 'bands');
  assert.equal(h.checked('Scope'), 'item');
  assert.match(h.$('.je-tie-title').textContent, /^tag_item_editor_title_server:Series One/);
  h.change(h.$('.je-tie input[value="full"]'), true);
  h.click(h.$('[data-tie-save]'));
  assert.equal(saved.length, 1);
  assert.equal(saved[0][1], SERIES);
  assert.equal(saved[0][0].density, 'full');
  assert.equal(saved[0][0].scope, 'item');
  assert.equal(h.writes.length + h.patches.length, 0);
  assert.equal(h.editor(), null);
});

test('Show up to steps like the hub: All → 10 … 1, and back up to All only for groups that may show every tag', t => {
  const h = setup(t);
  const step = h.JE.tagItemEditor.stepCap;
  assert.equal(step(0, -1, { capAll: true }), 10);
  assert.equal(step(1, -1, { capAll: true }), null);
  assert.equal(step(10, 1, { capAll: true }), 0);
  assert.equal(step(10, 1, {}), null);
  assert.equal(step(3, 1, { capFixed: true }), null);
});

test('groups that draw for the user come first; groups switched off in their settings follow in their own closed list', async t => {
  const h = setup(t, { settings: { qualityTagsEnabled: false, genreTagsEnabled: true, ratingTagsEnabled: true } });
  await h.open(MOVIE);
  const rows = Array.from(h.document.querySelectorAll('.je-tie-group'), (li) => [li.dataset.group, !!li.closest('[data-tie-hidden]')]);
  assert.deepEqual(rows.slice(0, 2), [['rating', false], ['genre', false]]);
  assert.ok(rows.slice(2).every(([, off]) => off), 'the rest are under "Hidden by your settings"');
  assert.equal(h.$('[data-tie-hidden]').open, false, 'that list starts closed');
  assert.match(h.$('[data-tie-hidden] summary').textContent, /tag_item_editor_hidden_groups/);
  assert.ok(rows.some(([g]) => g === 'quality'), 'still editable for the item');
  assert.match(h.$('.je-tie-group[data-group="quality"] [data-tie-on]').getAttribute('aria-label'), /tag_item_editor_include_group/, 'the switch says it includes the group in this look');
});

test('focus goes back to the redrawn control when the opener was replaced meanwhile', async t => {
  const h = setup(t, { html: '<div id="list"><button data-je-focus-key="edit-x">Edit</button></div>' });
  const opener = h.$('[data-je-focus-key="edit-x"]');
  await h.open(MOVIE, { opener });
  h.$('#list').innerHTML = '<button data-je-focus-key="edit-x">Edit</button>';
  h.click(h.$('[data-tie-close]'));
  assert.equal(h.document.activeElement, h.$('[data-je-focus-key="edit-x"]'));
  assert.notEqual(h.document.activeElement, opener);
});

for (const phase of ['get', 'patch']) for (const identity of ['user', 'server', 'epoch']) {
  test(`item-look save abandons a ${identity} switch during ${phase}`, async t => {
    const h = setup(t, { admin: true });
    const answer = deferred();
    h.io[phase] = () => answer.promise;
    await h.open(MOVIE);
    h.change(h.$('[data-tie-everyone]'), true);
    h.click(h.$('[data-tie-save]'));
    await h.settle();
    const patches = h.patches.length;
    if (identity === 'epoch') h.io.epoch++;
    else h.io[identity] += '-next';
    h.JE.pluginConfig = { incoming: true };
    answer.resolve(phase === 'get' ? { TagLookItemOverrides: null } : { values: { TagLookItemOverrides: [{ ItemId: MOVIE, Layout: 'bands' }] } });
    await h.settle();
    assert.equal(h.patches.length, patches, 'no PATCH or retry with incoming credentials');
    assert.deepEqual(plain(h.JE.pluginConfig), { incoming: true }, 'incoming config stays intact');
    assert.deepEqual(h.toasts, [], 'stale saves are silent');
  });
}

test('a stale failed personal save cannot roll back incoming settings', async t => {
  const h = setup(t);
  const answer = deferred();
  h.io.save = () => answer.promise;
  await h.open(MOVIE);
  h.change(h.$('[data-tie-keep]'), true);
  h.click(h.$('[data-tie-save]'));
  const pendingLocks = h.JE.currentSettings.tagLayoutLocks;
  h.io.epoch++;
  h.JE.currentSettings = { tagLayoutLocks: pendingLocks, incoming: true };
  answer.reject(new Error('old request failed'));
  await h.settle();
  assert.equal(h.JE.currentSettings.tagLayoutLocks, pendingLocks);
  assert.deepEqual(h.toasts, []);
});

for (const everyone of [false, true]) for (const transition of ['hook', 'server']) test(`Undo belongs to its originating session (${everyone ? 'server' : 'personal'}, ${transition})`, async t => {
  const entry = { layout: 'bands', density: 'full', lockedAt: 1 };
  const h = setup(t, { admin: everyone, settings: { tagLayoutLocks: everyone ? null : { [MOVIE]: entry } }, plugin: { TagLookItemOverrides: everyone ? [{ ItemId: MOVIE, ...entry }] : null } });
  h.io.config.TagLookItemOverrides = h.JE.pluginConfig.TagLookItemOverrides;
  await h.open(MOVIE);
  h.change(h.$(everyone ? '[data-tie-everyone]' : '[data-tie-keep]'), false);
  h.click(h.$('[data-tie-save]'));
  await h.settle();
  const undo = h.$('.je-tie-toast button');
  assert.ok(undo);
  const count = h.writes.length + h.patches.length;
  // The reset hook fires BEFORE the host replaces its credentials.
  if (transition === 'hook') {
    h.io.epoch++;
    h.switchUser();
    assert.equal(h.$('.je-tie-toast'), null, 'outstanding Undo removed synchronously');
    h.io.user = 'incoming';
  } else h.io.server = 'incoming';
  h.click(undo); // Even a retained reference is inert.
  await h.settle();
  assert.equal(h.writes.length + h.patches.length, count);
});

for (const changedTarget of [false, true]) test(`personal Undo merges only removed entries, preserving intervening changes (target edited: ${changedTarget})`, async t => {
  const old = { layout: 'bands', density: 'full', lockedAt: 1 };
  const removed = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
  const h = setup(t, { settings: { tagLayoutLocks: { [MOVIE]: old, [SERIES]: old, [removed]: old } } });
  await h.open(MOVIE);
  h.change(h.$('[data-tie-keep]'), false);
  h.click(h.$('[data-tie-save]'));
  await h.settle();
  await h.JE.core.tagLook.editLocks({ [SERIES]: { layout: 'minimal' }, [EPISODE]: { layout: 'summary' }, ...(changedTarget ? { [MOVIE]: { layout: 'caption' } } : {}) }, [removed]);
  h.click(h.$('.je-tie-toast button'));
  await h.settle();
  const locks = h.JE.core.tagLook.read().locks;
  assert.equal(locks.get(MOVIE).layout, changedTarget ? 'caption' : 'bands');
  assert.equal(locks.get(SERIES).layout, 'minimal');
  assert.equal(locks.get(EPISODE).layout, 'summary');
  assert.equal(locks.has(removed), false);
});

test('server-wide Undo preserves a newer look saved on its removed target', async t => {
  const entry = { ItemId: MOVIE, Layout: 'bands', LockedAt: 1 };
  const h = setup(t, { admin: true, plugin: { TagLookItemOverrides: [entry] } });
  h.io.config.TagLookItemOverrides = [entry];
  await h.open(MOVIE);
  h.change(h.$('[data-tie-everyone]'), false);
  h.click(h.$('[data-tie-save]'));
  await h.settle();
  h.io.config.TagLookItemOverrides = [{ ItemId: MOVIE, Layout: 'caption', LockedAt: 10 }];
  h.click(h.$('.je-tie-toast button'));
  await h.settle();
  assert.equal(h.io.config.TagLookItemOverrides[0].Layout, 'caption');
});

for (const type of ['Season', 'Episode']) test(`For everyone moves a ${type} look to its series atomically`, async t => {
  const h = setup(t, { admin: true, plugin: { TagLookItemOverrides: [{ ItemId: EPISODE, Layout: 'bands', LockedAt: 4 }, { ItemId: SERIES, Layout: 'caption', LockedAt: 2 }] } });
  h.io.config.TagLookItemOverrides = plain(h.JE.pluginConfig.TagLookItemOverrides);
  await h.open(EPISODE, { item: { ...ITEMS[EPISODE], Type: type } });
  h.change(h.$('.je-tie input[name$="Scope"][value="series"]'), true);
  h.change(h.$('.je-tie input[value="summary"]'), true);
  h.change(h.$('[data-tie-everyone]'), true);
  h.click(h.$('[data-tie-save]'));
  await h.settle();
  assert.equal(h.patches.length, 1);
  const looks = h.JE.core.tagLook.normalizeItemOverrides(h.io.config.TagLookItemOverrides);
  assert.equal(looks.has(EPISODE), false, 'no winning child entry left');
  assert.equal(looks.get(SERIES).layout, 'summary');
  h.JE.core.tagLayout.invalidateSettings();
  assert.equal(h.JE.core.tagLayout.resolveLayout({ itemId: EPISODE, SeriesId: SERIES, Type: type }).layout, 'summary');
});

for (const source of ['shape', 'rule', 'lock', 'override']) test(`opening and locking a ${source}-derived look keeps the effective preview and appearance`, async t => {
  const shaped = { layout: 'bands', density: 'compact', tagScale: 'largest', tagGap: 'roomy', caps: { quality: 1 }, slots: { genre: 'off', rating: 'top' } };
  const look = { layout: 'corners', density: 'full', tagScale: 'smaller', edgeSpacing: 'flush', shapes: { landscape: shaped }, lockedAt: 1 };
  const settings = source === 'shape' ? { tagShapeOverrides: { landscape: shaped } }
    : source === 'rule' ? { tagLookRules: [{ ...kidsRule, ...look }] }
    : source === 'lock' ? { tagLayoutLocks: { [EPISODE]: look } } : {};
  const h = setup(t, { settings, plugin: source === 'override' ? { TagLookItemOverrides: [{ ItemId: EPISODE, ...look }] } : {} });
  const L = h.JE.core.tagLayout;
  const context = { Id: EPISODE, itemId: EPISODE, Type: 'Episode', LibraryId: KIDS, SeriesId: SERIES, shape: 'landscape' };
  const appearance = (c) => plain({ layout: c.layout, density: c.density, slots: c.slots, caps: c.caps, tagScale: c.tagScale, tagGap: c.tagGap, edge: c.edge });
  const before = appearance(L.resolveLayout(context));
  await h.open(EPISODE);
  assert.deepEqual(appearance(L.resolveLayout(h.$('.je-tie-card .je-tag-host'))), before, 'opening does not change the preview');
  h.change(h.$('[data-tie-keep]'), true);
  h.click(h.$('[data-tie-save]'));
  await h.settle();
  L.invalidateSettings();
  assert.deepEqual(appearance(L.resolveLayout(context)), before, 'the saved lock has the same effective appearance');
});

for (const phase of ['queued', 'post']) test(`real settings transport abandons stale lock work during ${phase}`, async t => {
  const h = setup(t, { own: true });
  h.JE.userConfig ||= {}; h.JE.userConfig.settingsRevision = 'fixture-loaded';
  h.load('enhanced/config.js');
  const answer = deferred();
  h.io.userSave = () => answer.promise;
  let earlier;
  if (phase === 'queued') {
    earlier = h.JE.saveUserSettings('settings.json', h.JE.currentSettings);
    await h.settle();
  }
  const saving = h.JE.core.tagLook.lockItem(MOVIE, { layout: 'bands' });
  await h.settle();
  h.io.epoch++;
  h.io.server = 'incoming';
  answer.resolve({});
  await earlier; await saving;
  assert.equal(h.writes.length, 1, 'no stale queued POST');
  h.io.server = 'server-a'; h.io.epoch++;
  h.io.userSave = null;
  // A stale successful POST must not populate the shared deduplication cache.
  await h.JE.core.tagLook.restoreLocks({});
  assert.equal(h.writes.length, 2, 'the incoming session does not inherit a stale successful-save cache');
});

test('500-entry editor operations send only the affected entries', async t => {
  const h = setup(t, { admin: true });
  const entries = Array.from({ length: 499 }, (_, i) => ({ ItemId: (i + 1).toString(16).padStart(32, '0'), Layout: 'bands', LockedAt: i + 1 }));
  h.io.config.TagLookItemOverrides = [...entries, { ItemId: MOVIE, Layout: 'caption', LockedAt: 900 }];
  const look = h.JE.core.tagLook;
  for (const next of [{ layout: 'summary' }, null, { layout: 'caption' }]) {
    assert.equal(await look.saveItemOverride(MOVIE, next), true);
    const patch = h.patches.at(-1);
    const mutation = patch.Changes.TagLookItemOverrides;
    assert.deepEqual(Object.keys(mutation.Expected), [MOVIE]);
    assert.equal(mutation.Set.length + mutation.Remove.length, 1);
    assert.ok(Buffer.byteLength(JSON.stringify(patch)) < 4096);
    assert.equal(h.io.config.TagLookItemOverrides.length, next ? 500 : 499);
    assert.equal(h.io.config.TagLookItemOverrides.find(e => e.ItemId === entries[0].ItemId).Layout, 'bands');
  }
});

test('the real Jellyfin two-item bulk sheet cannot reuse a consumed single-item capture (IE-14)', async t => {
  const h = setup(t, { html: card(MOVIE, 'Movie') });
  h.click(h.$(`[data-id="${MOVIE}"] [data-action="menu"]`));
  h.openSheet(['multiSelect', 'share']);
  await h.frame(); await h.settle();
  assert.ok(h.row(), 'the preceding real single-item menu has a row');
  h.$('#sheets').replaceChildren();
  const bulk = h.document.createElement('div');
  bulk.className = 'dialog actionSheet';
  bulk.innerHTML = readFileSync(new URL('./bootstrap-tag-item-menu.bulk-sheet.html', import.meta.url), 'utf8');
  h.$('#sheets').appendChild(bulk);
  await h.frame(); await h.settle();
  await h.JE.tagItemMenu.inject();
  assert.ok(bulk.querySelector('[data-id="selectall"]'), 'native bulk menu captured from the lab with two items selected');
  assert.ok(bulk.querySelector('[data-id="groupvideos"]'));
  assert.equal(bulk.querySelector('[data-id="je-media-tags"]'), null);
});

test('a long press that begins choosing several posters puts no row for the first of them into the menu of them all', async t => {
  const h = setup(t, { html: card(MOVIE, 'Movie') }), poster = h.$(`[data-id="${MOVIE}"]`);
  poster.dispatchEvent(new h.window.MouseEvent('contextmenu', { bubbles: true, cancelable: true })); // Jellyfin opens no menu for it
  const bulk = h.document.createElement('div');
  bulk.className = 'dialog actionSheet';
  bulk.innerHTML = readFileSync(new URL('./bootstrap-tag-item-menu.bulk-sheet.html', import.meta.url), 'utf8');
  h.$('#sheets').appendChild(bulk);
  await h.frame(); await h.settle();
  assert.ok(bulk.querySelector('[data-id="selectall"]'));
  assert.equal(h.row(), null);
  h.$('#sheets').replaceChildren();
  h.openSheet(['multiSelect', 'share']);
  await h.frame(); await h.settle();
  assert.equal(h.row(), null, 'and none into the next menu');
  h.click(poster.querySelector('[data-action="menu"]'));
  h.openSheet(['multiSelect', 'share']);
  await h.frame(); await h.settle();
  assert.ok(h.row(), 'its own menu has the row');
});

test('a poster that was held puts no row into the menu of the song that is playing', async t => {
  const h = setup(t, { html: `${card(MOVIE, 'Movie')}<button class="btnToggleContextMenu"><span></span></button>` }), poster = h.$(`[data-id="${MOVIE}"]`);
  const hold = () => { h.$('#sheets').replaceChildren(); poster.dispatchEvent(new h.window.MouseEvent('contextmenu', { bubbles: true, cancelable: true })); };
  hold(); // Jellyfin begins its selection, no menu comes
  h.click(h.$('.btnToggleContextMenu span'));
  h.openSheet(['stopPlayback', 'shuffle', 'instantmix', 'addtoplaylist', 'share']);
  await h.frame(); await h.settle();
  assert.equal(h.row(), null);
  // With a mouse the poster has a menu of its own. A click on the poster (held with Ctrl on a Mac) or in that menu is about it.
  hold();
  h.click(poster);
  h.openSheet(['multiSelect', 'share']);
  await h.frame(); await h.settle();
  assert.ok(h.row());
  hold();
  h.openSheet(['multiSelect', 'share']);
  h.click(h.$('#sheets [data-id="share"]'));
  await h.frame(); await h.settle();
  assert.ok(h.row());
});

// Held or right-clicked, the ⋮ of a film's page brings no menu; pressed, it or a poster's may still wait for the server.
for (const [type, press] of [['contextmenu', '#itemDetailPage .btnMoreCommands'], ['click', '#itemDetailPage .btnMoreCommands'], ['click', '.card [data-action="menu"]']]) test(`a film's ⋮ whose menu never came puts no row into the menu of the song that is playing (${type} on ${press})`, async t => {
  const h = setup(t, { html: `${detailPage}${card(MOVIE, 'Movie')}<button class="btnToggleContextMenu"></button>`, url: `http://jellyfin.test/web/index.html#/details?id=${MOVIE}&serverId=s` });
  const rows = async song => {
    h.$('#sheets').replaceChildren();
    h.$(press).dispatchEvent(new h.window.MouseEvent(type, { bubbles: true, cancelable: true }));
    if (song) h.click(h.$('.btnToggleContextMenu'));
    h.openSheet(['shuffle', 'instantmix', 'addtoplaylist', 'share']);
    await h.frame(); await h.settle();
    return !!h.row();
  };
  assert.deepEqual([await rows(false), await rows(true)], [true, false]);
});

test('server-wide Undo at capacity never evicts an intervening addition', async t => {
  const h = setup(t, { admin: true });
  h.io.config.TagLookItemOverrides = Array.from({ length: 500 }, (_, i) => ({ ItemId: (i + 1).toString(16).padStart(32, '0'), Layout: 'bands', LockedAt: i + 1 }));
  const before = plain(h.io.config.TagLookItemOverrides);
  assert.equal(await h.JE.core.tagLook.saveItemOverride(MOVIE, { layout: 'caption' }, { restoreOnly: true }), true);
  assert.equal(h.patches.length, 0, 'Undo leaves the newer full list alone');
  assert.deepEqual(h.io.config.TagLookItemOverrides, before);
});

test('the real item editor sample reacts to pointer, focus and the touch Hover pin', async t => {
  const h = setup(t, { own: true, settings: { tagLayout: 'summary', tagsHideOnHover: true } });
  h.load('enhanced/settingspanel/ui-panel-tag-preview.js');
  await h.open(MOVIE);
  const sample = h.$('.je-tie-card');
  const reveal = () => sample.classList.contains('je-tag-reveal');
  sample.dispatchEvent(new h.window.Event('pointerenter'));
  assert.equal(reveal(), true, 'pointer enter reveals the actual item sample');
  sample.dispatchEvent(new h.window.Event('pointerleave'));
  assert.equal(reveal(), false);
  assert.equal(sample.tabIndex, 0);
  assert.ok(sample.getAttribute('aria-label'));
  assert.equal(sample.hasAttribute('aria-hidden'), false);
  sample.focus();
  assert.equal(reveal(), true, 'keyboard focus reveals');
  assert.equal(h.$('[data-tie-hover-note]').hidden, false);
  h.$('[data-tie-close]').focus();
  assert.equal(reveal(), false);
  const touch = new h.window.Event('pointerenter');
  Object.defineProperty(touch, 'pointerType', { value: 'touch' });
  sample.dispatchEvent(touch);
  assert.equal(reveal(), false, 'touch does not leave a synthetic hover behind');
  h.click(h.$('.je-tie-view [data-view="hover"]'));
  sample.dispatchEvent(new h.window.Event('pointerleave'));
  assert.equal(reveal(), true, 'the touch pin survives pointer leave');
  assert.equal(h.$('.je-tie-view [data-view="hover"]').getAttribute('aria-pressed'), 'true');
  h.click(h.$('.je-tie-view [data-view="rest"]'));
  assert.equal(reveal(), false);
  h.JE.tagItemEditor.close();
  sample.dispatchEvent(new h.window.Event('pointerenter'));
  assert.equal(reveal(), false, 'closing disposes the interaction handlers');
});

test('Show up to: stepping to either end keeps keyboard focus in the editor, on the row\'s other step button; Escape still closes it', async t => {
  const h = setup(t, { html: card(MOVIE, 'Movie'), settings: { tagGroupCaps: { quality: 2 } } });
  await h.open(MOVIE);
  const row = () => h.$('.je-tie [data-group="quality"]');
  const step = (dir) => row().querySelector(`[data-tie-step="${dir}"]`);
  // The row's position and limit open from its Edit button (one row at a time).
  assert.equal(row().querySelector('.je-tie-detail').hidden, true, 'collapsed to its summary');
  h.click(row().querySelector('[data-tie-open]'));
  assert.equal(row().querySelector('.je-tie-detail').hidden, false);
  assert.equal(row().querySelector('[data-tie-open]').getAttribute('aria-expanded'), 'true');
  // One step inside the range keeps focus on the same button (by key).
  step('1').focus();
  h.click(step('1'));
  assert.equal(h.document.activeElement, step('1'));
  h.click(step('-1'));
  // − down to 1: that button is drawn disabled; focus moves to + in the same row.
  step('-1').focus();
  h.click(step('-1'));
  assert.equal(row().querySelector('output').textContent, '1');
  assert.equal(step('-1').disabled, true);
  assert.equal(h.document.activeElement, step('1'), 'focus on the other step button');
  assert.ok(h.editor().contains(h.document.activeElement));
  // Up to All: + is drawn disabled; focus moves to −.
  for (let i = 0; i < 20 && !step('1').disabled; i++) h.click(step('1'));
  assert.equal(step('1').disabled, true);
  assert.equal(h.document.activeElement, step('-1'));
  h.document.activeElement.dispatchEvent(new h.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  assert.equal(h.editor(), null, 'Escape closes the editor');
});

test('the editor asks where the look is kept before the edits, and Save says where it goes', async t => {
  const h = setup(t, { settings: { tagLookRules: [kidsRule] } });
  assert.equal(await h.open(MOVIE), true);
  const main = h.$('.je-tie-main');
  assert.ok(main.firstElementChild.contains(h.$('[data-tie-keep]')), 'Keep comes first in the form');
  const save = () => h.$('[data-tie-save]').textContent;
  assert.equal(save(), 'tag_item_editor_done', 'nothing changed: Done');

  h.change(h.$('.je-tie input[value="bands"]'), true);
  await h.settle();
  assert.equal(save(), 'tag_item_editor_lock_save', 'an edit with nowhere to go yet offers to lock it');
  h.change(h.$('[data-tie-keep]'), true);
  await h.settle();
  assert.equal(save(), 'tag_item_editor_save_mine');

  // An off group's position and limit controls are inert for the keyboard too.
  const row = h.$('.je-tie-group[data-group="quality"]');
  h.change(row.querySelector('[data-tie-on]'), false);
  await h.settle();
  const off = h.$('.je-tie-group[data-group="quality"]');
  assert.equal(off.dataset.on, '0');
  assert.ok(Array.from(off.querySelectorAll('.je-tie-where input, [data-tie-step]')).every(el => el.disabled), 'every control of the off group is disabled');
  h.change(off.querySelector('[data-tie-on]'), true);
  await h.settle();
  assert.ok(Array.from(h.$('.je-tie-group[data-group="quality"]').querySelectorAll('.je-tie-where input')).every(el => !el.disabled), 'on again: usable');
});

test('Tab order includes the "Hidden by your settings" disclosure and skips what a closed disclosure holds', async t => {
  const h = setup(t, { settings: { qualityTagsEnabled: false, genreTagsEnabled: true, ratingTagsEnabled: true } });
  await h.open(MOVIE);
  const summary = h.$('[data-tie-hidden] summary');
  summary.focus();
  summary.dispatchEvent(new h.window.KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true }));
  const last = Array.from(h.document.querySelectorAll('.je-tie-foot button')).pop();
  assert.notEqual(h.document.activeElement, last, 'Shift+Tab from the disclosure does not wrap to the footer');
  // Nothing inside the closed disclosure takes part in the wrap: Tab from the last footer button returns to the start.
  last.focus();
  last.dispatchEvent(new h.window.KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
  assert.ok(!h.document.activeElement.closest('[data-tie-hidden] ul'), 'focus never lands inside the closed list');
});

for (const failing of ['personal', 'everyone']) test(`a save for you and for everyone that half-succeeds names what was saved, and Try again sends only the rest (${failing} fails)`, async t => {
  const h = setup(t, { admin: true });
  await h.open(MOVIE);
  h.change(h.$('.je-tie input[value="summary"]'), true);
  h.change(h.$('[data-tie-keep]'), true);
  h.change(h.$('[data-tie-everyone]'), true);
  if (failing === 'personal') h.io.saveStatus = 500;
  else h.io.patch = () => { throw Object.assign(new Error('Internal Server Error'), { status: 500 }); };
  h.click(h.$('[data-tie-save]'));
  await h.settle(6);
  assert.equal(h.editor(), null, 'closed at once');
  assert.equal(h.$('.je-tie-toast span').textContent, failing === 'personal' ? 'tag_item_editor_error_personal_only' : 'tag_item_editor_error_everyone_only');
  const patchesBefore = h.patches.length;
  const writesBefore = h.writes.length;
  // The failing side recovers; Try again writes only what is missing.
  h.io.saveStatus = 200;
  delete h.io.patch;
  h.click(h.$('.je-tie-toast button'));
  await h.settle(6);
  assert.equal(h.$('.je-tie-toast'), null, 'nothing left to say');
  if (failing === 'personal') {
    assert.equal(h.patches.length, patchesBefore, 'the server-wide look is not written again');
    assert.equal(h.writes.at(-1).tagLayoutLocks[MOVIE].layout, 'summary');
  } else {
    assert.equal(h.writes.length, writesBefore, 'the lock is not written again');
    assert.deepEqual(h.patches.at(-1).Changes.TagLookItemOverrides.Set.map((o) => [o.ItemId, o.Layout]), [[MOVIE, 'summary']]);
  }
});

// Browsers without CSS :has() (Chrome before 105, Firefox before 121) cannot style a label by its checked radio: the
// chosen option's label carries je-tie-checked, styled only where :has() is missing.
test('the chosen option of every choice carries je-tie-checked, for browsers without :has()', async t => {
  const h = setup(t, { settings: { tagLookRules: [kidsRule] } });
  assert.equal(await h.open(MOVIE), true);
  const marked = () => Array.from(h.document.querySelectorAll('.je-tie label.je-tie-checked')).map(label => label.querySelector('input').value).sort();
  const chosen = () => Array.from(h.document.querySelectorAll('.je-tie label input[type="radio"]:checked')).map(input => input.value).sort();
  assert.ok(chosen().includes('caption') && chosen().includes('compact'));
  assert.deepEqual(marked(), chosen());

  h.change(h.$('.je-tie input[value="bands"]'), true);
  await h.settle();
  assert.ok(marked().includes('bands') && !marked().includes('caption'));
  assert.deepEqual(marked(), chosen(), 'the group rows drawn for the new layout are marked too');

  h.change(h.$('.je-tie input[name$="Density"][value="full"]'), true);
  await h.settle();
  assert.deepEqual(marked(), chosen());

  // The class is styled only inside the blocks a browser without :has() applies.
  const css = Array.from(h.document.querySelectorAll('style')).map(style => style.textContent).join('\n').replace(/\/\*[\s\S]*?\*\//g, '');
  const blocks = [];
  let rest = css;
  for (let at = rest.indexOf('@supports not selector(:has(*))'); at >= 0; at = rest.indexOf('@supports not selector(:has(*))')) {
    let depth = 0, end = rest.indexOf('{', at);
    do { depth += rest[end] === '{' ? 1 : rest[end] === '}' ? -1 : 0; end++; } while (depth > 0);
    blocks.push(rest.slice(at, end));
    rest = rest.slice(0, at) + rest.slice(end);
  }
  assert.match(blocks.join(), /\.je-tie-pill\.je-tie-checked[^}]*background: #0077a3/);
  assert.match(blocks.join(), /\.je-tie-tile\.je-tie-checked/);
  assert.match(blocks.join(), /\.je-tie-anchor\.je-tie-checked/);
  assert.doesNotMatch(rest, /je-tie-checked/);
});
